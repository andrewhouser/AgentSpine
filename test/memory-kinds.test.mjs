/**
 * Memory kinds (2026-12-14): a memory records which kinds of private material its run held, and recall uses them.
 *
 * C7 made `profile.md` private, and the profile is in nearly every run, so nearly every learned memory became private.
 * Recalling one pinned the next run with the generic `memories` kind and marked it work-private, so its drafts went to a
 * local file instead of Gmail. Now a memory learned from a run that held only the profile (or a picture) pins a later
 * run with `profile` (or `pictures`) and is not work context. Everything that cannot say what it came from fails closed
 * to the old behaviour: `memories`, work-private.
 *
 * Safe to run: a throwaway database and profile, loopback stand-ins on system-chosen ports, no real model.
 * Run with `node test/memory-kinds.test.mjs`.
 */
import "./helpers/example-policy.mjs";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-memory-kinds-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
const profilePath = path.join(root, "profile.md");
process.env.PROFILE_PATH = profilePath;
process.env.MODES_PATH = path.join(root, "modes.json");

let learn = null;
const reply = (body) => {
  if (body.includes("Extract at most")) return JSON.stringify(learn ?? { facts: [] });
  return '{"action":"final","summary":"done"}';
};
const standIn = (log) => {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      log.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: reply(body), role: "assistant" } }],
          usage: { completion_tokens: 10, prompt_tokens: 10, total_tokens: 20 },
        }),
      );
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
};
const localLog = [];
const cloudLog = [];
const localServer = await standIn(localLog);
const cloudServer = await standIn(cloudLog);
Object.assign(process.env, {
  CLOUD_LLM_URL: `http://127.0.0.1:${cloudServer.address().port}/v1`,
  CLOUD_MODEL: "test-cloud",
  CLOUD_TOKENS_PER_DAY: "",
  CLOUD_TOKENS_PER_MONTH: "",
  CLOUD_TOKENS_PER_RUN: "",
  EMBEDDINGS_URL: "",
  FAST_LLM_URL: "",
  LESSON_SAMPLE_RATE: "0",
  LLM_RETRIES: "0",
  LOCAL_LLM_URL: `http://127.0.0.1:${localServer.address().port}/v1`,
  LOCAL_MODEL: "test-local",
  OPENAI_API_KEY: "test-key",
  RECIPE_ENABLED: "true",
  REFLECT_ENABLED: "true",
  VISION_LLM_URL: "",
});

