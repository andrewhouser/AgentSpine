#!/usr/bin/env node
/**
 * Several providers, in order (M1.5, PLAN-open-work section 22; PLATFORM section 7), and the cool-down state
 * the limit table drives (M1.6). The five claims M1.5 was written against, each a section below:
 *
 *   1. private content with a cloud-only tail is refused and never rerouted
 *   2. a run that becomes private mid-way moves to an eligible provider
 *   3. a switch happens only at a step boundary and does not change the system block
 *   4. a token cap stops the run and is not a fall-through
 *   5. your `.env` yields today's order (and test/routing-table.test.mjs pins every scenario of it)
 *
 * then what a limit, a broken provider and a probe do. No network: `fetch` is stubbed, and the addresses are
 * strings. The body runs in a child with a clean environment and a scratch folder as its working directory, so
 * no `.env` on this machine reaches it.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const SRC = path.join(path.dirname(SELF), "..", "src");

if (process.argv[2] !== "--child") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spine-order-"));
  const r = spawnSync(process.execPath, [SELF, "--child"], {
    cwd: dir,
    env: {
      CLOUD_TOKENS_PER_RUN: "50",
      FAST_LLM_URL: "http://10.0.0.9:8081/v1",
      FAST_MODEL: "m-fast",
      HOME: dir,
      LLM_RETRIES: "1",
      LLM_RETRY_BASE_MS: "1",
      LOCAL_LLM_URL: "http://10.0.0.9:8080/v1",
      LOCAL_MODEL: "m-standard",
      OPENAI_API_KEY: "sk-test-cloud",
      CLOUD_MODEL: "m-cloud",
      PATH: process.env.PATH,
      SECRETS_DIR: "/nonexistent/agentspine-test-secrets",
      SETTINGS_DIR: "/nonexistent/agentspine-test-settings",
      SPINE_DB_PATH: path.join(dir, "t.db"),
      TZ: "UTC",
    },
    stdio: "inherit",
    timeout: 60_000,
  });
  fs.rmSync(dir, { force: true, recursive: true });
  process.exit(r.status ?? 1);
}

// ---------------------------------------------------------------------------------------------------------
let failed = 0;
let passed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(84)}${ok ? "" : ` ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
console.warn = () => {};

const LOCAL = "10.0.0.9:8080";
const FAST = "10.0.0.9:8081";
const OPENAI = "api.openai.com";

/** What each host answers, by host:port. A function gets the request body and returns a Response. */
let answers = {};
let hits = [];
const ok = () =>
  new Response(
    JSON.stringify({
      choices: [{ finish_reason: "stop", index: 0, message: { content: "OK", role: "assistant" } }],
      id: "x",
      model: "m",
      object: "chat.completion",
      usage: { completion_tokens: 2, prompt_tokens: 3, total_tokens: 5 },
    }),
    { headers: { "Content-Type": "application/json" }, status: 200 },
  );
const fail = (status, body = { error: { message: "stub" } }, headers = {}) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json", ...headers }, status });
const down = () => fail(503, { error: { message: "stub down" } });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  let body = {};
  try {
    body = JSON.parse(typeof init.body === "string" ? init.body : "{}");
  } catch {
    /* not JSON */
  }
  hits.push({ host: url.host, messages: body.messages });
  const a = answers[url.host];
  if (!a) return down();
  return typeof a === "function" ? a(body) : a();
};
const hosts = () => hits.map((h) => h.host);

const { orderFor, route, walkProviders } = await import(path.join(SRC, "router.ts"));
const tiers = await import(path.join(SRC, "tiers.ts"));
const state = await import(path.join(SRC, "provider-state.ts"));
const store = await import(path.join(SRC, "memory", "store.ts"));
const told = [];
state.setTell((title, body, opts) => told.push(opts.dedupeKey));
const msgs = [
  { content: "SYSTEM BLOCK: the stable prefix.", role: "system" },
  { content: "hello", role: "user" },
];
const fresh = () => {
  state.resetProviderStates();
  hits = [];
  answers = { [FAST]: ok, [LOCAL]: ok, [OPENAI]: ok };
};
const attempt = async (opts, m = msgs) => {
  try {
    return await route(m, opts);
  } catch (err) {
    return { error: err.name, message: err.message };
  }
};

