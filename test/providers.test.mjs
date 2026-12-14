/**
 * Providers and the rail (src/providers.ts, PLAN-open-work section 22 M1.1). Run with `node test/providers.test.mjs`.
 *
 * test/routing-table.test.mjs proves today's `.env` routes exactly as before. This file holds what
 * that table cannot reach from any `.env`: the rail stated on the class, a refusal when nothing may
 * carry a private call (a cloud-only home), the acceptance seam M1.10 will fill, the class following
 * the address (M1.15 B2: what counts as this home's own, the home-name lookup with a stand-in resolver,
 * and the boot warning), and the source-level promise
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
check("the class follows the address, not the setting (M1.15 B2)", summary(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "https://api.openai.com/v1" })), ["local:cloud"]);
check(
  "so do the fast and vision settings",
  summary(p.providersFromEnv({ ...ENV, FAST_BASE_URL: "https://llm.example.com/v1", VISION_BASE_URL: "http://10.0.0.9:8082/v1" })),
  ["local:local", "fast:cloud", "vision:local"],
);
check("an address that does not parse is cloud (empty sends to the client's default, a cloud)", summary(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "" })), ["local:cloud"]);
check("a home name with no lookup is cloud", summary(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "http://modelhost:8080/v1" })), ["local:cloud"]);
check(
  "and local once a lookup found it private",
  summary(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "http://modelhost:8080/v1" }, new Map([["modelhost", true]]))),
  ["local:local"],
);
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

console.log("\nwhat counts as this home's own address (M1.15 B2)\n");
for (const [url, expected] of [
  ["http://127.0.0.1:8080/v1", "local"],
  ["http://localhost:8080/v1", "local"],
  ["http://studio.localhost:8080/v1", "local"],
  ["http://10.0.0.9:8080/v1", "local"],
  ["http://172.20.1.2:8080/v1", "local"],
  ["http://192.168.1.20:8080/v1", "local"],
  ["http://169.254.3.4:8080/v1", "local"],
  ["http://100.101.102.103:8080/v1", "local"],
  ["http://[::1]:8080/v1", "local"],
  ["http://[fd00::5]:8080/v1", "local"],
  ["http://[fe80::1]:8080/v1", "local"],
  ["http://[::ffff:10.0.0.9]:8080/v1", "local"],
  ["http://[::ffff:8.8.8.8]:8080/v1", "cloud"],
  ["http://[2001:db8::1]:8080/v1", "cloud"],
  ["http://[fec0::1]:8080/v1", "cloud"],
  ["http://modelhost.local:8080/v1", "lookup"],
  ["http://modelhost.internal:8080/v1", "lookup"],
  ["http://modelhost.home.arpa:8080/v1", "lookup"],
  ["http://modelhost:8080/v1", "lookup"],
  ["http://modelhost.local.:8080/v1", "lookup"],
  ["https://api.openai.com/v1", "cloud"],
  ["https://llm.example.com/v1", "cloud"],
  ["https://local.example.com/v1", "cloud"],
  ["http://172.32.0.1:8080/v1", "cloud"],
  ["http://100.128.0.1:8080/v1", "cloud"],
  ["http://8.8.8.8/v1", "cloud"],
  ["not a url", "cloud"],
  ["", "cloud"],
]) {
  check(`${url || "(empty)"} is ${expected}`, p.addressShape(url), expected);
}

console.log("\na home name is looked up once, and fails closed\n");
const fakeDns = {
  "gone.local": () => Promise.reject(new Error("ENOTFOUND")),
  "mixed.lan": () => Promise.resolve(["10.0.0.9", "203.0.113.7"]),
  "modelhost": () => Promise.resolve(["10.0.0.9"]),
  "nothing.home": () => Promise.resolve([]),
  "slow.local": () => new Promise(() => {}),
  "studio.local": () => Promise.resolve(["192.168.1.50", "fe80::1"]),
  "tunnel.internal": () => Promise.resolve(["203.0.113.7"]),
};
const asked = [];
const fakeLookup = (host) => {
  asked.push(host);
  return fakeDns[host]();
};
const verdicts = await p.lookUpHomeNames(
  [
    "http://modelhost:8080/v1",
    "http://studio.local:8880/v1",
    "http://mixed.lan/v1",
    "http://tunnel.internal/v1",
    "http://gone.local/v1",
    "http://nothing.home/v1",
    "http://slow.local/v1",
    "http://10.0.0.9:8081/v1",
    "https://api.openai.com/v1",
    "http://localhost:1/v1",
    "",
    "http://modelhost:8081/v1",
  ],
  fakeLookup,
  50,
);
check("only home names are looked up, each once", asked.sort(), ["gone.local", "mixed.lan", "modelhost", "nothing.home", "slow.local", "studio.local", "tunnel.internal"]);
check(
  "local only when every address is",
  Object.fromEntries([...verdicts].sort()),
  { "gone.local": false, "mixed.lan": false, modelhost: true, "nothing.home": false, "slow.local": false, "studio.local": true, "tunnel.internal": false },
);
check("a bare name that looked up private is local", p.addressClass("http://modelhost:8080/v1", verdicts), "local");
check("a name that did not answer in time is cloud", p.addressClass("http://slow.local/v1", verdicts), "cloud");
check("a name never looked up is cloud", p.addressClass("http://other.local/v1", verdicts), "cloud");

console.log("\na model-host setting at somebody else's address is said out loud\n");
check("no warning for a LAN model host", p.providerWarnings(p.providersFromEnv(ENV)), []);
const warned = p.providerWarnings(p.providersFromEnv({ ...ENV, LOCAL_BASE_URL: "https://api.openai.com/v1" }));
check("a warning naming the setting and the host", [warned.length, /^LOCAL_LLM_URL points at api\.openai\.com/.test(warned[0] ?? "")], [1, true]);
check("and saying it is now treated as cloud", /treated as a cloud provider/.test(warned[0] ?? ""), true);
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

console.log("\nthe lookup is made where tiers.ts loads, before anything reads a class\n");
{
  // A child, because tiers.ts decides once, at import: the resolver is stood in for before that import, so nothing is
  // dialled. `modelhost` looks up to the LAN; `gone.local` does not answer.
  const child = `
    import dns from "node:dns";
    const answers = { modelhost: [{ address: "10.0.0.9", family: 4 }] };
    dns.promises.lookup = async (host) => {
      if (answers[host]) return answers[host];
      throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    };
    console.warn = () => {};
    const tiers = await import(${JSON.stringify(new URL("../src/tiers.ts", import.meta.url).href)});
    let refused = null;
    try { tiers.resolveTier("standard", "private"); } catch (err) { refused = err.name; }
    process.stdout.write(JSON.stringify({
      standard: tiers.tierConfig("standard").class,
      fast: tiers.tierConfig("fast").class,
      embedder: tiers.classOfAddress("http://modelhost:11434/v1"),
      tts: tiers.classOfAddress("http://gone.local:8880/v1"),
      unlisted: tiers.classOfAddress("http://studio.local:8880/v1"),
      refused,
    }));
  `;
  const { spawnSync } = await import("node:child_process");
  const run = (env) => {
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", child], {
      cwd: root,
      encoding: "utf8",
      env: { HOME: root, PATH: process.env.PATH ?? "", SECRETS_DIR: "/nonexistent/x", SETTINGS_DIR: "/nonexistent/y", SPINE_DB_PATH: path.join(root, "c.db"), ...env },
      timeout: 30_000,
    });
    return r.status === 0 ? JSON.parse(r.stdout) : { error: r.stderr.slice(0, 400) };
  };
  check(
    "a model host by a home name that looked up to the LAN is local, and so is its embedder",
    run({ EMBEDDINGS_URL: "http://modelhost:11434/v1", FAST_LLM_URL: "http://gone.local:8081/v1", LOCAL_LLM_URL: "http://modelhost:8080/v1", TTS_URL: "http://gone.local:8880/v1" }),
    { standard: "local", fast: "cloud", embedder: "local", tts: "cloud", unlisted: "cloud", refused: null },
  );
  check(
    "one that does not answer is cloud, a private request for its role is refused, and a name no setting used is not vouched for",
    run({ LOCAL_LLM_URL: "http://gone.local:8080/v1" }),
    { standard: "cloud", fast: "cloud", embedder: "cloud", tts: "cloud", unlisted: "cloud", refused: "RailRefusal" },
  );
}

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
