// Tripwires for habits that bite. Four small source scans, each with the same shape as
// personal-tripwire.test.mjs: a checked-in allowlist of the hits that already existed, which may
// only shrink. A NEW hit fails the test and names the file and line; an allowlisted hit that is gone
// fails too, telling you to run `--update`, so the list can't keep room for the habit to come back.
//
//   node test/tripwires.test.mjs            check
//   node test/tripwires.test.mjs --update   lower the allowlist to today's hits (refuses to add any)
//
// Why each check exists:
//   1. fetch-timeout    A `fetch(` with no timeout signal can hang forever on a half-open socket, and
//                       the runner and scheduler are single-queue: one stuck call stalls everything
//                       behind it. Accepted: `signal: AbortSignal.timeout(...)` or `AbortSignal.any([...])`
//                       (the timeout can be one member) inside the call. A caller's own abort signal
//                       alone is not a timeout.
//   2. bare-sleep       `await new Promise((r) => setTimeout(r, 150))` waits a guessed time: too short
//                       and the test is flaky, too long and the suite is slow for every run after. Wait
//                       for the thing itself instead: poll a condition with a deadline, await the
//                       promise or event that signals it, or inject a fake clock. A bare wait is a
//                       `setTimeout` whose first argument is a plain identifier (the promise's resolve
//                       function). Not flagged: a callback that does work (a fake server that
//                       answers late, a fault injected on purpose), and `setInterval`.
//   3. only-skip        `.only(` silently skips every other test in the file and `.skip(` silently
//                       drops one; both look green. Delete the test or fix it.
//   4. suppression      A lint or type suppression with no reason hides a real problem for whoever
//                       reads it next. eslint and stylelint take `-- reason` after the rule names; the
//                       ts directives take text after the directive.
//
// Hits are keyed by file plus the trimmed text of the line (not its line number), so edits elsewhere
// in a file don't disturb the list. Reads files with fs only: no git, no network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST = path.join(REPO, "test/fixtures/tripwires-allowlist.json");
const SELF = path.relative(REPO, fileURLToPath(import.meta.url));
const update = process.argv.includes("--update");

let passed = 0;
let failed = 0;
function check(label, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) { passed++; console.log(`  PASS  ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}\n        got      ${JSON.stringify(actual, null, 2)}\n        expected ${JSON.stringify(expected)}`); }
}

// --- the scans ---------------------------------------------------------------------------------

const CODE = /\.(?:[cm]?[jt]s|[jt]sx|css)$/;
const SKIP_DIRS = new Set(["node_modules", "public", "dist", "build", ".git", "fixtures", "_archive"]);

function walk(dir) {
  const abs = path.join(REPO, dir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) out.push(...walk(path.join(dir, e.name))); }
    else if (CODE.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out.sort();
}

const isCommentLine = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line);
const norm = (line) => line.trim().replace(/\s+/g, " ");

