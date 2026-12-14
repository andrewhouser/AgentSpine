/**
 * A failed model call carries what the provider said: status, rate-limit headers and its error code
 * (docs/PLAN-open-work.md section 22, M1.6, first half). Run with `node test/llm-error-facts.test.mjs`.
 *
 * The limit table (cool down until a reset, double a wait, or mark a provider broken) needs these, because the
 * same status means different things: one provider's 429 is a rate limit, another's is an unpaid bill. Before
 * 2026-12-13 the streaming path kept only the status and the SDK path dropped all three. Nothing here changes
 * what is retried: `retryable` is checked to be what it was.
 *
 * A fake model server on a free loopback port; no network.
 */
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-llm-facts-${process.pid}-${Date.now()}.db`);

const { chatReply, clientFor, errorCode, limitHeaders, LLMError } = await import("../src/llm.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(70)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

console.log("\nwhat a failed model call carries\n");

console.log("THE HELPERS");
check("only rate-limit headers are kept, lower-cased", limitHeaders({ "Retry-After": "20", "X-RateLimit-Reset-Requests": "1s", "anthropic-ratelimit-tokens-reset": "2026-12-14T03:00:00Z", "Set-Cookie": "x", authorization: "y" }), {
  "anthropic-ratelimit-tokens-reset": "2026-12-14T03:00:00Z",
  "retry-after": "20",
  "x-ratelimit-reset-requests": "1s",
});
check("from a fetch Headers object too", limitHeaders(new Headers({ "retry-after-ms": "1500", "content-type": "application/json" })), { "retry-after-ms": "1500" });
check("nothing from nothing", limitHeaders(undefined), {});
check("OpenAI's code wins over its type", errorCode({ error: { code: "insufficient_quota", type: "insufficient_quota_type" } }), "insufficient_quota");
check("Anthropic's type when there is no code", errorCode('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'), "overloaded_error");
check("a body that is not JSON has no code", errorCode("Bad Gateway"), null);

// --- a fake server: the next answer is whatever the test sets ---
let next = { body: "", headers: {}, status: 200 };
const server = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    res.writeHead(next.status, { "content-type": "application/json", ...next.headers });
    res.end(next.body);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const client = clientFor(`http://127.0.0.1:${server.address().port}/v1`, "test-key");
const messages = [{ content: "hi", role: "user" }];
const failure = async (opts) => {
  try {
    await chatReply(client, "m", messages, opts);
    return null;
  } catch (err) {
    return err;
  }
};

for (const [mode, opts] of [
  ["streaming", { onDelta() {} }],
  ["plain", {}],
]) {
  console.log(`\nTHE ${mode.toUpperCase()} PATH`);
  next = {
    body: JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Rate limit reached", type: "requests" } }),
    headers: { "retry-after": "7", "x-ratelimit-reset-requests": "7s", "x-request-id": "abc" },
    status: 429,
  };
  let err = await failure(opts);
  check("a 429 is an LLMError", err instanceof LLMError, true);
  check("  with its status", err?.status, 429);
  check("  its rate-limit headers, and no others", err?.headers, { "retry-after": "7", "x-ratelimit-reset-requests": "7s" });
  check("  and the provider's code", err?.code, "rate_limit_exceeded");
  check("  still retryable, as before", err?.retryable, true);

  next = { body: JSON.stringify({ error: { code: "insufficient_quota", message: "You exceeded your current quota", type: "insufficient_quota" } }), headers: {}, status: 429 };
  err = await failure(opts);
  check("an unpaid-bill 429 carries a different code, which is the point", [err?.status, err?.code], [429, "insufficient_quota"]);

  next = { body: JSON.stringify({ error: { message: "bad model", type: "invalid_request_error" } }), headers: {}, status: 400 };
  err = await failure(opts);
  check("a 400 carries its type and is not retryable, as before", [err?.status, err?.code, err?.retryable], [400, "invalid_request_error", false]);
}

console.log("\nA CONNECTION THAT NEVER ANSWERS");
const dead = clientFor("http://127.0.0.1:9/v1", "");
let err;
try {
  await chatReply(dead, "m", messages, { onDelta() {} });
} catch (e) {
  err = e;
}
check("has no status and no code (ECONNREFUSED is not a provider's code)", [err?.status, err?.code], [null, null]);
check("  and is retryable, as before", err?.retryable, true);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
