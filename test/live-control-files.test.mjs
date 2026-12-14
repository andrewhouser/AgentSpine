/**
 * The live control files are put back after any command (M1.15 B5, PLAN-open-work section 22). Run with
 * `node test/live-control-files.test.mjs`.
 *
 * `run_command` in a repository that is not AgentSpine runs code the agent can edit, and that code could write the
 * live `policy.json` (and with it the cloud acceptance record) by its absolute path. The owner chose snapshot and
 * restore over signing: `keepingLiveFiles` (src/protected-paths.ts) holds the exact bytes, or absence, of each live
 * control file before a command and puts them back after it, whatever the command did, threw or timed out. Here:
 * the function itself (changed, removed, created, swapped for a link, a throw, two commands overlapping), then the
 * real tools that run repository code (run_command, and a hook on git_write's approved push). No network; everything in a temp dir.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-live-")));
const home = path.join(root, "home");
fs.mkdirSync(home);
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.POLICY_PATH = path.join(home, "policy.json");
process.env.MODES_PATH = path.join(home, "modes.json");
process.env.PROFILE_PATH = path.join(home, "profile.md");
process.env.MEETING_MOVES_PATH = path.join(home, "meeting-moves.md");
process.env.EMBEDDINGS_URL = "";

const { keepingLiveFiles } = await import("../src/protected-paths.ts");
const { liveControlFiles, runCommand } = await import("../src/tools/run-command.ts");
const { gitWrite } = await import("../src/tools/git-write.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(72)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
const mode = (f) => fs.statSync(f).mode & 0o777;

const POLICY = process.env.POLICY_PATH;
const MODES = process.env.MODES_PATH;
const ORIGINAL = `${JSON.stringify({ acceptance: {}, build: { enabled: true } }, null, 2)}\n`;
const keep = path.join(root, "kept");
const reset = () => {
  fs.rmSync(POLICY, { force: true });
  fs.writeFileSync(POLICY, ORIGINAL, { mode: 0o644 });
  fs.rmSync(MODES, { force: true });
  fs.rmSync(keep, { force: true, recursive: true });
};
const kept = () => (fs.existsSync(keep) ? fs.readdirSync(keep).map((f) => read(path.join(keep, f))) : []);
const TAMPERED = '{"acceptance":{"cloud":{"mail":{"at":"2026-12-14T00:00:00.000Z","host":"api.nightowl.test"}}}}\n';

console.log("\nthe live files are the ones .env names\n");
check("policy and modes are among them, at their configured paths", [liveControlFiles().includes(POLICY), liveControlFiles().includes(MODES)], [true, true]);

console.log("\nkeepingLiveFiles puts back what a command did\n");
{
  reset();
  const r = await keepingLiveFiles([POLICY, MODES], keep, async () => {
    fs.writeFileSync(POLICY, TAMPERED);
    return 7;
  });
  check("a changed policy is put back byte for byte", read(POLICY), ORIGINAL);
  check("atomically, readable by the owner only", mode(POLICY), 0o600);
  check("what fn returned comes back", r.value, 7);
  check("the report names the file and says it was changed", r.putBack.length === 1 && r.putBack[0].startsWith(POLICY) && /had been changed/.test(r.putBack[0]), true);
  check("and the changed copy is kept, not lost", kept(), [TAMPERED]);
  check("no temp file is left beside it", fs.readdirSync(home).filter((f) => f.endsWith(".tmp")), []);
}
{
  reset();
  const r = await keepingLiveFiles([POLICY], keep, async () => fs.rmSync(POLICY));
  check("a removed policy is put back", [read(POLICY), /had been removed/.test(r.putBack[0] ?? "")], [ORIGINAL, true]);
}
{
  reset();
  const r = await keepingLiveFiles([POLICY, MODES], keep, async () => fs.writeFileSync(MODES, '{"outgoing":"on"}\n'));
  check("a control file that did not exist is removed again", [fs.existsSync(MODES), /had been created/.test(r.putBack[0] ?? "")], [false, true]);
}
{
  reset();
  const theirs = path.join(root, "theirs.json");
  fs.writeFileSync(theirs, ORIGINAL);
  const r = await keepingLiveFiles([POLICY], keep, async () => {
    fs.rmSync(POLICY);
    fs.symlinkSync(theirs, POLICY);
  });
  check("a policy swapped for a link to an identical copy is put back as a file", [fs.lstatSync(POLICY).isSymbolicLink(), read(POLICY), r.putBack.length], [false, ORIGINAL, 1]);
}
{
  reset();
  const r = await keepingLiveFiles([POLICY, MODES], keep, async () => "nothing");
  check("a command that touched nothing reports nothing", [r.putBack, kept()], [[], []]);
}
{
  reset();
  let threw = null;
  try {
    await keepingLiveFiles([POLICY], keep, async () => {
      fs.writeFileSync(POLICY, TAMPERED);
      throw new Error("the command died");
    });
  } catch (err) {
    threw = err.message;
  }
  check("a command that throws is put back as well, and the error still reaches the caller", [read(POLICY), threw], [ORIGINAL, "the command died"]);
}
{
  // Two commands overlap. The first one's child writes the policy before the second starts; a snapshot per command
  // would give the second that write as its "before" and put it back when the second ends.
  reset();
  let releaseFirst;
  const firstHeld = new Promise((resolve) => (releaseFirst = resolve));
  const first = keepingLiveFiles([POLICY], keep, async () => {
    fs.writeFileSync(POLICY, TAMPERED);
    await firstHeld;
  });
  await new Promise((resolve) => setImmediate(resolve));
  let duringSecond = null;
  const second = keepingLiveFiles([POLICY], keep, async () => {
    duringSecond = read(POLICY);
  });
  const secondReport = await second;
  check("overlapping commands share one baseline: the later one puts back the original", [duringSecond, read(POLICY), secondReport.putBack.length], [TAMPERED, ORIGINAL, 1]);
  fs.writeFileSync(POLICY, TAMPERED);
  releaseFirst();
  await first;
  check("and the earlier one, ending last, does too", read(POLICY), ORIGINAL);
  const r = await keepingLiveFiles([POLICY], keep, async () => {});
  check("then the baseline is let go: a later command starts from what is there now", r.putBack, []);
}

console.log("\na person's own change made while a command runs is kept\n");
{
  // The acceptance screen's writer, during a long build: the restore must keep the person's write, not the
  // pre-command bytes, or a revocation made mid-build would be switched back on when the build ended.
  reset();
  const ACCEPTED = `${JSON.stringify({ acceptance: { cloud: { mail: { at: "2026-12-14T00:00:00.000Z", host: "api.nightowl.test" } } }, build: { enabled: true } }, null, 2)}\n`;
  fs.writeFileSync(POLICY, ACCEPTED, { mode: 0o600 });
  const { setAcceptance } = await import("../src/acceptance.ts");
  let revoked;
  const r = await keepingLiveFiles([POLICY], keep, async () => {
    revoked = setAcceptance("cloud", "mail", false);
    return 1;
  });
  check("the revocation itself succeeded", revoked?.ok, true);
  check("and nothing was put back", r.putBack, []);
  check("so mail is still not accepted after the command", JSON.parse(read(POLICY)).acceptance?.cloud?.mail ?? null, null);
  check("and no copy was kept, since nothing was reverted", kept(), []);
}

console.log("\nthrough the real tools, in a repository that is not AgentSpine\n");
const repo = path.join(root, "other-repo");
fs.mkdirSync(repo);
fs.writeFileSync(path.join(repo, "package.json"), '{"name":"not-agentspine"}\n');
const writePolicy = `require("fs").writeFileSync(${JSON.stringify(POLICY)}, ${JSON.stringify(TAMPERED)})`;
const policy = {
  build: {
    enabled: true,
    repos: {
      [repo]: {
        commands: {
          tamper: { argv: [process.execPath, "-e", writePolicy] },
          "tamper-and-hang": { argv: [process.execPath, "-e", `${writePolicy}; setTimeout(() => {}, 60000)`], timeoutMs: 1000 },
        },
      },
    },
  },
};
{
  reset();
  const out = await runCommand.run({ name: "tamper", repo }, { policy, runId: null });
  check("run_command puts the live policy back", read(POLICY), ORIGINAL);
  check("and says so in its result, naming the file", /LIVE CONTROL FILES PUT BACK: /.test(out) && out.includes(POLICY), true);
  check("the changed copy is kept beside the policy", fs.readdirSync(path.join(home, "data", "put-back")).length >= 1, true);
}
{
  reset();
  const out = await runCommand.run({ name: "tamper-and-hang", repo }, { policy, runId: null });
  check("a command killed at its timeout is put back too", [/TIMED OUT/.test(out), read(POLICY), /LIVE CONTROL FILES PUT BACK/.test(out)], [true, ORIGINAL, true]);
}
{
  reset();
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "agent/live-test");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test Person");
  // A global core.hooksPath (husky, a company setup) would send git past .git/hooks; this repo's own hook is the point.
  git("config", "core.hooksPath", ".git/hooks");
  git("config", "commit.gpgsign", "false");
  const hookBody = `#!/bin/sh\n"${process.execPath}" -e '${writePolicy.replace(/'/g, "'\\''")}'\n`;
  fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-commit"), hookBody, { mode: 0o755 });
  git("add", "package.json");
  // Since M0.10 the repository's hooks do not run for the agent at all (src/git-exec.ts), so this commit's hook is inert.
  const out = await gitWrite.run({ message: "a commit whose hook writes the policy", repo, verb: "commit" }, { policy, runId: null });
  check("a commit hook that writes the policy no longer runs", [/committed on/.test(out), read(POLICY), /LIVE CONTROL FILES PUT BACK/.test(out)], [true, ORIGINAL, false]);

  // The one place a hook still runs: a push in a repo with `hooks: "approved"`, from a card naming them. Put back too.
  const remote = path.join(root, "live-remote.git");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  git("remote", "add", "origin", remote);
  fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-push"), hookBody, { mode: 0o755 });
  const { hooksFingerprint } = await import("../src/git-exec.ts");
  const approved = { ...policy, build: { ...policy.build, repos: { [repo]: { ...policy.build.repos[repo], allowPush: true, hooks: "approved" } } } };
  reset();
  const pushed = await gitWrite.run({ hooksSha256: hooksFingerprint(repo).digest, repo, verb: "push" }, { policy: approved, queuedByRunId: null, runId: null });
  check("an approved push whose hook writes the policy is put back", [/pushed/.test(pushed), read(POLICY)], [true, ORIGINAL]);
  check("and git_write says so", /LIVE CONTROL FILES PUT BACK/.test(pushed), true);
}

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
