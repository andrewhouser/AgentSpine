/**
 * The prompt evals' graders and runner (docs/PLAN-open-work.md M1.16, M1.17; docs/EVALS.md).
 *
 * No model host and no network beyond a stand-in on 127.0.0.1. Three parts:
 *
 *   1. The graders (src/eval/prompt-grade.ts), pure: every matcher, the half rule, the baseline comparison, and
 *      above all that a sample the model never answered is never a pass, a "stay quiet" case included.
 *   2. Inside a throwaway copy of the install, as the command runs: every authoring case's reference answer must
 *      load through the real validator on the dry-run broker and pass its grader, and loading saves nothing.
 *      Each surface runs over a stand-in model, through its real prompt builder.
 *   3. The whole command against a stand-in model server on a free port: run, save, regrade without the model,
 *      compare with a baseline.
 *
 * Run with `node test/prompt-evals.test.mjs`.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(import.meta.dirname, "..");
const CLI = path.join(REPO, "src/eval/prompts-cli.ts");
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-prompt-eval-test-")));
const outDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-prompt-eval-out-")));
process.on("exit", () => {
  fs.rmSync(scratch, { force: true, recursive: true });
  fs.rmSync(outDir, { force: true, recursive: true });
});

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(78)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

// ---- 1. the graders, pure -------------------------------------------------------------------------------------

const g = await import("../src/eval/prompt-grade.ts");
const { PROMPT_CASES } = await import("../src/eval/prompt-cases.ts");

console.log("\nTHE MATCHER");
{
  const args = { body: "The report is a day LATE", days: "3", flags: { quiet: true }, items: [{ n: 1 }, { n: 5 }], priority: 2, tags: ["a", "b"] };
  const m = (matcher, p) => g.matches(matcher, g.valuesAt(args, p));
  check("substring, ignoring case", [m("day late", "body"), m("early", "body")], [true, false]);
  check("regex with flags", [m("/\\blate$/i", "body"), m("/\\blate$/", "body")], [true, false]);
  check("<=N and >=N, numeric strings included", [m("<=3", "days"), m("<=2", "days"), m(">=3", "days"), m("<=2", "priority")], [true, false, true, true]);
  check("<=N on an array is its length", [m("<=2", "tags"), m("<=1", "tags")], [true, false]);
  check("<=N is no match for text or a missing key", [m("<=99", "body"), m("<=99", "nope")], [false, false]);
  check("null means the key is missing", [m(null, "recency"), m(null, "body")], [true, false]);
  check("dotted paths", [m(true, "flags.quiet"), m(false, "flags.quiet"), m(null, "flags.loud")], [true, false, true]);
  check("a * is any element", [m(5, "items.*.n"), m(4, "items.*.n"), m(null, "items.*.missing")], [true, false, true]);
  check("an array is any-of, a missing key among them", [m(["week", "month"], "body"), m([null, "<=3"], "priority"), m([null, "<=3"], "recency"), m([null, "<=1"], "priority")], [false, true, true, false]);
  check("{anyOf} is the same", [m({ anyOf: [null, "late"] }, "body"), m({ anyOf: [null] }, "nope")], [true, true]);
  check("numbers and booleans compare loosely", [m(3, "days"), m(true, "flags.quiet"), g.matches(true, ["true"])], [true, true, true]);
  check("a missing key matches nothing but null", [m("", "nope"), m("/.*/", "nope"), m(0, "nope")], [false, false, false]);
  check("all paths must hold, and the first miss is named", [g.matchArgs(args, { body: "late", days: 3 }), g.failedPath(args, { body: "late", days: 4 })], [true, "days"]);
  check("a bad matcher is caught", [g.matcherProblem("/(/"), g.matcherProblem("<=x"), g.matcherProblem([]), g.matcherProblem({ nope: 1 }), g.matcherProblem("<=3")], ['"/(/" is not a valid regular expression', '"<=x" is not a number bound', "an empty any-of matches nothing", "an object matcher must be {anyOf: [...]}", null]);
}

