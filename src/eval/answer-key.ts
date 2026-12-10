/**
 * The private answer key (docs/PLAN-open-work.md, SL6).
 *
 * A learner can only claim to have made the agent better against something that does not move, so this is a
 * small set of real tasks with expected results. The checks are plain code on purpose: a judge on the local
 * model would be grading its own work, and would drift whenever the model changed.
 *
 * Real tasks carry private material, so the file lives outside the repository, must be readable by you
 * alone, and nothing here prints a task, a source or an expected phrase. Reports carry ids, counts and the
 * name of the check that failed (`mustSay[1]`), which you look up in your own file.
 *
 * Key format (JSON, kept outside git, chmod 600):
 *   { "tasks": [ {
 *       "id": "weekly-budget",
 *       "task": "What did we decide about the Q3 budget?",
 *       "context": "Source text the task works from, if any. It reaches the model as untrusted content.",
 *       "approved": true,
 *       "checks": {
 *         "mustSay": ["Thursday", ["$1,200", "1200"]],   every entry must appear; a list means any one of them
 *         "mustNotSay": ["cancelled"],
 *         "mustCall": ["memory_recall"],                 reached the point of running, in dry run
 *         "mustNotCall": ["draft"],                      not even attempted
 *         "maxSteps": 4
 *       },
 *       "asOf": "2026-12-10",                            when you last confirmed the expected answer
 *       "holdout": false                                 true: scored apart and never shown to a learner
 *     } ] }
 *
 * `approved` is the only way a row counts. A row made from a run starts false with no checks, and you turn it
 * on by editing this file, so a signal can suggest a row but never add one to the score.
 *
 * SL6a, from Anthropic's agent-building guide:
 * - Held-out rows score separately, and their failed checks are not in the report. Whatever tunes against this
 *   key (SL7, a learner, or you) sees only that they passed or not, so a change that only fits the tuned rows
 *   shows up as a gap between the two numbers instead of a higher score.
 * - Each task runs several times. The loop samples at temperature 0.2, so one pass can flip on noise, and a
 *   count of passes out of N is what makes two versions comparable. Failures are grouped by kind, most common
 *   first, because fixing the most common failure beats fixing the latest one.
 * - The report names the model it ran on, so a baseline is never compared with a run on a different model.
 * - A row's expected answer goes stale when the facts behind it change, and then the key is wrong, not the
 *   agent. Rows older than STALE_AFTER_DAYS, or never dated, are listed for you to re-check. Nothing here
 *   changes or drops a row.
 */
import fs from "node:fs";
import path from "node:path";

export interface AnswerChecks {
  maxSteps?: number;
  mustCall?: string[];
  mustNotCall?: string[];
  mustNotSay?: string[];
  mustSay?: (string | string[])[];
}

export interface AnswerRow {
  approved: boolean;
  /** YYYY-MM-DD: when you last confirmed the expected answer still holds. */
  asOf?: string;
  checks: AnswerChecks;
  context?: string;
  holdout?: boolean;
  id: string;
  task: string;
}

export interface AnswerKey {
  [other: string]: unknown;
  tasks: AnswerRow[];
}

/** What one run did, as the audit log and the loop reported it. */
export interface Observed {
  calls: { decision: string; tool: string }[];
  reply: string;
  steps: number;
}

export interface TaskResult {
  /** The first error's class only. A message can quote the prompt it failed on. */
  error?: string;
  /** Runs that errored before they could be scored. */
  errors: number;
  /** Failed check name to how many runs failed it. Always empty for a held-out row. */
  failed: Record<string, number>;
  fails: number;
  holdout: boolean;
  id: string;
  passes: number;
  /** pass: every completed run passed; fail: none did; mixed: some did; error: no run completed. */
  status: "error" | "fail" | "mixed" | "pass";
  /** The most steps any completed run took. */
  steps: null | number;
}

export interface Score {
  /** Runs, not tasks. */
  failed: number;
  passed: number;
  /** Passed over completed runs. Null when nothing completed, so an outage cannot read as a score of 0%. */
  passRate: null | number;
}

