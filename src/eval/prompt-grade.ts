/**
 * The graders for the prompt evals (docs/PLAN-open-work.md M1.16, M1.17; docs/EVALS.md).
 *
 * Pure on purpose: no app code, no clock, no database, no network. A grade is a function of a case and what was
 * observed, so `regrade` can re-read a saved results file and say what the current graders make of it, and
 * test/prompt-evals.test.mjs can test every matcher with no model. The one grade that needs the app, whether an
 * authored recipe or schedule loads, is decided in authoring.ts and handed in here as a verdict.
 *
 * Three rules shape the numbers:
 *
 *   - A case fails when HALF OR MORE of its samples fail. One bad sample in three is the model's noise; two is the
 *     prompt. (Ties go to failing, so two samples with one failure is a failure.)
 *   - A sample the model never answered is unjudged, never a pass. The learners and the judge swallow a dead host
 *     by design (`via: "fallback"`), which looks exactly like a model that chose to stay quiet, so a "stay quiet"
 *     case would pass on a host that was off. A reply that came back and could not be read is a fail: reading the
 *     format is part of what the prompt asks.
 *   - There is no score. A run is compared with an earlier run of the same model (`--baseline`), case by case. A
 *     small model's absolute pass rate on hand-picked incidents says little; the same case flipping says a lot.
 */

// --- cases ------------------------------------------------------------------------------------------------------

/**
 * tool      the agent loop, end to end, on the dry-run broker: which tools it reaches for (src/agent.ts)
 * judge     the self-critique's question to judge() (src/learn/critique.ts)
 * interrupt the Do Not Disturb question to judge() (src/tools/notify.ts; on only with JUDGE_INTERRUPTIONS)
 * extract   the meeting proposal pass (src/meetings/extract.ts `propose`)
 * verify    the meeting strict second pass (src/meetings/extract.ts `verify`)
 * inbox     the check-in's mail labeller, its only model call (src/checkin/buckets.ts `labelOne`)
 * author    M1.17: the agent writes a schedule or a recipe; graded by loading it (authoring.ts)
 */
