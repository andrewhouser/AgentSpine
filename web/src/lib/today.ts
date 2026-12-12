/**
 * The Today screen's sentences, as pure functions (PLAN-open-work section 14, U1 and U2).
 *
 * Here and not in the component so `test/today-screen.test.mjs` can run them, and so they stay
 * the same as the iPhone's and the Mac's (`TodayWords` in `ios/AgentSpine/Core/Models.swift`):
 * that suite runs one list of cases through both. No sentence here formats a date or a time,
 * because a browser and Foundation word those differently; a client that wants a time on a
 * row formats it itself and hands the text in.
 *
 * The server decides what is on the screen and what comes first (`src/today.ts`). These only
 * say it.
 */
import type { TodayBrief, TodaySince, TodayTask } from "./types.ts";

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * What the scheduled jobs did that is worth saying, as the parts of one sentence. A job that ran
 * clean and had nothing for you is not in it (2026-12-12): that is the usual case, and saying it
 * every time buried the run that failed. Counts a newer server added are absent from an older one.
 */
const jobParts = (done: TodayBrief["done"]): string[] =>
  [
    done.found ? `${done.found} found something` : "",
    done.failed ? `${done.failed} failed` : "",
    done.stalled ? `${done.stalled} stalled` : "",
    done.overdue ? `${done.overdue} overdue` : "",
    done.skipped ? `${done.skipped} skipped` : "",
  ].filter(Boolean);

/** Line one of the brief: what happened while you were away. */
export const todayDoneLine = (done: TodayBrief["done"]): string => {
  const parts = jobParts(done);
  if (parts.length) return `Scheduled jobs: ${parts.join(", ")}.`;
  return done.ok ? "Every scheduled job ran clean." : "No scheduled job has run since you last looked.";
};

/**
 * The one-line summary under the greeting: "2 things need you." What needs you comes first, and
 * the jobs are named only when one has something to report: "Scheduled jobs: 1 found something, 1 failed."
 */
export const todaySummaryLine = (brief: Pick<TodayBrief, "done" | "waiting">): string => {
  const { done, waiting } = brief;
  const need = waiting.approvals + waiting.tasks + waiting.headsups + waiting.threads;
  const parts = jobParts(done);
  return `${need === 0 ? "Nothing needs you." : `${need} ${need === 1 ? "thing needs" : "things need"} you.`}${parts.length ? ` Scheduled jobs: ${parts.join(", ")}.` : ""}`;
};

/** Behind's quiet line: the runs that have no row because they had nothing for you. */
export const todayQuietLine = (quiet: number): string => (quiet > 0 ? `${count(quiet, "job")} ran clean.` : "");

/** The eyebrow over the greeting: "THURSDAY, NOVEMBER 26". */
export const todayEyebrow = (nowIso: string): string =>
  new Date(nowIso).toLocaleDateString("en-US", { day: "numeric", month: "long", weekday: "long" }).toUpperCase();

/** Line two: what is waiting. */
export const todayWaitingLine = (waiting: TodayBrief["waiting"]): string => {
  const parts = [
    waiting.approvals ? count(waiting.approvals, "approval") : "",
    waiting.tasks ? `${count(waiting.tasks, "task")} due` : "",
    waiting.headsups ? count(waiting.headsups, "heads-up") : "",
    waiting.threads ? count(waiting.threads, "unread reply", "unread replies") : "",
  ].filter(Boolean);
  return parts.length ? `Waiting on you: ${parts.join(", ")}.` : "Nothing is waiting on you.";
};

/** Line three: what to do first. The server chose it; this only words the reason. */
export const todayFirstLine = (first: TodayBrief["first"]): string => {
  if (first.kind === "none") return "Nothing needs doing first.";
  if (first.kind === "headsup") return `Do first: answer the heads-up about ${first.title}.`;
  switch (first.reason) {
    case "expiring":
      return `Do first: answer "${first.title}" before it expires.`;
    case "overdue":
      return `Do first: "${first.title}", which is overdue.`;
    case "due-today":
      return `Do first: "${first.title}", due today.`;
    default:
      return `Do first: answer "${first.title}".`;
  }
};

/** The three lines together, for reading aloud. */
export const todayBriefText = (brief: TodayBrief): string => [todayDoneLine(brief.done), todayWaitingLine(brief.waiting), todayFirstLine(brief.first)].join(" ");

/** How long an approval has left. `hoursLeft` is whole hours, worked out by the caller from its own clock. */
export const todayExpiryLine = (hoursLeft: null | number): string => {
  if (hoursLeft === null) return "";
  if (hoursLeft <= 0) return "expires within the hour";
  if (hoursLeft < 48) return `expires in ${count(hoursLeft, "hour")}`;
  return `expires in ${count(Math.floor(hoursLeft / 24), "day")}`;
};

/** Whole hours until `expiresAt`, or null when it does not expire. */
export const hoursUntil = (expiresAt: null | string, nowMs: number): null | number => {
  if (!expiresAt) return null;
  const t = Date.parse(expiresAt);
  return Number.isFinite(t) ? Math.max(0, Math.floor((t - nowMs) / 3_600_000)) : null;
};

/** The line under a task. */
export const todayTaskLine = (task: Pick<TodayTask, "overdue" | "waitingOn">): string =>
  [task.overdue ? "overdue" : "due today", task.waitingOn ? `waiting on ${task.waitingOn}` : ""].filter(Boolean).join(" · ");

/** One word for what a scheduled run did. */
export const todaySinceLabel = (kind: TodaySince["kind"]): string =>
  ({ failed: "failed", ok: "finished", overdue: "overdue", skipped: "skipped", stalled: "stalled", stopped: "stopped" })[kind] ?? "finished";

/**
 * Under an approval: which scheduled job asked, and why it had to (A6). Both parts are the server's;
 * a chat turn's question has no job, and an older row has no reason, so either may be missing.
 */
export const todayAskedLine = (from: null | string, why: null | string): string => {
  const job = String(from ?? "").trim();
  const reason = String(why ?? "").trim();
  return job ? (reason ? `${job} asked. ${reason}` : `${job} asked.`) : reason;
};

/** On a job's row in "since you last looked", when it left approvals waiting (A6). */
export const todaySinceWaiting = (n: number): string => (n > 0 ? `${count(n, "approval")} waiting on you` : "");

/** Under the list, when something has been put off. */
export const todayLaterLine = (later: number): string =>
  later > 0 ? `${count(later, "item")} put off until the morning.` : "";

/** A meeting's card on Today (section 15, R12): "2 to-dos found", to review before they go on Tasks. */
export const todayTodosLine = (n: number): string => `${count(n, "to-do")} found`;

/**
 * The Drop zone row on Today (K3): "3 items to file: Q3 plan.pdf, IMG_0002.JPG, +1". The names are the
 * newest the server sent; "+N" is the rest of the count.
 */
export const todayDropZoneLine = (n: number, names: string[]): string => {
  const shown = names.slice(0, n);
  const rest = n - shown.length;
  return `${count(n, "item")} to file${shown.length ? `: ${shown.join(", ")}` : ""}${rest > 0 && shown.length ? `, +${rest}` : ""}`;
};

/**
 * A schedule's last skipped run (section 13, H6). `slot` is the time the run was due, already
 * formatted by the client, or empty when it is not known. The reason is the server's sentence.
 */
export const scheduleSkipLine = (slot: string, reason: null | string): string => {
  const head = slot ? `Skipped the ${slot} run.` : "Skipped a run.";
  const why = String(reason ?? "").trim();
  return why ? `${head} ${why}` : head;
};
