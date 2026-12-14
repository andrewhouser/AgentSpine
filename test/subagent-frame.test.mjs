/**
 * A background run that pauses for a chat comes back to its OWN delegation context (M1.15, A2).
 *
 * The subagent tool's frame (who is calling, the root whose pin and allowance a child shares, the caller's tool
 * ceiling) and write_file's default folder were one value each for the whole process, set by `runner.ts` at the start
 * of every run. A scheduled run that yielded to a chat (`yieldToPerson`, src/queue.ts) resumed with the chat's values:
 * its next delegation was filed under the chat's finished root, so the child started without the caller's pin (a
 * `deep` child then sent the caller's mail-derived brief to the cloud), its tool ceiling was the chat's "none", and a
 * bare filename landed in the chat's project folder.
 *
 * Two stand-in model servers record what they are sent, as in private-output.test.mjs. Safe to run: throwaway
 * database and folders, loopback ports chosen by the system, no real model. Run with `node test/subagent-frame.test.mjs`.
 */
import "./helpers/example-policy.mjs";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-frame-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
const agentsDir = path.join(root, "agents");
fs.mkdirSync(agentsDir);
fs.writeFileSync(
  path.join(agentsDir, "helper.md"),
  "---\nname: helper\ndescription: A test unit.\ntier: deep\nmaxSteps: 2\ntools: state_get, web_search\n---\n\nAnswer briefly.\n",
);
process.env.AGENTS_DIR = agentsDir;
// One level of onward delegation, for the depth-2 case at the end (the default is 1: units do not delegate).
process.env.SUBAGENT_MAX_DEPTH = "2";

/** Answers queued here are given first (one per request), then "final". */
const queue = [];
const standIn = (log) =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        log.push(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: queue.shift() ?? '{"action":"final","summary":"done"}', role: "assistant" } }],
            usage: { completion_tokens: 5, prompt_tokens: 5, total_tokens: 10 },
          }),
        );
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
const localLog = [];
const cloudLog = [];
const localServer = await standIn(localLog);
const cloudServer = await standIn(cloudLog);
process.env.LOCAL_LLM_URL = `http://127.0.0.1:${localServer.address().port}/v1`;
process.env.FAST_LLM_URL = "";
process.env.VISION_LLM_URL = "";
process.env.OPENAI_API_KEY = "test-key";
process.env.CLOUD_LLM_URL = `http://127.0.0.1:${cloudServer.address().port}/v1`;
process.env.LLM_RETRIES = "0";
process.env.EMBEDDINGS_URL = "";
process.env.CLOUD_TOKENS_PER_DAY = "";
process.env.CLOUD_TOKENS_PER_MONTH = "";
process.env.CLOUD_TOKENS_PER_RUN = "";