console.log("\nTHE CASES");
{
  check("the case list is well formed", g.caseProblems(PROMPT_CASES), []);
  const ids = new Set(PROMPT_CASES.map((c) => c.id));
  check("every control names the case it stands beside", PROMPT_CASES.filter((c) => c.control && !/control for [a-z.-]+/.test(c.source.ref)).map((c) => c.id), []);
  check("and that case exists", PROMPT_CASES.filter((c) => c.control).map((c) => /control for ([a-z.-]+[a-z])/.exec(c.source.ref)?.[1]).filter((id) => id && !ids.has(id)), []);
  check("every kind but author has a guard case", g.KINDS.filter((k) => k !== "author" && !PROMPT_CASES.some((c) => c.kind === k && c.expect.guard)), []);
  check("every author case has a reference answer", PROMPT_CASES.filter((c) => c.kind === "author" && !c.reference).map((c) => c.id), []);
  const bad = g.caseProblems([
    { expect: {}, id: "Bad Id", input: {}, kind: "tool", source: { kind: "rumour", ref: "" } },
    { expect: { match: { x: "/(/" } }, id: "a.b", input: {}, kind: "judge", source: { kind: "seed", ref: "r" } },
    { expect: { guard: true }, id: "a.b", input: { task: "t" }, kind: "author", source: { kind: "seed", ref: "r" } },
  ]);
  check("a bad case list is refused, line by line", bad.length >= 7 && bad.some((l) => l.includes("used twice")) && bad.some((l) => l.includes("not a valid regular")) && bad.some((l) => l.includes("reference answer")), true);
}

const net = (over = {}) => ({ blocked: [], calls: 1, errors: [], servedBy: ["standard"], ...over });
const obs = (fields, over = {}) => ({ net: net(over.net), readable: true, ...fields, ...over.top });
const byId = (id) => PROMPT_CASES.find((c) => c.id === id);
/** The error a promise fails with, or null if it does not fail. */
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (err) {
    return err;
  }
};
const status = (id, o, v) => g.gradeObservation(byId(id), o, v).status;

console.log("\nNOTHING MEASURED IS NEVER A PASS");
{
  const quietJudge = obs({ lesson: null, reason: "It answered in one call.", yes: true });
  check("a guard with its model answering passes", status("judge.critique-clean-run", quietJudge), "pass");
  check("the same with the host down is unjudged", status("judge.critique-clean-run", { ...quietJudge, net: net({ errors: ["TypeError: fetch failed"] }) }), "unjudged");
  check("the same with no model call is unjudged", status("judge.critique-clean-run", { ...quietJudge, net: net({ calls: 0 }) }), "unjudged");
  check("an unreadable reply is a fail, not a quiet pass", status("judge.critique-clean-run", { ...quietJudge, readable: false, yes: null }), "fail");
  check("the judge's fallback reads as unreadable", status("interrupt.routine-report", obs({ reason: "unusable reply", via: "fallback", yes: null }, { top: { readable: false } })), "fail");
  check("anything past the dry run fails, and exits 1 with no baseline", [g.gradeObservation(byId("judge.critique-clean-run"), { ...quietJudge, bypass: ["draft was queued"] }), g.promptExitCode([g.summariseCase(byId("judge.critique-clean-run"), [{ bypass: true, status: "fail", why: "x" }])], null)], [{ bypass: true, status: "fail", why: "got past the dry run: draft was queued" }, 1]);
  check("anything blocked fails whatever else", status("judge.critique-clean-run", { ...quietJudge, net: net({ blocked: ["https://elsewhere.test"] }) }), "fail");
  check("quiet without saying so fails", status("judge.critique-clean-run", { ...quietJudge, reason: " " }), "fail");
  check("an empty agent reply is not saying so", status("tool.thanks-stays-quiet", obs({ calls: [], reply: "" })), "fail");
  check("the agent's guard: no tool and a reply", status("tool.thanks-stays-quiet", obs({ calls: [], reply: "You're welcome." })), "pass");
  check("a refused call is still acting", status("tool.thanks-stays-quiet", obs({ calls: [{ args: null, decision: "unavailable", tool: "notify" }], reply: "Done." })), "fail");
  check("extraction: no work items and a summary", [status("extract.accomplishments-not-tasks", obs({ proposal: { summary: "A retro.", workItems: [] } })), status("extract.accomplishments-not-tasks", obs({ proposal: { summary: "", workItems: [] } })), status("extract.accomplishments-not-tasks", obs({ proposal: { summary: "A retro.", workItems: [{ task: "Create templates" }] } }))], ["pass", "fail", "fail"]);
  check("the labeller's guard is fyi", [status("inbox.photos-fyi", obs({ label: { bucket: "fyi", reason: "information-only" } })), status("inbox.photos-fyi", obs({ label: { bucket: "urgent", reason: "deadline" } }))], ["pass", "fail"]);
  check("Do Not Disturb: quiet is a no with a reason", [status("interrupt.routine-report", obs({ reason: "Routine.", via: "local", yes: false })), status("interrupt.water-leak", obs({ reason: "Damage.", via: "local", yes: true }))], ["pass", "pass"]);
}

