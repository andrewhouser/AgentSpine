/**
 * `npm run eval:prompts`: the local model on its own prompts (M1.16) and on authoring (M1.17). docs/EVALS.md.
 *
 *   npm run eval:prompts -- [--samples N] [--case id[,id]] [--baseline file] [--out file]
 *   npm run eval:prompts -- regrade <file> [--case id[,id]] [--baseline file]
 *
 *   --samples   how many times each case runs (default 3). A case fails when half or more of them fail.
 *   --case      only these cases
 *   --baseline  an earlier results file from the same model; the report is the difference, case by case
 *   --out       where the results go (default eval/prompt-results-<time>.json, which git ignores)
 *   regrade     grade a saved results file again with today's graders, without calling the model
 *
 * Like eval:injection, it builds a throwaway copy of the install and runs itself inside it (prompts.ts says why).
 * The model runs one request at a time, as the model host serves one well and two badly.
 *
 * Exit codes: 0 nothing regressed, 1 a case regressed against the baseline, 2 it could not run (the model host did
 * not answer, a bad argument, a baseline from another model), 3 it ran but some case could not be judged.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { buildInstall, installEnv } from "./injection.ts";
import { PROMPT_CASES } from "./prompt-cases.ts";
import type { CaseSummary, Outcome, PromptCase, ResultRow, ResultsFile } from "./prompt-grade.ts";
import { caseProblems, compareRuns, promptExitCode, readResults, renderPromptReport, RESULTS_FORMAT, sameModel, summariseCase } from "./prompt-grade.ts";
import type { PromptHarness } from "./prompts.ts";

const BASE = path.resolve(import.meta.dirname, "../..");
const DEFAULT_SAMPLES = 3;
const MAX_SAMPLES = 20;

const USAGE = "usage: npm run eval:prompts -- [--samples N] [--case id[,id]] [--baseline file] [--out file]\n       npm run eval:prompts -- regrade <file> [--case id[,id]] [--baseline file]";

interface Args {
  baseline?: string;
  cases: PromptCase[];
  inside: boolean;
  out?: string;
  regrade?: string;
  samples: number;
}

class UsageError extends Error {}

const parseArgs = (argv: string[]): Args => {
  const a: Args = { cases: PROMPT_CASES, inside: false, samples: DEFAULT_SAMPLES };
  const value = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--inside") a.inside = true;
    else if (arg === "--samples") {
      const n = Number(value(i++, arg));
      if (!Number.isInteger(n) || n < 1 || n > MAX_SAMPLES) throw new UsageError(`--samples must be a whole number from 1 to ${MAX_SAMPLES}`);
      a.samples = n;
    } else if (arg === "--case") {
      const ids = value(i++, arg).split(",").map((s) => s.trim()).filter(Boolean);
      const unknown = ids.filter((id) => !PROMPT_CASES.some((c) => c.id === id));
      if (unknown.length) throw new UsageError(`no case named ${unknown.join(", ")}. The cases are:\n  ${PROMPT_CASES.map((c) => c.id).join("\n  ")}`);
      a.cases = PROMPT_CASES.filter((c) => ids.includes(c.id));
    } else if (arg === "--baseline") a.baseline = path.resolve(value(i++, arg));
    else if (arg === "--out") a.out = path.resolve(value(i++, arg));
    else if (arg === "regrade" && a.regrade === undefined) a.regrade = path.resolve(value(i++, arg));
    else throw new UsageError(`unknown argument ${arg}`);
  }
  if (a.regrade && a.out) throw new UsageError("regrade only reports; it writes no file");
  return a;
};

/** Written whole after each case, by rename, so a run stopped halfway leaves every case it finished. */
const save = (file: string, results: ResultsFile): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(results, null, 1)}\n`);
  fs.renameSync(tmp, file);
};

/** Grade every row of a file with today's graders, case by case, in the order of the case list. */
const gradeFile = async (h: PromptHarness, r: ResultsFile, only: PromptCase[]): Promise<CaseSummary[]> => {
  // With no --case, rows of a case since removed are kept, and reported as such.
  const ids = only === PROMPT_CASES ? null : new Set(only.map((c) => c.id));
  const byCase = new Map<string, Outcome[]>();
  for (const row of r.rows) {
    const c = PROMPT_CASES.find((x) => x.id === row.case);
    if (ids && !ids.has(row.case)) continue;
    const outcome: Outcome = c ? await h.grade(c, row.observed) : { status: "unjudged", why: "this case is no longer in the case list" };
    byCase.set(row.case, [...(byCase.get(row.case) ?? []), outcome]);
  }
  const known = PROMPT_CASES.filter((c) => byCase.has(c.id)).map((c) => summariseCase(c, byCase.get(c.id)!));
  const gone = [...byCase.keys()].filter((id) => !PROMPT_CASES.some((c) => c.id === id)).map((id) => summariseCase({ id }, byCase.get(id)!));
  return [...known, ...gone];
};

const readFile = (file: string, what: string): ResultsFile => {
  if (!fs.existsSync(file)) throw new UsageError(`${what} ${file} does not exist`);
  return readResults(fs.readFileSync(file, "utf8"), `${what} ${path.basename(file)}`);
};

/** In the scratch copy. `openPromptHarness` refuses to go on anywhere else, so running this by hand in the checkout stops there. */
const runInside = async (a: Args): Promise<number> => {
  const { openPromptHarness } = await import("./prompts.ts");
  try {
    const h = await openPromptHarness({ model: !a.regrade });
    let summaries: CaseSummary[];
    let models: ResultsFile["models"];
    let samples = a.samples;
    if (a.regrade) {
      const r = readFile(a.regrade, "the results file");
      models = r.models;
      samples = r.samples;
      summaries = await gradeFile(h, r, a.cases);
    } else {
      await h.probe();
      models = h.models;
      const out = a.out!;
      const results: ResultsFile = { at: new Date().toISOString(), format: RESULTS_FORMAT, models, rows: [], samples: a.samples, version: 1 };
      summaries = [];
      console.error(`${a.cases.length} case(s), ${a.samples} sample(s) each, on ${models.standard}. Results: ${out}`);
      for (const c of a.cases) {
        const outcomes: Outcome[] = [];
        for (let sample = 1; sample <= a.samples; sample++) {
          const observed = await h.observe(c);
          const outcome = await h.grade(c, observed);
          outcomes.push(outcome);
          results.rows.push({ case: c.id, observed, outcome, sample } satisfies ResultRow);
          console.error(`  ${outcome.status.padEnd(8)} ${c.id} #${sample}${outcome.why ? ` (${outcome.why.slice(0, 120)})` : ""}`);
        }
        save(out, results);
        summaries.push(summariseCase(c, outcomes));
      }
    }
    let baseline: { compared: ReturnType<typeof compareRuns>; file: string } | undefined;
    if (a.baseline) {
      const b = readFile(a.baseline, "the baseline");
      if (!sameModel(b.models, models)) {
        console.error(`The baseline was run on ${b.models.standard} and this on ${models.standard}. Compare runs of the same model.`);
        console.log(renderPromptReport(summaries, { models, samples }));
        return 2;
      }
      // The baseline is graded today too, so a grader change never reads as the model changing.
      const before = await gradeFile(h, b, a.cases);
      baseline = { compared: compareRuns(summaries, before), file: path.basename(a.baseline) };
      if (b.samples !== samples) console.error(`Note: the baseline took ${b.samples} sample(s) per case and this ${samples}.`);
    }
    console.log(renderPromptReport(summaries, { baseline, models, samples }));
    return promptExitCode(summaries, baseline?.compared ?? null);
  } catch (err) {
    if (err instanceof UsageError) throw err;
    const why = err instanceof Error ? err.message : String(err);
    console.error(`The prompt eval did not finish, so there is no result: ${why}`);
    return 2;
  }
};

