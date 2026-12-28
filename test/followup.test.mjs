/**
 * Asking about a finished run (src/followup.ts).
 *
 * The assertions about privacy are on what the cloud stand-in was SENT, and a control shows it is reachable when the
 * job was not private. Everything else is what docs/CLAUDE_OpenJarvis_eval.md said has to be right: the run's record
 * goes in untrusted and after the history, outside content is inherited, an old run says what is missing, and the
 * thread can only propose a change to a schedule.
 *
 * Safe to run: a throwaway database and policy, loopback stand-ins and a free port, no real model.
 * Run with `node test/followup.test.mjs`.
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-followup-"));
const policyPath = path.join(root, "policy.json");
fs.copyFileSync(new URL("../policy.example.json", import.meta.url), policyPath);

/** `nextCall`, when set, is the one tool call the model makes before it finishes. */
let nextCall = null;
const standIn = (log) => {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      log.push(body);
      const content = nextCall && !body.includes("tool result [") ? JSON.stringify(nextCall) : '{"action":"final","summary":"Fernhill moved more."}';
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content, role: "assistant" } }], usage: { completion_tokens: 1, prompt_tokens: 1, total_tokens: 2 } }));
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
};
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const localLog = [];
const cloudLog = [];
const localServer = await standIn(localLog);
const cloudServer = await standIn(cloudLog);
let PORT = await freePort();
while (PORT === 8787) PORT = await freePort();
const TOKEN = "lantern-follow-up-test-token";
const DEVICE = "paper-lantern-device-token-0123456789";
Object.assign(process.env, {
  APNS_KEY_PATH: "",
  CHAT_AUTO_TITLE: "false",
  CLOUD_LLM_URL: `http://127.0.0.1:${cloudServer.address().port}/v1`,
  CLOUD_MODEL: "test-cloud",
  CLOUD_TOKENS_PER_DAY: "",
  CLOUD_TOKENS_PER_MONTH: "",
  CLOUD_TOKENS_PER_RUN: "",
  DASHBOARD_HOST: "127.0.0.1",
  DASHBOARD_PORT: String(PORT),
  DASHBOARD_TOKEN: TOKEN,
  DEVICE_PORT: "",
  DEVICE_TOKEN: DEVICE,
  EMBEDDINGS_URL: "",
  FAST_LLM_URL: "",
  LLM_RETRIES: "0",
  LOCAL_LLM_URL: `http://127.0.0.1:${localServer.address().port}/v1`,
  LOCAL_MODEL: "test-local",
  MODES_PATH: path.join(root, "modes.json"),
  OPENAI_API_KEY: "test-key",
  POLICY_PATH: policyPath,
  PROFILE_PATH: path.join(root, "profile.md"),
  REFLECT_ENABLED: "false",
  SPINE_DB_PATH: path.join(root, "t.db"),
  THREAD_SUMMARY_ENABLED: "false",
  TRACE_RETENTION_DAYS: "90",
  VISION_LLM_URL: "",
});

