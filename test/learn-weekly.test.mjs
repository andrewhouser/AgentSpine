/**
 * The weekly trigger for the job proposer and the watcher rewriter (src/learn/weekly.ts).
 *
 * The timing and the once-a-week rule are checked with stand-in learners; then the real proposer runs once through
 * the trigger against a throwaway database, to show what lands is a disabled job waiting for approval and nothing
 * else. No model is reachable: the rewriter is off (REWRITE_ENABLED unset), and the LLM URL points nowhere.
 *
 * Run with `node test/learn-weekly.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-weekly-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";
process.env.NOTIFY_ON_CONFIRMATION = "false";
delete process.env.PROPOSE_WEEKLY;
delete process.env.REWRITE_ENABLED;
process.env.LOCAL_LLM_URL = "http://127.0.0.1:9/v1";
process.env.FAST_LLM_URL = "";
process.env.OPENAI_API_KEY = "";

const store = await import("../src/memory/store.ts");
const config = await import("../src/config.ts");
const weekly = await import("../src/learn/weekly.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(62)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

// Sunday 22 November 2026, 18:00 local: the review's moment, outside the default quiet hours.
const SUNDAY = new Date(2026, 10, 22, 18);
let calls = 0;
const stand = (rewrite = async () => [7]) => ({ propose: () => (calls++, [1, 2]), rewrite });

console.log("\nOFF UNLESS PROPOSE_WEEKLY IS TRUE");
{
  check("the default is off", config.PROPOSE_WEEKLY, false);
  check("so it is never due", weekly.weeklyLearnersDue(SUNDAY), false);
  check("and runs nothing", [await weekly.runWeeklyLearners(SUNDAY, { learners: stand() }), calls], [null, 0]);
}

console.log("\nSUNDAY EVENING, ONCE");
{
  check("Sunday evening, enabled", weekly.weeklyLearnersDue(SUNDAY, true), true);
  check("not on a Monday", weekly.weeklyLearnersDue(new Date(2026, 10, 23, 18), true), false);
  check("not Sunday morning", weekly.weeklyLearnersDue(new Date(2026, 10, 22, 10), true), false);
  check("not in quiet hours", weekly.weeklyLearnersDue(new Date(2026, 10, 22, 23), true), false);
  const first = await weekly.runWeeklyLearners(SUNDAY, { enabled: true, learners: stand() });
  check("it runs both and returns what they queued", first, { proposals: [1, 2], rewrites: [7] });
  check("not again the same evening", await weekly.runWeeklyLearners(new Date(2026, 10, 22, 19), { enabled: true, learners: stand() }), null);
  check("the proposer ran once", calls, 1);
  const next = await weekly.runWeeklyLearners(new Date(2026, 10, 29, 18), { enabled: true, learners: stand(async () => {
    throw new Error("model host down");
  }) });
  check("a failed rewriter does not hide the proposals", next, { proposals: [1, 2], rewrites: [] });
  check("and the week is still spent, so it does not retry every sweep", weekly.weeklyLearnersDue(new Date(2026, 10, 29, 19), true), false);
}

console.log("\nTHE REAL PROPOSER QUEUES A DISABLED JOB AND APPLIES NOTHING");
{
  for (let i = 0; i < 3; i++) store.finishRun(store.startRun({ kind: "chat", task: "Summarise the invented Lumen standup notes" }), "ok");
  const schedulesBefore = store.listSchedules().length;
  const out = await weekly.runWeeklyLearners(new Date(2026, 11, 6, 18), { enabled: true });
  check("one proposal, no rewrite (REWRITE_ENABLED is off)", [out?.proposals.length, out?.rewrites], [1, []]);
  const card = store.listConfirmations("pending").find((c) => c.id === out?.proposals[0]);
  const args = JSON.parse(card?.args ?? "{}");
  check("it is a schedule_create card waiting for you", [card?.tool, card?.state], ["schedule_create", "pending"]);
  check("for a job created disabled", args.enabled, false);
  check("no schedule exists until you approve", store.listSchedules().length, schedulesBefore);
}

console.log("\nTHE SERVER CALLS IT");
{
  const server = fs.readFileSync(path.join(import.meta.dirname, "../src/server.ts"), "utf8");
  check("from the weekly review sweep", /sweepReview[\s\S]{0,600}runWeeklyLearners\(\)/.test(server), true);
}

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
