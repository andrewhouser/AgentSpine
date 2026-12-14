/**
 * scripts/ab.mjs, the A/B timing script (M1.18), without the model host.
 *
 * The pure parts are checked directly: the A, B, B, A schedule, the true median, the noise-floor verdict and the
 * command line. Then the run itself goes against a stand-in streaming server on a free port: it sends a role-only
 * chunk at once and the first word only after a delay that grows with the system block, and nearly vanishes when
 * the request extends the previous one exactly, which is the only prefix the model host reuses
 * (bench/h1-prefix.mjs). So a time to first token that counted the role chunk, a schedule out of order or a warm
 * row that was not the second turn of its primer's thread would all show. A failed request must
 * stop the run with no results file. Last, the command line end to end, which builds both TOOL_DOCS_MODE variants
 * from the real tools in child processes, as the owner's run on the Mini does.
 *
 * Run with `node test/ab.test.mjs`. Never on 8787, and never against a real model host.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { completionsUrl, exceedsFloor, median, parseArgs, plan, requestCount, runAb, schedule, summarize } from "../scripts/ab.mjs";

const REPO = path.dirname(import.meta.dirname);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-ab-test-"));

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
};
const throws = (fn) => {
  try {
    fn();
    return null;
  } catch (err) {
    return err.message.split("\n")[0];
  }
};

console.log("\narguments");
{
  const o = parseArgs(["--a", "TOOL_DOCS_MODE=all", "--b", "TOOL_DOCS_MODE=core"]);
  check("defaults", [o.cache, o.rounds, o.maxTokens, o.temperature, o.turn, o.messages, o.dryRun, o.url, o.model], ["both", 2, 128, 0.2, "chat", null, false, null, null]);
  check("variant names come from the overlay", [o.a.name, o.b.name], ["TOOL_DOCS_MODE=all", "TOOL_DOCS_MODE=core"]);
  check("the workload defaults to the committed one", o.workload, path.join(REPO, "scripts/ab-workload.json"));
  const many = parseArgs(["--a", "X=1", "--a", "Y=a=b", "--b", "X=2", "--b-name", "two", "--cache", "cold", "--rounds", "3", "--messages", "2", "--dry-run"]);
  check("a repeated --a adds to the overlay; a value may hold =", many.a.set, { X: "1", Y: "a=b" });
  check("options are read", [many.b.name, many.cache, many.rounds, many.messages, many.dryRun], ["two", "cold", 3, 2, true]);
  check("A may be the defaults", parseArgs(["--b", "TOOL_DOCS_MODE=core"]).a.name, "defaults");
  check("the same variant twice is refused", throws(() => parseArgs(["--a", "X=1", "--b", "X=1"])), "--a and --b describe the same variant; give B a different overlay or system file");
  check("an unknown option is refused", throws(() => parseArgs(["--b", "X=1", "--fast"])), "unknown option --fast");
  check("an option without its value is refused", throws(() => parseArgs(["--b", "X=1", "--rounds"])), "--rounds needs a value");
  check("a bad cache kind is refused", throws(() => parseArgs(["--b", "X=1", "--cache", "hot"])), '--cache is one of cold, warm, both, not "hot"');
  check("zero rounds are refused", throws(() => parseArgs(["--b", "X=1", "--rounds", "0"])), '--rounds must be a whole number of at least 1, not "0"');
  check("an overlay must be KEY=VALUE", throws(() => parseArgs(["--b", "tool_docs_mode=core"])), '--b takes KEY=VALUE with an upper-case key, not "tool_docs_mode=core"');
  check("an overlay may not move the database or the profile", throws(() => parseArgs(["--b", "SPINE_DB_PATH=/x/spine.db"])), "--b may not set SPINE_DB_PATH: the variants are built from the examples and a throwaway database");
  check("an option given twice is refused", throws(() => parseArgs(["--b", "X=1", "--url", "a", "--url", "b"])), "--url was given twice");
}

console.log("\nschedule");
{
  const s = schedule(2, 2);
  check("A, B, B, A per message, messages rotated each round", s.map((x) => `${x.arm}${x.message}`).join(" "), "A0 B0 B0 A0 A1 B1 B1 A1 A1 B1 B1 A1 A0 B0 B0 A0");
  const big = schedule(3, 3);
  const count = (arm, m) => big.filter((x) => x.arm === arm && x.message === m).length;
  check("every message gets A and B equally", [0, 1, 2].map((m) => [count("A", m), count("B", m)]), [[6, 6], [6, 6], [6, 6]]);
  check("each round starts with a different message", [0, 1, 2].map((r) => big.find((x) => x.round === r).message), [0, 1, 2]);
  const p = plan(2, 1);
  check("a round is its A/B block, then its A/A block", p.map((x) => `${x.phase}:${x.arm}`).join(" "), "ab:A ab:B ab:B ab:A ab:A ab:B ab:B ab:A aa:A aa:A2 aa:A2 aa:A aa:A aa:A2 aa:A2 aa:A");
  check("both arms of A/A send variant A", [...new Set(p.filter((x) => x.phase === "aa").map((x) => x.variant))], ["A"]);
  check("the request count: a cold row is 1, a warm row 2, plus a warm-up", [requestCount(16, "cold"), requestCount(16, "warm"), requestCount(16, "both")], [17, 33, 49]);
}

console.log("\nmedian and the noise floor");
{
  check("odd count: the middle", median([5, 1, 3]), 3);
  check("even count: the mean of the middle two", median([4, 1, 3, 2]), 2.5);
  check("empty: null", median([]), null);
  check("nulls are left out", median([null, 2, 4]), 3);
  check("beyond the floor, either way", [exceedsFloor(5, 3), exceedsFloor(-5, 3)], [true, true]);
  check("equal to the floor is noise", [exceedsFloor(3, 3), exceedsFloor(0, 0)], [false, false]);
  check("no number, no verdict", [exceedsFloor(null, 1), exceedsFloor(4, null)], [false, false]);
  const row = (phase, arm, ttftMs) => ({ arm, cache: "cold", phase, promptTokens: arm === "B" ? 100 : 400, totalMs: ttftMs + 10, ttftMs });
  const sum = summarize(
    [row("ab", "A", 100), row("ab", "B", 60), row("ab", "B", 62), row("ab", "A", 104), row("aa", "A", 101), row("aa", "A2", 103), row("aa", "A2", 105), row("aa", "A", 99)],
    ["cold"],
  ).cold;
  check("summary: medians, difference and floor", [sum.ttftMs.a, sum.ttftMs.b, sum.ttftMs.diff, sum.ttftMs.floor, sum.ttftMs.exceedsFloor], [102, 61, -41, 4, true]);
  check("summary: prompt tokens per arm and sample counts", [sum.promptTokens, sum.samples], [{ a: 400, b: 100 }, { a: 2, b: 2 }]);
  check("the dashboard's port is refused", throws(() => completionsUrl("http://127.0.0.1:8787/v1")), "http://127.0.0.1:8787/v1 is the dashboard's port; this script talks to the model host only");
  check("a base URL gets /chat/completions", [completionsUrl("http://h:8080/v1"), completionsUrl("http://h:8080/v1/chat/completions")], ["http://h:8080/v1/chat/completions", "http://h:8080/v1/chat/completions"]);
}

// --- the stand-in model host ---

const seen = [];
let behaviour = "ok";
let last = null;
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    seen.push(body);
    if (behaviour === "500") {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("model not loaded");
      return;
    }
    const system = body.messages[0].content;
    // A kept prompt is reused only when the new request extends it exactly, as on the model host.
    const extends_ = last !== null && JSON.stringify(body.messages.slice(0, last.length)) === JSON.stringify(last);
    const delay = extends_ ? 1 : Math.ceil(system.length / 400);
    last = body.messages;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    send({ choices: [{ delta: { role: "assistant" }, index: 0 }] });
    setTimeout(() => {
      send({ choices: [{ delta: { content: "Sure" }, index: 0 }] });
      if (behaviour === "early") {
        res.end();
        return;
      }
      send({ choices: [{ delta: { content: "." }, finish_reason: "stop", index: 0 }] });
      send({ choices: [], usage: { completion_tokens: 2, prompt_tokens: Math.ceil((system.length + body.messages[1].content.length) / 4) } });
      res.end("data: [DONE]\n\n");
    }, delay);
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const PORT = server.address().port;
if (String(PORT) === "8787") throw new Error("the stand-in landed on the dashboard's port");
const URL_ = completionsUrl(`http://127.0.0.1:${PORT}/v1`);

console.log("\nthe run, against a stand-in");
{
  const variants = {
    A: { system: `Long prompt.\n${"a".repeat(40_000)}`, users: ["first question", "second question"] },
    B: { system: `Short prompt.\n${"b".repeat(2_000)}`, users: ["first question", "second question"] },
  };
  const { rows, summary } = await runAb({ cache: "both", maxTokens: 64, messages: 2, model: "stand-in", rounds: 1, temperature: 0.2, timeoutMs: 10_000, url: URL_, variants });
  check("requests sent: warm-up, then 1 per cold row and 2 per warm row", seen.length, 1 + 16 * 3);
  check("the warm-up asks for one token", seen[0].max_tokens, 1);
  check(
    "every request is streamed with usage, thinking off",
    seen.every((b) => b.stream === true && b.stream_options.include_usage === true && b.chat_template_kwargs.enable_thinking === false && b.model === "stand-in"),
    true,
  );
  const measured = seen.filter((b) => b.max_tokens === 64);
  const firstLines = measured.map((b) => b.messages[0].content.split("\n")[0]);
  check("every measured request starts with a line of its own", new Set(firstLines).size, measured.length);
  const coldRows = rows.filter((r) => r.cache === "cold" && r.phase === "ab");
  check("the A/B block runs A, B, B, A", coldRows.map((r) => r.arm).join(""), "ABBAABBA");
  check("a cold row's system block is new to the host", coldRows.every((r) => r.ttftMs > 3), true);
  check("the first token is the first word, not the role chunk", summary.cold.ttftMs.a > 70, true);
  check("cold: B (the short prompt) is faster beyond the A/A floor", [summary.cold.ttftMs.diff < 0, summary.cold.ttftMs.exceedsFloor], [true, true]);
  check("warm: the primer made the measured request reuse its prefix", summary.warm.ttftMs.a < summary.cold.ttftMs.a / 4, true);
  check("prompt tokens are taken from the usage chunk", summary.cold.promptTokens.a > summary.cold.promptTokens.b, true);
  const warmBodies = measured.filter((b) => b.messages.length === 4);
  check("a warm row is the second turn of its primer's thread", [warmBodies.length, warmBodies.every((b) => b.messages[1].content === "Say ok." && b.messages[2].role === "assistant")], [16, true]);
  check("every row says which kind it was", [...new Set(rows.map((r) => r.cache))], ["cold", "warm"]);

  seen.length = 0;
  behaviour = "500";
  const down = await runAb({ cache: "cold", maxTokens: 64, messages: 1, model: "stand-in", rounds: 1, temperature: 0.2, timeoutMs: 10_000, url: URL_, variants }).catch((e) => e.message);
  check("a non-200 stops the run", [down, seen.length], ["HTTP 500 from the model host: model not loaded", 1]);
  behaviour = "early";
  const cut = await runAb({ cache: "cold", maxTokens: 64, messages: 1, model: "stand-in", rounds: 1, temperature: 0.2, timeoutMs: 10_000, url: URL_, variants }).catch((e) => e.message);
  check("a stream that closes before it finishes stops the run", cut, "the stream closed before the reply finished");
  behaviour = "ok";
}

console.log("\nthe command line, end to end");
{
  const cli = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(REPO, "scripts/ab.mjs"), ...args], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (c) => (out += c));
      child.stderr.on("data", (c) => (out += c));
      child.on("close", (code) => resolve({ code, out }));
    });
  const out = path.join(root, "results.json");
  const common = ["--a", "TOOL_DOCS_MODE=all", "--b", "TOOL_DOCS_MODE=core", "--rounds", "1", "--messages", "1", "--cache", "cold", "--model", "stand-in", "--out", out];
  seen.length = 0;
  const ok = await cli([...common, "--url", `http://127.0.0.1:${PORT}/v1`]);
  check("a run exits 0", ok.code, 0);
  const results = ok.code === 0 ? JSON.parse(fs.readFileSync(out, "utf8")) : {};
  check("it sent the warm-up and 8 cold rows", seen.length, 9);
  check("the results file is complete and holds sizes, not prompt text", [results.complete, typeof results.variants?.A.systemBytes, "system" in (results.rows?.[0] ?? {})], [true, "number", false]);
  check("core's system block is smaller than all's", results.variants?.B.systemBytes < results.variants?.A.systemBytes, true);
  check("the real prompt reached the host, the workload's first message last", seen[1].messages[1].content.startsWith("What's on my calendar tomorrow afternoon?"), true);
  check("the date in the system block is pinned, so A and B differ only by the setting", seen[1].messages[0].content.includes("Today is Wednesday, September 30, 2026"), true);

  fs.rmSync(out, { force: true });
  behaviour = "500";
  const failedRun = await cli([...common, "--url", `http://127.0.0.1:${PORT}/v1`]);
  check("a failed request exits 1 and writes no results", [failedRun.code, fs.existsSync(out)], [1, false]);
  behaviour = "ok";
  const promptFile = path.join(root, "prompt.txt");
  fs.writeFileSync(promptFile, "You are a terse assistant. Answer in one line.");
  seen.length = 0;
  const fromFile = await cli(["--b", "TOOL_DOCS_MODE=all", "--b-system", promptFile, "--rounds", "1", "--messages", "1", "--cache", "cold", "--model", "stand-in", "--out", out, "--url", `http://127.0.0.1:${PORT}/v1`]);
  const fileRun = fromFile.code === 0 ? JSON.parse(fs.readFileSync(out, "utf8")) : {};
  check("a system file replaces B's system block", [fromFile.code, fileRun.variants?.B.systemBytes, seen.filter((b) => b.messages[0].content.endsWith("\nYou are a terse assistant. Answer in one line.")).length], [0, 46, 2]);
  fs.rmSync(out, { force: true });
  const dash = await cli([...common, "--url", "http://127.0.0.1:8787/v1"]);
  check("the dashboard's port is refused before anything is sent", [dash.code, dash.out.includes("dashboard's port"), fs.existsSync(out)], [1, true, false]);
}

server.close();
fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