const store = await import("../src/memory/store.ts");
const { runTask } = await import("../src/runner.ts");
const f = await import("../src/followup.ts");
const { workReason } = await import("../src/tools/draft.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(74)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const RESULT = "Two rivals changed their prices: Fernhill from 40 to 55, Oakmere from 30 to 33.";
const scheduleId = store.createSchedule("Price watch", "Check the rivals' prices", "every 60 minutes");
const act = (runId, tool, target, output) => store.logAction(runId, { args: {}, tool }, { reversibility: "reversible", summary: "", target }, "executed", output);
/** A finished job, as the scheduler leaves one. */
const job = ({ note = RESULT, outside = false, pin = null, status = "ok", tool = "web_read", trace = true } = {}) => {
  const id = store.startRun({ kind: "schedule", scheduleId, task: "Check the rivals' prices" });
  store.beginRun(id);
  act(id, tool, "https://fernhill.example/prices", "Fernhill plans: 55 a month");
  if (trace) store.saveTrace(id, [{ content: "Check the rivals' prices", role: "user" }]);
  if (pin) store.markRunPrivate(id, pin);
  if (outside) store.markReadOutside(id);
  store.finishRun(id, status, note);
  return id;
};
const reset = () => ((localLog.length = 0), (cloudLog.length = 0));
const ask = async (cid, text = "Which one moved more?") => {
  reset();
  return runTask(text, { conversationId: cid, kind: "chat", tier: "deep" });
};
const sent = (log, s) => log.some((b) => b.includes(s));

console.log("\nA JOB THAT READ NOTHING PRIVATE (the control)");
{
  const run = job();
  const { id: cid } = f.startFollowUp(run);
  check("the thread is not pinned", store.conversationPin(cid), null);
  check("it is named for the job and its day", store.getConversation(cid).title.startsWith("Price watch, "), true);
  const asked = await ask(cid);
  check("the cloud is reachable, and was sent the result", sent(cloudLog, "Fernhill from 40 to 55"), true);
  const messages = JSON.parse(cloudLog[0]).messages;
  const at = messages.findIndex((m) => String(m.content).includes("Fernhill from 40 to 55"));
  check("the record is a user message, not a system one", messages[at].role, "user");
  check("it is tagged untrusted", messages[at].content.includes(`[UNTRUSTED CONTENT from run #${run}]`), true);
  check("it holds the task and what the tools returned", ["Check the rivals' prices", "fernhill.example/prices", "55 a month"].every((s) => messages[at].content.includes(s)), true);
  check("nothing but the question comes after it", at, messages.length - 2);
  check("the turn counts as having read outside content", store.readOutsideFor(asked.runId), true);

  await ask(cid, "And in percent?");
  const second = JSON.parse(cloudLog[0]).messages;
  const record = second.findIndex((m) => String(m.content).includes(`[UNTRUSTED CONTENT from run #${run}]`));
  check("the second turn has the record too, after the history", record > second.findIndex((m) => String(m.content).includes("Which one moved more?")), true);
  check("the system block is the same on both turns", second[0].content === messages[0].content, true);
}

console.log("\nA JOB THAT READ MAIL");
{
  const run = job({ outside: true, pin: { kinds: ["mail"], neverLeaves: false }, tool: "gmail_search" });
  const { id: cid } = f.startFollowUp(run);
  check("the thread holds the run's kinds before anything is asked", store.conversationPin(cid), { kinds: ["mail"], neverLeaves: false });
  check("and that it read outside content", store.rawDb.prepare("SELECT read_outside AS r FROM conversations WHERE id = ?").get(cid).r, 1);
  await ask(cid);
  check("nothing reached the cloud", cloudLog.length, 0);
  check("the local model got the result", sent(localLog, "Fernhill from 40 to 55"), true);
}
{
  const { id: cid } = f.startFollowUp(job({ pin: { kinds: ["meetings"], neverLeaves: true } }));
  check("a sealed run seals the thread", store.conversationPin(cid).neverLeaves, true);
  const old = job();
  store.rawDb.prepare("UPDATE runs SET private = NULL WHERE id = ?").run(old);
  check("a run from before pins were recorded seals it too", store.conversationPin(f.startFollowUp(old).id).neverLeaves, true);
}

console.log("\nWORK MATERIAL STAYS OUT OF GMAIL");
{
  const run = job({ pin: { kinds: ["meetings"], neverLeaves: false }, tool: "meeting_list" });
  const { id: cid } = f.startFollowUp(run);
  const asked = await ask(cid);
  check("a draft from the follow-up is kept as a file", (await workReason(asked.runId)) !== null, true);
  const clean = await ask(f.startFollowUp(job()).id);
  check("one about a public job is not", await workReason(clean.runId), null);
}

console.log("\nIT CAN ONLY PROPOSE A CHANGE TO THE SCHEDULE");
{
  const { id: cid } = f.startFollowUp(job());
  nextCall = { action: "tool", args: { id: scheduleId, task: "Check the prices twice" }, tool: "schedule_update" };
  await ask(cid, "Make that job check twice");
  nextCall = null;
  check("the job is unchanged", store.getSchedule(scheduleId).task, "Check the rivals' prices");
  check("and the change waits for approval", store.pendingConfirmationsForConversation(cid).map((c) => c.tool), ["schedule_update"]);
  // The example policy trusts schedule tools in a live chat, so without the narrowing the job was rewritten with no card.
  const policy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
  check("the policy here does trust them in an ordinary chat", policy.trust.chatAutoTools.includes("schedule_update"), true);
  check("only the schedule tools lose that trust", f.followUpPolicy(policy).trust.chatAutoTools, ["draft"]);
}

console.log("\nWHAT CAN BE ASKED ABOUT");
{
  const running = store.startRun({ kind: "schedule", task: "x" });
  check("not a run still going", f.followUpFor(store.getRun(running)).ok, false);
  const chat = store.startRun({ conversationId: store.createConversation("t"), kind: "chat", task: "x" });
  store.finishRun(chat, "ok", "y");
  check("not a chat turn, which has its own thread", f.followUpFor(store.getRun(chat)).ok, false);
  const parent = job();
  const child = store.startRun({ kind: "subagent", parentRunId: parent, task: "read the page" });
  act(child, "web_read", "https://oakmere.example", "Oakmere: 33 a month");
  store.finishRun(child, "ok", "y");
  check("not a helper", f.followUpFor(store.getRun(child)).ok, false);
  check("whose work is in its parent's record", f.followUpMaterial(parent).includes("Oakmere: 33 a month"), true);
  check("a failed job can be", f.followUpFor(store.getRun(job({ status: "failed" }))), { note: null, ok: true });
  check("no such run", "error" in f.startFollowUp(999_999), true);
}

console.log("\nLONG AND OLD RUNS");
{
  const long = f.followUpMaterial(job({ note: "word ".repeat(4000) }));
  check("a long result is cut, and says how to read on", [long.length < 12_000, long.includes('"offset": 6000')], [true, true]);
  const old = job();
  store.rawDb.prepare("DELETE FROM messages WHERE run_id = ?").run(old);
  check("a pruned trace is said to the person", /full trace has been cleared/.test(f.followUpFor(store.getRun(old)).note), true);
  store.rawDb.prepare("DELETE FROM actions WHERE run_id = ?").run(old);
  check("pruned steps too", /Only its task and result/.test(f.followUpFor(store.getRun(old)).note), true);
  check("and to the model, which is not sent to look for them", [/Only its task and result/.test(f.followUpMaterial(old)), f.followUpMaterial(old).includes("conversation_detail")], [true, false]);
  check("a recent failure with no trace is not called old", f.followUpFor(store.getRun(job({ status: "failed", trace: false }))).note, null);

  const { id: cid } = f.startFollowUp(old);
  check("the thread's line names the job", [f.aboutRun(old).available, f.aboutRun(old).text.includes("Price watch")], [true, true]);
  await ask(cid);
  store.rawDb.prepare("DELETE FROM runs WHERE id = ?").run(old);
  check("once the run is gone the line says so", [f.aboutRun(old).available, f.aboutRun(old).text.includes("cleared")], [false, true]);
  await ask(cid, "Remind me of the result?");
  check("and the next turn still works, told the same", [...cloudLog, ...localLog].some((b) => b.includes("has since been cleared")), true);
}

console.log("\nOVER HTTP");
{
  await import("../src/server.ts");
  const base = `http://127.0.0.1:${PORT}`;
  const call = async (method, route, body, headers = { "X-Dashboard-Token": TOKEN }) => {
    const res = await fetch(base + route, { body: body && JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers }, method });
    return { json: await res.json(), status: res.status };
  };
  // The port opens a moment after the import returns. Wait for it to accept a connection, not for a guessed time.
  const accepts = () =>
    new Promise((resolve) => {
      const socket = net.connect(PORT, "127.0.0.1");
      socket.once("connect", () => (socket.destroy(), resolve(true)));
      socket.once("error", () => resolve(false));
    });
  while (!(await accepts())) await new Promise((r) => setImmediate(r));
  const run = job();
  check("the run screen is told it can ask", (await call("GET", `/api/runs/${run}`)).json.followUp, { note: null, ok: true });
  const made = await call("POST", "/api/conversations", { aboutRunId: run });
  check("a thread is made about it", [made.status, made.json.about_run], [200, run]);
  check("and says which run it is about", (await call("GET", `/api/conversations/${made.json.id}`)).json.aboutRun.id, run);
  check("an ordinary thread says nothing", (await call("GET", `/api/conversations/${(await call("POST", "/api/conversations", {})).json.id}`)).json.aboutRun, null);
  check("a run that cannot be asked about is refused", (await call("POST", "/api/conversations", { aboutRunId: 999_999 })).status, 409);
  // A stolen device token must not become a way to read any run's result.
  const device = await call("POST", "/api/conversations", { aboutRunId: run }, { "X-Device-Token": DEVICE });
  check("a voice device gets a plain thread, not the run", [device.status, device.json.about_run], [200, null]);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
