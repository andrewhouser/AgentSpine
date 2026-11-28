/**
 * Shared approve/reject logic for the confirmation queue, used by both the `confirm` CLI
 * and the dashboard API. Approving re-checks policy at approval time and runs the action
 * through the queue so it never overlaps a running agent cycle.
 */
import {
  CONFIRM_ESCALATE_AFTER_MIN,
  CONFIRM_EXPIRE_AFTER_MIN,
  CONFIRM_REMIND_AFTER_MIN,
  loadPolicy,
  NOTIFY_ON_CONFIRMATION,
  REJECT_PROMOTE_AFTER,
} from "./config.ts";
import { registry } from "./tools/index.ts";
import { enqueue } from "./queue.ts";
import { remember } from "./memory/rag.ts";
import * as store from "./memory/store.ts";
import { confirmationPush, notify } from "./notify.ts";
import type { NotifyResult } from "./notify.ts";
import type { Tier } from "./tiers.ts";
import type { Tool } from "./types.ts";

export const PREFERENCE_KIND = "preference";

/**
 * The (tool, target) shape of a proposed action, for counting silent rejections
 * (LEARNING Phase 1.3). Built from the tool's own classifier — the same code the broker
 * and `approveConfirmation` use — so the shape a rejection is counted against is exactly
 * the shape a future proposal will present. Falls back to the tool name alone if the args
 * cannot be classified (a tool that no longer exists, malformed args), which still groups
 * usefully. Never throws.
 */
const rejectShapeKey = (tool: string, argsJson: string): string => {
  let target = "";
  try {
    const t = registry[tool];
    if (t) target = t.classify(JSON.parse(argsJson)).target ?? "";
  } catch {
    /* fall back to the tool alone */
  }
  return `reject:shape:${tool}:${target}`;
};

export interface ConfirmOutcome {
  ok: boolean;
  message: string;
}

export interface DecideOpts {
  /**
   * Push when the resumed turn finishes. Set when the answer came from somewhere the user
   * is about to stop looking at — a lock-screen button, the phone app.
   */
  notifyOnFinish?: boolean;
  /**
   * Pick the conversation back up afterwards (default true). The `confirm` CLI turns it off:
   * a one-shot terminal command should not start an agent run in its own short-lived process.
   */
  resume?: boolean;
  /**
   * A batch card's answer (A3): the rows kept and the rows taken off. Absent on an ordinary approval, which
   * runs the call as queued. Present, it must account for every row the call holds (see `narrowBatch`).
   */
  keep?: unknown;
  drop?: unknown;
}

/**
 * The call a batch card approved (A3, 2026-11-28), or why it cannot be run.
 *
 * The card shows every item of the tool's batch argument, and the answer must name each one as kept or
 * taken off: nothing missing, nothing extra, nothing in both. So a card cannot hide a row (a row it never
 * showed is missing from the answer), and a row added after the card was read voids the answer the same
 * way. Today nothing rewrites a queued call's arguments, so that second case cannot arise; the rule is
 * here so it never depends on that staying true. The approval only narrows: the call runs on the kept
 * items in their queued order, and with everything kept it is the call as queued.
 */
export const narrowBatch = (
  tool: Pick<Tool, "batch">,
  args: unknown,
  keep: unknown,
  drop: unknown,
): { args: unknown; dropped: string[]; kept: number; of: number } | { error: string } => {
  if (keep === undefined && drop === undefined) return { args, dropped: [], kept: -1, of: -1 };
  const arg = tool.batch?.arg;
  const items = arg ? (args as Record<string, unknown> | null)?.[arg] : undefined;
  if (!arg || !Array.isArray(items)) return { error: "this request has no rows to take off" };
  const strings = (v: unknown): null | string[] => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);
  const kept = strings(keep ?? []);
  const dropped = strings(drop ?? []);
  if (!kept || !dropped) return { error: "the rows kept and taken off must be lists of the card's rows" };
  if (!kept.length) return { error: "nothing is left on the card: reject it instead" };
  const all = new Set(items.map(String));
  const keepSet = new Set(kept);
  const dropSet = new Set(dropped);
  const answered = new Set([...kept, ...dropped]);
  const matches =
    keepSet.size === kept.length &&
    dropSet.size === dropped.length &&
    ![...keepSet].some((x) => dropSet.has(x)) &&
    answered.size === all.size &&
    [...answered].every((x) => all.has(x));
  if (!matches) return { error: "the card no longer matches this request, so nothing ran. Open it again and answer what it shows now." };
  return {
    args: { ...(args as Record<string, unknown>), [arg]: items.filter((x) => keepSet.has(String(x))) },
    dropped: items.map(String).filter((x) => dropSet.has(x)),
    kept: keepSet.size,
    of: all.size,
  };
};

