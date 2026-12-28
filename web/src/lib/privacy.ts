/**
 * The privacy rail (PLAN-open-work section 15, R10): where a thread or a turn ran, from what the server
 * recorded (runs.private, runs.served, a project, a local-only thread), never from a guess. `PrivacyWords`
 * in Models.swift mirrors these; test/privacy-rail.test.mjs holds them equal.
 */
import type { Turn } from "./types.ts";

/** A thread: "Local only" when it can never use the cloud, "Cloud used" once a turn did, else "Local so far". */
export const threadWhere = (t: { local_only?: null | number; project_id: null | number; ran_cloud?: null | number }): string =>
  t.local_only === 1 || t.project_id !== null ? "Local only" : t.ran_cloud === 1 ? "Cloud used" : "Local so far";

/**
 * The quiet line on a reply whose first-choice model did not answer (PLATFORM section 7, M1.5): which way it went
 * and why, in a few words. "" when the first choice answered, or the turn predates the record.
 */
export const turnDetour = (served: { firstChoice?: { reason: string } } | null | undefined): string => {
  const r = served?.firstChoice?.reason;
  if (!r) return "";
  if (r === "cooling") return "first choice at its limit";
  if (r === "broken") return "first choice not working";
  if (r === "failed") return "first choice did not answer";
  return "stayed where this run moved";
};

/**
 * What the ledger holds about one finished turn, for the line under its reply. The Swift `ReplyFacts` has the
 * same fields, and the test feeds one set of these to both.
 */
export interface ReplyFacts {
  /** False for a turn that failed or ended with no reply: it ran, but nothing was "answered". */
  answered: boolean;
  /** Claims a knowledge answer rested on. */
  citations: number;
  /** Short labels of what else it had in front of it. */
  context: string[];
  /** One per helper it delegated to: whether that helper used the cloud, null when not recorded. */
  helpers: (boolean | null)[];
  seconds: null | number;
  /** Null for a turn from before the server recorded what answered. */
  served: { cloud: boolean; firstChoice?: { provider: string; reason: string; why?: string }; model: string; via: string } | null;
  /** The role asked for, which is not where it ran. */
  tier: null | string;
  tokens: { input: number; output: number; unreported: number } | null;
  tools: number;
}

const ROLES: Record<string, string> = { deep: "hard questions", fast: "quick steps", standard: "most work", vision: "pictures" };

/** The kind of model a turn asked for, in the words Settings, Models uses. */
export const roleWords = (tier: string): string => ROLES[tier] ?? tier;

const usedCloud = (f: ReplyFacts): boolean => f.served?.cloud === true || f.served?.via === "cloud" || f.helpers.includes(true);

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** 12345 as "12,345", the same on every device whatever its region. */
const grouped = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

/** "12s", "1m 05s", "1h 02m": the running clock on a live turn, and how long a finished one took. */
export const elapsedWords = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number): string => String(n).padStart(2, "0");
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
};

/**
 * The one line under a reply. It used to put the role asked for ("cloud") beside where it ran ("Local"), which read
 * as a contradiction, so it now says only where it ran, and the role is in the details. Cloud use is never dropped:
 * an answer finished here after a cloud call, or after a helper's, still says so.
 */
export const replyLine = (f: ReplyFacts): string => {
  const did = f.answered ? "Answered" : "Ran";
  const where = !f.served
    ? `Where it ran was not recorded${usedCloud(f) ? ", cloud used" : ""}`
    : f.served.via === "cloud"
      ? `${did} in the cloud`
      : `${did} locally${usedCloud(f) ? ", cloud used" : ""}`;
  return [where, turnDetour(f.served), f.citations > 0 ? count(f.citations, "source") : ""].filter(Boolean).join(" · ");
};

/** What opens under the line. A fact that was not recorded is left out or said to be missing, never guessed. */
export const replyDetails = (f: ReplyFacts): { label: string; value: string }[] => {
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, value: string): void => void rows.push({ label, value });
  if (f.citations > 0) add("Sources", `${count(f.citations, "passage")}, shown with the reply`);
  if (f.context.length > 0) add("Also in front of it", f.context.join("; "));
  if (f.tier) add("Asked for", `a model for ${roleWords(f.tier)}`);
  if (f.served) add("Last model to run", `${f.served.model}, ${f.served.via === "cloud" ? "in the cloud" : "on your own hardware"}`);
  const first = f.served?.firstChoice;
  if (first) add("First choice", `${first.provider}: ${turnDetour(f.served)}${first.why ? ` (${first.why})` : ""}`);
  const unknown = f.helpers.filter((h) => h === null).length;
  add(
    "Cloud model",
    usedCloud(f)
      ? "Used for at least one step"
      : !f.served
        ? "Not recorded for this turn"
        : unknown > 0
          ? `Not used by this turn, and not recorded for ${count(unknown, "helper")}`
          : "Not used",
  );
  if (f.seconds !== null) add("Time", elapsedWords(f.seconds));
  if (f.tokens) {
    const floor = f.tokens.unreported > 0 ? "at least " : "";
    add("Tokens", `${floor}${grouped(f.tokens.input)} in, ${grouped(f.tokens.output)} out`);
  }
  if (f.tools > 0) add("Tools", `${count(f.tools, "call")}. This line is about the model: a tool, such as web search, can send something out by itself`);
  return rows;
};

/** A helper's row: where it ran, or "" when that was not recorded. */
export const servedWhere = (served: { cloud: boolean; via: string } | null | undefined): string =>
  !served ? "" : served.via === "cloud" ? "ran in the cloud" : served.cloud ? "ran locally, cloud used" : "ran locally";

/** A finished turn's facts, from the thread the server sent. */
export const replyFacts = (t: Turn): ReplyFacts => {
  const took = t.finished ? (Date.parse(t.finished) - Date.parse(t.started)) / 1000 : NaN;
  return {
    answered: t.status !== "failed" && Boolean(t.summary),
    citations: t.sources?.claims.length ?? 0,
    context: t.contextUsed ?? [],
    helpers: t.children.map((c) => (c.served ? c.served.cloud || c.served.via === "cloud" : null)),
    seconds: Number.isFinite(took) && took >= 0 ? took : null,
    served: t.served ?? null,
    tier: t.tier,
    // No tokens at all means nothing was reported, which is not the same as none spent.
    tokens: t.usage && t.usage.promptTokens + t.usage.completionTokens > 0
      ? { input: t.usage.promptTokens, output: t.usage.completionTokens, unreported: t.usage.unreported }
      : null,
    tools: t.actions.length,
  };
};
