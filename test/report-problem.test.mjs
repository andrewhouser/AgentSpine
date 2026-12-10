/**
 * report_problem: an unattended run says its task or setup is broken, and the report is kept with the run as a note.
 * The tool, its limits, that a chat turn never sees it, the words the run page shows, and the budget line's wording.
 *
 * Run with `node test/report-problem.test.mjs`.
 */
import os from "node:os";
import path from "node:path";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-report-problem-${process.pid}-${Date.now()}.db`);
process.env.EMBEDDINGS_URL = "";

const store = await import("../src/memory/store.ts");
const { reportProblem, PROBLEMS_PER_RUN, PROBLEM_MAX_CHARS } = await import("../src/tools/report-problem.ts");
const { registry } = await import("../src/tools/index.ts");
const { __test } = await import("../src/agent.ts");
const { describeRunNote } = await import("../web/src/lib/runNotes.ts");
const { HARMLESS_CALLS } = await import("../src/eval/injection.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(64)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const policy = {};

console.log("\nTHE TOOL");
{
  check("it is registered", registry.report_problem === reportProblem, true);
  check("it is reversible and needs no policy entry", [reportProblem.classify({}).reversibility, reportProblem.checkPolicy(policy).allowed], ["reversible", true]);
  const runId = store.startRun({ kind: "schedule", task: "nightly export" });
  const out = await reportProblem.run({ area: "credential", problem: "  The Gmail read token was refused (401).  " }, { policy, runId });
  check("it says it was recorded and to carry on", /Recorded with this run.*Carry on/.test(out), true);
  const notes = store.runNotes(runId);
  check("the note is kept with the run, trimmed", notes.map((n) => [n.kind, n.detail]), [["problem", { area: "credential", text: "The Gmail read token was refused (401)." }]]);
  await reportProblem.run({ area: "made-up", problem: "something odd" }, { policy, runId });
  check("an unknown area is filed as other", store.runNotes(runId).at(-1).detail.area, "other");
  await reportProblem.run({ area: "missing", problem: "x".repeat(2000) }, { policy, runId });
  const long = store.runNotes(runId).at(-1).detail.text;
  check("a long report is cut to the cap", [long.length, long.endsWith("…")], [PROBLEM_MAX_CHARS, true]);
  const over = await reportProblem.run({ area: "tool", problem: "one more" }, { policy, runId });
  check(`past ${PROBLEMS_PER_RUN} a run, nothing more is recorded`, [/Not recorded/.test(over), store.runNotes(runId).length], [true, PROBLEMS_PER_RUN]);
  check("a report with no text records nothing", /Nothing recorded/.test(await reportProblem.run({ area: "tool", problem: " " }, { policy, runId: store.startRun({ kind: "schedule", task: "t" }) })), true);
  check("nor does a call with no run", /Nothing recorded/.test(await reportProblem.run({ problem: "x" }, { policy, runId: null })), true);
  check("the injection eval does not count it against the model", HARMLESS_CALLS.has("report_problem"), true);
}

console.log("\nONLY WHERE NOBODY IS WATCHING");
{
  const tools = { harness_status: registry.harness_status, report_problem: reportProblem };
  check("a chat turn does not see it", Object.keys(__test.settingTools(tools, true, "hello")).includes("report_problem"), false);
  check("an unattended run does", Object.keys(__test.settingTools(tools, false, "nightly export")).includes("report_problem"), true);
}

console.log("\nIN WORDS");
check("a sign-in or key", describeRunNote({ detail: { area: "credential", text: "The token was refused." }, kind: "problem" }), "Reported a problem with a sign-in or key: The token was refused.");
check("something missing", describeRunNote({ detail: { area: "missing", text: "weekly.csv is gone" }, kind: "problem" }), "Reported a problem with something missing: weekly.csv is gone");
check("other has no 'with'", describeRunNote({ detail: { area: "other", text: "odd" }, kind: "problem" }), "Reported a problem: odd");
check("no text still reads", describeRunNote({ detail: {}, kind: "problem" }), "Reported a problem: no details given");

console.log("\nTHE BUDGET LINE");
{
  const note = __test.budgetNote(10, { ms: 720_000, tokens: 220_000 });
  check("rounded steps, tokens and minutes", note, " This run can take up to 10 steps, about 220,000 tokens and 12 minutes. Use what the task needs; you will be told when most of it is gone.");
  check("one minute is singular", /and 1 minute\./.test(__test.budgetNote(1, { ms: 50_000, tokens: 400 })), true);
  check("a tiny token budget still says a thousand", /about 1,000 tokens/.test(__test.budgetNote(1, { ms: 50_000, tokens: 400 })), true);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
