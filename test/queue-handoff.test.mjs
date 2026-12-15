/**
 * M1.9, second half (PLAN-open-work section 22): a run that moved to a provider with no lease (the cloud) for the rest
 * of its run gives the model host's slot back at its next step boundary, and waits for it as a returning run if it
 * needs the host again. The three hazards the plan named come first, on the queue alone:
 *
 *   1. a nested call inside a holder (a subagent, a judge, a compaction) never takes the slot a second time;
 *   2. a returning run's wait reaches `onPauseChange`, so the stall watchdog does not count it as a stall;
 *   3. a stop or `abandon` during that wait never releases another run's slot.
 *
 * Then the agent loop with two loopback stand-ins, a model host whose first answer is a 503 and a cloud: the run
 * keeps the slot through the step that fell through, frees it at the next boundary, and when a private tool pins it
 * back to the host its next step waits for the slot and is served locally, never by the cloud.
 *
 * Run with `node test/queue-handoff.test.mjs`.
 */
import http from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { checker, examplePolicy, fakeTool, final, finish, isolate, toolCall } from "./loop-fixtures.mjs";

const root = isolate("queue-handoff", { CLOUD_TOKENS_PER_DAY: "", CLOUD_TOKENS_PER_MONTH: "", CLOUD_TOKENS_PER_RUN: "", LLM_RETRY_BASE_MS: "1" });

/** A stand-in that answers each request from `script` (a reply text, or `{ status }` for an error), logging bodies. */
const standIn = async () => {
  const bodies = [];
  const script = [];
  const onRequest = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      bodies.push(raw);
      for (const fn of onRequest) fn(raw);
      const next = script.shift() ?? final("ok");
      if (typeof next === "object") {
        res.writeHead(next.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "the stand-in host is down" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: next, role: "assistant" } }], usage: { completion_tokens: 5, prompt_tokens: 50 } }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { bodies, close: () => server.close(), onRequest, script, url: `http://127.0.0.1:${server.address().port}/v1` };
};
const host = await standIn();
const cloud = await standIn();
process.env.LOCAL_LLM_URL = host.url;
process.env.OPENAI_API_KEY = "test-key";
process.env.CLOUD_LLM_URL = cloud.url;
process.env.CLOUD_MODEL = "test-cloud";

const queue = await import("../src/queue.ts");
const { enqueue, abandon, holdModelHost, onPauseChange, queueStatus, stepAside } = queue;
const stall = await import("../src/stall.ts");
const stop = await import("../src/stop.ts");
const store = await import("../src/memory/store.ts");
const { runAgent } = await import("../src/agent.ts");
const { registry } = await import("../src/tools/index.ts");
const { check, counts } = checker();

const tick = () => new Promise((r) => setImmediate(r));
const settle = async (n = 5) => {
  for (let i = 0; i < n; i++) await tick();
};
/** A promise and the function that ends it. */
const gate = () => {
  let open;
  const p = new Promise((r) => (open = r));
  return { open, p };
};
/** A job that records when it starts and holds the slot until its gate opens. */
const holder = (log, name, lane = "background", runId = null) => {
  const g = gate();
  const done = enqueue(
    async () => {
      log.push(`${name} start`);
      await g.p;
      log.push(`${name} end`);
    },
    lane,
    runId,
  );
  return { done, open: g.open };
};
const pauses = [];
onPauseChange((runId, paused) => pauses.push([runId, paused]));
/** Wait (on real time, briefly) until `cond` holds. A loop that never gets there fails the check that follows. */
const until = async (cond, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await pause(5); // a poll with a deadline, not a guessed wait
};

