/**
 * The capability broker — the one part that makes "mostly automated" safe.
 *
 * Every tool call the agent makes passes through here. The broker, NOT the tool
 * and NOT the model, decides what happens, using two independent gates:
 *
 *   1. Allowlist (deny by default). The tool classifies its target (app bundle id,
 *      domain, path) and checks it against policy.json. Off-allowlist => denied.
 *
 *   2. Reversibility tier. Reversible actions auto-execute. Irreversible ones
 *      (send, delete, create, purchase) are ALWAYS queued for human confirmation
 *      when policy.autoExecute.irreversibleAlwaysConfirm is set — even if the
 *      target is allowlisted. That is the "tiered by reversibility" default.
 *
 * A third tier sits beside those two: `Tool.refuse` names calls that never happen, whoever
 * approves (PLAN-open-work section 12 D2). It is checked right after the allowlist.
 *
 * Two further rails sit between those gates, both opt-in via policy.json:
 *
 *   - Budgets (checked after the allowlist, before anything happens). Per-run and per-day
 *     call caps, counted from the audit log. The allowlist answers "may it touch this at
 *     all"; a budget answers "how often" — the question that matters for a loop running
 *     unattended forever.
 *
 *   - Dry run (checked last). Report what every call WOULD do and do neither. The way to
 *     read a new schedule's task before letting it touch anything.
 *
 * Nothing here trusts the model's own claim about its intent; the classification
 * comes from code in the tool, and the decision comes from code here.
 */
import type { BrokerResult, ClassifiedAction, Policy, RunContext, Tool, ToolCall } from "./types.ts";
import { registry } from "./tools/index.ts";
import * as store from "./memory/store.ts";
import { publish } from "./events.ts";
import { notify, confirmationPush } from "./notify.ts";
import { NOTIFY_ON_CONFIRMATION, OUTGOING_ENFORCE } from "./config.ts";
import { outgoingEnforce } from "./modes.ts";
import { describeFindings, scanOutgoing } from "./outgoing.ts";
import { logOutgoingAsk, OUTGOING_ASK_REASON, outgoingAsk, outgoingRefusal } from "./outgoing-rail.ts";
import { recordFriction } from "./learn/friction.ts";

/**
 * Why a call went to the queue, in one fixed sentence (A6, 2026-11-28). Today prints it under an
 * approval, so a scheduled job that stopped to ask says why, not only what. Code writes it from the
 * gate that fired, never the model, so a prompt injection cannot explain its own card. The order is
 * the broker's: a pinned call asks whoever starts it, then the unattended exception, then the tiers.
 */
export const whyQueued = (g: { outgoing?: boolean; pinned: boolean; reversible: boolean; unattendedAsk: boolean }): string =>
  g.pinned
    ? "This kind always asks, whoever starts it."
    : g.outgoing
      ? OUTGOING_ASK_REASON
      : g.unattendedAsk
      ? "A scheduled job may do what its text says, but not this without you."
      : g.reversible
        ? "Your policy has even reversible actions wait for you."
        : "It cannot be undone, so it waits for you.";

/** How long a batch card waits for its labels before it shows the items as they are (A3). */
export const BATCH_LABEL_TIMEOUT_MS = 5_000;
/** The longest label a batch row keeps. It is the sender's text, so it is flattened to one line too. */
const BATCH_LABEL_MAX = 140;

/**
 * Labels for a batch card's rows (A3), or null. Best effort: a tool without `describe`, a lookup that
 * throws or is slow, or a call with one item gets none, and the card then shows the items themselves.
 */
export const batchLabels = async (tool: Tool, args: unknown, timeoutMs = BATCH_LABEL_TIMEOUT_MS): Promise<null | Record<string, string>> => {
  const items = tool.batch ? (args as Record<string, unknown> | null)?.[tool.batch.arg] : undefined;
  if (!tool.batch?.describe || !Array.isArray(items) || items.length < 2) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const found = await Promise.race([
      tool.batch.describe(items.map(String)),
      new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), timeoutMs))),
    ]);
    if (!found) return null;
    const out: Record<string, string> = {};
    for (const item of items.map(String)) {
      const label = String(found[item] ?? "").replace(/\s+/g, " ").trim().slice(0, BATCH_LABEL_MAX);
      if (label) out[item] = label;
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * How a refused call's audit row begins (D2): an ordinary denial to the loop, but one that no approval could have
 * changed. The store's refusal list and the web's "refused" badge read this exact text.
 */
export const REFUSED_PREFIX = "DENIED (refused, whoever approves):";

const startOfToday = (): string => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
};