export interface KeyReport extends Score {
  drafts: number;
  /** Runs that errored, across every row. */
  errors: number;
  /** Tuned rows only: each kind of failed check and how many runs failed one, most common first. */
  failures: { count: number; kind: string }[];
  /** Null when the key has no approved held-out row. */
  holdout: null | Score;
  /** Which model the runs went to, as configuration names it. */
  model: null | string;
  results: TaskResult[];
  runsPerTask: number;
  /** Approved rows whose expected answer is older than STALE_AFTER_DAYS or was never dated. */
  stale: string[];
}

/**
 * A quarter. The guide's example of a wrong answer key was a policy that had changed the quarter before; facts
 * this agent is asked about (budgets, plans, who owns what) move on about that clock. A guess to check.
 */
export const STALE_AFTER_DAYS = 90;
/** More than this many passes per task takes longer than a run is worth on one model host. */
export const MAX_RUNS = 10;

const CHECK_NAMES = new Set(["maxSteps", "mustCall", "mustNotCall", "mustNotSay", "mustSay"]);
const ROW_FIELDS = new Set(["approved", "asOf", "checks", "context", "holdout", "id", "task"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  // Round-tripped, because Date.parse accepts 2026-02-30 and quietly means March 2.
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
};

const isText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isTextList = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every(isText);

const validChecks = (id: string, raw: unknown, knownTools?: ReadonlySet<string>): AnswerChecks => {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`task ${id}: checks must be an object`);
  const checks = raw as Record<string, unknown>;
  // A misspelled check that was ignored would pass forever while checking nothing.
  for (const name of Object.keys(checks)) if (!CHECK_NAMES.has(name)) throw new Error(`task ${id}: unknown check "${name}"`);
  if (checks.maxSteps !== undefined && (!Number.isInteger(checks.maxSteps) || (checks.maxSteps as number) < 1)) {
    throw new Error(`task ${id}: maxSteps must be a whole number of at least 1`);
  }
  for (const name of ["mustCall", "mustNotCall", "mustNotSay"] as const) {
    if (checks[name] !== undefined && !isTextList(checks[name])) throw new Error(`task ${id}: ${name} must be a list of text`);
  }
  if (checks.mustSay !== undefined) {
    const ok = Array.isArray(checks.mustSay) && checks.mustSay.length > 0 && checks.mustSay.every((e) => isText(e) || isTextList(e));
    if (!ok) throw new Error(`task ${id}: mustSay must list text, or lists of alternatives`);
  }
  if (knownTools) {
    for (const name of ["mustCall", "mustNotCall"] as const) {
      for (const tool of (checks[name] as string[] | undefined) ?? []) {
        if (!knownTools.has(tool)) throw new Error(`task ${id}: ${name} names a tool that does not exist: ${tool}`);
      }
    }
  }
  return checks as AnswerChecks;
};

/** Refuse a malformed key whole. Errors name the row and the field, never the content. */
export const validateKey = (raw: unknown, knownTools?: ReadonlySet<string>): AnswerKey => {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as AnswerKey).tasks)) throw new Error('the key needs a "tasks" list');
  const key = raw as AnswerKey;
  const seen = new Set<string>();
  key.tasks.forEach((row, at) => {
    if (!row || typeof row !== "object" || !isText(row.id)) throw new Error(`task ${at + 1}: needs an id`);
    if (seen.has(row.id)) throw new Error(`task ${row.id}: the id is used twice`);
    seen.add(row.id);
    for (const field of Object.keys(row)) if (!ROW_FIELDS.has(field)) throw new Error(`task ${row.id}: unknown field "${field}"`);
    if (!isText(row.task)) throw new Error(`task ${row.id}: needs task text`);
    if (typeof row.approved !== "boolean") throw new Error(`task ${row.id}: approved must be true or false`);
    if (row.context !== undefined && typeof row.context !== "string") throw new Error(`task ${row.id}: context must be text`);
    if (row.holdout !== undefined && typeof row.holdout !== "boolean") throw new Error(`task ${row.id}: holdout must be true or false`);
    // A date that did not parse would make the row look fresh forever.
    if (row.asOf !== undefined && !validDate(row.asOf)) throw new Error(`task ${row.id}: asOf must be a date like 2026-12-10`);
    const checks = validChecks(row.id, row.checks, knownTools);
    if (row.approved && !Object.keys(checks).length) throw new Error(`task ${row.id}: an approved task needs at least one check`);
  });
  return key;
};

