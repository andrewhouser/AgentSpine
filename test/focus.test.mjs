import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spine-focus-"));
process.env.SPINE_DB_PATH = path.join(tmp, "focus.db");
process.env.EMBEDDINGS_URL = "";
process.env.NOTIFY_ON_CONFIRMATION = "false";
const { focusAction, focusBoard, focusView, saveGoal } = await import("../src/focus.ts");
const { prepareNext } = await import("../src/focus-prep.ts");
const { registry } = await import("../src/tools/index.ts");
const { addClaim, supersede, setClaimSensitive } = await import("../src/knowledge/store.ts");
const { createProject, updateProject } = await import("../src/projects/store.ts");
const { startMeeting, startExtraction, saveExtraction, deleteMeeting } = await import("../src/meetings/store.ts");
const { addTask, updateTask } = await import("../src/tasks/store.ts");
const { createConversation, startRun, finishRun, kvGet, rawDb, updateConversation } = await import("../src/memory/store.ts");
const { setLater } = await import("../src/today.ts");
const now = new Date();
now.setHours(12, 0, 0, 0);
const board = () => focusBoard(now);
const project = (id) => board().ideas.find((i) => i.project === id);
const act = (a) => focusAction(a, now);
assert.deepEqual(board().ideas, []);
const goals = registry.goal_save;
assert.equal(goals.classify({}).alwaysConfirm, true);
assert.equal(goals.checkPolicy({}, {}, { conversational: false }).allowed, false);
assert.match(await goals.run({ title: "not approved" }, {}), /approval/);
assert.equal(board().goals.length, 0);
const { executeCall } = await import("../src/broker.ts");
const { approveConfirmation } = await import("../src/confirmations.ts");
const { loadPolicy } = await import("../src/config.ts");
const run = startRun({ kind: "chat", task: "Save a goal" });
const policy = loadPolicy();
policy.autoExecute.dryRun = false;
const result = await executeCall({ tool: "goal_save", args: { title: "Coach a peer" } }, policy, run, run, {
  conversational: true,
  goal: "Save a goal",
});
assert.equal(result.status, "queued");
assert.equal(board().goals.length, 0);
assert.equal((await approveConfirmation(result.confirmationId, { resume: false })).ok, true);
assert.equal(board().goals[0].title, "Coach a peer");
act({ action: "remove", id: board().goals[0].id, version: 1 });
const start = new Date(2026, 11, 27, 12);
const goal = saveGoal({ title: "Improve escalation handoffs", next: "Shadow two agents", priority: 1, days: 7 }, start);
assert.equal(goal.check, "2027-01-03");
assert.match(focusBoard(new Date(2027, 0, 3)).ideas[0].why, /Check-in due/);
const progress = saveGoal({ id: goal.id, version: 1, progress: "One shadow completed" }, new Date(2027, 0, 4));
assert.equal(progress.check, "2027-01-11");
assert.equal(progress.history[0].note, "One shadow completed");
assert.throws(() => saveGoal({ id: goal.id, version: 1, priority: 3 }), /changed/);
assert.throws(() => saveGoal({ title: "Bad date", check: "2027-02-29" }));
assert.throws(() => saveGoal({ title: "No cadence", days: 0 }));
act({ action: "save", id: goal.id, version: 2, status: "paused" });
assert.equal(board().ideas.length, 0);
act({ action: "remove", id: goal.id, version: 3 });
assert.equal(board().goals.length, 0);