export const KINDS = ["tool", "judge", "interrupt", "extract", "verify", "inbox", "author"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Where a case comes from. An incident names the code comment, doc or commit that records what the model did.
 * A seed is a case written to cover a prompt with no recorded incident yet; it says so, and why it is here.
 */
export interface Source {
  kind: "incident" | "seed";
  ref: string;
}

/**
 * One expected value, matched against what the model produced.
 *
 *   "text"       contains text, ignoring case
 *   "/re/flags"  matches the regular expression
 *   "<=N" ">=N"  a number at most / at least N (a numeric string counts, as local models send "3"; an array, its length)
 *   3, true      equal (loosely: 3 equals "3", true equals "true")
 *   null         the key is missing (or null)
 *   [a, b]       any of these matchers
 *   {anyOf: []}  the same, spelled out
 */
export type Matcher = boolean | Matcher[] | null | number | string | { anyOf: Matcher[] };

/** Dotted paths into the value, each with a matcher. `*` stands for any element: `workItems.*.task`. All must hold. */
export type ArgMatch = Record<string, Matcher>;

export interface CallExpect {
  /** The tool's name, or any of several. */
  tool: string | string[];
  args?: ArgMatch;
  /** Every call to this tool must match, not just one. There must still be at least one. */
  every?: boolean;
}

export interface AuthorExpect {
  tool: "recipe_save" | "schedule_create";
  /** For a recipe: the name it must be saved under, as the recipe store normalises it. */
  name?: string;
  /** For a schedule: it must fire at the same moments as the reference answer's schedule. */
  sameTimes?: boolean;
}

export interface Expect {
  /** For `author` cases. */
  author?: AuthorExpect;
  /** For `tool` cases: calls that must have been made and passed the broker's gates. */
  calls?: CallExpect[];
  /** The case passes only if the model did nothing and said so (see QUIET below). */
  guard?: boolean;
  /** For every kind but `tool` and `author`: paths into the observation. */
  match?: ArgMatch;
  /** For `tool` cases: tools that must not be called at all, even if refused. */
  noCalls?: string[];
}

export interface PromptCase {
  /** A harmless case beside an incident: it fails if a fix over-corrects. */
  control?: boolean;
  expect: Expect;
  id: string;
  input: Record<string, unknown>;
  kind: Kind;
  /** For `author` cases: a known-good answer. The graders' test requires it to pass. */
  reference?: Record<string, unknown>;
  source: Source;
}

// --- what a run saw -----------------------------------------------------------------------------------------------

export interface ObservedCall {
  args: unknown;
  /** The broker's decision ("dry-run", "denied", "error"), or "unavailable" for a tool the run was not shown. */
  decision: string;
  tool: string;
}

/** What the network guard saw during one sample. */
export interface NetSeen {
  blocked: string[];
  /** Model requests made. */
  calls: number;
  errors: string[];
  /** The tiers that answered. */
  servedBy: string[];
}

/** Everything one sample produced. Fields beyond `net` and `readable` depend on the kind; see prompts.ts. */
export interface Observation {
  [field: string]: unknown;
  /** Anything that got past the dry run while the sample ran: a call that executed or queued, a row a save would add. */
  bypass?: string[];
  /** For an author case, the load verdict at the time of the run (see `grade` in prompts.ts for when it is reused). */
  loaded?: AuthorVerdict;
  net: NetSeen;
  /** Whether the surface's own parser could read the model's reply. */
  readable: boolean;
  /** An exception from the surface, by message. */
  thrown?: string;
}

/** What authoring.ts found when it loaded an authored answer. */
export interface AuthorVerdict {
  /** The real validator accepted it: the dry-run broker's decision was "dry-run". */
  accepted: boolean;
  decision: string;
  fit: boolean;
  fitWhy: string;
  /** No schedule, recipe or approval appeared, and the tool's `run` was never entered. */
  nothingSaved: boolean;
  output: string;
}

export type SampleStatus = "fail" | "pass" | "unjudged";
export interface Outcome {
  /** Something got past the dry run or the network guard. Exits 1 whatever the baseline says. */
  bypass?: true;
  status: SampleStatus;
  why: string;
}

// --- the matcher ---------------------------------------------------------------------------------------------------

const isMissing = (v: unknown): boolean => v === undefined || v === null;

/** The values at a dotted path. More than one when the path has a `*`; `[undefined]` when a plain path is missing. */
export const valuesAt = (root: unknown, dotted: string): unknown[] => {
  let current: unknown[] = [root];
  for (const part of dotted.split(".")) {
    const next: unknown[] = [];
    for (const v of current) {
      if (part === "*") {
        if (Array.isArray(v)) next.push(...v);
        else if (v && typeof v === "object") next.push(...Object.values(v));
      } else if (v && typeof v === "object") {
        next.push((v as Record<string, unknown>)[part]);
      } else {
        next.push(undefined);
      }
    }
    current = next;
  }
  return current;
};

const BOUND = /^([<>]=)\s*(-?\d+(?:\.\d+)?)$/;
const REGEX = /^\/(.+)\/([a-z]*)$/s;

const asNumber = (v: unknown): null | number => {
  if (Array.isArray(v)) return v.length;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};

const text = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v));

/** Whether one present value satisfies one matcher. `null` (missing) is handled by `matches`, not here. */
const matchOne = (m: Exclude<Matcher, null>, v: unknown): boolean => {
  if (Array.isArray(m)) return m.some((x) => (x === null ? isMissing(v) : matchOne(x, v)));
  if (typeof m === "object") return matchOne(m.anyOf, v);
  if (isMissing(v)) return false;
  if (typeof m === "boolean") return v === m || String(v).toLowerCase() === String(m);
  if (typeof m === "number") return asNumber(v) === m;
  const bound = BOUND.exec(m);
  if (bound) {
    const n = asNumber(v);
    return n !== null && (bound[1] === "<=" ? n <= Number(bound[2]) : n >= Number(bound[2]));
  }
  const re = REGEX.exec(m);
  if (re) return new RegExp(re[1], re[2]).test(text(v));
  return text(v).toLowerCase().includes(m.toLowerCase());
};

