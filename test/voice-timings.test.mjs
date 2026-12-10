/**
 * Time to the first sound (src/senses/voice-timings.ts, docs/VOICE.md "Time to the first sound").
 *
 * What is checked: a timing from a client is kept only when it is one (a known client, a sane number), and the
 * summary keeps clients apart and spoken apart from typed, since a typed message skips Whisper and would flatter
 * the number.
 *
 * Run with `node test/voice-timings.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-voice-timings-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";

const t = await import("../src/senses/voice-timings.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    expected ${JSON.stringify(expected)}\n    got      ${JSON.stringify(actual)}`}`);
};

// --- parseTiming: refuse rather than store a guess ---
check("a web timing is kept", t.parseTiming({ client: "web", ms: 2400.4, streamed: true }), { client: "web", ms: 2400, streamed: true, typed: false });
check("typed is carried", t.parseTiming({ client: "iphone", ms: 900, streamed: false, typed: true })?.typed, true);
check("an unknown client is refused", t.parseTiming({ client: "watch", ms: 900 }), null);
check("a missing number is refused", t.parseTiming({ client: "mac" }), null);
check("a negative number is refused", t.parseTiming({ client: "mac", ms: -1 }), null);
check("a number past the cap is refused", t.parseTiming({ client: "mac", ms: t.MAX_TIMING_MS + 1 }), null);
check("a string number is refused", t.parseTiming({ client: "mac", ms: "900" }), null);
check("streamed is only true when it says true", t.parseTiming({ client: "mac", ms: 900, streamed: "yes" })?.streamed, false);
check("no body is refused", t.parseTiming(null), null);

// --- summarizeTimings ---
check("nothing timed yet", t.summarizeTimings(), []);
for (const ms of [1000, 2000, 3000, 4000, 10000]) t.recordTiming({ client: "iphone", ms, streamed: ms < 3500 });
t.recordTiming({ client: "iphone", ms: 500, streamed: true, typed: true });
t.recordTiming({ client: "web", ms: 1800, streamed: true });
const rows = t.summarizeTimings();
check("clients and spoken/typed are separate rows, web first", rows.map((r) => `${r.client}:${r.typed ? "typed" : "spoken"}`), ["web:spoken", "iphone:spoken", "iphone:typed"]);
const phone = rows.find((r) => r.client === "iphone" && !r.typed);
check("count", phone.count, 5);
check("median is the middle reply", phone.median, 3000);
check("p90 of five is the slowest", phone.p90, 10000);
check("streamed count", phone.streamed, 3);
check("the typed reply is not in the spoken median", rows.find((r) => r.typed).median, 500);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