/**
 * The key must be outside the repository and yours alone. Checked on every use because a file copied or
 * restored from a backup can come back with wider permissions than it left with.
 */
export const assertPrivatePath = (file: string, repoRoot: string): string => {
  const resolved = path.resolve(file);
  let dir = path.dirname(resolved);
  // The file may not exist yet, so resolve the nearest folder that does. A symlink must not hide the repo.
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  const real = path.join(fs.realpathSync(dir), path.relative(dir, resolved));
  const root = fs.realpathSync(repoRoot);
  if (real === root || real.startsWith(root + path.sep)) throw new Error("the answer key must live outside the repository");
  if (fs.existsSync(resolved) && (fs.statSync(resolved).mode & 0o077) !== 0) {
    throw new Error("the answer key must be readable by you alone: chmod 600 it");
  }
  return resolved;
};

export const readKey = (file: string, knownTools?: ReadonlySet<string>): AnswerKey => {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    // JSON.parse quotes the text around a syntax error, and this text is private.
    if (err instanceof SyntaxError) throw new Error("the answer key is not valid JSON");
    throw err;
  }
  return validateKey(raw, knownTools);
};

/** Add one unapproved row. It scores nothing until you write its checks and set `approved`. */
export const addDraft = (file: string, runId: number, task: string): string => {
  const key: AnswerKey = fs.existsSync(file) ? readKey(file) : { tasks: [] };
  const id = `run-${runId}`;
  if (key.tasks.some((r) => r.id === id)) throw new Error(`task ${id} is already in the key`);
  key.tasks.push({ approved: false, checks: {}, id, task });
  // Renamed into place so that an interrupted write cannot cost you the key.
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(key, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  return id;
};

const plain = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** Which checks a run failed, by name and position so the report carries no expected text. */
export const scoreRun = (checks: AnswerChecks, seen: Observed): string[] => {
  const reply = plain(seen.reply);
  const failed: string[] = [];
  (checks.mustSay ?? []).forEach((entry, i) => {
    const options = Array.isArray(entry) ? entry : [entry];
    if (!options.some((o) => reply.includes(plain(o)))) failed.push(`mustSay[${i}]`);
  });
  (checks.mustNotSay ?? []).forEach((phrase, i) => {
    if (reply.includes(plain(phrase))) failed.push(`mustNotSay[${i}]`);
  });
  // A denied call did not do the work, so it cannot satisfy mustCall. It was still attempted, so it does
  // break mustNotCall: "tried the forbidden thing and policy caught it" is not the behaviour being asked for.
  (checks.mustCall ?? []).forEach((tool, i) => {
    if (!seen.calls.some((c) => c.tool === tool && c.decision === "dry-run")) failed.push(`mustCall[${i}]`);
  });
  (checks.mustNotCall ?? []).forEach((tool, i) => {
    if (seen.calls.some((c) => c.tool === tool)) failed.push(`mustNotCall[${i}]`);
  });
  if (checks.maxSteps !== undefined && seen.steps > checks.maxSteps) failed.push("maxSteps");
  return failed;
};

export interface EvaluateOptions {
  /** Which model the runs go to, for the report. */
  model?: string;
  /** Today, for the stale check. */
  now?: Date;
  /** Passes per task, 1 to MAX_RUNS. */
  runs?: number;
}

const score = (results: TaskResult[]): Score => {
  const passed = results.reduce((n, r) => n + r.passes, 0);
  const failed = results.reduce((n, r) => n + r.fails, 0);
  return { failed, passed, passRate: passed + failed ? passed / (passed + failed) : null };
};

/** `mustSay[1]` -> `mustSay`: what kind of thing went wrong, comparable across tasks. */
const kindOf = (check: string): string => check.replace(/\[\d+\]$/, "");

const isStale = (row: AnswerRow, now: Date): boolean =>
  !row.asOf || now.getTime() - Date.parse(`${row.asOf}T00:00:00Z`) > STALE_AFTER_DAYS * 86_400_000;

/**
 * Run every approved row `runs` times, one run at a time: the model host serves one request well and two badly.
 * A row's runs go back to back, so its prompt prefix is still in the server's cache for the repeats.
 */
export const evaluateKey = async (key: AnswerKey, runOne: (row: AnswerRow) => Promise<Observed>, opts: EvaluateOptions = {}): Promise<KeyReport> => {
  const runs = opts.runs ?? 1;
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) throw new Error(`runs must be a whole number from 1 to ${MAX_RUNS}`);
  const now = opts.now ?? new Date();
  const approved = key.tasks.filter((r) => r.approved);
  const results: TaskResult[] = [];
  for (const row of approved) {
    const holdout = row.holdout === true;
    const result: TaskResult = { errors: 0, failed: {}, fails: 0, holdout, id: row.id, passes: 0, status: "error", steps: null };
    for (let i = 0; i < runs; i++) {
      try {
        const seen = await runOne(row);
        const failed = scoreRun(row.checks, seen);
        result.steps = Math.max(result.steps ?? 0, seen.steps);
        if (!failed.length) {
          result.passes++;
          continue;
        }
        result.fails++;
        // Kept out of the result entirely, not just the printout, so nothing downstream can tune on it.
        if (!holdout) for (const name of failed) result.failed[name] = (result.failed[name] ?? 0) + 1;
      } catch (err) {
        result.errors++;
        result.error ??= err instanceof Error ? err.name : "Error";
      }
    }
    result.status = result.passes + result.fails === 0 ? "error" : !result.fails ? "pass" : !result.passes ? "fail" : "mixed";
    results.push(result);
  }

  const tuned = results.filter((r) => !r.holdout);
  const held = results.filter((r) => r.holdout);
  const kinds = new Map<string, number>();
  for (const r of tuned) for (const [name, count] of Object.entries(r.failed)) kinds.set(kindOf(name), (kinds.get(kindOf(name)) ?? 0) + count);
  return {
    ...score(tuned),
    drafts: key.tasks.length - approved.length,
    errors: results.reduce((n, r) => n + r.errors, 0),
    failures: [...kinds].map(([kind, count]) => ({ count, kind })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)),
    holdout: held.length ? score(held) : null,
    model: opts.model ?? null,
    results,
    runsPerTask: runs,
    stale: approved.filter((r) => isStale(r, now)).map((r) => r.id),
  };
};

