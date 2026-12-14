#!/usr/bin/env node
/**
 * prove.mjs <test-file> --base <ref>   (PLAN-open-work M0.14)
 *
 * Proves that a test catches the fix it was written with: the test must FAIL on <ref> (the code before the fix) and
 * PASS on the current working tree. A test that passes on both proves nothing about the fix.
 *
 * How: a detached git worktree of <ref> in the OS temp dir, the HEAD version of the test file copied into it (the
 * working-tree copy if the file is not in HEAD yet), the main checkout's node_modules symlinked in, then
 * `node <test-file>` there (expect failure), then the same on the working tree (expect pass). The worktree is removed
 * afterwards, on failure and on SIGINT/SIGTERM too. Nothing in the main working tree is modified.
 *
 * Limitation: only the test file itself is copied. A fixture the test needs that did not exist at <ref> (a new file
 * under test/fixtures, a new helper module) is missing there, and the base run then crashes (exit 3). That is
 * reported as "failed before the assertion", never as a proof.
 *
 * Exit codes:
 *   0  proved: failed on base with an assertion failure, passed on head
 *   1  did not prove: it passed on base (so it does not catch the fix), or it failed on head
 *   2  could not start: bad arguments, ref not found, test file not found, or the worktree could not be made
 *   3  failed before the assertion: the test crashed on base (import error, missing module, uncaught exception)
 *      instead of failing a check. A crash is not a proof: the test may be failing for a reason unrelated to the fix.
 *
 * "Failed an assertion" means: non-zero exit and either a `FAIL` line in the output (the suites' own check() helper
 * prints `  FAIL  label ...`, plus a final "N passed, M failed") or a node:assert AssertionError. Anything else that
 * exits non-zero is a crash.
 *
 * Git runs with hooks off (`-c core.hooksPath=/dev/null`, see src/git-exec.ts for why). Binds no port itself; the
 * test runs with the same SETTINGS_DIR/SECRETS_DIR as `npm test`.
 *
 * This does not replace the full `npm run check` before a commit.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const git = (args, cwd) =>
  spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", maxBuffer: 64_000_000 });

function usage(msg) {
  if (msg) console.error(`prove: ${msg}`);
  console.error("usage: node scripts/prove.mjs <test-file> --base <ref>");
  process.exit(2);
}

const args = process.argv.slice(2);
let testArg = null;
let base = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--base") base = args[++i];
  else if (args[i].startsWith("--base=")) base = args[i].slice(7);
  else if (args[i].startsWith("-")) usage(`unknown option ${args[i]}`);
  else if (testArg === null) testArg = args[i];
  else usage("more than one test file");
}
if (!testArg || !base) usage("a test file and --base <ref> are both required");

const top = git(["rev-parse", "--show-toplevel"], process.cwd());
if (top.status !== 0) usage("not inside a git repository");
const root = top.stdout.trim();
const abs = path.resolve(process.cwd(), testArg);
const rel = path.relative(root, abs);
if (rel.startsWith("..") || path.isAbsolute(rel)) usage("the test file is outside the repository");
if (!fs.existsSync(abs)) usage(`no such file: ${testArg}`);
if (git(["rev-parse", "--verify", "--quiet", `${base}^{commit}`], root).status !== 0) usage(`ref not found: ${base}`);

const testEnv = {
  ...process.env,
  SETTINGS_DIR: "/nonexistent/agentspine-test-settings",
  SECRETS_DIR: "/nonexistent/agentspine-test-secrets",
};

function runTest(cwd) {
  const r = spawnSync(process.execPath, [rel], { cwd, env: testEnv, encoding: "utf8", maxBuffer: 64_000_000, timeout: 600_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const failLines = out.split("\n").filter((l) => /^\s*FAIL\b/.test(l)).length;
  const passLines = out.split("\n").filter((l) => /^\s*PASS\b/.test(l)).length;
  const assertion = failLines > 0 || /AssertionError/.test(out);
  return { code: r.status ?? (r.signal ? 128 : 1), out, failLines, passLines, assertion };
}

const tail = (s, n = 25) => s.trim().split("\n").slice(-n).map((l) => `    ${l}`).join("\n");

const wt = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-prove-"));
let made = false;
function cleanup() {
  if (made) {
    git(["worktree", "remove", "--force", wt], root);
    made = false;
  }
  fs.rmSync(wt, { recursive: true, force: true });
  git(["worktree", "prune"], root);
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    cleanup();
    process.exit(2);
  });
}

let exit = 2;
try {
  // mkdtemp made the directory; worktree add wants it absent or empty, and empty is fine.
  const add = git(["worktree", "add", "--detach", wt, base], root);
  if (add.status !== 0) {
    console.error(`prove: could not make a worktree of ${base}:\n${add.stderr}`);
    exit = 2;
    throw new Error("worktree");
  }
  made = true;

  const head = git(["show", `HEAD:${rel.split(path.sep).join("/")}`], root);
  const testSrc = head.status === 0 ? head.stdout : fs.readFileSync(abs, "utf8");
  if (head.status !== 0) console.log(`note: ${rel} is not in HEAD; using the working-tree copy`);
  else if (fs.readFileSync(abs, "utf8") !== head.stdout) console.log(`note: ${rel} has uncommitted changes; the base run uses the HEAD version, the head run the working tree`);
  fs.mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true });
  fs.writeFileSync(path.join(wt, rel), testSrc);
  const nm = path.join(root, "node_modules");
  if (fs.existsSync(nm) && !fs.existsSync(path.join(wt, "node_modules"))) fs.symlinkSync(nm, path.join(wt, "node_modules"), "dir");

  console.log(`base ${base}: running ${rel} in a temporary worktree (expecting failure)`);
  const b = runTest(wt);
  if (b.code === 0) {
    console.log(`NOT PROVEN: ${rel} passes on ${base} (${b.passLines} PASS lines); it does not catch the fix.`);
    exit = 1;
  } else if (!b.assertion) {
    console.log(`FAILED BEFORE THE ASSERTION: ${rel} crashed on ${base} (exit ${b.code}, no FAIL line); last output:\n${tail(b.out)}`);
    exit = 3;
  } else {
    console.log(`  failed on base as wanted: exit ${b.code}, ${b.failLines} FAIL line(s), ${b.passLines} PASS`);
    console.log("head: running the same test on the working tree (expecting pass)");
    const h = runTest(root);
    if (h.code === 0) {
      console.log(`PROVEN: ${rel} fails on ${base} and passes on the working tree.`);
      exit = 0;
    } else {
      console.log(`NOT PROVEN: ${rel} also fails on the working tree (exit ${h.code}); last output:\n${tail(h.out)}`);
      exit = 1;
    }
  }
} catch (e) {
  if (e?.message !== "worktree") console.error(`prove: ${e?.stack ?? e}`);
  exit = 2;
} finally {
  cleanup();
}
process.exit(exit);
