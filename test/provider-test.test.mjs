/**
 * "Test local answer" (src/provider-test.ts). Run with `node test/provider-test.test.mjs`.
 *
 * Three steps with three separate answers, a remedy on the one that failed, and nothing sent to any provider but the
 * one asked about. The servers here are real HTTP servers on loopback, each behaving as one kind of misconfiguration.
 */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-provider-test-"));

/** A model server that records every request it gets. `chat` and `models` answer [status, body, headers]. */
const servers = [];
const serve = async ({ chat = () => [404, { error: "not found" }], models = () => [404, { error: "not found" }] } = {}) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      seen.push({ auth: req.headers.authorization ?? "", body: body ? JSON.parse(body) : null, path: req.url });
      const [status, out, headers] = await (req.url.endsWith("/chat/completions") ? chat : models)();
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(typeof out === "string" ? out : JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return { seen, url: `http://127.0.0.1:${server.address().port}/v1` };
};
const says = (content, model) => () => [200, { choices: [{ finish_reason: "stop", message: { content } }], ...(model ? { model } : {}), usage: { completion_tokens: 6, prompt_tokens: 14 } }];
const lists = (...ids) => () => [200, { data: ids.map((id) => ({ id })) }];

// The other providers this install has. A failed test must never reach one of them.
const bystander = await serve({ chat: says("I should not have been asked"), models: lists("bystander") });
Object.assign(process.env, {
  CLOUD_LLM_URL: bystander.url,
  CLOUD_TOKENS_PER_DAY: "1000",
  EMBEDDINGS_URL: "",
  FAST_LLM_URL: bystander.url,
  LLM_TIMING: "true",
  LOCAL_LLM_URL: bystander.url,
  OPENAI_API_KEY: "sk-test-never-shown",
  SPINE_DB_PATH: path.join(tmp, "spine.db"),
  VISION_LLM_URL: "",
});

const store = await import("../src/memory/store.ts");
const { enqueue } = await import("../src/queue.ts");
const state = await import("../src/provider-state.ts");
const { providersView } = await import("../src/provider-view.ts");
const { cancelTest, lastTest, neverAnswered, QUESTION, resetProviderTests, startTest, testProvider } = await import("../src/provider-test.ts");
state.setTell(() => {});

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(70)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const LEASE = { held: true, pool: "model-host", slots: 1 };
const local = (baseUrl, model = "chat-model") => ({ apiKey: "not-needed", baseUrl, class: "local", declaredBy: "LOCAL_LLM_URL", id: "local", lease: LEASE, model });
const cloud = (baseUrl, model = "big-model") => ({ apiKey: "sk-test-never-shown", baseUrl, class: "cloud", declaredBy: "OPENAI_API_KEY", id: "cloud", lease: null, model });
const states = (t) => t.steps.map((s) => s.state);
const step = (t, key) => t.steps.find((s) => s.key === key);

console.log("\nA WORKING LOCAL MODEL");
check("before any answer, this is a first run", neverAnswered(), true);
const good = await serve({ chat: says("Two plus three is five.", "the-loaded-model"), models: lists("chat-model") });
let t = await testProvider(local(good.url));
check("all three steps pass", [t.state, states(t)], ["passed", ["ok", "ok", "ok"]]);
check("what it said is shown", t.reply, "Two plus three is five.");
check("the model named is the one that answered, not the one configured", /^the-loaded-model answered in .+s\.$/.test(step(t, "answer").says), true);
check("after it, this is no longer a first run", neverAnswered(), false);
const asked = good.seen.filter((r) => r.path.endsWith("/chat/completions"));
check("one question, and it is the fixed one with nothing around it", asked.map((r) => r.body.messages), [[{ content: QUESTION, role: "user" }]]);
check("no tools are offered", asked[0].body.tools, undefined);
const row = store.llmCallsSince("2000-01-01").at(-1);
check("the call is recorded under its own purpose and provider", [row.purpose, row.provider, row.ok], ["provider-test", "local", 1]);

console.log("\nA WRONG ADDRESS");
const unused = await new Promise((r) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => r(port));
  });
});
t = await testProvider(local(`http://127.0.0.1:${unused}/v1`));
check("nothing listening fails the first step and stops there", [t.state, states(t)], ["failed", ["failed", "todo", "todo"]]);
check("and names the setting and the restart", [/LOCAL_LLM_URL/.test(step(t, "host").remedy), /restart/.test(step(t, "host").remedy)], [true, true]);
const noV1 = await serve();
t = await testProvider(local(noV1.url.replace("/v1", "")));
check("a missing /v1 is reachable, but there is no chat there", states(t), ["ok", "failed", "todo"]);
check("and the remedy says /v1", /\/v1/.test(step(t, "model").remedy), true);
const notChat = await serve({ chat: () => [200, { ok: true }] });
t = await testProvider(local(notChat.url));
check("something else entirely, answering 200, is not a pass", [t.state, states(t)], ["failed", ["ok", "failed", "todo"]]);
const elsewhere = await serve({ chat: says("wrong place"), models: () => [307, "", { location: `${bystander.url}/models` }] });
t = await testProvider(local(elsewhere.url));
check("a redirect is refused, not followed", [t.state, states(t), elsewhere.seen.length], ["failed", ["failed", "todo", "todo"], 1]);

