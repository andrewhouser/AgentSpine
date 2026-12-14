#!/usr/bin/env node
/**
 * The limit table (src/limit-table.ts, M1.6) against provider answers. Each answer in
 * test/fixtures/limit-answers.json goes through the real error path (`chatReply` against a stubbed `fetch`),
 * so what is classified is the `LLMError` the router would see, status, headers and code as llm.ts carries
 * them. Today every answer is `source: "docs"`; a recorded answer is added beside them and must agree.
 * No network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spine-limits-"));
process.env.SPINE_DB_PATH = path.join(dir, "t.db");
process.env.LLM_TIMING = "false";

let failed = 0;
let passed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(84)}${ok ? "" : ` ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const { apiKindOf, classify, LIMIT_TABLE, MAX_RESET_MS, parseDuration, resetAt } = await import("../src/limit-table.ts");
const { chatReply, clientFor, LLMError } = await import("../src/llm.ts");
const { answers } = JSON.parse(fs.readFileSync(new URL("./fixtures/limit-answers.json", import.meta.url), "utf8"));

const URLS = {
  anthropic: "https://api.anthropic.com/v1",
  local: "http://10.0.0.9:8080/v1",
  openai: "https://api.openai.com/v1",
  "openai-compatible": "https://llm.example.com/v1",
};

/** "AT+17s" is an RFC 3339 time 17 s after the answer; "DATE+90s" an HTTP date 90 s after it. */
const fill = (headers, at) =>
  Object.fromEntries(
    Object.entries(headers).map(([k, v]) => {
      const m = /^(AT|DATE)\+(\d+)s$/.exec(v);
      if (!m) return [k, v];
      const t = new Date(at + Number(m[2]) * 1000);
      return [k, m[1] === "AT" ? t.toISOString() : t.toUTCString()];
    }),
  );

// One stub for the whole file: the SDK client is made once per address and keeps the `fetch` it was made with.
let current = null;
globalThis.fetch = async () => current();

console.log("\nevery answer, through the real error path\n");
for (const a of answers) {
  const at = Date.now();
  current = () => new Response(JSON.stringify(a.body), { headers: { "Content-Type": "application/json", ...fill(a.headers, at) }, status: a.status });
  let err;
  try {
    await chatReply(clientFor(URLS[a.api], "sk-test"), "m", [{ content: "hi", role: "user" }], { maxTokens: 8 });
  } catch (e) {
    err = e;
  }
  const api = apiKindOf({ baseUrl: URLS[a.api], class: a.api === "local" ? "local" : "cloud" });
  const v = err instanceof LLMError ? classify(api, err, at) : { kind: "no error" };
  const label = `[${a.source}] ${a.api}: ${a.name}`;
  if (a.expect !== "rate_limit") {
    check(label, v.kind, a.expect);
    continue;
  }
  const inMs = v.until == null ? null : v.until - at;
  // An HTTP date has whole seconds, so allow one.
  const near = a.resetInMs == null ? inMs === null : inMs != null && Math.abs(inMs - a.resetInMs) <= 1000;
  check(label, [v.kind, near], ["rate_limit", true]);
}

console.log("\nthe table's own rules\n");
check("the address names the API", ["https://api.openai.com/v1", "https://api.anthropic.com/v1", "https://llm.example.com/v1", "not a url"].map((u) => apiKindOf({ baseUrl: u, class: "cloud" })), ["openai", "anthropic", "openai-compatible", "openai-compatible"]);
check("a local provider is local wherever it points", apiKindOf({ baseUrl: "https://api.openai.com/v1", class: "local" }), "local");
check("no local row cools or breaks", LIMIT_TABLE.local.every((r) => r.outcome === "retry_here"), true);
check("every row says where it came from", Object.values(LIMIT_TABLE).flat().every((r) => (r.source === "docs" || r.source === "recorded") && r.ref), true);
check("no row is recorded yet", Object.values(LIMIT_TABLE).flat().some((r) => r.source === "recorded"), false);
check("our own timeout is never the provider's limit", classify("openai", new LLMError("no reply", { retryable: true, timedOut: true })).kind, "unmatched");
check("a network failure is retried here", classify("openai", new LLMError("connection refused", { retryable: true })).kind, "retry_here");
check("Go-style durations", ["1s", "6m0s", "20ms", "1h2m3.5s", "", "soon", "5"].map(parseDuration), [1000, 360000, 20, 3723500, null, null, null]);
const now = 1_000_000;
check("retry-after-ms wins", resetAt({ "retry-after": "60", "retry-after-ms": "1500" }, now), now + 1500);
check("a reset already past still waits a second", resetAt({ "retry-after": "0" }, now), now + 1000);
check("a reset further than a day is held to a day", resetAt({ "retry-after": String(10 * 86400) }, now), now + MAX_RESET_MS);
check("a reset that does not parse is no reset", resetAt({ "retry-after": "whenever", "x-ratelimit-reset-requests": "soon" }, now), null);
check("with no limit at 0, the latest reset", resetAt({ "x-ratelimit-reset-requests": "1s", "x-ratelimit-reset-tokens": "30s" }, now), now + 30_000);

fs.rmSync(dir, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