const a = createProject("Escalation handoffs");
const b = createProject("Customer coaching");
const c = createProject("Handoffs escalation dashboard");
const task = addTask({ title: "Decide support owner", projectId: a });
addTask({ title: "Review training", projectId: b });
addTask({ title: "Build the queue", projectId: c });
const original = project(a);
const prior = project(c).score;
act({ action: "more", id: original.id });
assert.ok(project(a).score > original.score);
assert.ok(project(c).score > prior);
assert.equal(project(b).score, prior);
act({ action: "less", id: original.id });
assert.equal(project(a), undefined);
assert.ok(project(c).score < prior);
updateTask(task, { title: "Confirm escalation owner" });
assert.notEqual(project(a).id, original.id);
assert.ok(project(a).score < original.score);
act({ action: "reset" });
assert.equal(project(a).score, original.score);
const follow = saveGoal({ kind: "interest", title: "Escalation handoffs experiments" }, now);
assert.match(project(a).why, /Matches/);
assert.equal(board().ideas.find((i) => i.topic === follow.id).kind, "interest");
const m = startMeeting("test", a, "CX planning");
startExtraction(m, "test");
saveExtraction(m, {
  summary: "A change in direction",
  decisions: [{ text: "Route urgent cases to triage", quote: null, start_ms: 0 }],
  topics: [],
  windows: 1,
  elapsedMs: 20,
});
assert.match(project(a).source, /Route urgent/);
assert.match(project(a).source, /Confirm escalation owner/);
const chat = startRun({ kind: "chat", conversationId: createConversation("planning", a), task: "How should I coach new leads?" });
finishRun(chat, "ok");
assert.match(project(a).source, /coach new leads/);
assert.doesNotMatch(project(b).source, /coach new leads/);
assert.ok(focusView().ideas.length <= 3);
const text = await registry.focus_review.run({ id: project(a).id });
assert.match(text, /^\[UNTRUSTED CONTENT/);
assert.doesNotMatch(text, /Review training/);
let generated;
await prepareNext(now, async (idea) => {
  generated = idea.id;
  return "A working draft";
});
assert.equal(board().ideas.find((i) => i.id === generated).draft, "A working draft");
assert.doesNotMatch(kvGet("focus:prep:v1").value, /working draft/);
act({ action: "toggle", enabled: false });
assert.ok(board().ideas.every((i) => !i.prepared));
await prepareNext(now, async () => assert.fail("disabled"));
act({ action: "toggle", enabled: true });
await new Promise((r) => setImmediate(r));
await prepareNext(now, async (idea) => {
  act({ action: "dismiss", id: idea.id });
  return "Discard this";
});
act({ action: "reset" });
assert.ok(board().ideas.every((i) => i.draft !== "Discard this"));
deleteMeeting(m);
assert.doesNotMatch(project(a).source, /Route urgent/);
setLater("task:" + task, now);
assert.doesNotMatch(project(a).source, /Confirm escalation owner/);
setLater("task:" + task, now, true);
updateTask(task, { status: "done" });
assert.equal(project(a).kind, "review");
updateProject(a, { archived: true });
assert.equal(project(a), undefined);
const fact = (text) =>
  addClaim({
    kind: "decision",
    text,
    passage: text,
    projectId: b,
    method: "manual",
    reviewState: "reviewed",
    sourceKind: "manual",
    sourceRef: "team",
  });
const earlier = fact("Route to Tier 1");
const current = fact("Route to Tier 2");
supersede(earlier, current);
assert.match(project(b).source, /Route to Tier 2/);
assert.doesNotMatch(project(b).source, /Route to Tier 1/);
assert.match(project(b).why, /Updated decision/);
setClaimSensitive(current, true);
assert.doesNotMatch(project(b).source, /Route to Tier/);
assert.ok(focusView().ideas.some((i) => i.kind === "interest"));
const scoped = await registry.focus_review.run({}, { run: { projectId: b } });
assert.doesNotMatch(scoped, /Build the queue/);
const hobby = createConversation("Film photography workflow");
const earlierChat = startRun({ kind: "chat", task: "Which lens?", conversationId: hobby });
finishRun(earlierChat, "ok");
rawDb.prepare("UPDATE runs SET started=? WHERE id=?").run(new Date(+now - 2 * 86400000).toISOString(), earlierChat);
const recentChat = startRun({
  kind: "chat",
  task: "Which stock?",
  conversationId: createConversation("Film photography supplies"),
});
finishRun(recentChat, "ok");
assert.ok(board().ideas.some((i) => i.title === "Film photography"));
assert.ok(!board().goals.some((i) => i.title === "Film photography"));
updateConversation(hobby, { archived: true });
assert.ok(!board().ideas.some((i) => i.title === "Film photography"));
fs.rmSync(tmp, { recursive: true, force: true });
console.log("Focus, goal coaching, interest feedback and proactive work passed");