/**
 * Budget check. Returns a denial reason, or null when the call is within its allowance.
 * A missing or zero cap means unlimited — you opt into a rail, you don't trip over one.
 */
const overBudget = (policy: Policy, tool: string, runId: number | null): string | null => {
  const b = policy.budgets;
  if (!b) return null;

  const capFor = (scope: { default?: number; tools?: Record<string, number> } | undefined): number =>
    scope?.tools?.[tool] ?? scope?.default ?? 0;

  const perRun = capFor(b.perRun);
  if (perRun > 0 && runId != null) {
    const used = store.countToolCallsInRun(runId, tool);
    if (used >= perRun)
      return `per-run budget for ${tool} exhausted (${used}/${perRun} this run). Finish with what you have, or work a different way.`;
  }

  const perDay = capFor(b.perDay);
  if (perDay > 0) {
    const used = store.countToolCallsSince(startOfToday(), tool);
    if (used >= perDay)
      return `per-day budget for ${tool} exhausted (${used}/${perDay} today). It will reset at midnight.`;
  }

  return null;
};

/**
 * Pairs a `tool_call` event with its `tool_result`, so a UI can match them up even when
 * the same tool is called twice in one run. Process-wide and monotonic; it identifies a
 * card on screen, nothing more.
 */
let callSeq = 0;

/**
 * @param runId       the run this call belongs to — what the audit row records.
 * @param budgetRunId the run per-RUN budgets are counted against. Identical to `runId`
 *   except inside a subagent, where the child has its own run row but must spend from the
 *   ROOT run's allowance. Without this split, `countToolCallsInRun` keys on the child's id
 *   and delegating silently resets every per-run cap — "budget: 3 web searches" would mean
 *   three per subagent, which is not a budget.
 * @param run         what kind of run this call comes from — whether a person is reading it
 *   happen, and what they actually asked for. A few tools gate on it; see RunContext.
 *   Omitted means the cautious reading: nobody is watching and nobody asked.
 */
