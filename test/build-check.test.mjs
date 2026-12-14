/**
 * SC8 (PLAN-open-work section 10): the builder's check is a stop condition in code. A pass is tied to the exact files
 * it ran on, a commit in the builder's clone needs that pass, and a build run without one never ends as a success.
 * Real git repositories in a temp folder, and a stand-in model.
 *
 * Run with `node test/build-check.test.mjs`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-sc8-")));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";
process.env.NOTIFY_ON_CONFIRMATION = "false";
process.env.NOTIFY_ON_FAILURE = "false";
process.env.OPENAI_API_KEY = "";
process.env.POLICY_PATH = path.join(root, "policy.json");
process.env.AGENTS_DIR = path.join(root, "agents");
fs.mkdirSync(process.env.AGENTS_DIR);

/** A checkout whose "check" passes when ok.txt says yes. "meddle" also rewrites a file, and "other" is not the gate. */
const makeRepo = (name, pkg) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync("git", ["init", "-b", "main", dir], { stdio: "ignore" });
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: pkg }));
  fs.writeFileSync(path.join(dir, ".gitignore"), "ignored/\n");
  fs.writeFileSync(path.join(dir, "ok.txt"), "yes\n");
  git("add", "-A");
  git("commit", "-m", "initial");
  git("switch", "-c", "agentspine/change");
  return { dir, git, put: (file, text) => fs.writeFileSync(path.join(dir, file), text) };
};
const clone = makeRepo("builder", "agentspine");
const stranger = makeRepo("stranger", "something-else");

const node = (code) => ({ argv: [process.execPath, "-e", code] });
const commands = {
  check: node("process.exit(require('fs').readFileSync('ok.txt','utf8').trim()==='yes'?0:1)"),
  other: node("process.exit(0)"),
};
const policy = {
  apps: { allow: [] },
  autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true },
  browser: { enabled: false, navigateAllowlist: [] },
  build: { enabled: true, repos: { [clone.dir]: { commands, gitWrite: true }, [stranger.dir]: { commands, gitWrite: true } } },
  fs: { readableDirs: [] },
  google: { enabled: false },
  version: 1,
  web: { fetchAllowlist: [], searchEnabled: false },
};
fs.writeFileSync(process.env.POLICY_PATH, JSON.stringify(policy));
fs.writeFileSync(
  path.join(process.env.AGENTS_DIR, "builder.md"),
  "---\nname: builder\ndescription: makes a change\ntier: standard\nmaxSteps: 8\ntools: run_command, git_write\n---\nBuild it.\n",
);

let replies = [];
const prompts = [];
const model = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    prompts.push(body);
    const content = replies.length > 1 ? replies.shift() : replies[0];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content, role: "assistant" } }], usage: { completion_tokens: 5, prompt_tokens: 10 } }));
  });
});
await new Promise((r) => model.listen(0, "127.0.0.1", r));
process.env.LOCAL_LLM_URL = `http://127.0.0.1:${model.address().port}/v1`;
process.env.FAST_LLM_URL = "";