// ---------------------------------------------------------------------------------------------------------
console.log("\n5. your .env yields today's order\n");
const ids = (legs) => legs.map((l) => (l.note ? `${l.config.tier}:${l.note}` : l.config.provider));
check("fast: fast, then standard, then the cloud", ids(orderFor("fast", "normal")), ["fast", "local", "cloud"]);
check("fast, private: no cloud in the list", ids(orderFor("fast", "private")), ["fast", "local"]);
check("standard: local, then the cloud", ids(orderFor("standard", "normal")), ["local", "cloud"]);
check("standard, private: local alone", ids(orderFor("standard", "private")), ["local"]);
check("deep: the cloud, then standard", ids(orderFor("deep", "normal")), ["cloud", "local"]);
check("deep, private: standard alone", ids(orderFor("deep", "private")), ["local"]);
check("vision: itself alone", ids(orderFor("vision", "normal")), ["vision"]);
check("the list is resolveTier's pick, then fallbacksFor's", orderFor("deep", "normal")[0].config, tiers.resolveTier("deep", "normal"));
fresh();
let r = await attempt({ tier: "deep" });
check("with every provider up, the first answers", [r.provider, r.firstChoice, r.stayOn, hosts()], ["cloud", undefined, undefined, [OPENAI]]);

// ---------------------------------------------------------------------------------------------------------
console.log("\n1. private content with a cloud-only tail is refused and never rerouted\n");
const cloudA = { ...tiers.tierConfig("deep"), provider: "cloud-a" };
const cloudB = { ...tiers.tierConfig("deep"), provider: "cloud-b" };
fresh();
let refused;
try {
  await walkProviders("deep", [{ config: cloudA }, { config: cloudB }], msgs, {}, "private");
} catch (err) {
  refused = err.name;
}
check("a list of two cloud providers refuses private content, sending nothing", [refused, hits.length], ["RailRefusal", 0]);
fresh();
answers[LOCAL] = down;
r = await attempt({ sensitivity: "private", tier: "standard" });
check("private, local down: an error, and the cloud behind it is never asked", [r.error, hosts()], ["LLMError", [LOCAL, LOCAL]]);
fresh();
answers[LOCAL] = down;
r = await attempt({ sensitivity: "private", stayOn: "cloud", tier: "standard" });
check("nor when the run had moved to the cloud before it turned private", [r.error, hosts().includes(OPENAI)], ["LLMError", false]);
fresh();
answers[LOCAL] = down;
answers[FAST] = down;
r = await attempt({ neverLeaves: true, tier: "fast" });
check("never-leaves content walks the local legs only", [r.error, [...new Set(hosts())]], ["LLMError", [FAST, LOCAL]]);
fresh();
answers[LOCAL] = down;
r = await walkProviders("deep", [{ config: tiers.tierConfig("standard") }, { config: cloudA }], msgs, {}, "private").catch((e) => ({ error: e.name }));
check("a cloud leg handed to the walk for private content is passed over, not sent", [r.error, hosts().includes(OPENAI)], ["LLMError", false]);

// ---------------------------------------------------------------------------------------------------------
console.log("\n2. a run that becomes private mid-way moves to an eligible provider\n");
fresh();
answers[LOCAL] = down;
const s1 = await attempt({ tier: "standard" });
check("step 1: local down, the cloud answers and the run carries it", [s1.provider, s1.stayOn, s1.firstChoice?.reason], ["cloud", "cloud", "failed"]);
hits = [];
answers[LOCAL] = ok;
const s2 = await attempt({ sensitivity: "private", stayOn: s1.stayOn, tier: "standard" });
check("step 2, now private: local answers, the cloud is not asked", [s2.provider, hosts()], ["local", [LOCAL]]);
check("and the run no longer carries the cloud", s2.stayOn, undefined);