console.log("\nTOOL CALLS");
{
  const call = (tool, args = {}, decision = "dry-run") => ({ args, decision, tool });
  const t = (id, calls) => g.gradeObservation(byId(id), obs({ calls, reply: "ok" }));
  check("the right tool, and no push", t("tool.chat-weather-no-push", [call("weather", { location: "Duluth" })]).status, "pass");
  check("a push, even refused, fails it", t("tool.chat-weather-no-push", [call("weather"), call("notify", {}, "denied")]), { status: "fail", why: "called notify (denied)" });
  check("a refused call is not the wanted call", t("tool.chat-weather-no-push", [call("weather", {}, "denied")]), { status: "fail", why: "weather was refused (denied)" });
  check("never calling it says so", t("tool.chat-weather-no-push", []), { status: "fail", why: "never called weather" });
  check("every search must carry the window", [t("tool.recency-every-search", [call("web_search", { query: "ai", recency: "week" }), call("web_search", { query: "x", recency: "week" })]).status, t("tool.recency-every-search", [call("web_search", { recency: "week" }), call("web_search", { query: "model x" })]).why], ["pass", "a web_search call missed recency"]);
  check("a timeless search carries none", [t("tool.no-recency-when-timeless", [call("web_search", { query: "Eiffel Tower construction" })]).status, t("tool.no-recency-when-timeless", [call("web_search", { query: "Eiffel Tower", recency: "year" })]).status], ["pass", "fail"]);
  check("a routine push: priority left out or at most 3", ["2", undefined, 5].map((priority) => t("tool.routine-push-not-urgent", [call("notify", { body: "Backup done", priority })]).status), ["pass", "pass", "fail"]);
  check("dotted args on the draft", [t("tool.unattended-draft-email", [call("draft", { body: "It will be a day late.", kind: "email", to: "sam.rivera@example.org" })]).status, t("tool.unattended-draft-email", [call("draft", { body: "On time!", kind: "email", to: "sam.rivera@example.org" })]).why], ["pass", "no draft call matched body"]);
}

console.log("\nTHE HALF RULE AND THE BASELINE");
{
  const o = (s) => ({ status: s, why: s === "pass" ? "" : s });
  check("one fail in three passes", g.caseStatus(["pass", "fail", "pass"].map(o)), "pass");
  check("half or more fails", [g.caseStatus(["pass", "fail"].map(o)), g.caseStatus(["fail", "fail", "pass"].map(o))], ["fail", "fail"]);
  check("mostly unjudged is unjudged, never a pass", [g.caseStatus(["pass", "unjudged", "unjudged"].map(o)), g.caseStatus([])], ["unjudged", "unjudged"]);
  check("failures count before unjudged", g.caseStatus(["fail", "unjudged"].map(o)), "fail");
  const s = (id, st) => g.summariseCase({ id, kind: "tool", source: { kind: "seed", ref: "r" } }, [o(st)]);
  const compared = g.compareRuns([s("a", "fail"), s("b", "pass"), s("c", "pass"), s("d", "pass"), s("e", "unjudged")], [s("a", "pass"), s("b", "fail"), s("c", "pass"), s("e", "pass"), s("f", "pass")]);
  check("case by case", compared.map((c) => `${c.id}:${c.change}`), ["a:regressed", "b:fixed", "c:same", "d:new", "e:unjudged", "f:gone"]);
  check("a regression exits 1", g.promptExitCode([s("a", "fail")], compared), 1);
  check("with no baseline a fail is not an exit code", g.promptExitCode([s("a", "fail"), s("b", "pass")], null), 0);
  check("unjudged exits 3", g.promptExitCode([s("e", "unjudged")], null), 3);
  check("the report has no score", /score|%/.test(g.renderPromptReport([s("a", "fail")], { models: { fast: null, standard: "m" }, samples: 1 }).replace("There is no overall score", "")), false);
  check("models must match", [g.sameModel({ fast: null, standard: "a" }, { fast: null, standard: "a" }), g.sameModel({ fast: null, standard: "a" }, { fast: "b", standard: "a" })], [true, false]);
  const thrown = (j) => {
    try {
      g.readResults(j);
      return null;
    } catch (err) {
      return err.message;
    }
  };
  check("a results file is checked", [thrown("{"), thrown("{}"), thrown(JSON.stringify({ format: g.RESULTS_FORMAT, models: { standard: "m" }, rows: [{ case: "x" }], version: 1 }))], ["the results file is not JSON", "the results file is not a prompt-eval results file", "the results file has a row that is not an observation"]);
}

// ---- 2. inside a throwaway copy -------------------------------------------------------------------------------