/** Text of the call starting at the "(" at `open`, up to its closing ")" (string contents skipped). */
function callText(src, open) {
  let depth = 0;
  for (let i = open; i < src.length && i - open < 4000; i++) {
    const c = src[i];
    if (c === "'" || c === '"' || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open, open + 4000);
}

const lineOf = (src, index) => src.slice(0, index).split("\n").length;

// Each scan takes a file's text and returns [{ line, text }], text being the fingerprint.
const scans = {
  "fetch-timeout": {
    dirs: ["src"],
    what: "fetch( without a timeout signal (signal: AbortSignal.timeout(...))",
    scan(src) {
      const hits = [];
      const lines = src.split("\n");
      // Bare `fetch(` only: not `.fetch(` (an injected dependency) or `doFetch(` (a wrapper whose call
      // sites are checked where they build the init).
      for (const m of src.matchAll(/(?<![\w.$])fetch\(/g)) {
        const n = lineOf(src, m.index);
        if (isCommentLine(lines[n - 1])) continue;
        if (!/AbortSignal\s*\.\s*(?:timeout|any)\s*\(/.test(callText(src, m.index + m[0].length - 1))) hits.push({ line: n, text: norm(lines[n - 1]) });
      }
      return hits;
    },
  },
  "bare-sleep": {
    dirs: ["test"],
    what: "bare setTimeout wait, a promise resolved after a guessed delay (wait for the event or condition instead)",
    scan(src) {
      const hits = [];
      src.split("\n").forEach((line, i) => {
        if (!isCommentLine(line) && /\bsetTimeout\(\s*[\w$]+\s*,/.test(line)) hits.push({ line: i + 1, text: norm(line) });
      });
      return hits;
    },
  },
  "only-skip": {
    dirs: ["test", "web/src"],
    what: ".only( or .skip( (silently drops tests)",
    scan(src) {
      const hits = [];
      src.split("\n").forEach((line, i) => {
        if (!isCommentLine(line) && /\.(?:only|skip)\(/.test(line)) hits.push({ line: i + 1, text: norm(line) });
      });
      return hits;
    },
  },
  suppression: {
    dirs: ["src", "web/src", "test", "scripts"],
    what: "lint or type suppression without a reason",
    scan(src) {
      const hits = [];
      src.split("\n").forEach((line, i) => {
        // The directive must be the start of a comment, so prose or a string that mentions one is not a hit.
        const m = line.match(/(?:\/\/|\/\*+|\{\/\*)\s*(eslint-disable(?:-next-line|-line)?|stylelint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error)\b(.*)$/);
        if (!m) return;
        const rest = m[2].replace(/\*\/\}?\s*$/, "");
        const reasoned = m[1].startsWith("@ts-")
          ? /[A-Za-z]{3,}/.test(rest.replace(/^[\s:-]+/, ""))
          : /\s--\s*\S/.test(rest);
        if (!reasoned) hits.push({ line: i + 1, text: norm(line) });
      });
      return hits;
    },
  },
};

// --- matcher self-tests: each check must fire on its habit and stay quiet on its fix -------------

const lines = (name, src) => scans[name].scan(src).map((h) => h.line);
check("fetch: bare call fires", lines("fetch-timeout", 'await fetch(url, { method: "POST" });'), [1]);
check("fetch: a timeout signal passes, even across lines", lines("fetch-timeout", "await fetch(url, {\n  method: 'POST',\n  signal: AbortSignal.timeout(5_000),\n});"), []);
check("fetch: AbortSignal.any passes", lines("fetch-timeout", "fetch(u, { signal: AbortSignal.any([a, AbortSignal.timeout(9)]) })"), []);
check("fetch: a caller's signal alone fires", lines("fetch-timeout", "fetch(u, { signal })"), [1]);
check("fetch: .fetch( and doFetch( are not this call", lines("fetch-timeout", "deps.fetch(q);\ndoFetch(u, {});"), []);
check("fetch: a comment is not a call", lines("fetch-timeout", "// fetch(u) hangs"), []);
check("sleep: the resolve-after-delay idiom fires", lines("bare-sleep", "await new Promise((r) => setTimeout(r, 150));"), [1]);
check("sleep: a callback that does work passes", lines("bare-sleep", "setTimeout(() => res.destroy(), 30);"), []);
check("only/skip: fires on both", lines("only-skip", "it.only('a', f);\ntest.skip('b', f);"), [1, 2]);
check("only/skip: a comment passes", lines("only-skip", "// no .only( here"), []);
check("suppression: eslint without a reason fires", lines("suppression", "// eslint-disable-next-line no-control-regex"), [1]);
check("suppression: eslint with a reason passes", lines("suppression", "// eslint-disable-next-line no-control-regex -- strips C0 bytes"), []);
check("suppression: a block form with a reason passes", lines("suppression", "/* eslint-disable no-console -- CLI output */"), []);
check("suppression: a bare ts directive fires, one with text passes", lines("suppression", "// @ts-ignore\n// @ts-expect-error vendor types lack this field\n// @ts-expect-error"), [1, 3]);
check("suppression: stylelint without a reason fires", lines("suppression", "/* stylelint-disable-next-line selector-class-pattern */"), [1]);
check("suppression: prose that mentions a directive passes", lines("suppression", "// the rule eslint-disable-next-line is not used here"), []);

// --- the code ----------------------------------------------------------------------------------

/** { check: { file: { text: [lines] } } } for today's tree. */
function scanTree() {
  const found = {};
  for (const [name, def] of Object.entries(scans)) {
    found[name] = {};
    for (const file of new Set(def.dirs.flatMap(walk))) {
      if (file === SELF) continue; // its self-test samples are the habits on purpose
      const src = fs.readFileSync(path.join(REPO, file), "utf8");
      for (const h of def.scan(src)) ((found[name][file] ??= {})[h.text] ??= []).push(h.line);
    }
  }
  return found;
}

const found = scanTree();
const counts = (byFile) => Object.fromEntries(Object.entries(byFile).map(([f, texts]) => [f, Object.fromEntries(Object.entries(texts).map(([t, ls]) => [t, ls.length]))]));
const total = (byFile) => Object.values(counts(byFile)).reduce((n, texts) => n + Object.values(texts).reduce((a, b) => a + b, 0), 0);

/** Problems for one check: new hits (with lines), and allowlisted hits that are gone. */
function compare(name, allowed) {
  const problems = [];
  const files = new Set([...Object.keys(found[name]), ...Object.keys(allowed)]);
  for (const file of [...files].sort()) {
    const texts = new Set([...Object.keys(found[name][file] ?? {}), ...Object.keys(allowed[file] ?? {})]);
    for (const text of [...texts].sort()) {
      const hitLines = found[name][file]?.[text] ?? [];
      const ok = allowed[file]?.[text] ?? 0;
      if (hitLines.length > ok) problems.push(`${file}:${hitLines.join(",")}: new ${scans[name].what}: ${text}`);
      else if (hitLines.length < ok) problems.push(`${file}: ${ok - hitLines.length} fewer hit(s) than allowed for \`${text}\`: run --update to lower the allowlist, so it stays down`);
    }
  }
  return problems;
}

const now = Object.fromEntries(Object.keys(scans).map((n) => [n, counts(found[n])]));
const allow = fs.existsSync(ALLOWLIST) ? JSON.parse(fs.readFileSync(ALLOWLIST, "utf8")) : null;

if (update) {
  // Lowering only: --update drops entries whose hits are gone, and refuses while any new hit exists, so
  // it can't be used to wave a new habit through. Fix the hit, or give the suppression its reason.
  // The one exception is the very first run, when there is no allowlist yet to lower.
  const fresh = allow ? Object.keys(scans).flatMap((n) => compare(n, allow[n] ?? {}).filter((p) => !p.includes("fewer hit(s)"))) : [];
  if (fresh.length) {
    for (const p of fresh) console.error(p);
    console.error("\n--update refuses: there are new hits above. Fix them; the allowlist only shrinks.");
    process.exit(1);
  }
  fs.writeFileSync(ALLOWLIST, `${JSON.stringify(now, null, 2)}\n`);
  console.log(`\nwrote ${path.relative(REPO, ALLOWLIST)}: ${Object.entries(now).map(([n, b]) => `${n} ${total(found[n])}`).join(", ")}`);
  process.exit(0);
}

if (!allow) { console.error(`missing ${path.relative(REPO, ALLOWLIST)}`); process.exit(1); }
for (const name of Object.keys(scans)) {
  check(`${name}: nothing beyond today's allowlist (${total(found[name])} allowed hits), which only shrinks`, compare(name, allow[name] ?? {}), []);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
