/**
 * What Settings → Models shows (src/provider-view.ts, M1.11). Run with `node test/provider-view.test.mjs`.
 * A key never appears, private work never lists a cloud provider, and a broken provider is cleared only by the call
 * a person's click makes. No network: nothing here calls a model.
 */
import os from "node:os";
import path from "node:path";

// Fixed before config.ts loads .env, which never overrides a value already set.
Object.assign(process.env, {
  CLOUD_LLM_URL: "https://api.cloud.test/v1",
  FAST_LLM_URL: "http://10.0.0.9:8081/v1",
  LOCAL_LLM_URL: "http://10.0.0.9:8080/v1",
  OPENAI_API_KEY: "sk-test-never-shown",
  SPINE_DB_PATH: path.join(os.tmpdir(), `agentspine-provider-view-${process.pid}-${Date.now()}.db`),
  VISION_LLM_URL: "",
});

const { providersView } = await import("../src/provider-view.ts");
const state = await import("../src/provider-state.ts");
state.setTell(() => {});

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

console.log("\nSettings → Models\n");
let v = providersView();
const cloudIds = v.providers.filter((p) => p.class === "cloud").map((p) => p.id);
check("the cloud provider is listed, as cloud", cloudIds.length, 1);
check("no key anywhere in what the screen gets", JSON.stringify(v).includes("sk-test"), false);
check("only the host, never the full address", v.providers.every((p) => !p.host.includes("/")), true);
check("every role's private list leaves the cloud out", Object.values(v.order).every((o) => o.private.every((id) => !cloudIds.includes(id))), true);
check("but ordinary hard questions try the cloud first", v.order.deep.normal[0], cloudIds[0]);
check("everything starts answering", v.providers.map((p) => p.state), v.providers.map(() => "ready"));

// M1.9, first half: what a run must hold. Every local provider shares the one model-host slot the queue arbitrates,
// held for a whole run (prefill), and the cloud needs no lease, so nothing waits on it.
const { MODEL_HOST_POOL } = await import("../src/queue.ts");
const locals = v.providers.filter((p) => p.class === "local");
check("local providers all share the queue's one pool", [...new Set(locals.map((p) => p.lease?.pool))], [MODEL_HOST_POOL]);
check("one slot, held between steps", locals.every((p) => p.lease?.slots === 1 && p.lease?.held === true), true);
check("the cloud needs no lease", v.providers.filter((p) => p.class === "cloud").map((p) => p.lease), [null]);

state.noteBroken(cloudIds[0], "401 invalid key");
v = providersView();
check("a broken provider says so, with why", [v.providers.find((p) => p.id === cloudIds[0]).state, v.providers.find((p) => p.id === cloudIds[0]).why], ["broken", "401 invalid key"]);
state.clearProvider(cloudIds[0]);
check("and clearing it (the route's call) puts it back", providersView().providers.find((p) => p.id === cloudIds[0]).state, "ready");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