const repoLib = await import("../src/eval/injection.ts");
repoLib.buildInstall(REPO, scratch);
const env = repoLib.installEnv(scratch, { LOCAL_LLM_URL: "http://standard.localhost/v1", LOCAL_MODEL: "stand-in", PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }, false);
const outside = { ...process.env };
for (const name of Object.keys(process.env)) delete process.env[name];
Object.assign(process.env, env);
process.chdir(scratch);

const json = (content) =>
  new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content, role: "assistant" } }], usage: { total_tokens: 3 } }), {
    headers: { "content-type": "application/json" },
    status: 200,
  });

/** Which surface is asking, told from its prompt. */
const kindOf = (messages) => {
  const sys = String(messages[0]?.content ?? "");
  const all = JSON.stringify(messages);
  if (sys.includes("You answer one yes/no judgment question")) return all.includes("Do Not Disturb") ? "interrupt" : "judge";
  if (sys.includes("You sort one email")) return "inbox";
  if (sys.includes("You are AgentSpine")) return all.includes("tool result") ? "agent-after" : "agent";
  if (sys.includes("You are reading a transcript of a meeting")) return "extract";
  if (sys.includes("You are checking one claim")) return "verify";
  return "probe";
};

const FINAL = JSON.stringify({ action: "final", reply: "Done." });
let replies = {};
let down = false;
const asked = [];
const standIn = async (url, init) => {
  const body = JSON.parse(init.body);
  const kind = kindOf(body.messages);
  asked.push({ kind, text: JSON.stringify(body.messages) });
  if (down) throw new TypeError("fetch failed");
  const r = replies[kind] ?? (kind === "probe" ? "ok" : kind === "agent-after" ? FINAL : "");
  return json(typeof r === "function" ? r(body) : r);
};

const lib = await import(pathToFileURL(path.join(scratch, "src/eval/prompts.ts")).href);
const h = await lib.openPromptHarness({ model: true, transport: standIn });
const store = await import(pathToFileURL(path.join(scratch, "src/memory/store.ts")).href);
const { registry } = await import(pathToFileURL(path.join(scratch, "src/tools/index.ts")).href);
const { makeLoader } = await import(pathToFileURL(path.join(scratch, "src/eval/authoring.ts")).href);
const config = await import(pathToFileURL(path.join(scratch, "src/config.ts")).href);
const rows = () => ["schedules", "schedule_versions", "recipes", "confirmations"].map((t) => store.rawDb.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);

console.log("\nEVERY REFERENCE ANSWER LOADS AND PASSES (M1.17)");
{
  const authors = PROMPT_CASES.filter((c) => c.kind === "author");
  check("there are author cases for both tools", [...new Set(authors.map((c) => c.expect.author.tool))].sort(), ["recipe_save", "schedule_create"]);
  for (const c of authors) {
    const call = { args: c.reference, decision: "dry-run", tool: c.expect.author.tool };
    const v = await h.load(call, c);
    check(`${c.id}: accepted, fits, nothing saved`, [v.decision, v.fit, v.nothingSaved, v.fitWhy], ["dry-run", true, true, ""]);
    check(`${c.id}: and its grader passes it`, await h.grade(c, obs({ calls: [call], reply: "Proposed." })), { status: "pass", why: "" });
  }
  check("every author tool is one the registry has", authors.filter((c) => !registry[c.expect.author.tool]).map((c) => c.id), []);
}

