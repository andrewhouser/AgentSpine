/**
 * Search over past runs says where it found the words, the same way on the web, the iPhone and the Mac
 * (PLAN-open-work section 13 H4). The server names the part of the run that matched (`matched` on each hit of
 * GET /api/search); `matchedLine` in web/src/lib/search.ts and `SearchWords` in ios/AgentSpine/Core/Models.swift
 * word it. This runs one list of cases through both, and decodes a hit as the server sends it.
 *
 *   node test/search-screen.test.mjs      (the Swift half is skipped without swiftc)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const words = await import("../web/src/lib/search.ts");

const REPO = path.dirname(import.meta.dirname);
const MODELS = path.join(REPO, "ios/AgentSpine/Core/Models.swift");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-search-screen-"));

let passed = 0;
let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(60)} ${ok ? "" : `\n        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`}`);
};

// Every part the server can name (RunMatch in src/memory/store.ts), plus one it might add later and none at all.
const cases = ["answer", "goal", "title", "tool", "something-new", null];
const webLines = cases.map(words.matchedLine);

console.log("\nTHE WEB'S WORDS");
check("each part the server names has words", webLines.slice(0, 4), [
  "Found in the answer",
  "Found in what you asked",
  "Found in the thread's title",
  "Found in what it looked up",
]);
check("a part this build does not know says nothing", webLines.slice(4), ["", ""]);

// The server's own list, so a part added there without words here fails this suite.
const store = fs.readFileSync(path.join(REPO, "src/memory/store.ts"), "utf8");
const parts = [...(/export type RunMatch = ([^;]+);/.exec(store)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]).sort();
check("every part the server can name is worded", parts.filter((p) => !words.matchedLine(p)), []);

console.log("\nTHE SAME CASES THROUGH THE SWIFT");
const swiftc = (() => {
  try {
    const found = execFileSync("xcrun", ["--find", "swiftc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (found && fs.existsSync(found)) return { args: ["swiftc"], cmd: "xcrun" };
  } catch {
    /* fall through */
  }
  try {
    const found = execFileSync("which", ["swiftc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (found && fs.existsSync(found)) return { args: [], cmd: found };
  } catch {
    /* none */
  }
  return null;
})();

if (!swiftc) {
  console.log("  SKIP  no swiftc on this machine");
} else {
  try {
    const source = fs.readFileSync(MODELS, "utf8");
    const start = source.indexOf("// MARK: - Search over past runs\n");
    const end = source.indexOf("\n// MARK:", start + 10);
    if (start < 0) throw new Error("Models.swift has no '// MARK: - Search over past runs' section");
    const section = `import Foundation\n${source.slice(start, end < 0 ? undefined : end)}`;
    const opt = (v) => (v === null ? "nil" : JSON.stringify(v));
    const hit = { conversationId: 3, conversationTitle: "Plan", finished: null, kind: "chat", matched: "tool", runId: 9, scheduleName: null, snippet: "the ticket number", task: "what was it" };
    const old = { conversationId: 3, conversationTitle: "Plan", finished: null, runId: 10, snippet: "x", task: "y" };
    const main = `import Foundation
let cases: [String?] = [${cases.map(opt).join(", ")}]
for c in cases { print(SearchWords.matchedLine(c)) }
print("--")
let hit = try! JSONDecoder().decode(SearchHit.self, from: Data(${JSON.stringify(JSON.stringify(hit))}.utf8))
print("\\(hit.runId) \\(SearchWords.matchedLine(hit.matched))")
let old = try! JSONDecoder().decode(SearchHit.self, from: Data(${JSON.stringify(JSON.stringify(old))}.utf8))
print("\\(old.runId) [\\(SearchWords.matchedLine(old.matched))]")
`;
    fs.writeFileSync(path.join(tmp, "Search.swift"), section);
    fs.writeFileSync(path.join(tmp, "main.swift"), main);
    const bin = path.join(tmp, "run");
    const env = { ...process.env, CLANG_MODULE_CACHE_PATH: path.join(tmp, "mc") };
    execFileSync(swiftc.cmd, [...swiftc.args, "-module-cache-path", path.join(tmp, "mc"), path.join(tmp, "Search.swift"), path.join(tmp, "main.swift"), "-o", bin], { env, stdio: ["ignore", "pipe", "pipe"] });
    const [lines, decoded] = execFileSync(bin, [], { encoding: "utf8" }).replace(/\n$/, "").split("\n--\n");
    check("every line matches the web's", lines.split("\n"), webLines);
    check("a hit from the server decodes with where it matched", decoded.split("\n")[0], "9 Found in what it looked up");
    check("a hit from an older server decodes and says nothing", decoded.split("\n")[1], "10 []");
  } catch (error) {
    failed++;
    console.log(`  FAIL  could not compile or run the search section\n${error.stderr?.toString() ?? error}`);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
