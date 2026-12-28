/**
 * The privacy rail (PLAN-open-work section 15, R10): a thread says where it ran from what the server
 * recorded, and the web and Swift words agree.
 *
 *   node test/privacy-rail.test.mjs      (the Swift half is skipped without swiftc)
 */
import "./helpers/example-policy.mjs";

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-privacy-")));
process.env.SPINE_DB_PATH = path.join(tmp, "spine.db");
process.env.EMBEDDINGS_URL = "";

const words = await import("../web/src/lib/privacy.ts");
const store = await import("../src/memory/store.ts");

let passed = 0;
let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(64)} ${ok ? "" : `\n        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`}`);
};

console.log("\nWHAT THE SERVER RECORDS");
const local = store.createConversation("local");
const cloudy = store.createConversation("cloudy");
const r1 = store.startRun({ conversationId: local, kind: "chat", task: "x" });
store.noteServed(r1, { model: "m", tier: "standard", via: "local" });
const r2 = store.startRun({ conversationId: cloudy, kind: "chat", task: "y" });
store.noteServed(r2, { model: "m", tier: "standard", via: "local" });
store.noteServed(r2, { model: "c", tier: "deep", via: "cloud" });
store.noteServed(r2, { model: "m", tier: "standard", via: "local" });
const rows = Object.fromEntries(store.listConversations(10).map((c) => [c.title, c]));
check("a thread served only locally", [rows.local.ran_cloud, words.threadWhere(rows.local)], [0, "Local so far"]);
check("one turn served by the cloud marks the thread, even after a local step", [rows.cloudy.ran_cloud, words.threadWhere(rows.cloudy)], [1, "Cloud used"]);
store.setConversationLocalOnly(cloudy);
check("a thread pinned local says so first", words.threadWhere(store.listConversations(10).find((c) => c.title === "cloudy")), "Local only");

const threads = [
  { local_only: null, project_id: null, ran_cloud: 0 },
  { local_only: null, project_id: null, ran_cloud: 1 },
  { local_only: 1, project_id: null, ran_cloud: 1 },
  { local_only: null, project_id: 4, ran_cloud: 0 },
];
const helpers = [null, { cloud: false, via: "local" }, { cloud: true, via: "local" }, { cloud: true, via: "cloud" }];
const reasons = [undefined, "cooling", "broken", "failed", "moved"];
const webLines = [
  ...threads.map(words.threadWhere),
  ...helpers.map(words.servedWhere),
  ...reasons.map((reason) => words.turnDetour(reason ? { firstChoice: { reason } } : null)),
];
check("the words", webLines.slice(0, 8), ["Local so far", "Cloud used", "Local only", "Local only", "", "ran locally", "ran locally, cloud used", "ran in the cloud"]);
check("the detour lines", webLines.slice(8), ["", "first choice at its limit", "first choice not working", "first choice did not answer", "stayed where this run moved"]);

console.log("\nTHE LINE UNDER A REPLY");
const turn = (over) => ({
  actions: [], attachments: [], children: [], confirmations: [], contextUsed: [], finished: "2026-01-02T10:01:05.500Z", id: 1,
  served: { cloud: false, model: "small-model", tier: "standard", via: "local" }, sources: null, started: "2026-01-02T10:00:00.000Z",
  status: "ok", summary: "Hello.", task: "hi", tier: "standard", usage: { byModel: [], calls: 1, completionTokens: 678, promptTokens: 12345, unreported: 0 },
  ...over,
});
const claim = { claimId: 1, kind: "fact", moment: null, reviewed: true, text: "x" };
const helper = (served) => ({ actions: [], agent: "a", id: 2, served, status: "ok", summary: "", task: "", tier: "deep" });
const cases = {
  "a local answer": turn({}),
  "asked for the cloud, answered here": turn({ served: { cloud: false, firstChoice: { provider: "cloud", reason: "cooling", why: "429" }, model: "small-model", tier: "standard", via: "local" }, sources: { claims: [claim, claim], notFound: [] }, tier: "deep" }),
  "cloud first, finished here": turn({ served: { cloud: true, model: "small-model", tier: "standard", via: "local" } }),
  "answered in the cloud": turn({ served: { cloud: true, model: "big-model", tier: "deep", via: "cloud" }, tier: "deep" }),
  "a helper used the cloud": turn({ children: [helper({ cloud: true, model: "big-model", tier: "deep", via: "cloud" })] }),
  "a helper with no record": turn({ children: [helper(null)] }),
  "an old turn with no record": turn({ finished: null, served: null, tier: "deep", usage: undefined }),
  "a failed turn that used the cloud": turn({ served: { cloud: true, model: "big-model", tier: "deep", via: "cloud" }, status: "failed", summary: "timed out" }),
  "context, tools and part-reported tokens": turn({ actions: [{}], contextUsed: ["2 memories", "1 file"], usage: { byModel: [], calls: 2, completionTokens: 5, promptTokens: 1000, unreported: 1 } }),
};
const facts = Object.fromEntries(Object.entries(cases).map(([name, t]) => [name, words.replyFacts(t)]));
check(
  "each case's line",
  Object.fromEntries(Object.entries(facts).map(([name, f]) => [name, words.replyLine(f)])),
  {
    "a local answer": "Answered locally",
    "asked for the cloud, answered here": "Answered locally · first choice at its limit · 2 sources",
    "cloud first, finished here": "Answered locally, cloud used",
    "answered in the cloud": "Answered in the cloud",
    "a helper used the cloud": "Answered locally, cloud used",
    "a helper with no record": "Answered locally",
    "an old turn with no record": "Where it ran was not recorded",
    "a failed turn that used the cloud": "Ran in the cloud",
    "context, tools and part-reported tokens": "Answered locally",
  },
);
const detail = (name) => Object.fromEntries(words.replyDetails(facts[name]).map((r) => [r.label, r.value]));
check("the role asked for is in the details, apart from where it ran", detail("asked for the cloud, answered here"), {
  Sources: "2 passages, shown with the reply",
  "Asked for": "a model for hard questions",
  "Last model to run": "small-model, on your own hardware",
  "First choice": "cloud: first choice at its limit (429)",
  "Cloud model": "Not used",
  Time: "1m 05s",
  Tokens: "12,345 in, 678 out",
});
check("no record stays unknown, with no time or tokens made up", detail("an old turn with no record"), { "Asked for": "a model for hard questions", "Cloud model": "Not recorded for this turn" });
check("a helper with no record is not called local", detail("a helper with no record")["Cloud model"], "Not used by this turn, and not recorded for 1 helper");
check("tools are kept apart from the model, and a floor says so", [detail("context, tools and part-reported tokens").Tools.startsWith("1 call. This line is about the model"), detail("context, tools and part-reported tokens").Tokens], [true, "at least 1,000 in, 5 out"]);
const every = Object.values(facts).flatMap((f) => [words.replyLine(f), ...words.replyDetails(f).map((r) => r.value)]).join("\n");
check("no line claims that nothing left", /nothing (has )?left|never left|stayed on this/i.test(every), false);
const clocks = [-5, 0, 12.9, 60, 65, 3599, 3600, 3725];
check("the running clock", clocks.map(words.elapsedWords), ["0s", "0s", "12s", "1m 00s", "1m 05s", "59m 59s", "1h 00m", "1h 02m"]);
webLines.push(
  ...clocks.map(words.elapsedWords),
  ...Object.values(facts).flatMap((f) => [words.replyLine(f), ...words.replyDetails(f).map((r) => `${r.label}: ${r.value}`)]),
);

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

console.log("\nTHE APP'S WORDS");
if (!swiftc) {
  console.log("  SKIP  no swiftc on this machine");
} else {
  try {
    const source = fs.readFileSync(path.join(path.dirname(import.meta.dirname), "ios/AgentSpine/Core/Models.swift"), "utf8");
    const start = source.indexOf("// MARK: - Privacy rail\n");
    const end = source.indexOf("\n// MARK:", start + 10);
    if (start < 0) throw new Error("Models.swift has no '// MARK: - Privacy rail' section");
    fs.writeFileSync(path.join(tmp, "Words.swift"), `import Foundation\n${source.slice(start, end < 0 ? undefined : end)}`);
    const opt = (v) => (v === null || v === undefined ? "nil" : JSON.stringify(v));
    fs.writeFileSync(
      path.join(tmp, "main.swift"),
      [
        "import Foundation",
        ...threads.map((t) => `print(PrivacyWords.threadWhere(localOnly: ${opt(t.local_only)}, projectID: ${opt(t.project_id)}, ranCloud: ${opt(t.ran_cloud)}))`),
        ...helpers.map((t) => `print(PrivacyWords.servedWhere(cloud: ${opt(t?.cloud)}, via: ${opt(t?.via)}))`),
        ...reasons.map((r) => `print(PrivacyWords.turnDetour(reason: ${opt(r)}))`),
        ...clocks.map((c) => `print(PrivacyWords.elapsedWords(${c}))`),
        `let facts = try! JSONDecoder().decode([ReplyFacts].self, from: Data(#"""\n${JSON.stringify(Object.values(facts))}\n"""#.utf8))`,
        'for f in facts { print(PrivacyWords.replyLine(f)); for r in PrivacyWords.replyDetails(f) { print("\\(r.label): \\(r.value)") } }',
      ].join("\n") + "\n",
    );
    const bin = path.join(tmp, "run");
    const env = { ...process.env, CLANG_MODULE_CACHE_PATH: path.join(tmp, "mc") };
    execFileSync(swiftc.cmd, [...swiftc.args, "-module-cache-path", path.join(tmp, "mc"), path.join(tmp, "Words.swift"), path.join(tmp, "main.swift"), "-o", bin], { env, stdio: ["ignore", "pipe", "pipe"] });
    const swiftLines = execFileSync(bin, [], { encoding: "utf8" }).replace(/\n$/, "").split("\n");
    check("every line matches the web's", webLines.map((w, i) => (w === swiftLines[i] ? null : { got: swiftLines[i], i, want: w })).filter(Boolean), []);
    check("and there are no extra ones", swiftLines.length, webLines.length);
  } catch (err) {
    check("the Swift half compiles and runs", String(err?.stderr ?? err?.message ?? err).slice(0, 400), "");
  }
}

fs.rmSync(tmp, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