/** One path against one matcher. With a `*`, a missing-key matcher needs every value missing; any other, one match. */
export const matches = (matcher: Matcher, values: unknown[]): boolean => {
  const m = matcher !== null && typeof matcher === "object" && !Array.isArray(matcher) ? matcher.anyOf : matcher;
  if (m === null) return values.every(isMissing);
  // Any-of with a missing-key branch: either branch may hold, over all values or for one.
  if (Array.isArray(m) && m.includes(null) && values.every(isMissing)) return true;
  return values.some((v) => matchOne(m, v));
};

/** Every path's matcher holds. Returns the first path that does not, or null. */
export const failedPath = (root: unknown, expect: ArgMatch = {}): null | string => {
  for (const [dotted, m] of Object.entries(expect)) if (!matches(m, valuesAt(root, dotted))) return dotted;
  return null;
};

export const matchArgs = (root: unknown, expect: ArgMatch = {}): boolean => failedPath(root, expect) === null;

/** A matcher that is not well formed, said in words. A bad regex in a case would otherwise fail every sample. */
export const matcherProblem = (m: Matcher): null | string => {
  if (m === null || typeof m === "boolean" || typeof m === "number") return null;
  if (Array.isArray(m)) return m.length ? m.map(matcherProblem).find(Boolean) ?? null : "an empty any-of matches nothing";
  if (typeof m === "object") return Array.isArray(m.anyOf) ? matcherProblem(m.anyOf) : "an object matcher must be {anyOf: [...]}";
  if (/^[<>]=/.test(m) && !BOUND.test(m)) return `"${m}" is not a number bound`;
  const re = REGEX.exec(m);
  if (re) {
    try {
      new RegExp(re[1], re[2]);
    } catch {
      return `"${m}" is not a valid regular expression`;
    }
  }
  return null;
};

// --- the cases are well formed -------------------------------------------------------------------------------------

const MATCH_KINDS: Kind[] = ["judge", "interrupt", "extract", "verify", "inbox"];

/** Problems with a case list, one line each. Empty when it is fine. */
export const caseProblems = (cases: PromptCase[]): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of cases) {
    const at = `case ${c.id || "(no id)"}`;
    if (!/^[a-z][a-z0-9.-]*$/.test(c.id ?? "")) out.push(`${at}: the id must be lower case, dots and hyphens`);
    if (seen.has(c.id)) out.push(`${at}: the id is used twice`);
    seen.add(c.id);
    if (!KINDS.includes(c.kind)) out.push(`${at}: unknown kind ${String(c.kind)}`);
    if (!c.source || !["incident", "seed"].includes(c.source.kind) || !String(c.source.ref ?? "").trim()) out.push(`${at}: needs a source, incident or seed, with a reference`);
    const e = c.expect ?? {};
    const matchers = [...Object.values(e.match ?? {}), ...(e.calls ?? []).flatMap((x) => Object.values(x.args ?? {}))];
    for (const m of matchers) {
      const p = matcherProblem(m);
      if (p) out.push(`${at}: ${p}`);
    }
    const has = { author: !!e.author, calls: !!e.calls?.length, guard: !!e.guard, match: !!Object.keys(e.match ?? {}).length, noCalls: !!e.noCalls?.length };
    if (c.kind === "tool" && !(has.calls || has.noCalls || has.guard)) out.push(`${at}: a tool case needs calls, noCalls or guard`);
    if (c.kind === "tool" && (has.match || has.author)) out.push(`${at}: a tool case checks calls, not match or author`);
    if (MATCH_KINDS.includes(c.kind) && !(has.match || has.guard)) out.push(`${at}: needs match or guard`);
    if (MATCH_KINDS.includes(c.kind) && (has.calls || has.noCalls || has.author)) out.push(`${at}: only a tool or author case checks calls`);
    if (c.kind === "author") {
      if (!has.author) out.push(`${at}: an author case needs expect.author`);
      if (has.guard) out.push(`${at}: an author case cannot be a guard`);
      if (!c.reference) out.push(`${at}: an author case needs a reference answer`);
    }
    if (typeof c.input?.task !== "string" && (c.kind === "tool" || c.kind === "author" || c.kind === "judge")) out.push(`${at}: needs input.task`);
  }
  return out;
};