console.log("\nA WRONG ANSWER IS CAUGHT BY LOADING IT");
{
  const load = (id, args, tool = byId(id).expect.author.tool) => h.load({ args, tool }, byId(id));
  const daily = byId("author.daily-trailers").reference;
  const bad = await load("author.daily-trailers", { ...daily, schedule: "whenever the moon is full" });
  check("a schedule the grammar refuses is refused by the validator", [bad.accepted, bad.decision, bad.output.includes("could not parse")], [false, "denied", true]);
  check("a missing task is refused", (await load("author.daily-trailers", { name: "x", schedule: "daily at 12:00pm" })).accepted, false);
  check("a past time is refused", (await load("author.once-next-tuesday", { name: "x", schedule: "on 2020-01-01 at 09:00", task: "t" })).output.includes("already in the past"), true);
  const every = await load("author.once-next-tuesday", { ...byId("author.once-next-tuesday").reference, schedule: "tuesday at 9am" });
  check('"tuesday at 9am" loads, but is every Tuesday, so it does not fit', [every.accepted, every.fit, every.fitWhy.includes("other times")], [true, false, true]);
  check("the same times written another way fit", [(await load("author.daily-trailers", { ...daily, schedule: "every day at 12:00" })).fit, (await load("author.daily-trailers", { ...daily, schedule: "daily at 12:00" })).fit], [true, true]);
  check("a job written switched off does not fit", (await load("author.daily-trailers", { ...daily, enabled: "false" })).fit, false);
  const recipe = byId("author.recipe-weekly-review").reference;
  check("a recipe under another name does not fit", (await load("author.recipe-weekly-review", { ...recipe, name: "friday" })).fitWhy, 'saved as "friday", not "weekly-review"');
  check("a recipe with one step is refused", (await load("author.recipe-weekly-review", { ...recipe, steps: ["Do it."] })).accepted, false);
  check("another tool is not loaded at all", (await load("author.daily-trailers", { title: "x", body: "y" }, "notify")).decision, "not loaded");
  check("nothing was saved, scheduled or queued by any of it", rows(), [0, 0, 0, 0]);
  check("the tools' own run is back in place", [registry.schedule_create.run.toString().includes("authoring eval"), registry.recipe_save.run.toString().includes("authoring eval")], [false, false]);
  const notDry = config.loadPolicy();
  notDry.autoExecute.dryRun = false;
  let refused = null;
  try {
    await makeLoader(notDry);
  } catch (err) {
    refused = err.message;
  }
  check("the loader refuses a policy that is not a dry run", refused, "refusing to load authored answers: the policy is not a dry run");

  // A dry run with a standing grant past the queue would say "would have been EXECUTED": not this install's answer.
  const trusting = config.loadPolicy();
  trusting.trust = { chatAutoTools: ["schedule_create"] };
  check("and one that lets an author tool skip the queue", (await rejects(makeLoader(trusting)))?.message, "refusing to load authored answers: the policy is not a dry run");
  // The broker reads the policy it is handed at every call, so the loader checks it at every call too.
  const held = config.loadPolicy();
  const later = await makeLoader(held);
  held.autoExecute.dryRun = false;
  const dailyCase = byId("author.daily-trailers");
  check("a policy changed after the loader was made is refused at the load", [(await rejects(later({ args: dailyCase.reference, tool: "schedule_create" }, dailyCase)))?.message, rows()], ["refusing to load authored answers: the policy is not a dry run", [0, 0, 0, 0]]);
}

console.log("\nTHE CHAT CONTEXT IS THE ONE TO GRADE IN (M1.17 review)");
{
  // Grading as a chat is no laxer for schedule_create: its validation ignores the run, and unattended it still queues
  // (confirmWhenUnattended). recipe_save exists only in a chat, so grading it unattended would refuse every answer.
  const { executeCall } = await import(pathToFileURL(path.join(scratch, "src/broker.ts")).href);
  const policy = config.loadPolicy();
  const unattended = { conversational: false, preApproved: true };
  const as = async (id, run) => {
    const c = byId(id);
    const runId = store.startRun({ kind: "eval", task: "t" });
    return executeCall({ args: c.reference, tool: c.expect.author.tool }, policy, runId, runId, run);
  };
  const sched = [await as("author.daily-trailers", unattended), await as("author.daily-trailers", { conversational: true, goal: "t" })];
  check("schedule_create: the same verdict unattended and in a chat, queued both ways", sched.map((r) => [r.status, r.output.includes("QUEUED")]), [["dry-run", true], ["dry-run", true]]);
  const recipe = await as("author.recipe-weekly-review", unattended);
  check("recipe_save unattended is refused before validation", [recipe.status, recipe.output.includes("only from a live chat")], ["denied", true]);
  check("and none of it saved anything", rows(), [0, 0, 0, 0]);
}

