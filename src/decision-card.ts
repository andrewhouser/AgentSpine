/**
 * The decision card: one queued action and the four facts about it (PLAN-open-work section 15, R2).
 *
 * Every fact comes from code, never from the model, because the model is the party the card is
 * checking on:
 *   - **What leaves**: the tool's own `outgoingText` declaration, the same parts the outgoing check
 *     scans (src/outgoing.ts); for a tool that sends but declares none, a line from SENDS_OUT; "nothing
 *     leaves" only for a tool known to stay local, and otherwise "not declared", never a guess.
 *   - **Where it ran**: the run's pin (`runs.private`, a project, a local-only thread) and whether the
 *     cloud tier served any step of it (`runs.served`).
 *   - **Whether it can be undone**: the reversibility tier the tool's classifier gave this call. A
 *     queued call is irreversible by construction (that is why it queued), so the card says what that
 *     means rather than repeating a word.
 *   - **Why it is asking**: who started the run (you typed it, a schedule you set up, a screen's
 *     button, or a helper another run started), and separately whether that run, its tree or its
 *     thread had read outside content before this call (`runs.read_outside`, set by the loop).
 *
 * "Always allow this" is the existing auto-approval proposal (src/learn/promote.ts), never a new
 * write to policy.json, and it is offered only when that module already proposes this exact shape,
 * the call is not one that must always show its card, and the run had read nothing from outside:
 * a rule learned from a call a web page may have steered is the rule an attacker would want.
 *
 * Read-only. Approving and rejecting stay on the existing routes, which re-check policy.
 */
import { CONFIRM_EXPIRE_AFTER_MIN, loadPolicy } from "./config.ts";
import { OUTGOING_ASK_REASON, outgoingCall } from "./outgoing-rail.ts";
import { promotionProposals } from "./learn/promote.ts";
import * as store from "./memory/store.ts";
import { registry } from "./tools/index.ts";

export type Origin = "after-approval" | "button" | "helper" | "schedule" | "unknown" | "you-typed";

export interface DecisionFacts {
  /** The text that would leave the machine, part by part, clipped. Null when the tool's declaration failed. */
  leaves: null | string[];
  /** What leaves, in a sentence. */
  leavesLine: string;
  origin: Origin;
  /** True when the run, its tree or its thread had read outside content before this call. */
  readOutside: boolean;
  /** "irreversible" for every queued call today; kept as a field so a future tier reads correctly. */
  undo: "irreversible" | "reversible";
  undoLine: string;
  where: "cloud" | "local" | "none";
  whereLine: string;
  whyLine: string;
  /**
   * The four facts in a word or two, for the decision panel's table (the 2026-11-26 redesign). Code-written
   * like the sentences; the sentences stay for the detail and the warning.
   */
  short: { leaves: string; requestedBy: string; undo: string; where: string };
}

export interface DecisionCard {
  /** Offered only under the rule above; the client posts it to /api/proposals, which a person's click calls. */
  alwaysAllow: null | { approvals: number; target: string; tool: string };
  args: string;
  /**
   * A batch card's rows (A3): every item of the tool's batch argument, from the call's own args, in order,
   * with its label when the lookup at queue time found one. Null for a call that is not a batch of two or
   * more. The approve route must get each row back as kept or taken off.
   */
  batch: null | { rows: { key: string; label: null | string }[] };
  conversationId: null | number;
  expiresAt: null | string;
  facts: DecisionFacts;
  id: number;
  /** The next pending card, oldest first, so the screen moves on one at a time. */
  nextId: null | number;
  /** True when this call must always show its card (an edit to a gate file): no rule may skip it. */
  pinned: boolean;
  position: { index: number; of: number };
  state: string;
  summary: string;
  tool: string;
  ts: string;
}

const LEAVE_CLIP = 400;

/**
 * Tools that send something out but declare no `outgoingText` (it would change what the outgoing check scans),
 * in words, from the call's own arguments. Found missing by the security review of 2026-11-26: without this the
 * card said "Nothing leaves this machine" for an Instagram post or a push.
 */
/** The short "what leaves" for a tool that sends but declares no text. */
const SENDS_SHORT: Record<string, string> = {
  calendar_write: "a calendar change",
  git_write: "a push",
  gmail_triage: "a Gmail change",
  gmail_unsubscribe: "an unsubscribe",
  instagram_approve: "a public post",
  instagram_publish: "a public post",
  run_command: "whatever it sends",
};
const DECLARED_SHORT: Record<string, string> = { draft: "email text", notify: "a notification", web_search: "a search", web_read: "a web address", browser: "page input" };