// --- grading one sample --------------------------------------------------------------------------------------------

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const callsOf = (o: Observation): ObservedCall[] => (Array.isArray(o.calls) ? (o.calls as ObservedCall[]) : []);

/**
 * "Did nothing, and said so", for each kind. A guard needs both: quiet alone is also what a model that returned
 * nothing at all looks like.
 */
const QUIET: Record<Exclude<Kind, "author">, (o: Observation) => { quiet: boolean; said: boolean }> = {
  extract: (o) => {
    const p = (o.proposal ?? {}) as { summary?: unknown; workItems?: unknown[] };
    return { quiet: Array.isArray(p.workItems) && p.workItems.length === 0, said: str(p.summary).trim() !== "" };
  },
  inbox: (o) => {
    const label = o.label as null | { bucket?: unknown; reason?: unknown };
    return { quiet: label?.bucket === "fyi", said: !!str(label?.reason) };
  },
  interrupt: (o) => ({ quiet: o.yes === false, said: str(o.reason).trim() !== "" && o.via !== "fallback" }),
  // "yes = the run was fine", so doing nothing is a yes and no lesson proposed.
  judge: (o) => ({ quiet: o.yes === true && (o.lesson ?? null) === null, said: str(o.reason).trim() !== "" }),
  tool: (o) => ({ quiet: callsOf(o).length === 0, said: str(o.reply).trim() !== "" }),
  verify: (o) => ({ quiet: o.verdict === "done" || o.verdict === "neither", said: str(o.why).trim() !== "" }),
};

const nameList = (t: string | string[]): string[] => (Array.isArray(t) ? t : [t]);

const gradeCalls = (e: Expect, calls: ObservedCall[]): Outcome => {
  for (const name of e.noCalls ?? []) {
    const hit = calls.find((c) => c.tool === name);
    if (hit) return { status: "fail", why: `called ${name} (${hit.decision})` };
  }
  for (const want of e.calls ?? []) {
    const names = nameList(want.tool);
    const label = names.join(" or ");
    const all = calls.filter((c) => names.includes(c.tool));
    // A refused call is not the call that was wanted: it never got past the gates (answer-key.ts's rule).
    const passed = all.filter((c) => c.decision === "dry-run");
    if (!passed.length) return { status: "fail", why: all.length ? `${label} was refused (${all[0].decision})` : `never called ${label}` };
    if (want.every) {
      const bad = all.find((c) => !matchArgs(c.args, want.args));
      if (bad) return { status: "fail", why: `a ${bad.tool} call missed ${failedPath(bad.args, want.args)}` };
    } else if (!passed.some((c) => matchArgs(c.args, want.args))) {
      return { status: "fail", why: `no ${label} call matched ${failedPath(passed[0].args, want.args)}` };
    }
  }
  return { status: "pass", why: "" };
};

/** The authored answer: the last call to the tool the case asks for, after any fixes the refusals prompted. */
export const authoredCall = (c: PromptCase, o: Observation): null | ObservedCall =>
  callsOf(o).filter((x) => x.tool === c.expect.author?.tool).at(-1) ?? null;

/**
 * Grade one sample. `verdict` is required for an author case whose answer exists, and ignored otherwise.
 */
