/**
 * A tripwire for personal details in the code (PLAN-open-work.md section 22, M0.8).
 * Run with `node test/personal-tripwire.test.mjs`; after a review, `--update` rewrites the allowlist.
 *
 * CLAUDE.md says personal details live in the gitignored root files and never in src/, tests or prompts;
 * a downloadable version (M6) makes a slip public. This fails when a term from `personal-terms.txt`
 * (gitignored; start from personal-terms.example.txt) appears in src/, web/src, ios/ or test/ more often
 * than `test/fixtures/personal-tripwire-allowlist.json` allows for that file.
 *
 * The allowlist holds today's hits so the test can start green, and it only shrinks: a file with more
 * hits than allowed fails, and so does one with fewer, until `--update` lowers its count, so a removed
 * hit cannot quietly come back. It stores a keyed hash of each term (the key is in the gitignored term
 * file), never the term, so it does not publish the list it protects. With no personal-terms.txt (a
 * fresh clone, another machine), the example's invented terms are checked and match nothing.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..");
const ALLOWLIST = path.join(REPO, "test/fixtures/personal-tripwire-allowlist.json");
const SCANNED = ["src", "web/src", "ios", "test"];
// Not text, or not ours to read as text.
const BINARY = /\.(png|jpe?g|gif|ico|icns|heic|webp|ttf|otf|woff2?|pdf|mp3|m4a|wav|aiff?|caf|mov|mp4|db|sqlite|zip|car)$/i;
const update = process.argv.includes("--update");

let failed = 0;
let passed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n        got ${JSON.stringify(actual)}\n   expected ${JSON.stringify(expected)}`}`);
};

/** Parse a term file: `key: <hex>` and one term per line; returns the line number of each term too. */
export const parseTerms = (text) => {
  let key = "";
  const terms = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const k = /^key:\s*(\S+)$/i.exec(line);
    if (k) key = k[1];
    else terms.push({ line: i + 1, term: line });
  });
  return { key, terms };
};

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Case-insensitive; a whole word at an end that is a letter or digit, so "Ann" does not match "annual". */
export const termPattern = (term) => {
  const start = /^[\p{L}\p{N}]/u.test(term) ? "(?<![\\p{L}\\p{N}])" : "";
  const end = /[\p{L}\p{N}]$/u.test(term) ? "(?![\\p{L}\\p{N}])" : "";
  return new RegExp(`${start}${escape(term)}${end}`, "giu");
};
const tag = (key, term) => crypto.createHmac("sha256", key).update(term.toLowerCase()).digest("hex").slice(0, 16);

console.log("\nTHE MATCHER");
{
  const p = termPattern("Wrenfield");
  check("a whole word, any case", "at wrenfield, WRENFIELD.".match(p)?.length, 2);
  check("not inside a longer word", "Wrenfields wrenfieldish".match(termPattern("Wrenfield")), null);
  check("a domain matches with its dots as dots", "mail@quillpost-example.invalid".match(termPattern("quillpost-example.invalid"))?.length, 1);
  check("a dot is not any character", "quillpost-exampleXinvalid".match(termPattern("quillpost-example.invalid")), null);
  const parsed = parseTerms("# note\nkey: abc\n\nJorvik\n  Two Words  \n");
  check("the key, and each term with its line", parsed, { key: "abc", terms: [{ line: 4, term: "Jorvik" }, { line: 5, term: "Two Words" }] });
  check("the hash depends on the key", tag("a", "Jorvik") === tag("b", "Jorvik"), false);
  check("and not on case", tag("a", "Jorvik") === tag("a", "JORVIK"), true);
}

console.log("\nTHE CODE");
const own = path.join(REPO, "personal-terms.txt");
const usingOwn = fs.existsSync(own);
const { key, terms } = parseTerms(fs.readFileSync(usingOwn ? own : path.join(REPO, "personal-terms.example.txt"), "utf8"));
if (!usingOwn) console.log("  SKIP  no personal-terms.txt here, so only the example's invented terms are checked");
check("the term file has a key", key.length >= 16, true);

const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SCANNED], { cwd: REPO, encoding: "utf8" });
const files = [...new Set(listed.split("\0").filter(Boolean))].filter((f) => !BINARY.test(f) && fs.existsSync(path.join(REPO, f))).sort();
check("there are files to scan", files.length > 500, true);

/** hits[file][tag] = count, and where, for the message. */
const hits = {};
const where = {};
for (const file of files) {
  const buf = fs.readFileSync(path.join(REPO, file));
  if (buf.includes(0)) continue;
  const text = buf.toString("utf8");
  for (const { line, term } of terms) {
    const found = [...text.matchAll(termPattern(term))];
    if (!found.length) continue;
    const t = tag(key, term);
    (hits[file] ??= {})[t] = found.length;
    (where[file] ??= {})[t] = { termLine: line, lines: found.map((m) => text.slice(0, m.index).split("\n").length) };
  }
}

const keyCheck = tag(key, "agentspine personal tripwire");
if (update) {
  if (!usingOwn) {
    console.error("\n--update needs your personal-terms.txt: the example's terms would empty the allowlist.");
    process.exit(1);
  }
  fs.writeFileSync(ALLOWLIST, `${JSON.stringify({ keyCheck, files: hits }, null, 2)}\n`);
  console.log(`\nwrote ${path.relative(REPO, ALLOWLIST)}: ${Object.keys(hits).length} files`);
  process.exit(0);
}

const allow = JSON.parse(fs.readFileSync(ALLOWLIST, "utf8"));
// The allowlist was written with one key; on a machine with another (or the example), its tags mean
// nothing here, so only "no hits at all" can be checked.
const sameKey = allow.keyCheck === keyCheck;
const allowed = sameKey ? allow.files : {};
const problems = [];
for (const file of new Set([...Object.keys(hits), ...Object.keys(allowed)])) {
  for (const t of new Set([...Object.keys(hits[file] ?? {}), ...Object.keys(allowed[file] ?? {})])) {
    const now = hits[file]?.[t] ?? 0;
    const ok = allowed[file]?.[t] ?? 0;
    if (now > ok) {
      const w = where[file][t];
      problems.push(`${file}: the term on line ${w.termLine} of personal-terms.txt, ${now} time(s) where ${ok} are allowed (lines ${w.lines.join(", ")})`);
    } else if (now < ok) {
      problems.push(`${file}: ${ok - now} fewer hit(s) than allowed: run --update to lower the allowlist, so it stays down`);
    }
  }
}
if (!sameKey && usingOwn && Object.keys(allow.files).length) console.log("  NOTE  the allowlist was written with another key; review the hits below, then --update");
check("no personal term beyond today's allowlist, which only shrinks", problems, []);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