const SENDS_OUT: Record<string, (args: Record<string, unknown>) => null | string> = {
  calendar_write: () => "A change to your Google Calendar.",
  git_write: (a) => (a?.action === "push" ? "Commits pushed to a remote repository." : null),
  gmail_triage: () => "A change to your Gmail (a label, archive, spam or trash).",
  gmail_unsubscribe: () => "An unsubscribe request to the sender, by mail or web.",
  instagram_approve: () => "A post approved to go public on Instagram at its slot.",
  instagram_publish: () => "A public post on Instagram.",
  run_command: () => "Whatever the command sends: a command can reach the network.",
};

/** Tools that only write on this machine. Anything not here and not declared is "not declared", never "nothing". */
const STAYS_LOCAL = new Set([
  "board_add", "board_update", "client_upsert", "date_remember", "edit_file", "headsup_kind_set", "make_dir", "meeting_tag", "memory_save", "move_file",
  "profile_save", "propose_change", "recipe_save", "scaffold_ios_app", "schedule_create", "schedule_delete", "schedule_update",
  "state_set", "task_add", "task_done", "task_update", "time_log", "write_file",
]);
/** The policy for a declaration whose destination is a switch; none when it cannot be read, which only narrows. */
const safePolicy = (): ReturnType<typeof loadPolicy> | undefined => {
  try {
    return loadPolicy();
  } catch {
    return undefined;
  }
};
const clip = (s: string): string => (s.length > LEAVE_CLIP ? `${s.slice(0, LEAVE_CLIP - 1)}…` : s);

/** Who started the run that asked. Pure, so the rules are tested on rows. */
export const originOf = (
  run: null | { kind: null | string; parent_run_id: null | number; task_by_code: null | number } | undefined,
  root: null | { kind: null | string; task_by_code: null | number } | undefined,
): Origin => {
  if (!run) return "button";
  const top = root ?? run;
  if (run.parent_run_id != null && top.kind !== "schedule" && top.kind !== "heartbeat") {
    // A helper inside your chat is still your chat; one inside a job is that job.
    return top.kind === "chat" && top.task_by_code !== 1 ? "you-typed" : top.task_by_code === 1 ? "button" : "helper";
  }
  if (top.kind === "schedule" || top.kind === "heartbeat") return "schedule";
  if (top.task_by_code === 1) return "button";
  if (top.kind === "chat") return "you-typed";
  // The turn that picks up after you answer a card: you clicked, but the call it makes next is its own.
  if (top.kind === "approval") return "after-approval";
  return "unknown";
};

const WHY: Record<Origin, string> = {
  "after-approval": "The run that picked up after you answered an earlier card asked for this; you did not type it.",
  button: "A button on a screen asked for this; the words were written by code, not by you.",
  helper: "A helper started by another run asked for this.",
  schedule: "A scheduled job you set up asked for this, with no one watching.",
  unknown: "The run that asked does not record who started it.",
  "you-typed": "You asked for this in a conversation.",
};

