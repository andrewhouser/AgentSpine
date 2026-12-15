/**
 * The queue in front of the model host. The local MLX-LM server handles one request at a time, so agent cycles take
 * turns rather than firing several at once (several schedules due in the same minute, a chat over a scheduled job).
 *
 * Two lanes (PLAN-open-work section 10, LP5, built 2026-11-25). A person waiting (a chat turn, an approval being
 * carried out, a run from the command line) is the `person` lane; a schedule, a watcher or the heartbeat is
 * `background`. Before, it was one first-in-first-out chain, so a chat turn sat behind a whole scheduled job, minutes
 * on a local model. Now:
 *
 *   - a person's work starts before any background work still waiting;
 *   - a background run that is already going hands the model over at its next step boundary (`yieldToPerson`, called
 *     by the agent loop where it checks for a stop), and carries on, ahead of other background work, once nobody is
 *     waiting. It is paused, not stopped: its history, budgets and state are untouched, and the step it was about to
 *     take is simply taken later.
 *
 * A model call already in flight is never interrupted for this, unlike a stop: the chat waits for that call to return,
 * which is the cost of keeping each run's prompt prefix whole (prefill is the expensive part on this host).
 *
 * Which lane a piece of work is in rides on AsyncLocalStorage (built into Node, no dependency), so a subagent started
 * inside a background run yields with it, and nothing has to pass the lane down by hand.
 *
 * What it grants is a lease on one pool, the model host (`MODEL_HOST_POOL`): every local provider
 * `.env` declares shares it, one slot, held for a run. A cloud provider needs no lease (its `lease` is null), so
 * nothing here waits for one. Hub mode (PLATFORM section 8) will ask a hub for this lease instead, with a slot count
 * per provider.
 *
 * A run that moved to the cloud and stays there (`stayOn`, M1.5) gives the slot back at its next step boundary
 * (`stepAside`, M1.9 second half): before, a chat turn whose first provider failed held the host for every later step
 * it took on the cloud, and every job behind it waited for a host nobody was using. If the run needs the host again
 * (a pin brings it home, a fall-through, a subagent or a closing answer that asks the host), the router takes the slot
 * back first (`holdModelHost`), waiting as a returning run does, behind whoever has it now. Only the run's own loop
 * gives the slot up, and only while it holds it; a nested call (a subagent, a judge, a compaction) shares the holder
 * and never takes a second slot, and an abandoned run never takes one at all. The rule is the one hub mode needs: a
 * run never holds one lease while waiting for another, and a free lease never waits. Holding the slot during a single
 * fall-through call to the cloud is left as it was: it frees nothing anyone is waiting on for long, and keeps the
 * host's prefix if the next step comes back.
 *
 * The stall watchdog (src/stall.ts, PLAN-open-work section 13 H6) needs two things from here: to hear when a run is
 * paused for a person, since that time is waiting and not idling, and to let the queue go on without a run that was
 * interrupted and still never ended (`abandon`), so one hung tool cannot hold every later job.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The pool every local provider `.env` declares shares, and the one this queue arbitrates. One pool, not one per
 * provider, on purpose: `standard`, `fast` and `vision` run on the same model host, and this single queue keeps them
 * from running at once. Giving `fast` its own slot would quietly let it run beside `standard` on that host.
 * Here and not in src/providers.ts because this module imports nothing of the project's: the stall watchdog loads it
 * early, and providers.ts reaches the stall watchdog through llm.ts.
 */
export const MODEL_HOST_POOL = "model-host";

export type Lane = "background" | "person";

export interface QueueStatus {
  /** Work holding or waiting for the model, paused background runs included. */
  depth: number;
  /** Background runs that handed the model to a person and are waiting to carry on. */
  paused: number;
  running: boolean;
}

interface Job {
  lane: Lane;
  start: () => void;
}