console.log("\nHAZARD 1: A NESTED CALL INSIDE A HOLDER NEVER TAKES THE SLOT AGAIN");
{
  const log = [];
  const inner = gate();
  let nested;
  const a = enqueue(
    async () => {
      log.push("A start");
      // Three calls at once, as a subagent, a judge and a compaction inside one step might make them.
      nested = await Promise.all([holdModelHost(), holdModelHost(), holdModelHost()]);
      log.push("A nested done");
      // A subagent's loop is a run of its own (another id) sharing this holder: it may not give the slot away.
      log.push(`subagent stepAside: ${stepAside(1_102)}`);
      await inner.p;
      log.push("A end");
    },
    "background",
    1_101,
  );
  const p = holder(log, "P", "person");
  await settle();
  check("the holder's nested calls return at once, without waiting", nested, [false, false, false]);
  check("nothing was queued for them, and the person still waits", [log.includes("P start"), queueStatus().paused], [false, 0]);
  check("a nested loop with its own run id cannot give the holder's slot away", log.includes("subagent stepAside: false"), true);
  check("so the slot is still the holder's", log.includes("P start"), false);
  inner.open();
  await a;
  await settle();
  check("the person starts once the holder ends", log.at(-1), "P start");
  p.open();
  await p.done;

  check("outside any queued job there is no slot to take", await holdModelHost(), false);

  // A run that gave the slot up, then makes three nested calls to the host at once: one return, shared.
  const log2 = [];
  const back = gate();
  let results;
  const r = enqueue(
    async () => {
      log2.push(`R stepAside: ${stepAside(1_201)}`);
      log2.push(`R stepAside again: ${stepAside(1_201)}`);
      await back.p;
      results = await Promise.all([holdModelHost(), holdModelHost(), holdModelHost()]);
      log2.push("R back");
    },
    "background",
    1_201,
  );
  await settle();
  const x = holder(log2, "X");
  await settle();
  check("a run that gives the slot up lets the next job start while it works", log2, ["R stepAside: true", "R stepAside again: false", "X start"]);
  back.open();
  await settle();
  check("three nested calls make one return, not three", queueStatus().paused, 1);
  check("none of them goes ahead of the job now holding the slot", log2.includes("R back"), false);
  x.open();
  await r;
  check("all three are answered when the run gets the slot back", results, [true, true, true]);
  check("and the order is X's end, then R", log2.slice(-2), ["X end", "R back"]);
  await settle(); // the job lets go in its promise's `finally`, a tick after its caller hears the result
  check("the queue is empty afterwards", queueStatus(), { depth: 0, paused: 0, running: false });
}

console.log("\nHAZARD 2: A RETURNING RUN'S WAIT IS A PAUSE, NOT A STALL");
{
  pauses.length = 0;
  let t = 5_000_000;
  const restoreClock = stall.__test.setClock(() => t);
  const log = [];
  const back = gate();
  const w = enqueue(
    async () => {
      stall.watchRun(2_101, () => log.push("abandoned"));
      stepAside(2_101);
      await back.p;
      await holdModelHost();
      log.push("W back");
    },
    "background",
    2_101,
  );
  await settle();
  const x = holder(log, "X");
  await settle();
  check("giving the slot up is not a pause: the run is still working, on the cloud", pauses, []);
  back.open();
  await settle();
  check("the wait to come back is told to the pause listeners", pauses, [[2_101, true]]);
  t += 3_600_000; // an hour, far past the idle limit
  const swept = stall.sweepStalls();
  check("a sweep an hour into the wait stops nothing", swept, { abandoned: [], stopped: [] });
  check("and the run was not asked to stop", stop.isStopRequested(2_101), false);
  x.open();
  await w;
  check("getting the slot back is told too", pauses, [[2_101, true], [2_101, false]]);
  check("the run carries on", log.at(-1), "W back");
  stall.unwatchRun(2_101);
  restoreClock();
}

console.log("\nHAZARD 3: ABANDON DURING THE WAIT NEVER RELEASES ANOTHER RUN'S SLOT");
{
  const log = [];
  const back = gate();
  let waitErr = null;
  const finishW = gate();
  const w = enqueue(
    async () => {
      stepAside(3_101);
      await back.p;
      try {
        await holdModelHost();
        log.push("W back");
      } catch (err) {
        waitErr = err.message;
      }
      // The abandoned run's own code may still be going (that is what abandon is for); its end must change nothing.
      await finishW.p;
    },
    "background",
    3_101,
  );
  await settle();
  const x = holder(log, "X");
  const z = holder(log, "Z");
  await settle();
  back.open();
  await settle();
  check("W waits to come back while X holds the slot", [queueStatus().paused, log], [1, ["X start"]]);
  let wErr = null;
  w.catch((err) => (wErr = err.message));
  check("abandon finds a run that gave its slot up", abandon(3_101, new Error("stalled: W")), true);
  await settle();
  check("W's caller hears the abandon", wErr, "stalled: W");
  check("W's wait ends with it, so its code does not go on without the slot", waitErr, "stalled: W");
  check("its return is withdrawn", queueStatus().paused, 0);
  check("X still holds the slot; Z has not started", log, ["X start"]);
  check("abandoning it twice does nothing", abandon(3_101, new Error("again")), false);
  finishW.open();
  await settle();
  check("W's own end afterwards releases nothing of X's", log, ["X start"]);
  x.open();
  await x.done;
  await settle();
  check("when X ends, Z starts (the dead return never takes the slot)", log, ["X start", "X end", "Z start"]);
  z.open();
  await z.done;
  await settle(); // the job lets go in its promise's `finally`, a tick after its caller hears the result
  check("the queue is empty afterwards", queueStatus(), { depth: 0, paused: 0, running: false });
}

