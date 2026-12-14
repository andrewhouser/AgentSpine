#!/usr/bin/env node
/**
 * check-changed.mjs [--base <ref>] [--dry-run]   (PLAN-open-work M0.14)
 *
 * Runs only the test suites that the changed files can affect, plus the typecheck, for a quick loop while working.
 * NEITHER THIS NOR prove.mjs REPLACES THE FULL `npm run check` BEFORE A COMMIT.
 *
 * Changed files = everything that differs from the merge base with <ref> (default origin/main, else main) in the
 * working tree, plus untracked files that are not ignored.
 *
 * The map, deliberately simple:
 *   - test/X.test.mjs                runs itself (if it still exists).
 *   - src/**.ts                      runs every suite whose own text mentions the file's path (e.g. an import of
 *                                    "../src/memory/summarize.ts"). Only direct mentions: following imports through
 *                                    src/ was tried and picks ~80 suites for one leaf file, because nearly
 *                                    everything reaches src/tools/index.ts, so a file with no direct suite falls
 *                                    back to the full check instead.
 *   - another file under test/       (a fixture or helper) runs the suites that mention its path under test/.
 *   - docs/, *.md, ios/, .github/    place nothing and are ignored (no suite reads them), as is a node_modules symlink.
 *   - anything else, or a src/ or test/ file no suite mentions (package.json, tsconfig, eslint config, web/, scripts/,
 *     a new src file with no test yet): falls back to the full `npm run check`, and says which file and why.
 *
 * `--dry-run` prints the choice and runs nothing.
 *
 * The suites run with the same SETTINGS_DIR/SECRETS_DIR as `npm test`, one after another, and all run even after a
 * failure. Exit 0 when everything chosen passed, 1 when anything failed, 2 on bad arguments or no git.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const git = (args) => spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", maxBuffer: 64_000_000 });
const args = process.argv.slice(2);
let baseArg = null;
let dryRun = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--base") baseArg = args[++i];
  else if (args[i].startsWith("--base=")) baseArg = args[i].slice(7);
  else if (args[i] === "--dry-run") dryRun = true;
  else {
    console.error("usage: node scripts/check-changed.mjs [--base <ref>] [--dry-run]");
    process.exit(2);
  }
}
const top = git(["rev-parse", "--show-toplevel"]);
if (top.status !== 0) {
  console.error("check-changed: not inside a git repository");
  process.exit(2);
}
const root = top.stdout.trim();
process.chdir(root);

const refOk = (r) => git(["rev-parse", "--verify", "--quiet", `${r}^{commit}`]).status === 0;
const base = baseArg ? (refOk(baseArg) ? baseArg : null) : ["origin/main", "main"].find(refOk);
if (!base) {
  console.error(`check-changed: ref not found (${baseArg ?? "origin/main, main"})`);
  process.exit(2);
}
const mb = git(["merge-base", base, "HEAD"]);
const mergeBase = mb.status === 0 ? mb.stdout.trim() : base;

const changed = new Set([
  ...git(["diff", "--name-only", mergeBase]).stdout.split("\n"),
  ...git(["ls-files", "--others", "--exclude-standard"]).stdout.split("\n"),
].filter(Boolean));

const walk = (dir, ok) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => path.posix.join(dir, f.split(path.sep).join("/"))).filter(ok) : []);
const suites = walk("test", (f) => /^test\/[^/]+\.test\.mjs$/.test(f)).sort();
const srcFiles = walk("src", (f) => f.endsWith(".ts"));
const suiteText = new Map(suites.map((s) => [s, fs.readFileSync(s, "utf8")]));

const chosen = new Map(); // suite -> why
let fallback = null;
const note = (suite, why) => { if (!chosen.has(suite)) chosen.set(suite, why); };

for (const f of [...changed].sort()) {
  if (/^(docs\/|ios\/|\.github\/|node_modules$)/.test(f) || f.endsWith(".md")) continue;
  if (/^test\/[^/]+\.test\.mjs$/.test(f)) {
    if (fs.existsSync(f)) note(f, `changed itself`);
    continue; // a deleted suite needs nothing run
  }
  if (f.startsWith("src/") && f.endsWith(".ts")) {
    if (!fs.existsSync(f)) { fallback ??= `${f} was deleted or renamed`; continue; }
    const hits = suites.filter((s) => suiteText.get(s).includes(f));
    for (const s of hits) note(s, `mentions ${f}`);
    const hit = hits.length > 0;
    if (!hit) fallback ??= `${f} is mentioned by no suite`;
    continue;
  }
  if (f.startsWith("test/")) {
    const hits = suites.filter((s) => suiteText.get(s).includes(f));
    for (const s of hits) note(s, `mentions ${f}`);
    if (!hits.length && fs.existsSync(f)) fallback ??= `${f} is a test file no suite mentions`;
    continue;
  }
  fallback ??= `${f} is not something the map can place`;
}

console.log(`check-changed: ${changed.size} changed file(s) against ${base} (merge base ${mergeBase.slice(0, 7)})`);
const run = (cmd, argv, env) => spawnSync(cmd, argv, { stdio: "inherit", env: { ...process.env, ...env } }).status ?? 1;

if (fallback) {
  console.log(`falling back to the full \`npm run check\`: ${fallback}`);
  if (dryRun) process.exit(0);
  process.exit(run("npm", ["run", "check"]) === 0 ? 0 : 1);
}

console.log(chosen.size ? "suites chosen:" : "no suite is affected");
for (const [s, why] of chosen) console.log(`  ${s}  (${why})`);
if (dryRun) process.exit(0);
console.log("\n> npm run typecheck");
const failed = [];
if (run("npm", ["run", "typecheck"]) !== 0) failed.push("typecheck");
const env = { SETTINGS_DIR: "/nonexistent/agentspine-test-settings", SECRETS_DIR: "/nonexistent/agentspine-test-secrets" };
for (const s of chosen.keys()) {
  console.log(`\n> node ${s}`);
  if (run(process.execPath, [s], env) !== 0) failed.push(s);
}
console.log(failed.length ? `\ncheck-changed: FAILED: ${failed.join(", ")}` : "\ncheck-changed: ok (this is not the full `npm run check`; run that before committing)");
process.exit(failed.length ? 1 : 0);