/** The work holding the model, as far as `abandon`, `yieldToPerson` and `stepAside` need to know it. */
interface Holding {
  /** Set by `stepAside`: the run is still going, on a provider with no lease, and holds no slot. */
  aside: boolean;
  /**
   * While an aside run waits to come back: its place in line, and the one wait every caller in the run shares. A
   * subagent and its parent's closing answer may ask at once; one return is queued for them, not two.
   */
  back: null | { entry: Job; reject: (err: Error) => void; resume: (waited: boolean) => void; wait: Promise<boolean> };
  /** Set once the queue has let go of it, by its own end or by `abandon`, so it is never released twice. */
  done: boolean;
  fail: (err: Error) => void;
  lane: Lane;
  runId: null | number;
}

const lanes: Record<Lane, Job[]> = { background: [], person: [] };
/** Paused background runs, and background runs coming back to the host, resumed before any that has not started. */
const resumes: Job[] = [];
/** Runs that gave the slot up (`stepAside`) and have not ended, so `abandon` can still find them by run id. */
const away = new Set<Holding>();
let holder: Lane | null = null;
let current: Holding | null = null;
let depth = 0;
const laneOf = new AsyncLocalStorage<Holding>();
const pauseListeners: ((runId: number, paused: boolean) => void)[] = [];

/** Hear when a run hands the model to a person (`paused` true) and when it carries on. Used by src/stall.ts. */
export const onPauseChange = (fn: (runId: number, paused: boolean) => void): void => {
  pauseListeners.push(fn);
};
const tellPause = (runId: null | number, paused: boolean): void => {
  if (runId != null) for (const fn of pauseListeners) fn(runId, paused);
};

/** Give the model to the next piece of work, if it is free: a person first, then a paused run, then new background work. */
const pump = (): void => {
  if (holder) return;
  const next = lanes.person.shift() ?? resumes.shift() ?? lanes.background.shift();
  if (!next) return;
  holder = next.lane;
  next.start();
};

const release = (): void => {
  holder = null;
  current = null;
  pump();
};

/** Take a returning run's place out of line, wherever it is waiting. */
const withdraw = (entry: Job): void => {
  for (const list of [lanes.person, resumes]) {
    const i = list.indexOf(entry);
    if (i >= 0) list.splice(i, 1);
  }
};

/** Let go of a job once, whichever comes first: its own end or `abandon`. Releases the slot only if it is this job's. */
const finish = (job: Holding): void => {
  if (job.done) return;
  job.done = true;
  depth -= 1;
  away.delete(job);
  if (job.back) {
    // A call still waiting when its run has ended (one the run started and did not wait for) is let go, as it was
    // before M1.9, when it ran outside any slot; left pending it would hang without a word. `abandon` rejects first.
    withdraw(job.back.entry);
    job.back.resume(false);
  }
  if (current === job) release();
};

/** `runId` names the run this job is, so the stall watchdog can `abandon` it; omit it for work that is not a run. */
export const enqueue = <T>(fn: () => Promise<T>, lane: Lane = "person", runId: null | number = null): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    depth += 1;
    const job: Holding = { aside: false, back: null, done: false, fail: reject, lane, runId };
    lanes[lane].push({
      lane,
      start: () => {
        current = job;
        // Through a resolved promise, so a job that throws before its first await still releases the model.
        Promise.resolve()
          .then(() => laneOf.run(job, fn))
          .then(resolve, reject)
          .finally(() => finish(job));
      },
    });
    pump();
  });

/**
 * Stop waiting for a run that holds the model and will not end: its caller hears `err`, and the next job starts. The
 * run's own code may still be going (a tool that never returns); when it does end, nothing is released twice. Only
 * the stall watchdog calls this, and only after it has already asked the run to stop. Returns whether it let go.
 */