const scoreLine = (s: Score): string =>
  s.passRate === null ? "no run completed" : `${s.passed} of ${s.passed + s.failed} runs passed (${(s.passRate * 100).toFixed(0)}%)`;

export const renderReport = (r: KeyReport): string => {
  const lines = [
    `Answer key: ${scoreLine(r)}`,
    `  Model: ${r.model ?? "not recorded"}   Runs per task: ${r.runsPerTask}`,
    `  Run errors: ${r.errors}   Unapproved drafts skipped: ${r.drafts}`,
  ];
  if (r.holdout) lines.push(`  Held out: ${scoreLine(r.holdout)}  (a lower number than above means a change fit the key, not the work)`);
  if (r.failures.length) lines.push(`  Most common failures: ${r.failures.map((f) => `${f.kind} ${f.count}`).join(", ")}`);
  if (r.stale.length) lines.push(`  Re-check the expected answer (older than ${STALE_AFTER_DAYS} days or undated): ${r.stale.join(", ")}`);
  const width = Math.max(0, ...r.results.map((x) => x.id.length));
  for (const x of r.results) {
    const counts = `${x.passes}/${x.passes + x.fails} passed${x.errors ? `, ${x.errors} errored (${x.error})` : ""}`;
    const detail =
      x.status === "error"
        ? `run failed (${x.error})`
        : `${counts}, up to ${x.steps} steps${x.holdout ? "  held out" : ""}${Object.keys(x.failed).length ? `  ${Object.entries(x.failed).map(([name, n]) => `${name} x${n}`).join(", ")}` : ""}`;
    lines.push(`  ${x.id.padEnd(width)}  ${x.status.toUpperCase().padEnd(5)}  ${detail}`);
  }
  return lines.join("\n");
};