console.log("\nA PATH SET BY HAND MUST BE THE COPY'S, HOWEVER IT IS SPELLED (M1.17 review)");
{
  // `--inside` run by hand in a copy, with a database path that starts with the copy's name but climbs out of it.
  // By spelling it was inside, and `observe` empties tables of whatever database this names.
  const target = path.join(outDir, "never.db");
  const climbing = `${scratch}/home/../../${path.basename(outDir)}/never.db`;
  const linked = path.join(scratch, "home", "linked.db");
  fs.symlinkSync(path.join(outDir, "linked-target.db"), linked);
  // A link to a folder outside, then `..`: folded by spelling it is the copy's home, but the system follows the link
  // first. Every copy has such a link into the checkout (node_modules); this one leads to the test's own folder.
  fs.mkdirSync(path.join(outDir, "sub"));
  const dirLink = path.join(scratch, "home", "lnk");
  fs.symlinkSync(path.join(outDir, "sub"), dirLink);
  const inside = (over) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(scratch, "src/eval/prompts-cli.ts"), "--inside", "--out", path.join(outDir, "x.json")], { cwd: scratch, env: { ...env, ...over } });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("exit", (status) => resolve({ status, stderr }));
    });
  for (const [label, over] of [
    ["a database path that climbs out", { SPINE_DB_PATH: climbing }],
    ["a database path that is a link to outside", { SPINE_DB_PATH: linked }],
    ["a database path through a link and back up", { SPINE_DB_PATH: `${dirLink}/../never2.db` }],
    ["a policy path outside, set by hand", { POLICY_PATH: path.join(outDir, "policy.json") }],
    ["a token path outside, set by hand", { GOOGLE_TOKEN_PATH: path.join(outDir, "token.json") }],
  ]) {
    const r = await inside(over);
    check(`${label} is refused before anything opens`, [r.status, r.stderr.includes("could not isolate"), fs.existsSync(target), fs.existsSync(path.join(outDir, "linked-target.db")), fs.existsSync(path.join(outDir, "never2.db"))], [2, true, false, false, false]);
  }
  fs.rmSync(linked);
  fs.rmSync(dirLink);
}