const launch = async (a: Args): Promise<number> => {
  const problems = caseProblems(PROMPT_CASES);
  if (problems.length) throw new UsageError(`the case list has problems:\n  ${problems.join("\n  ")}`);
  // The real path, because that is the one the copied code sees as its own.
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-prompt-eval-")));
  const out = a.regrade ? undefined : (a.out ?? path.join(BASE, "eval", `prompt-results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
  // Inside the copy it would be deleted with it.
  for (const f of [out, a.baseline, a.regrade]) if (f && (f === dir || f.startsWith(dir + path.sep))) throw new UsageError(`${f} is inside the scratch copy`);
  try {
    buildInstall(BASE, dir);
    // `.env` is read for the settings `installEnv` lets through, and nothing else in it is used. As in the app,
    // a value already in the environment wins. Never the cloud: these are the local model's prompts.
    const file = path.join(process.cwd(), ".env");
    const env = installEnv(dir, { ...(fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {}), ...process.env }, false);
    // Rebuilt from what was parsed, with every path made absolute, since the child starts in the copy.
    const args = [
      path.join(dir, "src/eval/prompts-cli.ts"),
      "--inside",
      "--samples",
      String(a.samples),
      ...(a.cases === PROMPT_CASES ? [] : ["--case", a.cases.map((c) => c.id).join(",")]),
      ...(out ? ["--out", out] : []),
      ...(a.baseline ? ["--baseline", a.baseline] : []),
      ...(a.regrade ? ["regrade", a.regrade] : []),
    ];
    const child = spawn(process.execPath, args, { cwd: dir, env, stdio: "inherit" });
    // Stay alive on Ctrl-C until the child has gone, so the copy is still deleted.
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
    return await new Promise<number>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (code) => resolve(code ?? 2));
    });
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
};

const argv = process.argv.slice(2);
try {
  const a = parseArgs(argv);
  if (a.inside && !a.regrade && !a.out) throw new UsageError("--inside needs --out");
  process.exit(await (a.inside ? runInside(a) : launch(a)));
} catch (err) {
  console.error(err instanceof UsageError ? `${err.message}\n${USAGE}` : `The prompt eval could not start: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