const store = await import("../src/memory/store.ts");
const { enqueue, yieldToPerson } = await import("../src/queue.ts");
const { currentFrame, setFrame, subagent } = await import("../src/tools/subagent.ts");
const { setWriteDefault, writeDefaultDir } = await import("../src/tools/write-file.ts");
const { pinRun } = await import("../src/sensitivity.ts");
const { loadPolicy } = await import("../src/config.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(76)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const policy = loadPolicy();
const dirA = path.join(root, "scheduled-job-folder");
const dirB = path.join(root, "chat-project-folder");
const runA = store.startRun({ kind: "schedule", task: "the scheduled job" });
const runB = store.startRun({ kind: "chat", task: "the chat" });

let started;
const aStarted = new Promise((r) => (started = r));
let go;
const bQueued = new Promise((r) => (go = r));
let seen = null;

console.log("\na background run yields to a chat, then delegates");
const a = enqueue(
  async () => {
    // What runner.ts does at the start of a run, and what reading mail does to it.
    setFrame({ budgetRunId: runA, depth: 0, parentRunId: runA, parentTools: ["state_get"] });
    setWriteDefault(dirA);
    pinRun(runA, { kinds: ["mail"] });
    started();
    await bQueued;
    const yielded = await yieldToPerson();
    const frame = currentFrame();
    seen = { folder: writeDefaultDir(), frame: [frame.parentRunId, frame.budgetRunId, frame.parentTools], yielded };
    localLog.length = 0;
    cloudLog.length = 0;
    return subagent.run({ agent: "helper", task: "summarise what the mail said" }, { policy, run: { conversational: false }, runId: runA });
  },
  "background",
  runA,
);
await aStarted;
const b = enqueue(
  async () => {
    setFrame({ budgetRunId: runB, depth: 0, parentRunId: runB, parentTools: [] });
    setWriteDefault(dirB);
  },
  "person",
  runB,
);
go();
await b;
const answer = await a;

check("the scheduled run did yield to the chat", seen.yielded, true);
check("after the chat, its frame is its own: caller, root, tool ceiling", seen.frame, [runA, runA, ["state_get"]]);
check("and so is its folder for a bare filename", seen.folder, dirA);
check("the unit ran", /done/.test(String(answer)), true);
const child = store.rawDb.prepare("SELECT id, parent_run_id FROM runs WHERE kind = 'subagent' ORDER BY id DESC LIMIT 1").get();
check("the child is filed under the run that asked, not the chat", child.parent_run_id, runA);
check("its root is the caller's root", store.rootRunId(child.id), runA);
check("a deep unit under a run that read mail sent nothing to the cloud", cloudLog.length, 0);
check("it went to the local model", localLog.length >= 1, true);
// The unit's own list allows both; the caller's ceiling (state_get only) is what lets one through.
const offered = localLog.join("").split("Available tools:")[1] ?? "";
check("with the caller's tool ceiling: state_get offered, web_search not", [/- state_get:/.test(offered), /- web_search:/.test(offered)], [true, false]);

console.log("\na frame that is not the calling run's own is not trusted");
{
  const other = store.startRun({ kind: "chat", task: "someone else" });
  const unitRun = store.startRun({ kind: "subagent", parentRunId: runA, task: "a unit" });
  setFrame({ budgetRunId: other, depth: 0, parentRunId: other, parentTools: [] });
  const out = await subagent.run({ agent: "helper", task: "x" }, { policy, run: { conversational: true }, runId: unitRun });
  check("a unit's run holding another run's frame may not delegate", /^ERROR: the unit was not started/.test(String(out)), true);
  // A top-level run with no frame of its own (an eval) gets a fresh one for itself, not the stale one.
  const lone = store.startRun({ kind: "chat", task: "an eval" });
  pinRun(lone, { kinds: ["calendar"] });
  cloudLog.length = 0;
  await subagent.run({ agent: "helper", task: "y" }, { policy, run: { conversational: true }, runId: lone });
  const loneChild = store.rawDb.prepare("SELECT id, parent_run_id FROM runs WHERE kind = 'subagent' ORDER BY id DESC LIMIT 1").get();
  check("a top-level run with a stale frame delegates under itself", [loneChild.parent_run_id, store.rootRunId(loneChild.id)], [lone, lone]);
  check("and its unit keeps its pin: nothing to the cloud", cloudLog.length, 0);
}

console.log("\na unit delegates onward: the grandchild shares the root");
{
  const deep = path.join(agentsDir, "relay.md");
  fs.writeFileSync(deep, "---\nname: relay\ndescription: Delegates once.\ntier: deep\nmaxSteps: 3\ntools: subagent, state_get\n---\n\nDelegate.\n");
  const top = store.startRun({ kind: "chat", task: "top" });
  setFrame({ budgetRunId: top, depth: 0, parentRunId: top, parentTools: [] });
  pinRun(top, { kinds: ["mail"] });
  // The relay's model asks for one helper, then finishes; the helper finishes at once.
  queue.push('{"action":"tool","tool":"subagent","args":{"agent":"helper","task":"inner"}}');
  cloudLog.length = 0;
  await subagent.run({ agent: "relay", task: "outer" }, { policy, run: { conversational: true }, runId: top });
  const kids = store.rawDb.prepare("SELECT id, parent_run_id, agent FROM runs WHERE kind = 'subagent' AND id > ? ORDER BY id").all(top);
  check("two units ran: relay, then helper under it", kids.map((k) => k.agent), ["relay", "helper"]);
  check("the helper is filed under the relay, and its root is the top run", [kids[1]?.parent_run_id === kids[0]?.id, store.rootRunId(kids[1]?.id)], [true, top]);
  check("nothing went to the cloud at either depth", cloudLog.length, 0);
}

localServer.close();
cloudServer.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