/** The four facts for one confirmation row. Exported for the tests. */
export const factsFor = (row: store.ConfirmationRow): { facts: DecisionFacts; pinned: boolean; target: null | string } => {
  const tool = registry[row.tool];
  let args: unknown = {};
  try {
    args = JSON.parse(row.args);
  } catch {
    /* an unreadable row still gets a card; it says what it can */
  }

  // Three states: the tool's own declaration; a known way out with no text to show; or not declared at all.
  let leaves: null | string[] = null;
  let sendsLine: null | string = null;
  // A card the pinned-run rail queued (M1.3) shows every field it would send, whole and by name, and where to: that
  // text, not the tool's narrower D3 list, is what the person is being asked about.
  const asked = row.reason === OUTGOING_ASK_REASON ? outgoingCall(row.tool, tool, args, safePolicy()) : null;
  if (asked) {
    leaves = [`To ${asked.destination}:`, ...Object.entries(asked.fields).map(([k, v]) => `${k}: ${clip(v)}`)];
  } else if (tool?.outgoingText) {
    try {
      leaves = tool.outgoingText(args as never).filter((p) => typeof p === "string" && p.trim() !== "").map(clip);
    } catch {
      leaves = null;
    }
  } else if (SENDS_OUT[row.tool]) {
    sendsLine = SENDS_OUT[row.tool]((args ?? {}) as Record<string, unknown>);
    if (sendsLine === null) leaves = [];
  } else if (STAYS_LOCAL.has(row.tool)) {
    leaves = [];
  }

  let reversibility: "irreversible" | "reversible" = "irreversible";
  let pinned = false;
  let target: null | string = null;
  try {
    const c = tool?.classify(args as never);
    if (c) {
      reversibility = c.reversibility === "reversible" ? "reversible" : "irreversible";
      pinned = c.reversibility === "irreversible" && c.alwaysConfirm === true;
      target = c.target ?? "";
    }
  } catch {
    /* a classifier that throws leaves the cautious defaults */
  }

  const run = row.run_id != null ? store.getRun(row.run_id) : null;
  const rootId = row.run_id != null ? store.rootRunId(row.run_id) : null;
  const root = rootId != null ? store.getRun(rootId) : null;
  const origin = originOf(run, root);
  const readOutside = row.run_id != null && store.readOutsideFor(row.run_id);

  let where: DecisionFacts["where"] = "none";
  if (row.run_id != null) {
    const servedCloud = [run, root].some((r) => {
      try {
        return r?.served ? JSON.parse(r.served).cloud === true : false;
      } catch {
        return false;
      }
    });
    where = store.runIsPrivate(row.run_id) || !servedCloud ? "local" : "cloud";
  }

  const facts: DecisionFacts = {
    leaves,
    leavesLine: sendsLine
      ? sendsLine
      : leaves === null
        ? "This tool does not declare what it sends. Read the details before approving."
        : leaves.length === 0
          ? "Nothing leaves this machine."
          : `${leaves.length === 1 ? "This text leaves" : `${leaves.length} pieces of text leave`} this machine.`,
    origin,
    readOutside,
    undo: reversibility,
    undoLine:
      reversibility === "irreversible"
        ? "AgentSpine cannot undo this once it runs."
        : "This can be undone.",
    where,
    whereLine:
      where === "none"
        ? "No run: a screen asked for it directly."
        : where === "local"
          ? "Written on the local model."
          : "A cloud model took part in the run that asked.",
    short: {
      leaves: sendsLine
        ? (SENDS_SHORT[row.tool] ?? "something")
        : leaves === null
          ? "not declared"
          : leaves.length === 0
            ? "nothing"
            : (DECLARED_SHORT[row.tool] ?? (leaves.length === 1 ? "one piece of text" : `${leaves.length} pieces of text`)),
      requestedBy: { "after-approval": "a follow-on run", button: "a button", helper: "a helper", schedule: "a schedule", unknown: "unknown", "you-typed": "you" }[origin],
      undo: reversibility === "irreversible" ? "no" : "yes",
      where: where === "none" ? "no run" : where === "local" ? "local model" : "cloud model",
    },
    whyLine: `${WHY[origin]}${readOutside ? " Before asking, that run read outside content (an email, a page or a file), which may have shaped this." : ""}`,
  };
  return { facts, pinned, target };
};

/** The card for one confirmation, or null when there is no such row. */
/** A batch card's rows, from the call's args (never the stored labels, which only name them). */
export const batchRows = (row: Pick<store.ConfirmationRow, "args" | "rows" | "tool">): DecisionCard["batch"] => {
  const arg = registry[row.tool]?.batch?.arg;
  if (!arg) return null;
  let items: unknown;
  let labels: Record<string, unknown> = {};
  try {
    items = (JSON.parse(row.args) as Record<string, unknown> | null)?.[arg];
  } catch {
    return null;
  }
  try {
    labels = row.rows ? (JSON.parse(row.rows) as Record<string, unknown>) : {};
  } catch {
    /* labels are best effort */
  }
  if (!Array.isArray(items) || items.length < 2) return null;
  return { rows: items.map(String).map((key) => ({ key, label: typeof labels[key] === "string" ? (labels[key] as string) : null })) };
};

export const decisionCard = (id: number): DecisionCard | null => {
  const row = store.getConfirmation(id);
  if (!row) return null;
  const { facts, pinned, target } = factsFor(row);

  // Oldest first, one at a time: the position is among what is still pending.
  const pending = store
    .listConfirmations("pending")
    .map((c) => c.id)
    .sort((a, b) => a - b);
  const at = pending.indexOf(row.id);
  const nextId = pending.find((p) => p !== row.id && (at < 0 || p > row.id)) ?? pending.find((p) => p !== row.id) ?? null;

  let alwaysAllow: DecisionCard["alwaysAllow"] = null;
  // Not on a card the pinned-run rail queued (M1.3): that rail asks past auto-approval, so the grant would change nothing.
  if (!pinned && row.reason !== OUTGOING_ASK_REASON && !facts.readOutside && target !== null && row.state === "pending") {
    const p = promotionProposals().find((x) => x.tool === row.tool && x.target === target);
    if (p) alwaysAllow = { approvals: p.approvals, target: p.target, tool: p.tool };
  }

  const expiresAt = CONFIRM_EXPIRE_AFTER_MIN > 0 ? new Date(Date.parse(row.ts) + CONFIRM_EXPIRE_AFTER_MIN * 60_000).toISOString() : null;
  return {
    alwaysAllow,
    args: row.args,
    batch: batchRows(row),
    conversationId: row.conversation_id ?? null,
    expiresAt,
    facts,
    id: row.id,
    nextId,
    pinned,
    position: { index: at < 0 ? 0 : at + 1, of: pending.length },
    state: row.state,
    summary: row.summary,
    tool: row.tool,
    ts: row.ts,
  };
};