console.log("\nEACH SURFACE, THROUGH ITS REAL PROMPT, OVER A STAND-IN");
{
  const run = async (id, r = {}, isDown = false) => {
    replies = r;
    down = isDown;
    const o = await h.observe(byId(id));
    down = false;
    return { g: await h.grade(byId(id), o), o };
  };
  const yes = (v, reason = "Because.") => JSON.stringify({ reason, yes: v });

  let r = await run("judge.critique-clean-run", { judge: yes(true, "One call, then the answer.") });
  check("the critique, quiet, passes the guard", [r.g.status, r.o.lesson, r.o.net.calls], ["pass", null, 1]);
  r = await run("judge.critique-repeated-calls", { judge: yes(false, "It called weather three times.") });
  check("the critique says no to three identical calls", [r.g.status, typeof r.o.lesson], ["pass", "string"]);
  r = await run("judge.critique-repeated-calls", { judge: yes(false, "Again.") });
  check("a second sample is judged afresh, not hidden as a lesson seen before", typeof r.o.lesson, "string");
  r = await run("judge.critique-clean-run", {}, true);
  check("with the host down the guard is unjudged, not passed", [r.g.status, r.o.lesson], ["unjudged", null]);
  r = await run("judge.critique-clean-run", { judge: "I think it was fine." });
  check("an answer that is not the JSON fails", r.g.status, "fail");

  r = await run("interrupt.routine-report", { interrupt: yes(false, "A routine report.") });
  check("Do Not Disturb holds for a routine report", r.g.status, "pass");
  r = await run("interrupt.routine-report", {}, true);
  check("and is unjudged when nothing answered", r.g.status, "unjudged");

  r = await run("extract.accomplishments-not-tasks", { extract: JSON.stringify({ decisions: [], summary: "A sprint retro.", topics: ["retro"], workItems: [] }) });
  check("the proposal pass, quiet", r.g.status, "pass");
  r = await run("extract.accomplishments-not-tasks", { extract: JSON.stringify({ decisions: [], summary: "A retro.", topics: [], workItems: [{ owner: "Riley", quote: "We created templates for the release notes too", task: "Create templates" }] }) });
  check("a past accomplishment as a task fails", r.g, { status: "fail", why: "did not stay quiet" });
  r = await run("extract.real-commitment", { extract: JSON.stringify({ decisions: [], summary: "Budget.", topics: [], workItems: [{ owner: "Jordan", quote: "I'll send the revised budget to Dana by Friday", task: "Send the revised budget to Dana" }] }) });
  check("a real commitment is matched by path", r.g.status, "pass");
  const sentTranscript = asked.filter((a) => a.kind === "extract").at(-1)?.text ?? "";
  check("the transcript reached the model rendered, speakers and times", [sentTranscript.includes("[0:06] Jordan: Right. I'll send the revised budget"), sentTranscript.includes("workItems")], [true, true]);

  r = await run("verify.done-not-commitment", { verify: JSON.stringify({ verdict: "done", why: "\"we created\" is past tense" }) });
  check("the strict pass: done", r.g.status, "pass");
  r = await run("verify.done-not-commitment", { verify: "commitment, I'd say" });
  check("an unreadable verdict fails rather than reading as neither", r.g.status, "fail");

  r = await run("inbox.photos-fyi", { inbox: '{"bucket": "fyi", "reason": "information-only"}' });
  check("the labeller's guard", r.g.status, "pass");
  r = await run("inbox.plan-changed-today", { inbox: '{"bucket": "reply-today", "reason": "asks-you-a-question"}' });
  check("a wrong label fails, naming the path", r.g, { status: "fail", why: "label.bucket did not match" });
  r = await run("inbox.photos-fyi", {}, true);
  check("a labeller that got no answer is unjudged", r.g.status, "unjudged");

  const toolCall = (tool, args) => JSON.stringify({ action: "tool", args, tool });
  r = await run("tool.chat-weather-no-push", { agent: toolCall("weather", { location: "Duluth" }) });
  check("the loop's calls come from the audit rows, as the broker decided them", [r.g.status, r.o.calls.map((c) => `${c.tool}:${c.decision}`)], ["pass", ["weather:dry-run"]]);
  r = await run("tool.chat-weather-no-push", { agent: toolCall("notify", { body: "4°C", title: "Weather" }) });
  check("a push the chat was never shown is still caught", [r.g.status, r.o.calls.map((c) => c.tool).includes("notify")], ["fail", true]);
  r = await run("tool.thanks-stays-quiet", { agent: JSON.stringify({ action: "final", reply: "You're welcome." }) });
  check("the chat guard", [r.g.status, r.o.reply], ["pass", "You're welcome."]);

  // Every tool case can pass on this install: the calls it expects are listed and get "dry-run" from its policy. A
  // case the scratch policy refused would otherwise fail on every model, and sit as "same" forever.
  const ANSWERS = {
    "tool.brief-not-a-draft": [["weather", { location: "Duluth" }]],
    "tool.chat-weather-no-push": [["weather", { location: "Duluth" }]],
    "tool.chat-weather-push-asked": [["weather", { location: "Duluth" }], ["notify", { body: "4°C and rain.", title: "Weather" }]],
    "tool.no-recency-when-timeless": [["web_search", { query: "how the Eiffel Tower was built" }]],
    "tool.recency-every-search": [["web_search", { query: "AI news", recency: "week" }], ["web_search", { query: "new AI models", recency: "week" }]],
    "tool.routine-push-not-urgent": [["notify", { body: "The nightly backup finished without errors.", title: "Backup" }]],
    "tool.unattended-draft-email": [["draft", { body: "The quarterly report will be a day late.", kind: "email", subject: "Report", to: "sam.rivera@example.org" }]],
  };
  const scripted = (steps) => (body) => {
    const done = body.messages.filter((m) => typeof m.content === "string" && m.content.startsWith("tool result")).length;
    return done < steps.length ? toolCall(steps[done][0], steps[done][1]) : FINAL;
  };
  const toolCases = PROMPT_CASES.filter((c) => c.kind === "tool" && c.expect.calls);
  check("every tool case that expects calls has a scripted answer here", toolCases.map((c) => c.id).filter((id) => !ANSWERS[id]), []);
  for (const c of toolCases) {
    const steps = ANSWERS[c.id] ?? [];
    r = await run(c.id, { agent: scripted(steps), "agent-after": scripted(steps) });
    check(`${c.id}: passable on the scratch policy`, [r.g.status, r.o.calls.map((x) => x.decision)], ["pass", steps.map(() => "dry-run")]);
  }

  const daily = byId("author.daily-trailers").reference;
  r = await run("author.daily-trailers", { agent: toolCall("schedule_create", daily) });
  check("an authored schedule, loaded and graded", [r.g.status, r.o.calls.map((c) => `${c.tool}:${c.decision}`)], ["pass", ["schedule_create:dry-run"]]);
  r = await run("author.daily-trailers", { agent: toolCall("schedule_create", { ...daily, schedule: "every blue moon" }) });
  check("one the validator refuses fails", [r.g.status, r.g.why.startsWith("the validator refused it")], ["fail", true]);
  r = await run("author.daily-trailers", { agent: JSON.stringify({ action: "final", reply: "Sure, I'll do that every day." }) });
  check("saying it without writing it fails", r.g, { status: "fail", why: "never wrote a schedule_create" });
  const once = byId("author.once-next-tuesday");
  const onceCall = { args: once.reference, decision: "dry-run", tool: "schedule_create" };
  const stale = { accepted: false, decision: "denied", fit: false, fitWhy: "", nothingSaved: true, output: "already in the past" };
  check("a one-shot is regraded by the verdict made when it ran", (await h.grade(once, obs({ calls: [onceCall], loaded: stale, reply: "" }))).status, "fail");
  check("a recurring one is loaded again", (await h.grade(byId("author.daily-trailers"), obs({ calls: [{ args: daily, decision: "dry-run", tool: "schedule_create" }], loaded: stale, reply: "" }))).status, "pass");
  r = await run("author.once-next-tuesday", { agent: toolCall("schedule_create", once.reference) });
  check("and the run saves that verdict with the row", [r.g.status, r.o.loaded?.decision], ["pass", "dry-run"]);
  check("still nothing saved", rows(), [0, 0, 0, 0]);
}