console.log("\nHAZARD 3: ABANDON OF A RUN THAT GAVE ITS SLOT UP AND IS NOT WAITING");
{
  const log = [];
  const hung = gate();
  let later = null;
  const w = enqueue(
    async () => {
      stepAside(3_201);
      await hung.p; // a cloud call or a tool that does not come back
      later = await holdModelHost();
      log.push("W carried on");
    },
    "background",
    3_201,
  );
  await settle();
  const x = holder(log, "X");
  const z = holder(log, "Z");
  await settle();
  let wErr = null;
  w.catch((err) => (wErr = err.message));
  check("abandon lets go of it", abandon(3_201, new Error("stalled: hung")), true);
  await settle();
  check("its caller hears why", wErr, "stalled: hung");
  check("X keeps the slot it took", log, ["X start"]);
  hung.open();
  await settle();
  check("the abandoned run never takes the slot again", [later, queueStatus().paused], [false, 0]);
  check("and its end releases nothing of X's", log, ["X start", "W carried on"]);
  x.open();
  await x.done;
  await settle();
  check("Z starts after X, as it should", log.at(-1), "Z start");
  z.open();
  await z.done;
}

console.log("\nHAZARD 3: A STOP DURING THE WAIT RELEASES ONLY ITS OWN SLOT, ON RETURN");
{
  const log = [];
  const back = gate();
  const w = enqueue(
    async () => {
      stepAside(3_301);
      await back.p;
      await holdModelHost();
      log.push("W back");
      stop.throwIfStopped(3_301);
      log.push("W went on after a stop");
    },
    "background",
    3_301,
  );
  let wErr = null;
  w.catch((err) => (wErr = err.name));
  await settle();
  const x = holder(log, "X");
  const z = holder(log, "Z");
  await settle();
  back.open();
  await settle();
  stop.requestStop(3_301);
  await settle();
  check("a stop asked for during the wait leaves X holding, Z waiting", log, ["X start"]);
  x.open();
  await x.done;
  await settle();
  check("the stop lands when W is back, and W's end hands the slot to Z", [log, wErr], [["X start", "X end", "W back", "Z start"], "StoppedError"]);
  z.open();
  await z.done;
  stop.clearStop(3_301);
  await settle(); // the job lets go in its promise's `finally`, a tick after its caller hears the result
  check("the queue is empty afterwards", queueStatus(), { depth: 0, paused: 0, running: false });
}

console.log("\nA WAIT STILL PENDING WHEN ITS RUN ENDS IS LET GO, NOT LEFT HANGING");
{
  const log = [];
  let stray = null;
  const back = gate();
  const w = enqueue(
    async () => {
      stepAside(3_401);
      await back.p;
      // A call the run started and did not wait for, still waiting for the slot when the run ends.
      holdModelHost().then((v) => (stray = v));
    },
    "background",
    3_401,
  );
  await settle();
  const x = holder(log, "X");
  const z = holder(log, "Z");
  await settle();
  back.open();
  await w;
  await settle();
  check("the stray wait settles when its run ends", stray, false);
  check("its place in line is withdrawn and X keeps the slot", [queueStatus().paused, log], [0, ["X start"]]);
  x.open();
  await x.done;
  await settle();
  check("Z starts after X", log.at(-1), "Z start");
  z.open();
  await z.done;
}