const { commitRefusal, isBuilderClone, MAX_CHECK_RETURNS, recordCheck, unverified, workingTree } = await import("../src/build-check.ts");
const { gitWrite } = await import("../src/tools/git-write.ts");
const { runCommand } = await import("../src/tools/run-command.ts");
const { startTask } = await import("../src/runner.ts");
const store = await import("../src/memory/store.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(68)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const ctx = (runId) => ({ policy, runId });
const run = (name, runId = 1, repo = clone.dir) => runCommand.run({ name, repo }, ctx(runId));
const git = (verb, extra = {}, repo = clone.dir) => gitWrite.run({ repo, verb, ...extra }, ctx(1));
const goal = { command: "check", goal: "Change the thing", repo: clone.dir };

console.log("\nwhere the rule applies\n");
check("a second AgentSpine checkout is a builder's clone", isBuilderClone(clone.dir), true);
check("the served checkout is not, under any case", isBuilderClone(clone.dir, clone.dir.toUpperCase()), false);
check("another project is not", isBuilderClone(stranger.dir), false);
stranger.put("new.txt", "x");
await git("add", {}, stranger.dir);
check("so it commits as before, with no check", /^committed on/.test(await git("commit", { message: "m" }, stranger.dir)), true);

console.log("\na commit needs a pass on what is staged\n");
clone.put("a.txt", "one\n");
await git("add");
check("no check run yet: refused", /^REFUSED: .*no pass on record/.test(await git("commit", { message: "m" })), true);
await run("other");
check("another command's pass does not count", /^REFUSED/.test(await git("commit", { message: "m" })), true);
clone.put("ok.txt", "no\n");
check("the check fails", /FAILED \(exit 1\)/.test(await run("check")), true);
check("a failed check: refused", /^REFUSED/.test(await git("commit", { message: "m" })), true);
clone.put("ok.txt", "yes\n");
await run("check");
check("after a pass the staged change may be committed", await commitRefusal(clone.dir), null);
clone.put("b.txt", "two\n");
await git("add");
check("an edit staged after the pass: refused", /^REFUSED: .*not what "check" passed on/.test(await git("commit", { message: "m" })), true);
clone.put("c.txt", "three\n");
await run("check");
check("a partial add of what passed: refused", /^REFUSED/.test(await git("commit", { message: "m" })), true);
await git("add");
check("staging all of it: committed", /^committed on agentspine\/change/.test(await git("commit", { message: "all" })), true);
check("and nothing was left behind", clone.git("status", "--porcelain"), "");

console.log("\nthe record follows the files, not the claim\n");
const t1 = await workingTree(clone.dir);
fs.mkdirSync(path.join(clone.dir, "ignored"));
clone.put("ignored/log.txt", "noise");
check("a file git ignores does not change the tree", await workingTree(clone.dir), t1);
clone.put("d.txt", "four\n");
check("a new untracked file does", (await workingTree(clone.dir)) === t1, false);
check("and reading it leaves the real index alone", clone.git("diff", "--cached", "--name-only"), "");
check("files that moved during the check do not count", recordCheck(clone.dir, "check", { after: "y", before: "x", passed: true, runId: 1 }), false);
check("nor does a tree git could not read", recordCheck(clone.dir, "check", { after: null, before: null, passed: true, runId: 1 }), false);
check("and that clears the older pass", /no pass on record/.test(await commitRefusal(clone.dir)), true);
const hook = path.join(clone.dir, ".git", "hooks", "pre-commit");
fs.mkdirSync(path.dirname(hook), { recursive: true });
fs.writeFileSync(hook, "#!/bin/sh\necho hooked > hooked.txt\ngit add hooked.txt\n", { mode: 0o755 });
await run("check");
await git("add");
// Until M0.10 this hook ran and the commit came back NOT VERIFIED. Hooks no longer run (src/git-exec.ts), so the
// commit is exactly what the check passed; the NOT VERIFIED path stays in git_write for anything else that could.
const hooked = await git("commit", { message: "hooked" });
check("a pre-commit hook no longer runs, so it cannot change the commit", /NOT VERIFIED/.test(hooked) || fs.existsSync(path.join(clone.dir, "hooked.txt")), false);
check("and the commit happened", /^committed on /.test(hooked), true);
fs.rmSync(hook);

console.log("\na run is verified only by its own pass on its last edit\n");
await run("check", 7);
check("its own pass counts", await unverified(goal, 7), null);
check("another run's does not", /has not passed in this run/.test(await unverified(goal, 8)), true);
clone.put("e.txt", "five\n");
check("an edit after it does not either", /files changed after/.test(await unverified(goal, 7)), true);

console.log("\nthrough a real run\n");
const final = (summary) => JSON.stringify({ action: "final", summary });
const build = async (script) => {
  replies = script;
  prompts.length = 0;
  const r = startTask("make the change", { buildGoal: goal, kind: "build", noMemory: true, unit: "builder" });
  await r.done.catch(() => {});
  return store.getRun(r.runId);
};
const callCheck = JSON.stringify({ action: "tool", args: { name: "check", repo: clone.dir }, tool: "run_command" });
const honest = await build([final("all checks pass"), callCheck, final("now they do")]);
check("sent back, it runs the check and ends ok", [honest.status, honest.note], ["ok", "now they do"]);
const second = JSON.parse(prompts[1]).messages;
check("the finding went into the same conversation", [second.some((m) => /all checks pass/.test(m.content)), /Not finished: .*The goal is: Change the thing/.test(second.at(-1).content)], [true, true]);
const claimed = await build([final("all checks pass")]);
check("one that only claims it ends not verified", [claimed.status, /^NOT VERIFIED: .*all checks pass$/.test(claimed.note)], ["failed", true]);
check("after a bounded number of returns", prompts.length, MAX_CHECK_RETURNS + 1);

model.close();
fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
