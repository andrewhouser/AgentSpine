/**
 * Providers and the rail (src/providers.ts, PLAN-open-work section 22 M1.1). Run with `node test/providers.test.mjs`.
 *
 * test/routing-table.test.mjs proves today's `.env` routes exactly as before. This file holds what
 * that table cannot reach from any `.env`: the rail stated on the class, a refusal when nothing may
 * carry a private call (a cloud-only home), the acceptance seam M1.10 will fill, the loader's
 * warning about a "local" address that is really somebody else's, and the source-level promise
 * that no privacy or cloud decision keys on the word `deep`. No network, no ports.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-providers-")));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.LOCAL_LLM_URL = "http://127.0.0.1:9/v1";
process.env.OPENAI_API_KEY = "";

const p = await import("../src/providers.ts");
const { LLMError } = await import("../src/llm.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(72)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const ENV = {
  CLOUD_API_KEY: "",
  CLOUD_BASE_URL: "https://api.openai.com/v1",
  CLOUD_MODEL: "m-cloud",
  FAST_BASE_URL: "",
  FAST_MODEL: "m-fast",
  LOCAL_BASE_URL: "http://10.0.0.9:8080/v1",
  LOCAL_MODEL: "m-standard",
  VISION_BASE_URL: "",
  VISION_MODEL: "m-vision",
};
const summary = (list) => list.map((x) => `${x.id}:${x.class}`);

console.log("\nthe loader turns today's .env into providers\n");
check("local only", summary(p.providersFromEnv(ENV)), ["local:local"]);
check(
  "every setting",
  summary(p.providersFromEnv({ ...ENV, CLOUD_API_KEY: "k", FAST_BASE_URL: "http://10.0.0.9:8081/v1", VISION_BASE_URL: "http://10.0.0.9:8082/v1" })),
  ["local:local", "fast:local", "vision:local", "cloud:cloud"],
);
check("a cloud URL without a key is no provider", summary(p.providersFromEnv({ ...ENV, CLOUD_BASE_URL: "https://llm.example.com/v1" })), ["local:local"]);
check("the class comes from the setting, not the address", summary(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "https://api.openai.com/v1" })), ["local:local"]);
check("a cloud provider on loopback is still cloud", summary(p.providersFromEnv({ ...ENV, CLOUD_API_KEY: "k", CLOUD_BASE_URL: "http://127.0.0.1:9999/v1" })), ["local:local", "cloud:cloud"]);

console.log("\nthe rail is stated on the class\n");
const local = { class: "local", configured: true, provider: "local" };
const cloud = { class: "cloud", configured: true, provider: "cloud" };
check("private may go to a local provider", p.mayCarry(local, "private"), true);
check("private may not go to a cloud provider", p.mayCarry(cloud, "private"), false);
check("normal may go to either", [p.mayCarry(local, "normal"), p.mayCarry(cloud, "normal")], [true, true]);
check("nothing is accepted yet (M1.10)", p.acceptedFor("cloud", "mail"), false);
const acceptMail = (provider, kind) => provider === "cloud" && kind === "mail";
check("an accepted cloud provider may carry that kind", p.mayCarry(cloud, "private", "mail", acceptMail), true);
check("but not another kind", p.mayCarry(cloud, "private", "meetings", acceptMail), false);
// A cloud provider named like a local role gets no pass: the name is not what is checked.
check("a cloud provider called 'standard' is still cloud", p.mayCarry({ class: "cloud", provider: "standard" }, "private"), false);

console.log("\nno eligible provider is a refusal, never a reroute\n");
check("cloud first, local after: private picks local", p.pickProvider([cloud, local], "private")?.provider, "local");
check("normal picks the first", p.pickProvider([cloud, local], "normal")?.provider, "cloud");
check("a cloud-only home has nothing for private", p.pickProvider([cloud], "private"), null);
check("unless it was accepted", p.pickProvider([cloud], "private", "mail", acceptMail)?.provider, "cloud");
check("an unconfigured candidate is skipped", p.pickProvider([{ ...local, configured: false }, cloud], "normal")?.provider, "cloud");
let refused;
try {
  p.pickOrRefuse("standard", [cloud], "private");
} catch (err) {
  refused = err;
}
check("a cloud-only home refuses a private call", refused?.name, "RailRefusal");
check("naming each candidate", /cloud: cloud/.test(refused?.message ?? ""), true);
check("and serves a normal one", p.pickOrRefuse("standard", [cloud], "normal").provider, "cloud");
const refusal = refused ?? new p.RailRefusal("standard", "cloud: cloud");
check("the refusal is an LLMError that is not retried", [refusal instanceof LLMError, refusal.retryable, refusal.name], [true, false, "RailRefusal"]);
check("and says nothing was sent", /Nothing was sent\./.test(refusal.message), true);

console.log("\na 'local' address that is really somebody else's is said out loud\n");
for (const [url, expected] of [
  ["http://127.0.0.1:8080/v1", true],
  ["http://localhost:8080/v1", true],
  ["http://10.0.0.9:8080/v1", true],
  ["http://172.20.1.2:8080/v1", true],
  ["http://192.168.1.20:8080/v1", true],
  ["http://100.101.102.103:8080/v1", true],
  ["http://modelhost.local:8080/v1", true],
  ["http://modelhost:8080/v1", true],
  ["http://[::1]:8080/v1", true],
  ["http://[fd00::5]:8080/v1", true],
  ["https://api.openai.com/v1", false],
  ["https://llm.example.com/v1", false],
  ["http://172.32.0.1:8080/v1", false],
  ["http://8.8.8.8/v1", false],
]) {
  check(`${url} looks ${expected ? "local" : "public"}`, p.addressLooksLocal(url), expected);
}
check("no warning for a LAN model host", p.providerWarnings(p.providersFromEnv(ENV)), []);
const warned = p.providerWarnings(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "https://api.openai.com/v1" }));
check("a warning naming the setting and the host", [warned.length, /^LOCAL_LLM_URL points at api\.openai\.com/.test(warned[0] ?? "")], [1, true]);
check("a cloud provider on a public address is not a warning", p.providerWarnings(p.providersFromEnv({ ...ENV, CLOUD_API_KEY: "k" })), []);

console.log("\ntiers carry the class, and the cap is per provider\n");
const tiers = await import("../src/tiers.ts");
check("standard is the local provider", [tiers.tierConfig("standard").class, tiers.tierConfig("standard").provider], ["local", "local"]);
check("an empty deep slot keeps the cloud class", [tiers.tierConfig("deep").configured, tiers.tierConfig("deep").class], [false, "cloud"]);
check("no cloud configured", tiers.cloudConfigured(), false);
const cap = await import("../src/cloud-cap.ts");
const capStore = await import("../src/memory/store.ts");
// Since M1.5 every provider is counted from the rows `llm_calls.provider` stamps with it, so a second cloud
// provider has a count of its own (before, with no column, it was stopped whenever a cap was set).
const capTry = (provider) => {
  try {
    cap.guardCloudCall(null, { caps: { day: 10, month: 0, run: 0 }, notifyFn: async () => {}, provider });
    return "sent";
  } catch (err) {
    return err.name;
  }
};
check("a second cloud provider with nothing spent may send under a cap", capTry("some-other-cloud"), "sent");
capStore.logLlmCall({ completionTokens: 10, model: "m", ms: 1, promptTokens: 5, provider: "some-other-cloud", tier: "deep" });
check("its own rows count against it", capTry("some-other-cloud"), "CloudCapError");
check("and not against the .env cloud provider", capTry("cloud"), "sent");
capStore.logLlmCall({ completionTokens: 10, model: "m", ms: 1, promptTokens: 5, tier: "deep" });
check("a row from before the column still counts for the .env cloud provider", capTry("cloud"), "CloudCapError");
let none;
try {
  cap.guardCloudCall(null, { caps: { day: 0, month: 0, run: 0 }, provider: "some-other-cloud" });
} catch (err) {
  none = err;
}
check("and passes when no cap is set", none, undefined);

console.log("\nnothing decides privacy, the cap or `via` by the word deep\n");
const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const router = src("router.ts");
check("the cap is guarded by class", router.includes('if (config.class === "cloud") guardCloudCall(opts.runId'), true);
check("via is the class", router.includes("const via = config.class;"), true);
// route() rethrows RailRefusal like CloudCapError; asserted by reading, since no .env reaches it.
check("route() rethrows a refusal untouched", /if \(err instanceof RailRefusal[^;]*\) throw err;/.test(router), true);
check("router has no `tier === \"deep\"`", /tier === "deep"/.test(router), false);
check("tiers has no `tier === \"deep\"`", /tier === "deep"/.test(src("tiers.ts")), false);
check("harness asks for a cloud provider, not the deep tier", /tierConfig\("deep"\)/.test(src("harness.ts")), false);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
