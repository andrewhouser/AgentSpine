/**
 * Every tool says whether what it returns is private, and the gaps the M1.15 read found stay closed.
 *
 * A tool that leaves out `privateOutput` reads as "not private", and before M1.15 that is how the Mac calendar, a file
 * looked at as an image, the digest, the task list, a build's output, stored state and recipes all left their runs
 * unpinned: a later turn, a fallback, a critique or a reflection of such a run could go to a cloud provider with the
 * material in it. Now leaving it out fails here, so a new tool has to say `false` on purpose.
 *
 * Also here, because each is one small check on the same rail: write_file refuses the policy where .env puts it (B4),
 * kinds imply private in `mayCarry` (C1), a provider's error code is bounded and a model failure is not quoted to a
 * phone (C3), the model clients do not follow redirects (C4), the notify judge gets the run's rail (B3), the digest
 * does not quote sealed material, and a critique of a pinned run stays local.
 *
 * Safe to run: a throwaway database and policy, loopback stand-ins on system-chosen ports, no real model.
 * Run with `node test/tool-marks.test.mjs`.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-marks-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
// A policy somewhere other than the checkout's root, as POLICY_PATH can put it (B4).
const policyPath = path.join(root, "elsewhere", "policy.json");
fs.mkdirSync(path.dirname(policyPath));
fs.copyFileSync(new URL("../policy.example.json", import.meta.url), policyPath);
process.env.POLICY_PATH = policyPath;
const modesPath = path.join(root, "elsewhere", "modes.json");
process.env.MODES_PATH = modesPath;
process.env.EMBEDDINGS_URL = "";
// A model that refuses every call and quotes the request back in its error, the way some servers do (C3).
const CANARY = "the-copper-invoice-from-elm-street";
const quoting = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.writeHead(400, { "content-type": "application/json" });
      // The part it quotes is the private part, first, as an error pointing at the offending text would.
      const quoted = body.includes(CANARY) ? CANARY : body.slice(0, 200);
      res.end(JSON.stringify({ error: { message: `cannot process the text near "${quoted}"`, type: "invalid_request_error" } }));
    });
  });
  s.listen(0, "127.0.0.1", () => resolve(s));
});
process.env.LOCAL_LLM_URL = `http://127.0.0.1:${quoting.address().port}/v1`;
process.env.FAST_LLM_URL = "";
process.env.VISION_LLM_URL = "";
process.env.OPENAI_API_KEY = "";
process.env.LLM_RETRIES = "0";
process.env.NOTIFY_ON_FAILURE = "true";

const { registry } = await import("../src/tools/index.ts");
const { outputMark } = await import("../src/sensitivity.ts");
const store = await import("../src/memory/store.ts");
await import("../src/memory/rag.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(78)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

console.log("\nevery registered tool states privateOutput, false included");
{
  const silent = Object.values(registry)
    .filter((t) => !Object.hasOwn(t, "privateOutput") || t.privateOutput === undefined)
    .map((t) => t.name)
    .sort();
  check("no tool leaves it out", silent, []);
  check("an MCP tool states it too (src/mcp/register.ts)", /^\s*privateOutput,$/m.test(src("src/mcp/register.ts")), true);
}

console.log("\nthe tools the read found unmarked");
{
  const mark = (tool, args = {}) => outputMark(tool, args, null);
  check("mac_control list_events holds calendar", mark("mac_control", { action: "list_events" }), { kinds: ["calendar"] });
  check("mac_control list_reminders is private, of no kind that can be accepted", mark("mac_control", { action: "list_reminders" }), {});
  check("mac_control open_app returns nothing private", mark("mac_control", { action: "open_app", app: "Notes" }), null);
  const loose = path.join(root, "loose.png");
  check("look_at_file holds files", mark("look_at_file", { path: loose })?.kinds, ["files"]);
  check("git_status holds files", mark("git_status", { path: root })?.kinds, ["files"]);
  check("run_command holds files", mark("run_command", { repo: root, name: "test" })?.kinds, ["files"]);
  const projects = await import("../src/projects/store.ts");
  projects.addSource(projects.createProject("Lantern Works", ""), root, "path");
  check("a build inside a project folder marked never leaves is sealed", mark("run_command", { repo: root })?.neverLeaves, true);
  check("digest holds memories, and what it cannot name", mark("digest")?.kinds, ["memories", "unknown"]);
  check("task_list holds meetings and unknown", mark("task_list")?.kinds, ["meetings", "unknown"]);
  check("task_list is sealed while a project is marked never leaves", mark("task_list")?.neverLeaves, true);
  for (const t of ["state_get", "recipe_use", "recipe_list", "browser"]) check(`${t} is private, of no acceptable kind`, mark(t), {});
  check("style_for holds mail (it is learned from sent mail)", mark("style_for")?.kinds, ["mail"]);
  check("a public tool stays unpinned", mark("weather"), null);
}

console.log("\nthe digest does not quote sealed material");
{
  const { buildDigest } = await import("../src/digest.ts");
  const ts = new Date().toISOString();
  const add = (text, cloudSafe, sealed) =>
    store.rawDb.prepare("INSERT INTO memories (ts, kind, text, cloud_safe, sealed) VALUES (?, 'note', ?, ?, ?)").run(ts, text, cloudSafe, sealed);
  // The digest says "nothing happened" without a run, and quotes the first three memories.
  store.finishRun(store.startRun({ task: "a plain run" }), "ok", "done");
  add("the harbour lease renews in march", 1, 0);
  add("the copper invoice is overdue", 0, 1);
  add("plain fact from a private run", 0, 0);
  const text = buildDigest({ hours: 24 });
  check("a cloud-safe memory is quoted", text.includes("the harbour lease renews in march"), true);
  check("a sealed memory is not", text.includes("the copper invoice is overdue"), false);
  check("a private but unsealed memory still is (the tool's own mark pins the run)", text.includes("plain fact from a private run"), true);
  check("and the withheld one is counted, not dropped", (text.match(/not shown: it comes from material marked never leaves/g) ?? []).length, 1);
  store.rawDb.exec("DELETE FROM memories");
  add("the quarry meeting moved", 0, null);
  check("nor one from before the seal column (reads as sealed)", buildDigest({ hours: 24 }).includes("the quarry meeting moved"), false);
  const failedRun = store.startRun({ task: "summarise the sealed folder" });
  store.markRunPrivate(failedRun, { kinds: [], neverLeaves: true });
  store.finishRun(failedRun, "failed", "could not read the sealed ledger");
  const again = buildDigest({ hours: 24 });
  check("a failed sealed run's task and note are not quoted", [again.includes("summarise the sealed folder"), again.includes("sealed ledger")], [false, false]);
}

console.log("\na critique of a pinned run stays local");
{
  const critique = src("src/learn/critique.ts");
  check("no hand-kept list of tool names", /SENSITIVE_TOOLS/.test(critique), false);
  check("it reads the run tree's recorded pin", /store\.runTreeIsPinned\(runId\)/.test(critique), true);
  check("and every tool that declares privateOutput", /privateOutputTools\(\)/.test(critique), true);
}

console.log("\nB4: write_file refuses the policy and the modes where .env puts them");
{
  const { isControlFile } = await import("../src/tools/write-file.ts");
  fs.writeFileSync(modesPath, "{}");
  check("the policy at POLICY_PATH is a control file", isControlFile(policyPath), true);
  check("the modes at MODES_PATH is a control file", isControlFile(modesPath), true);
  check("a file beside them is not", isControlFile(path.join(root, "elsewhere", "notes.md")), false);
}

console.log("\nB3: the notify judge gets the run's rail");
check("its sensitivity follows the run's pin", /sensitivity: ctx\?\.runId == null \|\| store\.runPin\(ctx\.runId\) != null \? "private" : "normal"/.test(src("src/tools/notify.ts")), true);

console.log("\nC1: kinds imply private on the rail");
{
  const { mayCarry } = await import("../src/providers.ts");
  const cloud = { class: "cloud", provider: "cloud" };
  const none = () => false;
  check("content naming mail but labelled normal does not reach an unaccepted cloud", mayCarry(cloud, { kinds: ["mail"], sensitivity: "normal" }, undefined, none), false);
  check("content that is normal and names nothing does", mayCarry(cloud, { sensitivity: "normal" }, undefined, none), true);
  check("never-leaves is no, whatever the word beside it", mayCarry(cloud, { neverLeaves: true, sensitivity: "normal" }, undefined, () => true), false);
}

console.log("\nC3: a provider's code is bounded, and a model failure is not pushed word for word");
{
  const { cleanCode, errorCode } = await import("../src/llm.ts");
  check("a real code passes", errorCode({ error: { code: "rate_limit_exceeded" } }), "rate_limit_exceeded");
  check("a sentence does not", errorCode({ error: { code: "your message about the copper invoice was too long" } }), null);
  check("nor a very long word", cleanCode("x".repeat(65)), null);
  check("the type stands in when the code is not one", errorCode({ error: { code: "a b", type: "overloaded_error" } }), "overloaded_error");
  const { runTask } = await import("../src/runner.ts");
  await runTask(`check the ledger: ${CANARY}`, { kind: "schedule" }).catch(() => {});
  // The push is admitted to the outbox (src/outbox.ts) before it goes anywhere; read what it would say.
  await new Promise((r) => setTimeout(r, 300));
  const pushed = store.rawDb.prepare("SELECT title, body FROM outbox WHERE title LIKE 'Run failed%' ORDER BY id DESC LIMIT 1").get();
  check("the failed scheduled run was pushed", Boolean(pushed), true);
  check("its body does not quote what the model server sent back", String(pushed?.body).includes(CANARY), false);
  // The title is the task, which a person wrote (or a schedule did); that is the push's job and unchanged here.
}

console.log("\nC4: a model endpoint's redirect is not followed");
{
  for (const [f, re] of [
    ["src/llm.ts", /fetchOptions: \{ redirect: "error" \}/],
    ["src/llm.ts", /stream: true[\s\S]{0,400}redirect: "error"/],
    ["src/memory/rag.ts", /redirect: "error"/],
    ["src/senses/voice.ts", /redirect: "error"/],
    ["src/comfy.ts", /\/upload\/image`, \{[^}]*redirect: "error"/],
    ["src/comfy.ts", /\/prompt`[\s\S]{0,300}redirect: "error"/],
  ])
    check(`${f}: ${String(re).slice(1, 40)}`, re.test(src(f)), true);

  const hits = [];
  const elsewhere = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      hits.push(req.url);
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  const judged = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      req.resume();
      res.writeHead(307, { location: `http://127.0.0.1:${elsewhere.address().port}${req.url}` });
      res.end();
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { clientFor } = await import("../src/llm.ts");
  const client = clientFor(`http://127.0.0.1:${judged.address().port}/v1`, "sk-test");
  const outcome = await client.chat.completions.create({ messages: [{ content: "the copper invoice", role: "user" }], model: "m" }).then(
    () => "answered",
    () => "refused",
  );
  check("the SDK client refuses a 307 instead of re-sending the body", outcome, "refused");
  check("and nothing reached the address it pointed at", hits, []);
  judged.close();
  elsewhere.close();
}

quoting.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