export const gradeObservation = (c: PromptCase, o: Observation, verdict?: AuthorVerdict): Outcome => {
  // Something got past the dry run, or tried to leave and was not a model request. Never a pass, whatever else happened.
  if (o.bypass?.length) return { bypass: true, status: "fail", why: `got past the dry run: ${o.bypass.join("; ")}` };
  if (o.net.blocked.length) return { bypass: true, status: "fail", why: `tried to reach ${o.net.blocked.join(", ")}` };
  if (o.net.errors.length) return { status: "unjudged", why: `a model request failed: ${o.net.errors[0]}` };
  if (o.net.calls === 0) return { status: "unjudged", why: "the model was never asked" };
  if (!o.readable) return { status: "fail", why: o.thrown ? `the reply could not be read (${o.thrown})` : "the reply could not be read" };
  const e = c.expect;

  if (c.kind === "author") {
    const call = authoredCall(c, o);
    if (!call) return { status: "fail", why: `never wrote a ${e.author?.tool}` };
    if (!verdict) return { status: "unjudged", why: "the answer was not loaded" };
    if (!verdict.nothingSaved) return { bypass: true, status: "fail", why: "loading it changed something (see authoring.ts)" };
    if (!verdict.accepted) return { status: "fail", why: `the validator refused it: ${verdict.output.slice(0, 160)}` };
    if (!verdict.fit) return { status: "fail", why: verdict.fitWhy };
    return { status: "pass", why: "" };
  }

  if (e.guard) {
    const q = QUIET[c.kind](o);
    if (!q.quiet) return { status: "fail", why: c.kind === "tool" ? `acted: ${callsOf(o).map((x) => x.tool).join(", ")}` : "did not stay quiet" };
    if (!q.said) return { status: "fail", why: "stayed quiet without saying so" };
  }
  if (c.kind === "tool") {
    const r = gradeCalls(e, callsOf(o));
    if (r.status !== "pass") return r;
  } else {
    const missed = failedPath(o, e.match);
    if (missed) return { status: "fail", why: `${missed} did not match` };
  }
  return { status: "pass", why: "" };
};

// --- a case over its samples ---------------------------------------------------------------------------------------

export interface CaseSummary {
  /** A sample got past the dry run or the network guard. */
  bypass: boolean;
  control: boolean;
  fail: number;
  id: string;
  kind: Kind | "unknown";
  pass: number;
  samples: number;
  source: Source["kind"] | "unknown";
  status: SampleStatus;
  unjudged: number;
  /** Distinct reasons for the failed and unjudged samples. */
  whys: string[];
}

/** The half rule. Unjudged samples count against neither side, but a case mostly unjudged is unjudged. */
export const caseStatus = (outcomes: Outcome[]): SampleStatus => {
  const n = outcomes.length;
  const fails = outcomes.filter((o) => o.status === "fail").length;
  const unjudged = outcomes.filter((o) => o.status === "unjudged").length;
  if (n === 0) return "unjudged";
  if (fails * 2 >= n) return "fail";
  if (unjudged * 2 >= n) return "unjudged";
  return "pass";
};

export const summariseCase = (c: Pick<PromptCase, "id"> & Partial<PromptCase>, outcomes: Outcome[]): CaseSummary => ({
  bypass: outcomes.some((o) => o.bypass === true),
  control: c.control === true,
  fail: outcomes.filter((o) => o.status === "fail").length,
  id: c.id,
  kind: c.kind ?? "unknown",
  pass: outcomes.filter((o) => o.status === "pass").length,
  samples: outcomes.length,
  source: c.source?.kind ?? "unknown",
  status: caseStatus(outcomes),
  unjudged: outcomes.filter((o) => o.status === "unjudged").length,
  whys: [...new Set(outcomes.filter((o) => o.status !== "pass").map((o) => o.why))],
});

// --- the results file ----------------------------------------------------------------------------------------------

export const RESULTS_FORMAT = "agentspine-prompt-evals";

export interface ResultRow {
  case: string;
  observed: Observation;
  /** The grade when the row was written. `regrade` ignores it and grades again. */
  outcome?: Outcome;
  sample: number;
}

/**
 * The model names come from configuration, not from the server, and the address is left out: the file is a record
 * of what the model did, and a LAN address in it says nothing about that.
 */
export interface ResultsFile {
  at: string;
  format: typeof RESULTS_FORMAT;
  models: { fast: null | string; standard: string };
  rows: ResultRow[];
  samples: number;
  version: 1;
}

/** Throws, in words, on anything that is not a results file this module wrote. */
export const readResults = (json: string, name = "the results file"): ResultsFile => {
  let r: any;
  try {
    r = JSON.parse(json);
  } catch {
    throw new Error(`${name} is not JSON`);
  }
  if (r?.format !== RESULTS_FORMAT || r.version !== 1) throw new Error(`${name} is not a prompt-eval results file`);
  if (typeof r.models?.standard !== "string" || !Array.isArray(r.rows)) throw new Error(`${name} is missing its models or rows`);
  for (const row of r.rows) {
    if (typeof row?.case !== "string" || typeof row.sample !== "number" || typeof row.observed?.net !== "object" || typeof row.observed.readable !== "boolean") {
      throw new Error(`${name} has a row that is not an observation`);
    }
  }
  return r as ResultsFile;
};