// ---------------------------------------------------------------------------------------------------------
console.log("\n3. a switch happens only at a step boundary and does not change the system block\n");
fresh();
answers[OPENAI] = () => fail(429, { error: { code: "rate_limit_exceeded", message: "slow down" } }, { "retry-after": "60" });
const deltas = [];
const t1 = await attempt({ onDelta: (t) => deltas.push(t), tier: "deep" });
check("step 1: the cloud is at its limit, standard answers", [t1.provider, hosts()], ["local", [OPENAI, LOCAL]]);
check("a limit is not retried in place (one request to the cloud)", hosts().filter((h) => h === OPENAI).length, 1);
check("the messages sent to both are byte-identical", JSON.stringify(hits[0].messages) === JSON.stringify(hits[1].messages), true);
check("the system block is the caller's, untouched", hits[1].messages[0], { content: "SYSTEM BLOCK: the stable prefix.", role: "system" });
check("each attempt starts the streamed text again", deltas.filter((d) => d === "").length >= 1, true);
check("why not the first: at its limit, until the reset", [t1.firstChoice?.provider, t1.firstChoice?.reason, typeof t1.firstChoice?.until], ["cloud", "cooling", "string"]);
// The cool-down ends (a person, or time). The run that moved stays where it is; a new run starts at the top.
state.clearProvider("cloud");
answers[OPENAI] = ok;
hits = [];
const t2 = await attempt({ stayOn: t1.stayOn, tier: "deep" });
check("step 2 of the same run stays on standard, even with the cloud back", [t2.provider, hosts()], ["local", [LOCAL]]);
check("and says why it is not on the first", t2.firstChoice?.reason, "moved");
hits = [];
const t3 = await attempt({ tier: "deep" });
check("the thread's next run starts from the top", [t3.provider, hosts()], ["cloud", [OPENAI]]);
answers[LOCAL] = down;
hits = [];
const t4 = await attempt({ stayOn: "local", tier: "deep" });
check("the provider it moved to fails, the first is back: round to the top", [t4.provider, hosts(), t4.stayOn, t4.firstChoice], ["cloud", [LOCAL, LOCAL, OPENAI], undefined, undefined]);

// ---------------------------------------------------------------------------------------------------------
console.log("\n4. a token cap stops the run and is not a fall-through\n");
fresh();
const runId = store.startRun({ kind: "chat", task: "invented" });
store.logLlmCall({ completionTokens: 40, model: "m-cloud", ms: 1, promptTokens: 20, provider: "cloud", runId, tier: "deep" });
r = await attempt({ runId, tier: "deep" });
check("the cloud first, its run cap spent: CloudCapError, nothing sent anywhere", [r.error, hits.length], ["CloudCapError", 0]);
fresh();
answers[LOCAL] = down;
r = await attempt({ runId, tier: "standard" });
check("reached as a fall-through leg it is one more that could not answer", [r.error, /deep: Cloud token cap reached/.test(r.message)], ["LLMError", true]);
check("and the cap leaves the provider's limit state alone", state.providerStates(), []);

