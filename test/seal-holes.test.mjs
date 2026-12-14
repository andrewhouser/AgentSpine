/**
 * The M1.4 holes, shut before M1.10 (PLAN-open-work section 22). Run with `node test/seal-holes.test.mjs`.
 *
 * Each was safe only because no cloud provider was accepted for anything. Now one can be, so each place where a
 * project's material marked "never leaves" could travel as merely "private" must carry the seal instead:
 *   1. a tool that reads a marked project's meetings or sources from a run outside the project seals that run,
 *      and says which kinds it read (`privateOutput` returns a mark, not only a boolean);
 *   2. a thread and a run remember the seal and the kinds, not only "private", and a row from before that reads as sealed;
 *   3. a memory written by a sealed run is sealed, and recalling it seals the run that recalls it;
 *   4. reflection, the judge's private branch, dispatch, the summary, retro, rewrite, critique and the knowledge
 *      passes are sealed in code (LEARNING invariant 4);
 *   5. a meeting filed under no project is sealed.
 * Failing before: on 3201745 none of these marks existed (privateOutput was a boolean, local_only a flag).
 * No network, no model: tools are asked for their marks only, never run against a model.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-seal-holes-")));
const dbPath = path.join(root, "t.db");
process.env.SPINE_DB_PATH = dbPath;
process.chdir(root);
process.env.POLICY_PATH = path.join(root, "policy.json");
process.env.LOCAL_LLM_URL = "http://127.0.0.1:9/v1";
process.env.FAST_LLM_URL = "";
process.env.VISION_LLM_URL = "";
process.env.OPENAI_API_KEY = "";
process.env.LLM_RETRIES = "0";
process.env.EMBEDDINGS_URL = "";
process.env.SECRETS_DIR = "/nonexistent/agentspine-test-secrets";
process.env.SETTINGS_DIR = "/nonexistent/agentspine-test-settings";
fs.writeFileSync(process.env.POLICY_PATH, "{}\n");
globalThis.fetch = async () => {
  throw new Error("no network in this test");
};

const src = (rel) => new URL(`../src/${rel}`, import.meta.url).href;
const store = await import(src("memory/store.ts"));
const projects = await import(src("projects/store.ts"));
const meetings = await import(src("meetings/store.ts"));
const sens = await import(src("sensitivity.ts"));
const rag = await import(src("memory/rag.ts"));

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(96)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

// Two projects with invented names: one keeps its default mark, one a person unmarked.
const marked = projects.createProject("Harbor Lights");
const open = projects.createProject("Garden Club");
projects.setProjectNeverLeaves(open, false);
const markedDir = path.join(root, "harbor");
const openDir = path.join(root, "garden");
const elsewhere = path.join(root, "notes");
for (const d of [markedDir, openDir, elsewhere]) fs.mkdirSync(d);
projects.addSource(marked, markedDir);
projects.addSource(open, openDir);

console.log("1. tools say which kinds they read, and seal for a marked project");
const filed = meetings.startMeeting("test", open, "Seed swap");
const sealedMeeting = meetings.startMeeting("test", marked, "Pier repairs");
const unfiled = meetings.startMeeting("test", null, "Hallway chat");
check("a meeting in an unmarked project: meetings, not sealed", sens.outputMark("meeting_list", { id: filed }, null), { kinds: ["meetings"], neverLeaves: false });
check("a meeting in a marked project seals the run that reads it", sens.outputMark("meeting_list", { id: sealedMeeting }, null)?.neverLeaves, true);
check("a listing that could reach a marked or unfiled meeting seals", sens.outputMark("meeting_list", {}, null)?.neverLeaves, true);
check("a file outside every project: files, not sealed", sens.outputMark("read_file", { path: path.join(elsewhere, "a.txt") }, null), { kinds: ["files"], neverLeaves: false });
check("a file in a marked project's source folder: files and sources, sealed", sens.outputMark("read_file", { path: path.join(markedDir, "plan.txt") }, null), {
  kinds: ["files", "sources"],
  neverLeaves: true,
});
check("a file in an unmarked project's folder: files and sources, not sealed", sens.outputMark("read_file", { path: path.join(openDir, "plan.txt") }, null), {
  kinds: ["files", "sources"],
  neverLeaves: false,
});
check("a search over a folder that contains a marked project seals", sens.outputMark("search_files", { path: root, query: "x" }, null)?.neverLeaves, true);
check("a listing of a marked project's folder seals", sens.outputMark("list_dir", { path: markedDir }, null)?.neverLeaves, true);
check("knowledge_search with no project reaches every project: sealed", sens.outputMark("knowledge_search", { query: "x" }, null)?.neverLeaves, true);
check("knowledge_search in the unmarked project: not sealed", sens.outputMark("knowledge_search", { query: "x", projectId: open }, null), {
  kinds: ["meetings", "sources"],
  neverLeaves: false,
});
check("knowledge_claims about the marked project: sealed", sens.outputMark("knowledge_claims", { projectId: marked }, null)?.neverLeaves, true);
check("mail, calendar and memories carry their kind", ["gmail_search", "calendar_upcoming", "memory_recall"].map((t) => sens.outputMark(t, {}, null)?.kinds), [
  ["mail"],
  ["calendar"],
  ["memories"],
]);
check("a tool that says only `true` is private of an unknown kind", sens.outputMark("board_read", {}, null), {});
check("an unknown tool is not private", sens.outputMark("no_such_tool", {}, null), null);

console.log("1b. the loop's pin grows with each mark and keeps the seal");
sens.pinRun(501, { kinds: ["mail"] });
check("a run that read mail holds mail", sens.railFor(501), { kinds: ["mail"], sensitivity: "private" });
sens.pinRun(501, { kinds: ["calendar"] });
check("and then calendar holds both", sens.railFor(501), { kinds: ["calendar", "mail"], sensitivity: "private" });
sens.pinRun(501, sens.outputMark("meeting_list", { id: sealedMeeting }, null));
check("and a marked project's meeting seals it", sens.railFor(501), { neverLeaves: true, sensitivity: "private" });
sens.releaseRun(501);

console.log("2. threads and runs remember the seal and the kinds");
const thread = store.createConversation("t");
const run1 = store.startRun({ conversationId: thread, kind: "chat", task: "read the pier minutes" });
let watched = null;
sens.watchPin(run1, (pin) => {
  watched = pin;
  store.setConversationLocalOnly(thread, pin);
});
sens.pinRun(run1, { kinds: ["meetings"], neverLeaves: true });
check("the watcher is told the pin, kinds and seal", watched, { kinds: ["meetings"], neverLeaves: true });
check("the thread remembers it", store.conversationPin(thread), { kinds: ["meetings"], neverLeaves: true });
check("the run remembers it", store.runPin(run1), { kinds: ["meetings"], neverLeaves: true });
sens.releaseRun(run1);
const thread2 = store.createConversation("t2");
store.setConversationLocalOnly(thread2, { kinds: ["mail"], neverLeaves: false });
check("a thread that read only mail is not sealed", store.conversationPin(thread2), { kinds: ["mail"], neverLeaves: false });
store.setConversationLocalOnly(thread2, { kinds: ["calendar"], neverLeaves: false });
check("a later turn adds its kinds", store.conversationPin(thread2), { kinds: ["calendar", "mail"], neverLeaves: false });
store.setConversationLocalOnly(thread2, { kinds: ["mail"], neverLeaves: true });
store.setConversationLocalOnly(thread2, { kinds: ["mail"], neverLeaves: false });
check("and a seal, once there, is never lifted", store.conversationPin(thread2).neverLeaves, true);
check("an untouched thread has no pin", store.conversationPin(store.createConversation("t3")), null);
// Rows from before the column: local_only and private set, no record of what they held.
const legacyThread = store.createConversation("old");
const legacyRun = store.startRun({ conversationId: null, kind: "chat", task: "old" });
{
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE conversations SET local_only = 1 WHERE id = ?").run(legacyThread);
  db.prepare("UPDATE runs SET private = 1 WHERE id = ?").run(legacyRun);
  db.close();
}
check("a local-only thread from before reads as sealed, of an unknown kind", store.conversationPin(legacyThread), { kinds: ["unknown"], neverLeaves: true });
check("a pinned run from before reads as sealed", store.runPin(legacyRun), { kinds: ["unknown"], neverLeaves: true });
check("reading a sealed past run seals the reader (conversation_detail)", sens.outputMark("conversation_detail", { run_id: run1 }, null), {
  kinds: ["meetings"],
  neverLeaves: true,
});
const plainRun = store.startRun({ conversationId: null, kind: "chat", task: "weather" });
check("a past run that touched nothing private is not private", sens.outputMark("recall_output", { run_id: plainRun }, null), null);
const projThread = store.createConversation("p", open);
const projRun = store.startRun({ conversationId: projThread, kind: "chat", task: "seed list" });
check("a past run in the unmarked project holds its sources and meetings, not sealed", store.runPin(projRun), { kinds: ["meetings", "sources"], neverLeaves: false });

console.log("3. memories carry the seal of the run that wrote them");
const sealedRun = store.startRun({ conversationId: null, kind: "chat", task: "pier" });
sens.pinRun(sealedRun, { kinds: ["meetings"], neverLeaves: true });
sens.releaseRun(sealedRun);
const mailRun = store.startRun({ conversationId: null, kind: "chat", task: "mail" });
sens.pinRun(mailRun, { kinds: ["mail"] });
sens.releaseRun(mailRun);
await rag.remember("The pier opens on the ninth.", "note", { origin: "tool", runId: sealedRun });
await rag.remember("The seed swap moved to Sunday.", "note", { origin: "tool", runId: mailRun });
await rag.remember("Nobody knows where this came from.", "note", { origin: "tool" });
{
  const db = new DatabaseSync(dbPath);
  const rows = db.prepare("SELECT text, sealed FROM memories ORDER BY id").all();
  db.close();
  check("written by a sealed run: sealed (NULL)", rows[0].sealed, null);
  check("written by a run that read only mail: not sealed (0)", rows[1].sealed, 0);
  check("written with no run to show: sealed", rows[2].sealed, null);
}
const seenSealed = { private: false };
await rag.recall("pier opens", 5, 0, seenSealed);
// The memory records no kinds (written by a tool, not a learner), so it reads as `memories` and work context (memory kinds).
check("recalling the sealed one marks the recall sealed", seenSealed, { private: true, neverLeaves: true, kinds: ["memories"], work: true });
{
  const db = new DatabaseSync(dbPath);
  db.prepare("DELETE FROM memories WHERE sealed IS NULL").run();
  db.close();
}
const seenOpen = { private: false };
await rag.recall("seed swap", 5, 0, seenOpen);
check("recalling only the unsealed one does not", [seenOpen.private, seenOpen.neverLeaves === true], [true, false]);

console.log("4. reflection, the learners and the knowledge passes are sealed in code");
const read = (rel) => fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8");
for (const rel of ["reflect.ts", "dispatch.ts", "memory/summarize.ts", "learn/retro.ts", "learn/rewrite.ts", "knowledge/extract.ts", "knowledge/runbook.ts"]) {
  const text = read(rel);
  const privateCalls = (text.match(/sensitivity: "private"/g) ?? []).length;
  check(`${rel}: every private call is sealed`, [privateCalls > 0, (text.match(/neverLeaves: true/g) ?? []).length >= privateCalls], [true, true]);
}
check("judge.ts seals its private branch, and only that", /opts\.sensitivity === "private" \? \{ neverLeaves: true \}/.test(read("judge.ts")), true);
check("critique.ts reaches the model only through the judge", [/\broute\(/.test(read("learn/critique.ts")), /\bjudge\(/.test(read("learn/critique.ts"))], [false, true]);

console.log("5. a meeting filed under no project is sealed");
check("meetingNeverLeaves(null)", projects.meetingNeverLeaves(null), true);
check("a run outside any project is still not sealed by that", projects.projectNeverLeaves(null), false);
check("reading the unfiled meeting seals", sens.outputMark("meeting_list", { id: unfiled }, null)?.neverLeaves, true);
for (const rel of ["meetings/extract.ts", "meetings/coach.ts", "meetings/context.ts", "meetings/whisper.ts"])
  check(`${rel} asks the meeting's mark, not the project's`, /projectNeverLeaves\(/.test(read(rel)), false);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
