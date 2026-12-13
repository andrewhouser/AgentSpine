/**
 * `npm run check` on a clean copy of this checkout, on the Mac or in a Linux container
 * (PLAN-open-work.md section 22, M0.9; decided 2026-12-13 to do this locally, not in a cloud CI).
 *
 *   npm run check:clean     the copy, on this Mac
 *   npm run check:linux     the copy, in a node:24 Linux container (Docker must be running)
 *
 * Why a copy: a check in the working folder can pass because of what only this machine has, such as
 * the gitignored runtime files (policy.json, profile.md, .env, spine.db) or a stray build output.
 * The copy holds the tracked files plus untracked files that are not ignored, as they are in the
 * working tree now, so uncommitted work is checked too and nothing personal goes in.
 *
 * Why every suite runs: `npm test` is one `&&` chain that stops at the first failing suite, and the
 * Linux list M0.9 asks for needs all of them. So the steps run one by one and the failures are
 * listed at the end. Linux is also where a downloadable server will have to run (PLATFORM.md
 * section 11); a suite that cannot pass there is skipped by platform inside the suite (M6.5).
 *
 * Both runs use TZ=UTC: the Macs run in America/New_York, and a suite that passes only in one zone
 * is a bug that a user elsewhere would find first. Linux uses Node 24, the `engines` floor.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const linux = args.includes("--linux");
const here = args.includes("--here");
const logArg = args.indexOf("--log");
// Long enough for the slowest suite (the Swift screen suites compile on a Mac), short enough that a
// suite waiting on a binary Linux lacks shows up as a failure instead of a hung run.
const STEP_TIMEOUT_MS = 5 * 60_000;
const IMAGE = "node:24-bookworm";

const repo = path.resolve(import.meta.dirname, "..");

/** Copy tracked and untracked-but-not-ignored files into a fresh temporary folder. */
function cleanCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-check-"));
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: repo, encoding: "utf8" });
  let n = 0;
  for (const rel of listed.split("\0").filter(Boolean)) {
    const from = path.join(repo, rel);
    // A tracked file deleted in the working tree is listed but gone, which is what a commit would see.
    if (!fs.existsSync(from) || fs.statSync(from).isDirectory()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(from, path.join(dir, rel));
    n++;
  }
  console.log(`copied ${n} files to ${dir}`);
  return dir;
}

/** Run typecheck, both lints and every suite in `npm test`, one by one, in `dir`. */
function runAll(dir, logFile) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const suites = pkg.scripts.test.split("&&").map((s) => s.trim()).filter(Boolean);
  const steps = [["typecheck", "npm run typecheck"], ["lint", "npm run lint"], ["lint:css", "npm run lint:css"], ...suites.map((s) => [s.replace(/^node /, ""), s])];
  const log = fs.openSync(logFile, "w");
  const failed = [];
  for (const [name, cmd] of steps) {
    const started = Date.now();
    const r = spawnSync(cmd, { cwd: dir, shell: true, encoding: "utf8", env: { ...process.env, TZ: "UTC" }, timeout: STEP_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    const how = r.error?.code === "ETIMEDOUT" ? "timed out" : r.status === 0 ? "ok" : `exit ${r.status ?? r.signal}`;
    fs.writeSync(log, `\n===== ${name}: ${how} (${secs}s)\n${r.stdout ?? ""}${r.stderr ?? ""}`);
    if (how !== "ok") failed.push(`${name} (${how})`);
    process.stdout.write(how === "ok" ? "." : `\n  FAILED  ${name} (${how})\n`);
  }
  fs.closeSync(log);
  console.log(`\n\n${steps.length - failed.length} of ${steps.length} steps passed. Full output: ${logFile}`);
  if (failed.length) console.log(`Failed:\n${failed.map((f) => `  ${f}`).join("\n")}`);
  return failed.length === 0;
}

if (here) {
  // Inside the container (or any machine): the current folder is already the copy.
  process.exit(runAll(process.cwd(), logArg >= 0 ? args[logArg + 1] : path.join(process.cwd(), "check-clean.log")) ? 0 : 1);
}

const dir = cleanCopy();
const out = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-check-out-"));
const logFile = path.join(out, linux ? "check-linux.log" : "check-clean.log");
let ok;

if (!linux) {
  execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit" });
  ok = runAll(dir, logFile);
} else {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
  } catch {
    console.error("Docker is not running. Start Docker Desktop, then run this again.");
    process.exit(2);
  }
  // The copy is mounted read-only and copied again inside, so nothing is written back to this Mac
  // except the log, and the suites run as the image's ordinary `node` user: as root, the suites
  // that expect a permission error would pass or fail for the wrong reason. node_modules is
  // installed inside, since the Mac's has macOS binaries. ffmpeg and git are what the suites need
  // beyond Node; git is already in the image.
  const inner = [
    "set -e",
    "apt-get update -qq && apt-get install -y -qq ffmpeg >/dev/null",
    // The npm cache volume is created owned by root the first time.
    "cp -a /src /work && chown -R node:node /work /out /home/node/.npm",
    "cd /work",
    "runuser -u node -- npm ci --no-audit --no-fund",
    "runuser -u node -- node scripts/check-clean.mjs --here --log /out/check-linux.log",
  ].join(" && ");
  const r = spawnSync("docker", ["run", "--rm", "-v", `${dir}:/src:ro`, "-v", `${out}:/out`, "-v", "agentspine-npm-cache:/home/node/.npm", "-e", "TZ=UTC", IMAGE, "bash", "-c", inner], { stdio: "inherit" });
  ok = r.status === 0;
  console.log(`The log on this Mac: ${logFile}`);
}

// Keep the copy only when something failed, so the failure can be rerun by hand.
if (ok) fs.rmSync(dir, { recursive: true, force: true });
else console.log(`Copy kept for a rerun: ${dir}`);
process.exit(ok ? 0 : 1);