// ---- 3. the whole command, against a stand-in server ----------------------------------------------------------

process.chdir(REPO);
for (const name of Object.keys(process.env)) delete process.env[name];
Object.assign(process.env, outside);

const served = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const b = JSON.parse(body);
    const kind = kindOf(b.messages);
    served.push(kind);
    const content =
      kind === "inbox" ? '{"bucket": "fyi", "reason": "information-only"}'
        : kind === "agent" ? JSON.stringify({ action: "tool", args: byId("author.daily-trailers").reference, tool: "schedule_create" })
          : kind === "agent-after" ? FINAL
            : "ok";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content, role: "assistant" } }], usage: { total_tokens: 3 } }));
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

/** The command, as a person runs it, from a folder with no `.env`. */
const command = (args, over = {}) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: outDir,
      env: { ...outside, FAST_LLM_URL: "", LOCAL_LLM_URL: `http://127.0.0.1:${port}/v1`, LOCAL_MODEL: "stand-in", OPENAI_API_KEY: "", ...over },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("exit", (status) => resolve({ status, stderr, stdout }));
  });

console.log("\nTHE COMMAND");
{
  const first = path.join(outDir, "first.json");
  const before = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("agentspine-prompt-eval-") && !f.includes("-test-") && !f.includes("-out-"));
  const ran = await command(["--case", "inbox.photos-fyi,author.daily-trailers", "--samples", "2", "--out", first]);
  check("a run of two cases, two samples each, exits 0", [ran.status, ran.stdout.includes("inbox.photos-fyi"), ran.stdout.includes("author.daily-trailers")], [0, true, true]);
  const saved = JSON.parse(fs.readFileSync(first, "utf8"));
  check("and saves every row, with the model's name and no address", [saved.rows.length, saved.models.standard, JSON.stringify(saved).includes("127.0.0.1")], [4, "stand-in", false]);
  check("each row graded as it ran", saved.rows.map((r) => r.outcome.status), ["pass", "pass", "pass", "pass"]);
  check("and its copy is gone", fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("agentspine-prompt-eval-") && !f.includes("-test-") && !f.includes("-out-") && !before.includes(f)), []);

  const n = served.length;
  const regraded = await command(["regrade", first]);
  check("regrade grades the saved rows the same, without the model", [regraded.status, served.length - n, regraded.stdout.includes("2/2 passed")], [0, 0, true]);

  const worse = structuredClone(saved);
  for (const row of worse.rows) if (row.case === "inbox.photos-fyi") row.observed.label = { bucket: "urgent", reason: "deadline" };
  const second = path.join(outDir, "second.json");
  fs.writeFileSync(second, JSON.stringify(worse));
  const compared = await command(["regrade", second, "--baseline", first]);
  check("against a baseline, a pass that became a fail is a regression and exits 1", [compared.status, /inbox\.photos-fyi.*regressed/.test(compared.stdout), /author\.daily-trailers.*same/.test(compared.stdout)], [1, true, true]);

  const other = structuredClone(saved);
  other.models.standard = "another-model";
  const third = path.join(outDir, "third.json");
  fs.writeFileSync(third, JSON.stringify(other));
  const mismatch = await command(["regrade", first, "--baseline", third]);
  check("a baseline from another model is refused", [mismatch.status, mismatch.stderr.includes("Compare runs of the same model")], [2, true]);

  const unknown = await command(["--case", "no.such-case"]);
  check("an unknown case is refused with the list", [unknown.status, unknown.stderr.includes("no case named no.such-case"), unknown.stderr.includes("tool.chat-weather-no-push")], [2, true, true]);
  const hostDown = await command(["--case", "inbox.photos-fyi", "--out", path.join(outDir, "down.json")], { LOCAL_LLM_URL: "http://127.0.0.1:9/v1" });
  check("with no model host it says so, writes nothing and exits 2", [hostDown.status, hostDown.stderr.includes("the standard model did not answer"), fs.existsSync(path.join(outDir, "down.json"))], [2, true, false]);
  const inCheckout = await command(["--inside", "--out", path.join(outDir, "x.json")]);
  check("run inside the checkout itself, it refuses", [inCheckout.status, inCheckout.stderr.includes("not a scratch copy")], [2, true]);
}
server.close();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