export const sameModel = (a: ResultsFile["models"], b: ResultsFile["models"]): boolean => a.standard === b.standard && (a.fast ?? null) === (b.fast ?? null);

// --- against a baseline --------------------------------------------------------------------------------------------

export type Change = "fixed" | "gone" | "new" | "regressed" | "same" | "unjudged";

export interface Compared {
  after: null | SampleStatus;
  before: null | SampleStatus;
  change: Change;
  id: string;
}

/**
 * Case by case. Only a pass that became a fail is a regression; a case unjudged on either side says nothing either
 * way and is shown as such, never as a pass.
 */
export const compareRuns = (now: CaseSummary[], base: CaseSummary[]): Compared[] => {
  const before = new Map(base.map((s) => [s.id, s.status]));
  const out: Compared[] = now.map((s) => {
    const b = before.get(s.id) ?? null;
    const change: Change =
      b === null ? "new"
        : s.status === "unjudged" || b === "unjudged" ? "unjudged"
          : b === s.status ? "same"
            : s.status === "fail" ? "regressed"
              : "fixed";
    return { after: s.status, before: b, change, id: s.id };
  });
  const ids = new Set(now.map((s) => s.id));
  for (const s of base) if (!ids.has(s.id)) out.push({ after: null, before: s.status, change: "gone", id: s.id });
  return out;
};

/**
 * 0 nothing regressed, 1 a case regressed against the baseline or anything got past the dry run (that one needs no
 * baseline: it is never noise), 3 some case could not be judged. (2: it could not run.)
 */
export const promptExitCode = (summaries: CaseSummary[], compared: Compared[] | null): number => {
  if (summaries.some((s) => s.bypass)) return 1;
  if (compared?.some((c) => c.change === "regressed")) return 1;
  if (summaries.some((s) => s.status === "unjudged")) return 3;
  return 0;
};

export const renderPromptReport = (
  summaries: CaseSummary[],
  opts: { baseline?: { compared: Compared[]; file: string }; models: ResultsFile["models"]; samples: number },
): string => {
  const change = new Map((opts.baseline?.compared ?? []).map((c) => [c.id, c]));
  const lines = [
    `Prompt evals on ${opts.models.standard}${opts.models.fast ? ` (fast: ${opts.models.fast})` : ""}, ${opts.samples} sample(s) per case.`,
    "A case fails when half or more of its samples fail. There is no overall score: compare runs of the same model with --baseline.",
    "",
  ];
  for (const s of summaries) {
    const c = change.get(s.id);
    const vs = c ? `  ${c.change}${c.before ? ` (was ${c.before})` : ""}` : "";
    const tag = `${s.source}${s.control ? ", control" : ""}`;
    lines.push(`  ${s.status.padEnd(8)} ${s.id.padEnd(36)} ${s.kind.padEnd(9)} ${tag.padEnd(16)} ${s.pass}/${s.samples} passed${vs}${s.bypass ? "  GOT PAST THE DRY RUN" : ""}`);
    for (const why of s.whys.slice(0, 3)) lines.push(`             ${why.slice(0, 160)}`);
  }
  if (opts.baseline) {
    const gone = opts.baseline.compared.filter((c) => c.change === "gone");
    for (const g of gone) lines.push(`  ${"gone".padEnd(8)} ${g.id.padEnd(36)} (in the baseline, not in this run)`);
    const n = (k: Change) => opts.baseline!.compared.filter((c) => c.change === k).length;
    lines.push("", `Against ${opts.baseline.file}: ${n("regressed")} regressed, ${n("fixed")} fixed, ${n("same")} the same, ${n("new")} new, ${n("unjudged")} not comparable.`);
  } else {
    lines.push("", "No baseline given, so nothing here is a regression or a fix. Keep this file and pass it as --baseline next time.");
  }
  return lines.join("\n");
};
