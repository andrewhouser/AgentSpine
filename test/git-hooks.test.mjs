/**
 * M0.10: no git command AgentSpine runs lets the repository's hooks run, except a push the owner approved with the
 * hooks' fingerprint on the card. Run with `node test/git-hooks.test.mjs`.
 *
 * Against real throwaway repositories whose every hook appends its name to a marker file, because the only proof a
 * hook did not run is that it left nothing behind. Each case first shows that plain git DOES run that hook here, so
 * an empty marker means "turned off" and not "never wired". The push goes to a bare repo on disk: no network.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const SRC = path.join(here, "..", "src");

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-hooks-")));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
// Every git_write command has the live control files put back around it (M1.15 B5); point those into the temp folder.
for (const name of ["POLICY_PATH", "MODES_PATH", "PROFILE_PATH", "MEETING_MOVES_PATH"]) process.env[name] ??= path.join(root, "live", name);
// A global git config of the test's own, so a hook defined there is in play, and the machine's own is not read.
const globalConfig = path.join(root, "gitconfig-global");
fs.writeFileSync(globalConfig, "");
process.env.GIT_CONFIG_GLOBAL = globalConfig;
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.EMBEDDINGS_URL = "";
process.env.NOTIFY_ON_CONFIRMATION = "false";

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

// ---- 1. No git spawn in src/ goes around src/git-exec.ts ----------------------------------------------------------
console.log("\nevery git command in src/ goes through src/git-exec.ts\n");
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
// A "git" literal as a program name (`execFile("git", …)`, `spawn('git')`), or a shell line that starts with git.
const GIT_PROGRAM = /["'`]git["'`]\s*[,)]/;
const GIT_SHELL = /\b(exec|execSync|spawn|spawnSync)\s*\(\s*["'`]git\s/;
const spawners = walk(SRC)
  .filter((f) => {
    const text = fs.readFileSync(f, "utf8");
    return GIT_PROGRAM.test(text) || GIT_SHELL.test(text);
  })
  .map((f) => path.relative(path.join(SRC, ".."), f));
check("the scanner sees the helper itself", spawners.includes("src/git-exec.ts"), true);
check("and nothing else spawns git", spawners.filter((f) => f !== "src/git-exec.ts"), []);
// `runHooks` is the one door to running a repository's hooks; only the helper and git_write's approved push may name it.
check("only git_write's push lets hooks run", walk(SRC).filter((f) => /\brunHooks\b/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(path.join(SRC, ".."), f)).sort(), [
  "src/git-exec.ts",
  "src/tools/git-write.ts",
]);
check("the scanner catches a shell line too", GIT_SHELL.test('execSync("git push origin")'), true);

// ---- 2. The real thing ----------------------------------------------------------------------------------------------
const marker = path.join(root, "marker");
// The first word of each line: git appends a hook's arguments to a config hook's command, so its echo carries them.
const ran = () => (fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").split("\n").filter(Boolean).map((l) => l.split(" ")[0]).sort() : []);
const clear = () => fs.rmSync(marker, { force: true });

const plain = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const writeHook = (repo, name, line = name) => {
  const file = path.join(repo, ".git", "hooks", name);
  fs.writeFileSync(file, `#!/bin/sh\necho ${line} >> "${marker}"\n`);
  fs.chmodSync(file, 0o755);
};
const FILE_HOOKS = ["pre-commit", "commit-msg", "post-commit", "post-checkout", "pre-push", "reference-transaction", "post-index-change"];

const makeRepo = (name) => {
  const repo = path.join(root, name);
  const remote = path.join(root, `${name}-remote.git`);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["init", "-q", "--bare", remote]);
  plain(repo, "config", "user.email", "test@example.invalid");
  plain(repo, "config", "user.name", "Test Person");
  plain(repo, "config", "commit.gpgsign", "false");
  plain(repo, "remote", "add", "origin", remote);
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  plain(repo, "add", "-A");
  plain(repo, "commit", "-q", "-m", "initial");
  return repo;
};

// Whether this git has config hooks at all (they are new; check:linux's container git may predate them).
const probe = makeRepo("probe");
plain(probe, "config", "hook.probe.command", `echo probe >> "${marker}"`);
plain(probe, "config", "--add", "hook.probe.event", "pre-commit");
fs.writeFileSync(path.join(probe, "a.txt"), "two\n");
plain(probe, "commit", "-q", "-am", "probe");
const configHooksExist = ran().includes("probe");
clear();
console.log(`\n(${plain(probe, "--version")}; config hooks ${configHooksExist ? "supported" : "not supported, so their cases are skipped"})`);

const repo = makeRepo("work");
for (const h of FILE_HOOKS) writeHook(repo, h);
// Config hooks: one whose name holds "=" (which `-c` cannot turn off), one switched on explicitly, one in global config.
plain(repo, "config", "hook.we=ird.command", `echo cfg-weird >> "${marker}"`);
for (const ev of ["pre-commit", "pre-push", "reference-transaction"]) plain(repo, "config", "--add", "hook.we=ird.event", ev);
plain(repo, "config", "hook.loud.command", `echo cfg-loud >> "${marker}"`);
plain(repo, "config", "hook.loud.event", "pre-commit");
plain(repo, "config", "hook.loud.enabled", "true");
execFileSync("git", ["config", "--file", globalConfig, "hook.global-one.command", `echo cfg-global >> "${marker}"`]);
execFileSync("git", ["config", "--file", globalConfig, "--add", "hook.global-one.event", "pre-commit"]);
execFileSync("git", ["config", "--file", globalConfig, "--add", "hook.global-one.event", "pre-push"]);

console.log("\nplain git runs every one of them here (the control)\n");
clear();
fs.writeFileSync(path.join(repo, "a.txt"), "control\n");
plain(repo, "add", "a.txt");
plain(repo, "commit", "-q", "-m", "control");
const control = ran();
for (const h of ["pre-commit", "commit-msg", "post-commit", "reference-transaction", "post-index-change"]) check(`plain commit ran ${h}`, control.includes(h), true);
if (configHooksExist) for (const h of ["cfg-weird", "cfg-loud", "cfg-global"]) check(`plain commit ran config hook ${h}`, control.includes(h), true);
clear();

// Imported only now, so the module sees the test's GIT_CONFIG_GLOBAL from the start.
const { git, gitSync, hooksFingerprint, configHookNames } = await import("../src/git-exec.ts");
const { gitWrite } = await import("../src/tools/git-write.ts");
const { gitStatus } = await import("../src/tools/git-status.ts");

console.log("\nconfig hook names are read whole\n");
check("a name with dots, spaces and = survives", configHookNames("hook.a.b c=d.command\necho x\0hook.a.b c=d.event\npre-push\0hook.z.event\npre-commit\0"), [
  "a.b c=d",
  "z",
]);
check("a key with no name is not a hook", configHookNames("hook.command\nx\0"), []);

console.log("\nthrough src/git-exec.ts, nothing runs\n");
const offPolicy = { build: { enabled: true, repos: { [repo]: { allowPush: true, defaultBranch: "main", gitWrite: true } } }, git: { repoDirs: [root] } };
const ctx = { policy: offPolicy, runId: null };

clear();
await git(repo, ["status", "--porcelain"]);
fs.writeFileSync(path.join(repo, "a.txt"), "helper\n");
await git(repo, ["add", "a.txt"]);
await git(repo, ["commit", "-q", "-m", "through the helper"]);
check("a commit through git() ran no hook", ran(), []);
gitSync(repo, ["rev-parse", "HEAD"]);
check("gitSync ran no hook", ran(), []);

const steps = [
  ["branch", { branch: "agentspine/hook-test", repo, verb: "branch" }],
  ["add", { paths: ["a.txt"], repo, verb: "add" }, () => fs.writeFileSync(path.join(repo, "a.txt"), "agent edit\n")],
  ["commit", { message: "agent commit", repo, verb: "commit" }],
  ["stash", { repo, verb: "stash" }, () => fs.writeFileSync(path.join(repo, "a.txt"), "to stash\n")],
  ["switch", { branch: "main", repo, verb: "switch" }],
  ["switch back", { branch: "agentspine/hook-test", repo, verb: "switch" }],
  ["push", { repo, verb: "push" }],
];
for (const [label, args, before] of steps) {
  before?.();
  clear();
  const out = await gitWrite.run(args, ctx);
  check(`git_write ${label} ran no hook`, ran(), []);
  if (label === "commit") check("and the commit happened", /committed on agentspine\/hook-test/.test(out), true);
  if (label === "push") check("and the push happened", plain(path.join(root, "work-remote.git"), "branch", "--list", "agentspine/hook-test").includes("hook-test"), true);
}
clear();
await gitStatus.run({ path: repo }, ctx);
check("git_status ran no hook", ran(), []);

console.log("\nan inherited -c cannot switch a hook back on\n");
process.env.GIT_CONFIG_PARAMETERS = `'hook.inherited.command'='echo cfg-inherited >> "${marker}"' 'hook.inherited.event'='pre-commit' 'core.hookspath'='${path.join(repo, ".git", "hooks")}'`;
fs.writeFileSync(path.join(repo, "a.txt"), "inherited\n");
await git(repo, ["add", "a.txt"]);
clear();
await git(repo, ["commit", "-q", "-m", "inherited config"]);
check("no hook ran with GIT_CONFIG_PARAMETERS set by whoever started us", ran(), []);
delete process.env.GIT_CONFIG_PARAMETERS;

// ---- 3. hooks: "approved" --------------------------------------------------------------------------------------------
console.log('\nhooks: "approved" — a push runs them only as fingerprinted on the card\n');
const onPolicy = { build: { enabled: true, repos: { [repo]: { allowPush: true, defaultBranch: "main", gitWrite: true, hooks: "approved" } } } };
const fromCard = { policy: onPolicy, queuedByRunId: null, runId: null };
const now = hooksFingerprint(repo);
check("the fingerprint is a sha256", /^[0-9a-f]{64}$/.test(now.digest), true);
check("it names the hooks that would run", FILE_HOOKS.every((h) => now.hooks.includes(h)), true);
if (configHooksExist) check("and the config hooks, by name", ["hook.we=ird", "hook.loud", "hook.global-one"].every((h) => now.hooks.includes(h)), true);
check("it is stable", hooksFingerprint(repo).digest, now.digest);

const bare = onPolicy.build.repos[repo];
const unnamed = gitWrite.checkPolicy(onPolicy, { repo, verb: "push" });
check("a push that does not name the hooks is denied", unnamed.allowed, false);
check("and the refusal gives the value to name", unnamed.reason.includes(now.digest), true);
check("naming them is allowed", gitWrite.checkPolicy(onPolicy, { hooksSha256: now.digest, repo, verb: "push" }).allowed, true);
check("a wrong value is denied", gitWrite.checkPolicy(onPolicy, { hooksSha256: "0".repeat(64), repo, verb: "push" }).allowed, false);
const card = gitWrite.classify({ hooksSha256: now.digest, repo, verb: "push" });
check("the card always shows (no auto-approval)", card.alwaysConfirm, true);
check("the card says hooks will run and which", /RUNS THIS REPO'S HOOKS .*pre-push/.test(card.summary), true);
check("a push in an off repo still never pins the card", gitWrite.classify({ repo, verb: "push" }).alwaysConfirm, undefined);
check("naming hooks in an off repo is denied (its card would say they run)", gitWrite.checkPolicy(offPolicy, { hooksSha256: now.digest, repo, verb: "push" }).allowed, false);
check("hooks: true is not approved", gitWrite.checkPolicy({ build: { ...onPolicy.build, repos: { [repo]: { ...bare, hooks: true } } } }, { repo, verb: "push" }).allowed, true);
fs.writeFileSync(path.join(repo, "a.txt"), "approved repo commit\n");
plain(repo, "-c", "core.hooksPath=/dev/null", "add", "a.txt");
clear();
await gitWrite.run({ message: "approved repo commit", repo, verb: "commit" }, { policy: onPolicy, runId: null });
check("approved touches only push: a commit there still runs no hook", ran(), []);

clear();
const direct = await gitWrite.run({ hooksSha256: now.digest, repo, verb: "push" }, { policy: onPolicy, runId: null });
check("a push not from a card is refused", /^REFUSED/.test(direct), true);
check("and ran nothing", ran(), []);

clear();
const pushed = await gitWrite.run({ hooksSha256: hooksFingerprint(repo).digest, repo, verb: "push" }, fromCard);
check("the approved push happened", /with its approved hooks/.test(pushed), true);
check("and ran pre-push", ran().includes("pre-push"), true);
if (configHooksExist) check("and the config pre-push hooks", ["cfg-global", "cfg-weird"].every((h) => ran().includes(h)), true);

const approved = hooksFingerprint(repo).digest;
writeHook(repo, "pre-push", "pre-push-changed");
clear();
check("a hook changed after the card: the approval re-check denies", gitWrite.checkPolicy(onPolicy, { hooksSha256: approved, repo, verb: "push" }).allowed, false);
const changed = await gitWrite.run({ hooksSha256: approved, repo, verb: "push" }, fromCard);
check("and the push itself refuses", /^REFUSED: .*changed/.test(changed), true);
check("running nothing", ran(), []);
writeHook(repo, "pre-push");
check("putting it back restores the fingerprint", hooksFingerprint(repo).digest, approved);

fs.writeFileSync(path.join(repo, ".git", "hooks", "helper.sh"), "echo not a hook name\n");
check("any new file in the hooks folder changes it", hooksFingerprint(repo).digest === approved, false);
fs.rmSync(path.join(repo, ".git", "hooks", "helper.sh"));
fs.chmodSync(path.join(repo, ".git", "hooks", "pre-push"), 0o644);
check("so does the executable bit", hooksFingerprint(repo).digest === approved, false);
fs.chmodSync(path.join(repo, ".git", "hooks", "pre-push"), 0o755);
plain(repo, "config", "hook.later.command", "true");
check("so does a new hook.* config entry", hooksFingerprint(repo).digest === approved, false);
plain(repo, "config", "--remove-section", "hook.later");
check("(and removing it restores it)", hooksFingerprint(repo).digest, approved);

console.log("\na hook that cannot be read fails the push\n");
fs.symlinkSync(path.join(root, "nowhere"), path.join(repo, ".git", "hooks", "pre-rebase"));
let threw = false;
try {
  hooksFingerprint(repo);
} catch {
  threw = true;
}
check("a dangling link is unknown, not absent", threw, true);
check("checkPolicy denies", gitWrite.checkPolicy(onPolicy, { hooksSha256: approved, repo, verb: "push" }).allowed, false);
clear();
check("run refuses", /^REFUSED: could not read/.test(await gitWrite.run({ hooksSha256: approved, repo, verb: "push" }, fromCard)), true);
check("and ran nothing", ran(), []);
fs.rmSync(path.join(repo, ".git", "hooks", "pre-rebase"));
if (process.getuid?.() !== 0) {
  // Root reads a mode-000 file anyway, so this case means nothing in check:linux's container.
  fs.chmodSync(path.join(repo, ".git", "hooks", "post-commit"), 0o000);
  check("a file it may not read is refused too", gitWrite.checkPolicy(onPolicy, { hooksSha256: approved, repo, verb: "push" }).allowed, false);
  fs.chmodSync(path.join(repo, ".git", "hooks", "post-commit"), 0o755);
}
check("back to readable, back to allowed", gitWrite.checkPolicy(onPolicy, { hooksSha256: approved, repo, verb: "push" }).allowed, true);

const big = makeRepo("big");
const bigHooks = path.join(root, "big-hooks");
fs.mkdirSync(bigHooks);
for (let i = 0; i < 501; i++) fs.writeFileSync(path.join(bigHooks, `f${i}`), "x");
plain(big, "config", "core.hooksPath", bigHooks);
let tooBig = false;
try {
  hooksFingerprint(big);
} catch {
  tooBig = true;
}
check("a hooks folder too big to be one is unknown, not read", tooBig, true);

const empty = makeRepo("empty");
fs.rmSync(path.join(empty, ".git", "hooks"), { force: true, recursive: true });
check("no hooks folder at all is a known answer", /^[0-9a-f]{64}$/.test(hooksFingerprint(empty).digest), true);

// ---- 4. Through the real broker and the real approval ---------------------------------------------------------------
console.log("\nthrough the broker: the card cannot be skipped, and an approval re-checks the hooks\n");
{
  const store = await import("../src/memory/store.ts");
  const { executeCall } = await import("../src/broker.ts");
  const { approveConfirmation } = await import("../src/confirmations.ts");
  const brokered = makeRepo("brokered");
  writeHook(brokered, "pre-push");
  // Chat trust for git_write: without the pin, this push would run without a card.
  const brokerPolicy = {
    autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true },
    build: { enabled: true, repos: { [brokered]: { allowPush: true, gitWrite: true, hooks: "approved" } } },
    trust: { chatAutoTools: ["git_write"] },
  };
  // The approval reads the policy from disk, as the dashboard does.
  fs.mkdirSync(path.dirname(process.env.POLICY_PATH), { recursive: true });
  fs.writeFileSync(process.env.POLICY_PATH, JSON.stringify(brokerPolicy));
  const chatRun = { conversational: true, goal: "push my branch" };
  const ask = async () => {
    const runId = store.startRun({ kind: "chat", task: "push" });
    return executeCall({ args: { hooksSha256: hooksFingerprint(brokered).digest, repo: brokered, verb: "push" }, tool: "git_write" }, brokerPolicy, runId, runId, chatRun);
  };

  clear();
  const first = await ask();
  check("a trusted chat push that runs hooks still queues", first.status, "queued");
  writeHook(brokered, "pre-push", "pre-push-swapped");
  const swapped = await approveConfirmation(first.confirmationId, { resume: false });
  check("approving after a hook changed does not push", [swapped.ok, store.getConfirmation(first.confirmationId)?.state], [false, "rejected"]);
  check("and no hook ran", ran(), []);

  writeHook(brokered, "pre-push");
  const second = await ask();
  check("asked again, it queues again", second.status, "queued");
  const ok = await approveConfirmation(second.confirmationId, { resume: false });
  check("approving the unchanged hooks pushes", [ok.ok, store.getConfirmation(second.confirmationId)?.state], [true, "done"]);
  check("and runs the approved pre-push", ran().includes("pre-push"), true);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
fs.rmSync(root, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