export const executeCall = async (
  call: ToolCall,
  policy: Policy,
  runId: number | null,
  budgetRunId: number | null = runId,
  run?: RunContext,
): Promise<BrokerResult> => {
  const tool = registry[call.tool];
  const callId = ++callSeq;
  // Set by the outgoing-text check below, and appended to whatever this call's row says, so a
  // log-only finding is on the row whichever way the call ends.
  let outgoingNote = "";

  /**
   * Log the decision and tell any watcher about it, in that order — the audit log is the
   * record, the event is a view of it. Every exit from this function goes through here,
   * which is what guarantees the two can't disagree.
   */
  const record = (
    classified: ClassifiedAction | null,
    status: BrokerResult["status"],
    output: string,
  ): BrokerResult => {
    if (outgoingNote) output = `${output}\n${outgoingNote}`;
    store.logAction(runId, call, classified, status, output);
    publish(runId, {
      callId,
      output: output.slice(0, 4000),
      reversibility: classified?.reversibility ?? null,
      status,
      summary: classified?.summary ?? null,
      target: classified?.target ?? null,
      tool: call.tool,
      type: "tool_result",
    });
    return { output, status };
  };

  // Announced before anything is decided, so a slow call (a browser fetch, a search) shows
  // up as in-flight rather than as nothing at all — the reason this bus exists.
  publish(runId, { args: call.args ?? null, callId, tool: call.tool, type: "tool_call" });

  if (!tool) return record(null, "denied", `DENIED: unknown tool ${JSON.stringify(call.tool)}.`);

  let classified;
  try {
    classified = tool.classify(call.args);
  } catch (err) {
    return record(null, "error", `ERROR: could not classify args: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Gate 1: allowlist. `run` rides along so a tool can refuse on the setting the call is
  // being made from as well as on its target — still a code decision in the tool, still
  // recorded and rendered as an ordinary denial.
  const decision = tool.checkPolicy(policy, call.args, run);
  if (!decision.allowed) return record(classified, "denied", `DENIED: ${decision.reason}`);

  // The refused tier (D2). Before budgets and before every way past the queue below, so no
  // approval, standing grant, trust setting or scheduled pre-approval can reach it, and it is
  // never queued: there is nothing to approve. A refuser that throws refuses the call.
  if (tool.refuse) {
    let reason: null | string;
    try {
      reason = tool.refuse(call.args, run, policy);
    } catch {
      reason = "the check on this call failed, so it is refused";
    }
    if (reason) return record(classified, "denied", `${REFUSED_PREFIX} ${reason}`);
  }

  // The outgoing-text check (D3). Log-only unless the outgoing dial is On (OUTGOING_ENFORCE, or tightened from the screen; src/modes.ts): the note rides on the audit
  // row and nothing else changes. A tool whose declaration throws is skipped, because the
  // check is a net under the tool's own gates and must not turn a bug into a refused call.
  if (tool.outgoingText) {
    try {
      const found = scanOutgoing(tool.outgoingText(call.args));
      if (found.length) {
        const what = describeFindings(found);
        if (outgoingEnforce())
          return record(classified, "denied", `DENIED: the text this would send contains a ${what}. Take it out and try again, or ask the user to do this one themselves.`);
        outgoingNote = `[outgoing check, log only: contains a ${what}]`;
      }
    } catch {
      /* see above */
    }
  }

  // Budget rail. After the allowlist (a denied call shouldn't consume allowance) and
  // before anything happens, so an exhausted budget neither runs nor queues.
  const budgetDenial = overBudget(policy, call.tool, budgetRunId);
  if (budgetDenial) return record(classified, "denied", `DENIED: ${budgetDenial}`);

  // The pinned-run rail on argument text (M1.3, src/outgoing-rail.ts). A run holding private material that would send
  // text from its arguments somewhere neither local nor accepted for what it holds asks a person, with the exact text
  // on the card; with nobody to ask (not a chat turn) it is refused. Until OUTGOING_ENFORCE is on (the .env value, not
  // the D3 dial) the decision is only written to the local `outgoing_asks` table and the call goes on as before. After
  // the budget, so a call that was never going to happen is not counted as one that would have asked.
  const rootRunId = budgetRunId ?? runId;
  const leaving = outgoingAsk(call.tool, tool, call.args, rootRunId, run?.conversational === true, policy, OUTGOING_ENFORCE);
  if (leaving) {
    logOutgoingAsk(leaving, call.tool, runId, rootRunId);
    if (leaving.action === "refused") return record(classified, "denied", outgoingRefusal(leaving));
  }
  /** This call must show its card whatever would otherwise let it skip the queue, as an `alwaysConfirm` call does. */
  const outgoingAsks = leaving?.action === "asked";

  // Gate 2: reversibility tier.
  // A shape the user has approved enough times may be pre-approved in policy.autoApprove
  // (LEARNING Phase 2) — the narrowest possible grant, one (tool, target) pair, written to
  // policy.json only by a human clicking a proposal. It lets exactly this shape skip the
  // queue; every other irreversible action still confirms.
  // A call that must always show its card (an edit to a gate file, SC6) takes none of the skips below.
  const pinned = classified.reversibility === "irreversible" && classified.alwaysConfirm === true;
  const preApproved =
    !pinned &&
    classified.reversibility === "irreversible" &&
    (policy.autoApprove ?? []).some((s) => s.tool === call.tool && s.target === classified.target);
  // The user asked for exactly this, in their own words, in this chat turn — "email Jeff
  // that I'm late". Queueing it would ask them to approve the sentence they just said. Two
  // keys, both required: the tool must find the request in run.goal (the user's message,
  // never the model's), and policy.userDirected must list the action. A schedule, a watcher,
  // a subagent and a later approval carry no conversational goal, so they never qualify.
  const directed =
    !pinned && classified.reversibility === "irreversible" && run?.conversational && policy.userDirected?.enabled && tool.directed
      ? tool.directed(call.args, run)
      : null;
  const userDirected = !!directed && (policy.userDirected?.actions ?? []).includes(`${call.tool}.${directed.action}`);
  // Standing trust for a named tool, honoured only while a person is in the chat (see
  // Policy.trust). `run.conversational` is set by the runner for chat turns alone.
  const chatTrusted =
    !pinned &&
    classified.reversibility === "irreversible" &&
    !!run?.conversational &&
    (policy.trust?.chatAutoTools ?? []).includes(call.tool);
  // A schedule (or the heartbeat) was approved when the user created it: the task text
  // says what it will do, and they chose to let it run unattended. Asking again from inside
  // the run would stall exactly the jobs meant to need no one. Only the reversibility gate
  // is skipped — the allowlist and budgets above, and dry run below, still hold.
  // Except for tools that write the standing work itself (Tool.confirmWhenUnattended): a
  // scheduled run may do its job without asking, but not schedule more jobs. The flag may be
  // a function of the call, for a tool where only some calls must ask (the browser's money
  // clicks, F8; a send to someone the job's text never named, F9). It is only consulted for
  // a call that would otherwise skip the queue, and a function that throws means "ask": a
  // bug there must not become a way through.
  const asksWhenUnattended = (): boolean => {
    const flag = tool.confirmWhenUnattended;
    if (typeof flag !== "function") return !!flag;
    try {
      return flag(call.args, run) !== false;
    } catch {
      return true;
    }
  };
  const scheduled = !pinned && classified.reversibility === "irreversible" && !!run?.preApproved && !asksWhenUnattended();
  const mustConfirm =
    pinned ||
    outgoingAsks ||
    (classified.reversibility === "irreversible" &&
    policy.autoExecute.irreversibleAlwaysConfirm &&
    !preApproved &&
    !userDirected &&
    !chatTrusted &&
    !scheduled);
  const canAutoRun =
    !outgoingAsks && (classified.reversibility === "reversible" ? policy.autoExecute.reversible : !mustConfirm);

  // Dry run. Report the decision that WOULD have been taken and stop short of both
  // executing and queueing — a dry run that filled the confirm queue would defeat its own
  // purpose. Logged as "dry-run" so the audit log never implies something happened.
  if (policy.autoExecute.dryRun) {
    return record(
      classified,
      "dry-run",
      `DRY RUN — nothing happened. This call would have been ${canAutoRun ? "EXECUTED" : "QUEUED for your confirmation"}: ` +
        `${classified.summary}. Continue planning as if it succeeded, but do not claim it is done.`,
    );
  }

  if (!canAutoRun) {
    const reason = whyQueued({
      outgoing: outgoingAsks,
      pinned,
      reversible: classified.reversibility === "reversible",
      unattendedAsk: classified.reversibility === "irreversible" && !!run?.preApproved && asksWhenUnattended(),
    });
    const cid = store.queueConfirmation(call, classified.summary, runId, reason, await batchLabels(tool, call.args));
    const result = record(
      classified,
      "queued",
      run?.conversational
        ? `QUEUED for the user's approval (#${cid}): ${classified.summary}. ` +
            `Approve/Reject buttons are now showing under your reply. It has NOT run. ` +
            `Finish anything that does not depend on it, then end your turn saying what you need approved.`
        : `QUEUED for your confirmation (#${cid}): ${classified.summary}. ` +
            `It will not run until you approve it (npm run confirm approve ${cid}). ` +
            `Continue with other work; do not claim this action is done.`,
    );

    result.confirmationId = cid;

    // A separate event from the tool_result above, because it renders as a different
    // thing: not a record of what the agent tried, but a question waiting on you. This is
    // what puts an Approve/Reject card inline in the thread instead of behind a tab.
    publish(runId, {
      confirmationId: cid,
      summary: classified.summary,
      tool: call.tool,
      type: "confirmation",
    });

    // Reach the user. A queued action is the one thing that genuinely blocks progress
    // while you're away, so this is the highest-value push in the system. Deliberately
    // not awaited: the agent should keep working, and notify() never throws.
    if (NOTIFY_ON_CONFIRMATION) {
      const token = store.getApprovalToken(cid);
      void notify(`Approval needed (#${cid})`, classified.summary, {
        source: "confirmation",
        priority: 4,
        // The same question, in the shape the iOS app can answer: Approve/Reject on the
        // lock screen without unlocking the phone or finding a laptop.
        push: token
          ? confirmationPush(cid, token, store.getConfirmation(cid)?.conversation_id)
          : { category: "CONFIRMATION", confirmationId: cid },
      });
    }

    return result;
  }

  // Execute.
  try {
    const output = await tool.run(call.args, { policy, run, runId });
    // Said in the audit row itself, so a reader of the log can tell an irreversible action
    // that skipped the queue because it was asked for from one that skipped it by mistake.
    return record(
      classified,
      "executed",
      userDirected && directed
        ? `${output}\n[ran without confirmation: ${directed.reason}]`
        : chatTrusted
          ? `${output}\n[ran without confirmation: ${call.tool} is trusted in live chat (policy.trust)]`
          : scheduled
            ? `${output}\n[ran without confirmation: pre-approved as part of a scheduled job]`
            : output,
    );
  } catch (err) {
    const output = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
    // Learn the failure so the tool's own description can warn the next run (LEARNING Phase
    // 1.2). Inference-free (a regex classifies the error) and never throws; a learner must
    // not turn one tool error into two.
    recordFriction(call.tool, output, runId);
    return record(classified, "error", output);
  }
};