console.log("\nTHE LOOP: A RUN THAT STAYS ON THE CLOUD FREES THE HOST; A PIN BRINGS IT BACK");
{
  const CANARY = "QH-CANARY-7731";
  registry.echo = fakeTool("echo", async (a) => `echoed ${a?.n ?? 0}`);
  registry.secret_read = fakeTool("secret_read", async () => `the note says ${CANARY}`, { privateOutput: true });
  const tools = ["echo", "secret_read"];
  const log = [];
  let other = null;
  /** Start a job behind the run the moment the host is first asked, so it is queued while the run holds the slot. */
  const queueBehind = () => {
    if (!other) other = holder(log, "other");
  };

  // Control: with nothing moved, the run keeps the slot for its whole run, as before.
  host.script.push(toolCall("echo", { n: 1 }), final("done"));
  host.onRequest.push(queueBehind);
  let runId = store.startRun({});
  store.beginRun(runId);
  const steps = [];
  host.onRequest.push(() => steps.push(log.includes("other start")));
  let out = await enqueue(() => runAgent("an invented nightly task", examplePolicy(), runId, { budgetRunId: runId, tools }), "background", runId);
  check("control: the run finishes on the host", [out.summary, cloud.bodies.length], ["done", 0]);
  check("control: the job behind it never started while it ran", steps, [false, false]);
  await settle();
  check("control: it starts when the run ends", log, ["other start"]);
  other.open();
  await other.done;
  host.onRequest.length = 0;
  host.bodies.length = 0;
  log.length = 0;
  other = null;

  // The run: the host fails its first step, the cloud answers and the run stays there; its next step frees the slot.
  pauses.length = 0;
  host.script.push({ status: 503 }, final("done locally"));
  cloud.script.push(toolCall("echo", { n: 1 }), toolCall("secret_read", {}), final("never asked"));
  host.onRequest.push(queueBehind);
  const otherAtCloud = [];
  cloud.onRequest.push(() => otherAtCloud.push(log.includes("other start")));
  runId = store.startRun({});
  store.beginRun(runId);
  const run = enqueue(() => runAgent("an invented nightly task", examplePolicy(), runId, { budgetRunId: runId, tools }), "background", runId);
  await until(() => queueStatus().paused === 1);
  check("the step that fell through kept the slot; the next one, on the cloud, did not", otherAtCloud, [false, true]);
  check("pinned by the private tool, the run waits to come back to the host", [queueStatus().paused, host.bodies.length], [1, 1]);
  check("its wait is a pause to the watchdog", pauses, [[runId, true]]);
  check("the cloud was not asked again while it waited", cloud.bodies.length, 2);
  other.open();
  out = await run;
  check("it is served on the host once the slot is back", [out.summary, host.bodies.length], ["done locally", 2]);
  check("the private result reached the host", host.bodies[1].includes(CANARY), true);
  check("and never the cloud", [cloud.bodies.length, cloud.bodies.some((b) => b.includes(CANARY))], [2, false]);
  check("the pause ended when it got the slot", pauses, [[runId, true], [runId, false]]);
  await settle(); // the job lets go in its promise's `finally`, a tick after its caller hears the result
  check("the queue is empty afterwards", queueStatus(), { depth: 0, paused: 0, running: false });
}

console.log("\nTHE LOOP: A STEP THAT FALLS BACK TO THE HOST TAKES THE SLOT BACK FIRST");
{
  // Last: the cloud's 503 here may leave it cooling. The step boundary freed the slot (the run starts on the cloud);
  // the cloud then fails that step and the walk wraps round to the host, which only the router can catch.
  registry.echo = fakeTool("echo", async (a) => `echoed ${a?.n ?? 0}`);
  const log = [];
  let other = null;
  host.onRequest.length = 0;
  cloud.onRequest.length = 0;
  host.bodies.length = 0;
  cloud.bodies.length = 0;
  host.script.length = 0;
  cloud.script.length = 0;
  pauses.length = 0;
  host.script.push({ status: 503 }, final("done after the wrap"));
  cloud.script.push(toolCall("echo", { n: 1 }), { status: 503 });
  host.onRequest.push(() => {
    if (!other) other = holder(log, "other");
  });
  const runId = store.startRun({});
  store.beginRun(runId);
  const run = enqueue(() => runAgent("an invented nightly task", examplePolicy(), runId, { budgetRunId: runId, tools: ["echo"] }), "background", runId);
  await until(() => pauses.length > 0);
  check("the fall-back to the host waits for the slot, told as a pause", pauses, [[runId, true]]);
  check("the job holding the slot started when the run gave it up", log, ["other start"]);
  check("the host was not asked again while the other job held it", [host.bodies.length, cloud.bodies.length], [1, 2]);
  other.open();
  const out = await run;
  check("the host serves the step once the slot is back", [out.summary, host.bodies.length], ["done after the wrap", 2]);
  check("the pause ended when it got the slot", pauses, [[runId, true], [runId, false]]);
  await settle();
  check("the queue is empty afterwards", queueStatus(), { depth: 0, paused: 0, running: false });
}

host.close();
cloud.close();
finish(counts, root);
