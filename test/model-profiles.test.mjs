/**
 * Model profiles: what each model may be sent and how long it is given (docs/PLAN-open-work.md section 22,
 * M1.7; src/model-profiles.ts). Run with `node test/model-profiles.test.mjs`.
 *
 * Today's models must be sent exactly what they were before profiles existed: a local model gets the thinking
 * switch and a temperature, the OpenAI cloud model a temperature and no switch, with the timeouts and the
 * compaction point from `.env`. A cloud model nobody has measured gets nothing optional. The requests are read
 * off a fake model server on a free loopback port; no network.
 */
import http from "node:http";
import os from "node:os";
import path from "node:path";

let bodies = [];
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    bodies.push(JSON.parse(raw));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "ok", role: "assistant" } }], usage: { completion_tokens: 1, prompt_tokens: 1 } }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// Fixed before config.ts loads .env, which never overrides a value already set.
Object.assign(process.env, {
  CLOUD_LLM_URL: `${base}/cloud/v1`,
  COMPACT_AT_TOKENS: "30000",
  LLM_BUDGET_TOK_PER_S: "15",
  LLM_TIMEOUT_MAX_MS: "600000",
  LLM_TIMEOUT_MIN_MS: "120000",
  LLM_TIMEOUT_OVERHEAD_MS: "30000",
  OPENAI_API_KEY: "test-key",
  SPINE_DB_PATH: path.join(os.tmpdir(), `agentspine-profiles-${process.pid}-${Date.now()}.db`),
});

const { PROFILES, profileFor, timeoutFor } = await import("../src/model-profiles.ts");
const { chatReply, clientFor, timeoutForTokens } = await import("../src/llm.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(70)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

console.log("\nmodel profiles\n");

console.log("WHICH PROFILE A MODEL GETS");
check("any model on a local server is 'local'", profileFor({ cloud: false, model: "anything-3b" }).id, "local");
check("gpt-4o in the cloud is 'openai-chat'", profileFor({ cloud: true, model: "gpt-4o" }).id, "openai-chat");
check("gpt-4o-mini too", profileFor({ cloud: true, model: "gpt-4o-mini" }).id, "openai-chat");
for (const m of ["claude-sonnet-5-5", "gpt-5", "o3", "some/router-model"]) check(`${m} in the cloud is unmeasured`, profileFor({ cloud: true, model: m }).measured, false);
check("the last row matches everything, so no model is without a profile", PROFILES.at(-1).match({ cloud: true, model: "" }), true);

console.log("\nTHE NUMBERS ARE TODAY'S");
const old = (maxTokens) => (!maxTokens ? 120000 : Math.min(600000, Math.max(120000, Math.round((maxTokens / 15) * 1000 + 30000))));
for (const n of [undefined, 512, 4096, 8192, 100000]) check(`timeout for max_tokens ${n}`, [timeoutForTokens(n), timeoutFor(profileFor({ cloud: true, model: "o3" }), n)], [old(n), old(n)]);
check("every profile compacts at COMPACT_AT_TOKENS", PROFILES.map((r) => r.profile.compactAtTokens), PROFILES.map(() => 30000));

console.log("\nWHAT THE REQUEST CARRIES");
const send = async (url, model, thinking) => {
  bodies = [];
  await chatReply(clientFor(url, "k"), model, [{ content: "hi", role: "user" }], { thinking });
  return bodies[0];
};
let b = await send(`${base}/local/v1`, "local-model", false);
check("local: a temperature and the thinking switch off", [b.temperature, b.chat_template_kwargs], [0.2, { enable_thinking: false }]);
b = await send(`${base}/local/v1`, "local-model", true);
check("local, thinking asked for: the switch on", b.chat_template_kwargs, { enable_thinking: true });
b = await send(`${base}/cloud/v1`, "gpt-4o", false);
check("gpt-4o in the cloud: a temperature, no switch (as before)", [b.temperature, "chat_template_kwargs" in b], [0.2, false]);
b = await send(`${base}/cloud/v1`, "claude-sonnet-5-5", true);
check("an unmeasured cloud model: neither", ["temperature" in b, "chat_template_kwargs" in b], [false, false]);

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