console.log("\nA REJECTED KEY");
const locked = await serve({ chat: () => [401, { error: { code: "invalid_api_key", message: "Incorrect API key provided: sk-test-never-shown" } }], models: () => [401, {}] });
t = await testProvider(cloud(locked.url));
check("the host is fine and sign-in is what failed", states(t), ["ok", "failed", "todo"]);
check("the remedy names the key's setting", /OPENAI_API_KEY/.test(step(t, "model").remedy), true);
check("no question is sent with a key already refused", locked.seen.map((r) => r.path), ["/v1/models"]);
const lateLock = await serve({ chat: () => [401, { error: { code: "invalid_api_key", message: "Incorrect API key provided: sk-test-never-shown" } }], models: lists("big-model") });
t = await testProvider(cloud(lateLock.url));
check("a key refused only at the question is still the model step", states(t), ["ok", "failed", "todo"]);
check("the key is never in what the screen gets", JSON.stringify(t).includes("sk-test"), false);
t = await testProvider(local(locked.url));
check("a local server that wants a key gets advice that fits it", /sends no key/.test(step(t, "model").remedy), true);
const chatOnly = await serve({ chat: says("Five."), models: () => [403, {}] });
t = await testProvider(cloud(chatOnly.url));
check("a key that may chat but not list models passes", t.state, "passed");

console.log("\nTHE WRONG MODEL");
const embed = await serve({ chat: () => [400, { error: { message: '"nomic-embed-text" does not support chat' } }], models: lists("nomic-embed-text") });
t = await testProvider(local(embed.url, "nomic-embed-text"));
check("an embedding model is found out, though the server lists it", states(t), ["ok", "failed", "todo"]);
check("and called what it is", /embedding model/.test(step(t, "model").says), true);
const embedOnly = await serve({ models: lists("bge-small") });
t = await testProvider(local(embedOnly.url, "bge-small"));
check("so is a server with no chat route at all", [states(t), /embeddings/.test(step(t, "model").remedy)], [["ok", "failed", "todo"], true]);
const other = await serve({ models: lists("a", "b", "c", "d", "e", "f") });
t = await testProvider(local(other.url, "missing"));
check("a wrong name lists what is there, but not all of it", /LOCAL_MODEL.*a, b, c, d and 2 more/.test(step(t, "model").remedy), true);

console.log("\nNO ANSWER");
const crash = await serve({ chat: () => [500, { error: "out of memory" }], models: lists("chat-model") });
t = await testProvider(local(crash.url));
check("a server that fails on the question fails the last step", states(t), ["ok", "ok", "failed"]);
const crashNoList = await serve({ chat: () => [500, {}] });
t = await testProvider(local(crashNoList.url));
check("with no list, the model step says it could not tell", states(t), ["ok", "unknown", "failed"]);
const blank = await serve({ chat: says("  \u200b "), models: lists("chat-model") });
t = await testProvider(local(blank.url));
check("an empty reply is not an answer", [t.state, states(t)], ["failed", ["ok", "ok", "failed"]]);
check("a failed test is tried once, never retried by itself", crash.seen.filter((r) => r.path.endsWith("/chat/completions")).length, 1);
const poor = await serve({ chat: () => [429, { error: { code: "insufficient_quota" } }], models: lists("big-model") });
t = await testProvider(cloud(poor.url));
check("an unpaid bill is told from a rate limit", /billing/.test(step(t, "answer").remedy), true);
check("a test never cools or breaks a provider", state.providerStates(), []);

console.log("\nTHE MODEL HOST'S QUEUE");
resetProviderTests();
let letGo;
const busy = enqueue(() => new Promise((r) => (letGo = r)), "person");
const until = async (cond) => {
  // The condition itself, looked at on every turn of the event loop; the deadline only ends a test that is broken.
  for (const end = Date.now() + 5000; !cond() && Date.now() < end; ) await new Promise((r) => setImmediate(r));
};
await until(() => letGo);
const before = good.seen.length;
startTest(local(good.url));
await until(() => lastTest("local").state === "waiting");
check("while the host is busy it says it is waiting", states(lastTest("local")), ["ok", "waiting", "todo"]);
check("and has sent only the first step", good.seen.length - before, 1);
check("a second press joins the test already going", startTest(local(good.url)) === lastTest("local"), true);
check("the settings screen carries it", providersView().providers.find((p) => p.id === "local").test.state, "waiting");
check("a cloud test does not wait for the model host", (await testProvider(cloud(chatOnly.url))).state, "passed");
check("it can be called off", cancelTest("local").state, "cancelled");
letGo();
await busy;
await enqueue(async () => {}, "person");
check("and then no question is ever sent", [good.seen.length - before, lastTest("local").state], [1, "cancelled"]);
startTest(local(good.url));
await until(() => lastTest("local").state === "passed");
check("after which it can be run again", lastTest("local").state, "passed");
check("calling off a finished test changes nothing", cancelTest("local").state, "passed");

console.log("\nA BROKEN PROVIDER THAT WORKS NOW");
state.noteBroken("cloud", "401, invalid_api_key");
t = await testProvider(cloud(chatOnly.url));
check("the test passes and says what is still to press", [t.state, /It is fixed/.test(t.note)], ["passed", true]);
check("and clears nothing itself", state.providerStates().map((s) => s.state), ["broken"]);
state.resetProviderStates();

console.log("\nTHE CLOUD CAP");
store.logLlmCall({ completionTokens: 500, model: "big-model", ms: 1, ok: true, promptTokens: 600, provider: "cloud" });
const sent = chatOnly.seen.filter((r) => r.path.endsWith("/chat/completions")).length;
t = await testProvider(cloud(chatOnly.url));
check("over the cap, the question is not sent", [t.state, chatOnly.seen.filter((r) => r.path.endsWith("/chat/completions")).length - sent], ["failed", 0]);
check("and the cap is given as the reason", /cap reached/.test(step(t, "answer").says), true);

console.log("\nNOBODY ELSE WAS ASKED");
check("no other provider heard anything, through every failure above", bystander.seen, []);

for (const s of servers) s.close();
fs.rmSync(tmp, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