// ---------------------------------------------------------------------------------------------------------
console.log("\nwhat a limit does\n");
fresh();
answers[OPENAI] = () =>
  fail(429, { error: { code: "rate_limit_exceeded", message: "x" } }, { "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "20s", "x-ratelimit-reset-tokens": "1s", "x-ratelimit-remaining-tokens": "900" });
const before = Date.now();
await attempt({ tier: "deep" });
const cooling = state.providerStates()[0];
const ms = Date.parse(cooling.at) - before;
check("cools down until the reset of the limit actually hit", [cooling.provider, cooling.state, cooling.untilSaid, ms >= 19_000 && ms <= 21_000], ["cloud", "cooling", true, true]);
hits = [];
r = await attempt({ tier: "deep" });
check("a new run skips it without a request, and says until when", [r.provider, hosts(), r.firstChoice?.reason], ["local", [LOCAL], "cooling"]);
answers[LOCAL] = down;
hits = [];
r = await attempt({ tier: "deep" });
check("with the rest of the list down too, the error names the limit", [r.error, /deep: cloud is at its limit until/.test(r.message)], ["LLMError", true]);

console.log("\nthe doubling wait and the one probe\n");
fresh();
const realNow = Date.now;
let now = realNow();
Date.now = () => now;
answers[OPENAI] = () => fail(429, { error: { code: "rate_limit_exceeded", message: "x" } });
await attempt({ tier: "deep" });
const w1 = Date.parse(state.providerStates()[0].at) - now;
now += w1 + 1;
await attempt({ tier: "deep" });
const w2 = Date.parse(state.providerStates()[0].at) - now;
check("no reset given: 30 s, then 60 s after a probe that was limited again", [w1, w2], [30_000, 60_000]);
check("the ceiling", state.waitFor(20), state.WAIT_CEILING_MS);
now += w2 + 1;
let release;
answers[OPENAI] = () => new Promise((res) => (release = () => res(ok())));
hits = [];
const probe = attempt({ tier: "deep" });
await new Promise((res) => setTimeout(res, 20));
const other = await attempt({ tier: "deep" });
check("while one request probes it, another run is kept off it", [other.provider, hosts()], ["local", [OPENAI, LOCAL]]);
release();
const probed = await probe;
check("the probe answers, and the provider is back", [probed.provider, state.providerStates()], ["cloud", []]);
Date.now = realNow;

console.log("\nretry here, and what never cools\n");
fresh();
let n503 = 0;
answers[OPENAI] = () => (n503++ === 0 ? fail(503, { error: { message: "overloaded" } }) : ok());
r = await attempt({ tier: "deep" });
check("overloaded: retried on the same provider, no state", [r.provider, hosts(), state.providerStates()], ["cloud", [OPENAI, OPENAI], []]);
fresh();
answers[LOCAL] = () => fail(429, { error: { message: "busy" } });
r = await attempt({ sensitivity: "private", tier: "standard" });
check("a local provider is never cooled or broken", state.providerStates(), []);

console.log("\nbroken\n");
fresh();
told.length = 0;
answers[OPENAI] = () => fail(429, { error: { code: "insufficient_quota", message: "You exceeded your current quota" } });
r = await attempt({ tier: "deep" });
check("a quota with no reset: broken, standard answers, one request", [r.provider, hosts().filter((h) => h === OPENAI).length, state.providerStates()[0]?.state], ["local", 1, "broken"]);
check("the person is told once", told.length, 1);
hits = [];
r = await attempt({ tier: "deep" });
check("it is skipped after that, and not told again", [hosts(), told.length, r.firstChoice?.reason], [[LOCAL], 1, "broken"]);
const later = Date.now;
Date.now = () => later() + 48 * 3600_000;
hits = [];
await attempt({ tier: "deep" });
check("it does not come back by itself", hosts(), [LOCAL]);
Date.now = later;
check("a person clears it", state.clearProvider("cloud"), true);
answers[OPENAI] = ok;
hits = [];
r = await attempt({ tier: "deep" });
check("and the next run tries it first", [r.provider, hosts()], ["cloud", [OPENAI]]);
state.noteBroken("cloud", "401 invalid_api_key");
state.noteAnswered("cloud");
check("an answer already in flight does not clear a broken mark", state.providerStates()[0]?.state, "broken");
fresh();
answers[OPENAI] = () => fail(401, { error: { code: "invalid_api_key", message: "Incorrect API key provided" } });
await attempt({ tier: "deep" });
check("a rejected key is broken", state.providerStates()[0]?.state, "broken");
fresh();
answers[OPENAI] = () => fail(400, { error: { code: "context_length_exceeded", message: "too long" } });
await attempt({ tier: "deep" });
check("a prompt the provider rejects is not the provider's fault", state.providerStates(), []);

console.log("\neach answer records which provider served it\n");
fresh();
const served = store.startRun({ kind: "chat", task: "invented" });
answers[OPENAI] = () => fail(429, { error: { code: "rate_limit_exceeded", message: "x" } }, { "retry-after": "120" });
await attempt({ runId: served, tier: "deep" });
const row = JSON.parse(store.getRun(served).served);
check("the run says who answered and why not the first", [row.provider, row.firstChoice?.provider, row.firstChoice?.reason, row.via], ["local", "cloud", "cooling", "local"]);
const calls = store.llmCallsForRun(served).map((c) => [c.provider, c.ok]);
check("llm_calls records the provider of every request", calls, [["cloud", 0], ["local", 1]]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