export const approveConfirmation = async (id: number, opts: DecideOpts = {}): Promise<ConfirmOutcome> => {
  const outcome = await approveOnly(id, opts);
  if (opts.resume !== false) await resumeConversation(store.getConfirmation(id)?.conversation_id, opts);
  return outcome;
};

const approveOnly = async (id: number, opts: DecideOpts = {}): Promise<ConfirmOutcome> => {
  const row = store.getConfirmation(id);
  if (!row) return { ok: false, message: `No confirmation #${id}.` };
  if (row.state !== "pending") return { ok: false, message: `#${id} is already '${row.state}'.` };

  // Every early exit below closes the row with a conditional update, not setConfirmation, so
  // it can never overwrite a decision another caller made between our read and our write.
  const lost = (): ConfirmOutcome => ({
    message: `#${id} is already '${store.getConfirmation(id)?.state ?? "gone"}'.`,
    ok: false,
  });

  // Expire at approval time as well as in the sweep, because the sweep is not guaranteed to
  // have run: the watchdog lives in the dashboard and the heartbeat, and `npm run confirm`
  // works with neither of them up. A row old enough to expire must not execute merely
  // because nothing happened to be running to close it — that would make the window a
  // property of the process uptime instead of a property of the question.
  const stale = expiredAt(row.ts);
  if (stale) {
    if (!store.closePendingConfirmation(id, "expired", stale)) return lost();
    return { ok: false, message: `#${id} ${stale}` };
  }

  const tool = registry[row.tool];
  if (!tool) return { ok: false, message: `Tool '${row.tool}' no longer exists.` };

  // A batch card's answer narrows the call before any check, so the checks below see what will run. A
  // mismatch leaves the row pending: the person answers the card as it is now, nothing is decided for them.
  const narrowed = narrowBatch(tool, JSON.parse(row.args), opts.keep, opts.drop);
  if ("error" in narrowed) return { ok: false, message: `#${id}: ${narrowed.error}` };
  const args = narrowed.args as any;
  const leftOut = narrowed.dropped.length
    ? `Approved ${narrowed.kept} of ${narrowed.of}; taken off the card: ${narrowed.dropped.join(", ")}.\n`
    : "";
  const policy = loadPolicy();

  // Re-check the allowlist at approval time — policy may have changed since it was queued.
  const decision = tool.checkPolicy(policy, args);
  if (!decision.allowed) {
    if (!store.closePendingConfirmation(id, "rejected", `policy now denies it: ${decision.reason}`)) return lost();
    return { ok: false, message: `#${id} denied by current policy: ${decision.reason}` };
  }

  // The refused tier, again (D2). The broker never queues a refused call, but a card can be older than the
  // rule that now refuses it: a transfer click queued before the tier existed, or a site put on
  // browser.neverDomains since. "Refused, whoever approves" has to include this approval. A refuser that
  // throws refuses, as it does in the broker.
  if (tool.refuse) {
    let reason: null | string;
    try {
      reason = tool.refuse(args, undefined, policy);
    } catch {
      reason = "the check on this call failed, so it is refused";
    }
    if (reason) {
      if (!store.closePendingConfirmation(id, "rejected", `refused, whoever approves: ${reason}`)) return lost();
      return { ok: false, message: `#${id} is refused, and approving it does not change that: ${reason}` };
    }
  }

  // Claim it before anything runs. Only the caller whose UPDATE changed the row goes on; a
  // second approval, or a rejection that arrived in the same instant, gets "already ..." and
  // the irreversible action runs once. The queue serialises runs but never stopped the
  // second one, so the claim is what carries the guarantee.
  if (!store.claimConfirmation(id)) return lost();

  try {
    // The run that queued it rides along under its own name, so a tool can judge the context it was proposed in (the
    // draft tool's work-material rule, CP2). Not as `runId`: that would change what other tools record on approval.
    const output = await enqueue(() => tool.run(args, { policy, queuedByRunId: row.run_id ?? null }));
    store.setConfirmation(id, "done", leftOut + output);
    return { ok: true, message: `#${id} executed: ${leftOut}${output}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    store.setConfirmation(id, "error", msg);
    return { ok: false, message: `#${id} failed: ${msg}` };
  }
};

/**
 * Reject a queued action, optionally saying why.
 *
 * The reason is what turns a rejection from a one-off veto into something the assistant
 * carries forward: it's stored as a `preference` memory, and since `runner.ts` auto-recalls
 * relevant memories before every run, a similar proposal later arrives with your own past
 * objection already in context. Saying no twice for the same reason is the thing this is
 * meant to stop.
 *
 * Deliberately optional. Requiring a reason would tax exactly the case you want to be
 * cheap — the quick no — so a bare reject behaves precisely as it always did. (The
 * phone's Reject button has nowhere to type, which is the same case.)
 */
export const rejectConfirmation = async (id: number, reason = "", opts: DecideOpts = {}): Promise<ConfirmOutcome> => {
  const outcome = await rejectOnly(id, reason);
  if (opts.resume !== false) await resumeConversation(store.getConfirmation(id)?.conversation_id, opts);
  return outcome;
};

const rejectOnly = async (id: number, reason = ""): Promise<ConfirmOutcome> => {
  const row = store.getConfirmation(id);
  if (!row) return { ok: false, message: `No confirmation #${id}.` };
  if (row.state !== "pending") return { ok: false, message: `#${id} is already '${row.state}'.` };

  const why = reason.trim().slice(0, 300);
  // Conditional, so a rejection can never overwrite an approval that is already running or
  // done. If we lose the race the action went ahead, and saying "rejected" would be a lie.
  if (!store.closePendingConfirmation(id, "rejected", why ? `rejected by user: ${why}` : "rejected by user")) {
    return { ok: false, message: `#${id} is already '${store.getConfirmation(id)?.state ?? "gone"}'.` };
  }

  if (why) {
    try {
      await remember(
        `The user rejected this proposed action: "${row.summary}" (tool: ${row.tool}). ` +
          `Their reason: ${why}. Respect this when considering similar actions.`,
        PREFERENCE_KIND,
        { origin: "rejection", runId: row.run_id },
      );
    } catch (err) {
      // The rejection itself already succeeded and is what matters; failing to learn from
      // it must not turn a successful "no" into an error.
      console.warn(`[confirmations] could not save preference: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    // Rejection symmetry (LEARNING Phase 1.3). A bare "no" must stay cheap — requiring a
    // reason taxes exactly the case we want free — but it should not teach nothing. Count
    // silent rejections of the same shape in kv, and on the Nth promote to a `preference`
    // memory written by code: three silent noes are a preference even when nobody typed one.
    // Best-effort; a bare reject that already succeeded must not fail on the bookkeeping.
    try {
      await noteSilentRejection(row.tool, row.args, row.summary);
    } catch (err) {
      console.warn(`[confirmations] silent-reject bookkeeping skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    ok: true,
    message: why ? `#${id} rejected — noted: ${why}` : `#${id} rejected.`,
  };
};

// --- picking the conversation back up ---
/**
 * The decision, handed back to the thread that asked — the way a chat assistant continues
 * once you press Approve rather than leaving the result in a log you never open.
 *
 * Waits until every question still open in the thread is answered, so three approvals from
 * one turn resume it once, with all three outcomes, not three times. Resumes only when
 * there is something to continue from: an action that ran (or failed), or a rejection that
 * came with a reason. A bare "no" ends the matter, as a denied tool call does — the user can
 * always just type. The inbox thread never resumes: no turn there is waiting on an answer.
 *
 * Never throws: the decision itself already succeeded and is what the caller reports.
 */
export const resumeConversation = async (
  conversationId: null | number | undefined,
  opts: DecideOpts = {},
): Promise<null | number> => {
  try {
    if (conversationId == null || !store.getConversation(conversationId)) return null;
    if (store.isInbox(conversationId)) return null;
    if (store.openConfirmationCountForConversation(conversationId)) return null;
    const decisions = store.takeUnreportedDecisions(conversationId);
    const worth = decisions.some(
      (d) => d.state === "done" || d.state === "error" || (d.state === "rejected" && /^rejected by user: /.test(d.result ?? "")),
    );
    if (!worth) return null;

    // Deferred: the runner imports half the system, and this module is loaded by the CLI too.
    const { startTask } = await import("./runner.ts");
    const pinned = store.getConversation(conversationId)?.tier ?? undefined;
    const { done, runId } = startTask(decisionMessage(decisions), {
      conversationId,
      kind: "approval",
      notifyOnFinish: !!opts.notifyOnFinish,
      tier: pinned as Tier | undefined,
    });
    done.catch((e) => console.error(`[approval] run ${runId} failed: ${e instanceof Error ? e.message : e}`));
    return runId;
  } catch (err) {
    console.warn(`[confirmations] could not resume conversation: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
};

/** First line of a summary — a draft's summary is the whole draft. */
const headline = (summary: string): string => {
  const first = summary.split("\n").find((l) => l.trim()) ?? summary;
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
};

/**
 * What the resumed turn is asked, and what the thread shows for it. Written as the user's
 * side of the exchange, since that is what pressing the button was.
 */
export const decisionMessage = (rows: store.ConfirmationRow[]): string => {
  const lines = rows.map((d) => {
    const what = headline(d.summary);
    const result = (d.result ?? "").trim();
    const clip = (t: string): string => (t.length > 600 ? `${t.slice(0, 597)}…` : t);
    switch (d.state) {
      case "done":
        return `✓ Approved: ${what}${result ? `\n  Result: ${clip(result)}` : ""}`;
      case "error":
        return `✓ Approved: ${what}\n  It failed: ${clip(result)}`;
      case "rejected": {
        const why = result.replace(/^rejected by user:?\s*/, "");
        return `✗ Rejected: ${what}${why ? ` — ${clip(why)}` : ""}`;
      }
      default:
        return `• Not run (${d.state}): ${what}`;
    }
  });
  return `${lines.join("\n")}\n\nCarry on from here.`;
};

/**
 * Tally one reason-less rejection against its shape, and promote to a preference once the
 * shape has been silently rejected `REJECT_PROMOTE_AFTER` times. The count lives in `kv`
 * (structured state, not prose) until it crosses the threshold; only then does it become a
 * memory recall will surface. Promotion writes the preference once and resets the counter,
 * so a fourth silent reject starts a fresh tally rather than re-writing the same memory.
 */
const noteSilentRejection = async (tool: string, argsJson: string, summary: string): Promise<void> => {
  const key = rejectShapeKey(tool, argsJson);
  const count = Number(store.kvGet(key)?.value ?? "0") + 1;

  if (REJECT_PROMOTE_AFTER > 0 && count >= REJECT_PROMOTE_AFTER) {
    await remember(
      `The user has silently rejected the proposed action "${summary}" (tool: ${tool}) ` +
        `${count} times without giving a reason. Do not propose this again without new justification.`,
      PREFERENCE_KIND,
      { origin: "rejection" }, // a pattern over several rejections, so there is no single run to point at
    );
    store.kvDelete(key);
    return;
  }

  store.kvSet(key, String(count));
};

// --- the watchdog ---
/**
 * The clock on the approval queue.
 *
 * `src/broker.ts` pushes once, at the moment a question is queued. That is the right push
 * and it was the only one: if you were asleep, in a meeting, or simply looking at a
 * different screen, nothing ever asked again. The row carried a `ts` that no code read.
 *
 * What makes this worth real care rather than a `setInterval` and a second push is that
 * both failure directions are bad in different ways. Nudge too eagerly and the queue
 * becomes noise, which costs the one thing the confirmation gate depends on — that you
 * actually read the summary before approving. Never nudge and the system's unattended half
 * silently stops, looking exactly like "there was nothing to do". The rungs in config.ts
 * are spaced for the first risk; the existence of an expiry answers the second.
 *
 * See CONFIRM_REMIND_AFTER_MIN in config.ts for the rungs and why expiry defaults to 72h.
 */
const MINUTE_MS = 60_000;

/** Minutes since `iso`, or null if it cannot be parsed — an unreadable clock acts on nothing. */
const ageMinutes = (iso: string, nowMs: number): number | null => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (nowMs - t) / MINUTE_MS : null;
};

/** "4h", "2d 3h" — how long it has been waiting, for the push body. */
const describeWait = (mins: number): string => {
  const h = Math.floor(mins / 60);
  if (h < 1) return `${Math.max(1, Math.round(mins))}m`;
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
};

/**
 * The expiry verdict on a question queued at `ts`: the reason string to record, or null if
 * it is still live. Exported for the approval path, which applies the same window without
 * waiting for a sweep.
 */
export const expiredAt = (ts: string, nowMs = Date.now()): null | string => {
  if (CONFIRM_EXPIRE_AFTER_MIN <= 0) return null;
  const age = ageMinutes(ts, nowMs);
  if (age === null || age < CONFIRM_EXPIRE_AFTER_MIN) return null;
  return (
    `expired after ${describeWait(age)} without an answer — it was never run. ` +
    `Ask again if you still want it; the world it was proposed in has moved on.`
  );
};

export interface SweepResult {
  reminded: number;
  escalated: number;
  expired: number;
}

/**
 * One pass over the pending queue: expire what is past the window, and push about what has
 * crossed a rung it has not climbed yet.
 *
 * Three properties make it safe to run unattended, every few minutes, from more than one
 * process:
 *
 *   1. **Idempotent per rung.** The rung reached is stored on the row, so a sweep every 5
 *      minutes re-pushes once per rung, not once per sweep — and the heartbeat and the
 *      dashboard both running it is harmless rather than double the notifications.
 *   2. **Rungs are skipped, not queued.** A row that is already past the escalation
 *      threshold the first time it is seen (the server was down for a day) climbs straight
 *      to rung 2 and pushes once, rather than firing a reminder it is far too late for.
 *   3. **It never throws and never resolves a question by accident.** A failed push leaves
 *      the rung unclimbed so the next sweep retries it; a row that errors is skipped, not
 *      expired.
 *
 * Expiring is deliberately NOT a rejection: no preference memory, no silent-rejection
 * tally. You did not decide against this — you never saw it, and teaching the assistant a
 * preference from your absence would put words in your mouth.
 *
 * `notifier` is injected for tests; everything else defaults to real time and real pushes.
 */
export const sweepConfirmations = async (
  opts: { notifier?: typeof notify; now?: number } = {},
): Promise<SweepResult> => {
  const nowMs = opts.now ?? Date.now();
  const push = opts.notifier ?? notify;
  const result: SweepResult = { escalated: 0, expired: 0, reminded: 0 };

  let rows: store.ConfirmationRow[];
  try {
    rows = store.pendingConfirmationsBefore(new Date(nowMs).toISOString());
  } catch (err) {
    console.warn(`[watchdog] could not read the queue: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }

  for (const row of rows) {
    try {
      const age = ageMinutes(row.ts, nowMs);
      if (age === null) continue;

      const stale = expiredAt(row.ts, nowMs);
      if (stale) {
        // Conditional: a row an approver claimed since we listed it is theirs, not ours to expire.
        if (!store.closePendingConfirmation(row.id, "expired", stale)) continue;
        result.expired++;
        // Say so. An action that quietly stopped existing is the failure this whole module
        // was written against, and closing the question silently would reproduce it.
        if (NOTIFY_ON_CONFIRMATION) {
          await push(`Approval expired (#${row.id})`, `${row.summary}\n\nWaited ${describeWait(age)}. Nothing ran.`, {
            source: "confirmation",
            priority: 3,
          });
        }
        continue;
      }

      // The highest rung this age has reached. Escalation is checked first so a long-cold
      // row climbs straight to it instead of spending a sweep on a reminder.
      const rung =
        CONFIRM_ESCALATE_AFTER_MIN > 0 && age >= CONFIRM_ESCALATE_AFTER_MIN
          ? 2
          : CONFIRM_REMIND_AFTER_MIN > 0 && age >= CONFIRM_REMIND_AFTER_MIN
            ? 1
            : 0;
      if (rung === 0 || rung <= (row.rung ?? 0)) continue;

      if (!NOTIFY_ON_CONFIRMATION) {
        // Pushes are off by configuration. Climb the rung anyway so that turning them back
        // on does not fire a backlog of nudges for questions that aged while they were off.
        store.setConfirmationRung(row.id, rung);
        continue;
      }

      const token = row.token ?? null;
      const sent: NotifyResult = await push(
        rung === 2 ? `Still waiting (#${row.id})` : `Approval needed (#${row.id})`,
        `${row.summary}\n\nQueued ${describeWait(age)} ago and still unanswered.`,
        {
          priority: rung === 2 ? 5 : 4,
          // A reminder shares the first push's collapse id, so three nudges about #12 are
          // one item on the lock screen rather than a stack you have to clear.
          push: token
            ? confirmationPush(row.id, token, row.conversation_id)
            : { category: "CONFIRMATION", collapseId: `confirmation-${row.id}`, confirmationId: row.id },
        },
      );

      // Only record the rung if it actually went somewhere. A failed push that marked
      // itself delivered would turn a transient push outage into a question you are never
      // reminded about again — the precise failure this is here to prevent.
      if (sent.ok) {
        store.setConfirmationRung(row.id, rung);
        if (rung === 2) result.escalated++;
        else result.reminded++;
      }
    } catch (err) {
      console.warn(`[watchdog] #${row.id} skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return result;
};