const store = await import("../src/memory/store.ts");
const { rawDb } = store;
const rag = await import("../src/memory/rag.ts");
const l = await import("../src/learn/lessons.ts");
const sk = await import("../src/source-kinds.ts");
const { runTask } = await import("../src/runner.ts");
const { workReason } = await import("../src/tools/draft.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(74)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const has = (log, needle) => log.filter((b) => b.includes(needle)).length;
const profileOn = () => fs.writeFileSync(profilePath, "# About me\n\nTansy Marchbank. Prefers short answers.\n");
const profileOff = () => fs.rmSync(profilePath, { force: true });
/** One turn in a thread of its own: `contextFacts` reads every run in a thread, so one work-private turn would taint the rest. */
const turn = async (task, teach = null, opts = {}) => {
  const cid = opts.conversationId ?? store.createConversation(task, null);
  localLog.length = 0;
  cloudLog.length = 0;
  learn = teach;
  await runTask(task, { conversationId: cid, tier: "deep", ...opts });
  learn = null;
  const runId = rawDb.prepare("SELECT MAX(id) AS id FROM runs WHERE conversation_id = ?").get(cid).id;
  const workPrivate = rawDb.prepare("SELECT work_private FROM runs WHERE id = ?").get(runId).work_private;
  return { cid, pin: store.conversationPin(cid), runId, workPrivate };
};
const memory = (text) => rawDb.prepare("SELECT cloud_safe AS cloudSafe, kinds, sealed FROM memories WHERE text LIKE ?").get(`%${text}%`);
const card = (text) => l.openLessons().cards.find((c) => c.text.includes(text));
const seenFor = async (query) => {
  const seen = { private: false };
  await rag.recall(query, 5, 0, seen);
  return seen;
};
const setKinds = (text, kinds, sealed = 0) =>
  rawDb.prepare("UPDATE memories SET kinds = ?, sealed = ? WHERE text LIKE ?").run(kinds, sealed, `%${text}%`);

console.log("\nthe rule, in one place");
check("profile and pictures are not work context", [sk.isWorkContext(["profile"]), sk.isWorkContext(["pictures", "profile"])], [false, false]);
check("any other kind, none, or an unknown word is", [sk.isWorkContext(["mail", "profile"]), sk.isWorkContext(null), sk.isWorkContext([])], [true, true, true]);
check("a record with an unknown kind reads as none", [sk.memoryKinds('["profile","unknown"]'), sk.memoryKinds("[]"), sk.memoryKinds("not json")], [null, null, null]);
check("a good record is sorted and deduplicated", sk.memoryKinds('["profile","mail","profile"]'), ["mail", "profile"]);

console.log("\na profile-only run's memory records the profile");
profileOn();
{
  const t = await turn("heron plan", { facts: ["The heron plan is called HERON-FACT-1."] });
  check("the run was pinned with profile alone", t.pin?.kinds, ["profile"]);
  check("its fact is private, unsealed, with kinds [profile]", memory("HERON-FACT-1"), { cloudSafe: null, kinds: '["profile"]', sealed: 0 });
  check("the run itself is not work-private (C7)", t.workPrivate, 0);
}
profileOff();

console.log("\nrecalling it pins with profile, not memories, and drafts may go to Gmail");
{
  check("recall reports its kind and no work context", await seenFor("heron plan"), { private: true, kinds: ["profile"], work: false });
  const t = await turn("heron plan");
  check("the local model got the fact; nothing reached the cloud", [has(localLog, "HERON-FACT-1") >= 1, cloudLog.length], [true, 0]);
  // The profile file is gone, so the only thing that can pin this run is the recalled memory.
  check("the run is pinned with profile, not memories", t.pin, { kinds: ["profile"], neverLeaves: false });
  check("it is not work-private", t.workPrivate, 0);
  check("so a draft from it is not kept as a work file", await workReason(t.runId), null);
}

console.log("\na pictures-only memory behaves the same way");
{
  await rag.remember("The ibis plan is called IBIS-FACT-1.", "note", { kinds: ["pictures"], origin: "tool" });
  setKinds("IBIS-FACT-1", '["pictures"]');
  check("recall reports pictures and no work context", await seenFor("ibis plan"), { private: true, kinds: ["pictures"], work: false });
  const t = await turn("ibis plan");
  check("pinned with pictures, not work-private", [t.pin?.kinds, t.workPrivate], [["pictures"], 0]);
}

console.log("\na memory from a run that held mail is still work context");
profileOn();
{
  // A thread that already read mail: its pin carries into the next turn's start, and from there onto what it learns.
  const cid = store.createConversation("mail thread", null);
  store.setConversationLocalOnly(cid, { kinds: ["mail"], neverLeaves: false });
  await turn("kestrel plan", { facts: ["The kestrel plan is called KESTREL-FACT-1."] }, { conversationId: cid });
  check("its fact records mail and profile", memory("KESTREL-FACT-1")?.kinds, '["mail","profile"]');
}
profileOff();
{
  check("recall reports both kinds, and work context", await seenFor("kestrel plan"), { private: true, kinds: ["mail", "profile"], work: true });
  const t = await turn("kestrel plan");
  check("the run is pinned with mail and profile", t.pin?.kinds, ["mail", "profile"]);
  check("and it is work-private", t.workPrivate, 1);
  check("so a draft from it stays a file", typeof (await workReason(t.runId)), "string");
}

console.log("\na memory with no kinds behaves exactly as before");
{
  // The same profile-only memory with its record removed: the negative control for the heron case above.
  setKinds("HERON-FACT-1", null);
  check("recall reports memories and work context", await seenFor("heron plan"), { private: true, kinds: ["memories"], work: true });
  const t = await turn("heron plan");
  check("the run is pinned with memories", t.pin, { kinds: ["memories"], neverLeaves: false });
  check("and it is work-private", t.workPrivate, 1);
  // A row from before the column, written the way old rows were.
  rawDb.prepare("INSERT INTO memories (ts, kind, text, origin) VALUES (?, ?, ?, ?)").run("2026-10-01T00:00:00.000Z", "reflection", "The plover plan is called PLOVER-FACT-1.", "reflection");
  const old = await turn("plover plan");
  check("an old row pins with memories, sealed, and work-private", [old.pin, old.workPrivate], [{ kinds: ["memories"], neverLeaves: true }, 1]);
}

console.log("\na sealed memory stays sealed whatever its kinds");
{
  await rag.remember("The osprey plan is called OSPREY-FACT-1.", "note", { kinds: ["profile"], origin: "tool" });
  setKinds("OSPREY-FACT-1", '["profile"]', null);
  const t = await turn("osprey plan");
  check("the run is sealed", t.pin?.neverLeaves, true);
  check("with the memory's kind", t.pin?.kinds, ["profile"]);
}

console.log("\nthe kinds survive the proposal, the review and the kept memory");
profileOn();
{
  await turn("curlew plan", { facts: ["The curlew plan is called CURLEW-FACT-1."] }, { kind: "schedule" });
  const c = card("CURLEW-FACT-1");
  check("an unattended run's fact waits, with kinds [profile]", rawDb.prepare("SELECT kinds, cloud_safe FROM lesson_proposals WHERE id = ?").get(c?.id), { kinds: '["profile"]', cloud_safe: null });
  await l.answerLesson(c.id, "accept");
  check("kept, the memory has them too", memory("CURLEW-FACT-1"), { cloudSafe: null, kinds: '["profile"]', sealed: 0 });

  await turn("dunlin plan", { facts: [], recipe: { steps: ["open DUNLIN-RECIPE-1", "summarise it"], when: "dunlin plan" } });
  const r = card("DUNLIN-RECIPE-1");
  check("a recipe from a profile-only chat waits with kinds [profile]", rawDb.prepare("SELECT kinds FROM lesson_proposals WHERE id = ?").get(r?.id)?.kinds, '["profile"]');
  await l.answerLesson(r.id, "accept");
  check("kept, the recipe has them too", memory("DUNLIN-RECIPE-1")?.kinds, '["profile"]');

  check("a lesson takes kinds the same way", l.proposeLesson("On a task like grebe, GREBE-LESSON-1.", null, false, ["profile"]), true);
  await l.answerLesson(card("GREBE-LESSON-1").id, "accept");
  check("kept, the lesson has them", memory("GREBE-LESSON-1")?.kinds, '["profile"]');
  check("a cloud-safe proposal records no kinds", [l.proposeLesson("On a task like snipe, SNIPE-LESSON-1.", null, true, ["profile"]), rawDb.prepare("SELECT kinds FROM lesson_proposals WHERE text LIKE ?").get("%SNIPE-LESSON-1%").kinds], [true, null]);
  check("a card with an unknown kind records none", [l.proposeLesson("On a task like teal, TEAL-LESSON-1.", null, false, ["profile", "unknown"]), rawDb.prepare("SELECT kinds FROM lesson_proposals WHERE text LIKE ?").get("%TEAL-LESSON-1%").kinds], [true, null]);
}
profileOff();

console.log("\na person's fix or 'never use for the cloud' drops the kinds");
{
  const id = rawDb.prepare("SELECT id FROM memories WHERE text LIKE ?").get("%IBIS-FACT-1%").id;
  await rag.fixMemory(id, "The ibis plan is called IBIS-FACT-2.");
  check("a fixed memory reads as unknown", memory("IBIS-FACT-2")?.kinds, null);
  const cid = rawDb.prepare("SELECT id FROM memories WHERE text LIKE ?").get("%CURLEW-FACT-1%").id;
  rag.keepMemoryLocal(cid);
  check("so does one kept local", memory("CURLEW-FACT-1")?.kinds, null);
}

console.log("\nan ordinary run's memory stays cloud-safe with no kinds");
{
  await turn("finch plan", { facts: ["The finch plan is called FINCH-FACT-1."] });
  check("cloud-safe, no kinds", memory("FINCH-FACT-1"), { cloudSafe: 1, kinds: null, sealed: 0 });
}

console.log("\na conversation summary holds what its thread held");
{
  const { summarizeConversation } = await import("../src/memory/summarize.ts");
  const summaryOf = (cid) => {
    const title = store.getConversation(cid).title;
    return rawDb.prepare("SELECT cloud_safe AS cloudSafe, kinds, sealed FROM memories WHERE kind = 'conversation' AND text LIKE ?").get(`Conversation "${title}"%`);
  };
  profileOn();
  const a = await turn("plover summary thread");
  profileOff();
  check("the thread was pinned with profile alone", a.pin, { kinds: ["profile"], neverLeaves: false });
  await summarizeConversation(a.cid, { force: true });
  check("its summary is private, unsealed, with kinds [profile]", summaryOf(a.cid), { cloudSafe: null, kinds: '["profile"]', sealed: 0 });

  const b = await turn("dunlin summary thread");
  store.setConversationLocalOnly(b.cid, { kinds: ["mail"], neverLeaves: false });
  await summarizeConversation(b.cid, { force: true });
  check("a thread that read mail gives its summary [mail]", summaryOf(b.cid)?.kinds, '["mail"]');

  const c = await turn("knot summary thread");
  store.setConversationLocalOnly(c.cid, { kinds: ["meetings", "sources"], neverLeaves: true });
  await summarizeConversation(c.cid, { force: true });
  check("a sealed thread's summary stays sealed", summaryOf(c.cid), { cloudSafe: null, kinds: '["meetings","sources"]', sealed: null });

  const d = await turn("stint summary thread");
  check("an unpinned thread", d.pin, null);
  await summarizeConversation(d.cid, { force: true });
  check("gives a summary with no kinds, sealed, as before", summaryOf(d.cid), { cloudSafe: null, kinds: null, sealed: null });
}

console.log(`\n${passed} passed, ${failed} failed`);
localServer.close();
cloudServer.close();
fs.rmSync(root, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