export const abandon = (runId: number, err: Error): boolean => {
  // The run holding the slot, or one that gave it up and is working elsewhere or waiting to come back. Never anyone
  // else's: `finish` releases the slot only when it is this run's, so the run now holding it keeps it.
  const job = current?.runId === runId && !current.done ? current : [...away].find((j) => j.runId === runId && !j.done);
  if (!job) return false;
  job.fail(err);
  // Its wait ends too, before `finish` lets it go, so its own code (which may still be going) stops at the router
  // instead of going on without the slot; `finish` withdraws its place in line, so a dead run never holds the host.
  job.back?.reject(err);
  finish(job);
  return true;
};

/** Whether a person is waiting for the model. */
export const personWaiting = (): boolean => lanes.person.length > 0;

/**
 * Called between steps. In a background run with a person waiting, hand the model over and resolve once it is this
 * run's turn again; anywhere else, return at once. Resolves true when it did pause, so the caller can say so.
 */
export const yieldToPerson = async (): Promise<boolean> => {
  const job = laneOf.getStore();
  // `current === job`: a run the watchdog abandoned no longer holds anything, so it must not hand over someone else's turn.
  if (job?.lane !== "background" || current !== job || !personWaiting()) return false;
  tellPause(job.runId, true);
  await new Promise<void>((resume) => {
    resumes.push({
      lane: "background",
      start: () => {
        current = job;
        resume();
      },
    });
    release();
  });
  tellPause(job.runId, false);
  return true;
};

/**
 * Give the model host's slot up for the rest of this step and those after it, because the run's next step goes to a
 * provider with no lease (M1.9). Called by the agent loop at its step boundary, beside `yieldToPerson`, with its own
 * run id: only the run the slot was granted to may give it up, so a subagent's loop (its own id, the same holder) never
 * gives its parent's slot away. Returns whether it did. The run is not paused: it is still working, on the cloud, so
 * nothing is told to the pause listeners and the stall watchdog goes on watching it as usual.
 */
export const stepAside = (runId: null | number): boolean => {
  const job = laneOf.getStore();
  if (!job || runId == null || job.runId !== runId || job.done || current !== job) return false;
  job.aside = true;
  away.add(job);
  release();
  return true;
};

/**
 * Before a call to a provider that needs the model host's slot. A no-op unless this run gave the slot up: outside the
 * queue, in a run that holds it (every nested call inside a holder), or in a run that was abandoned (it holds nothing
 * and must never take a slot again). A run that gave it up waits for it as a returning run, behind whoever holds it now,
 * a person's run ahead of other people's new work and a background run ahead of background work that has not started,
 * as a paused run is. The wait is told to the pause listeners, so the stall watchdog counts it as waiting, not idling.
 * Resolves true when it waited; rejects with the abandon's error if the run is abandoned while it waits.
 */
export const holdModelHost = (): Promise<boolean> => {
  const job = laneOf.getStore();
  if (!job || job.done || !job.aside) return Promise.resolve(false);
  if (job.back) return job.back.wait;
  let resume!: (waited: boolean) => void;
  let reject!: (err: Error) => void;
  const wait = new Promise<boolean>((res, rej) => {
    resume = res;
    reject = rej;
  });
  const entry: Job = {
    lane: job.lane,
    start: () => {
      // Never reached for an abandoned run (`finish` withdrew it), but if it were, it must not hold the host forever.
      if (job.done) {
        release();
        return;
      }
      job.aside = false;
      job.back = null;
      away.delete(job);
      current = job;
      tellPause(job.runId, false);
      resume(true);
    },
  };
  job.back = { entry, reject, resume, wait };
  tellPause(job.runId, true);
  // A person's run comes back in the person lane, at its head: it was already going, and a background run holding the
  // slot hands it over at its next boundary as it would to any person (`personWaiting`).
  if (job.lane === "person") lanes.person.unshift(entry);
  else resumes.push(entry);
  pump();
  return wait;
};

export const queueStatus = (): QueueStatus => ({ depth, paused: resumes.length, running: holder !== null });
