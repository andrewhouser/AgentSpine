/**
 * The routing table (docs/PLAN-open-work.md section 22, M1.1). Run with `node test/routing-table.test.mjs`.
 *
 * M1.1 rebuilt the tiers on providers with a privacy class. The promise was that nobody's
 * routing changes with today's `.env`, and this is the proof: for each env setup below, every
 * role and sensitivity is sent through the real `route()` with `globalThis.fetch` stubbed, and
 * what went out on the wire is written down: which address, which model, which key, in what
 * order, what came back as `tier` and `via`, and which legs the cloud cap refused. The fixture
 * `test/fixtures/routing-table.json` was recorded from the code BEFORE M1.1 touched it. Do not
 * re-record it to make a change pass; a row that has to differ is a decision for a person, not
 * for this file. (`UPDATE_SNAPSHOT=1` exists for a recorded, deliberate change.)
 *
 * Re-recorded on purpose, 2026-12-14, for two answers the owner gave to the M1.15 read:
 *   - B2, the class follows the address: the four setups with a model-host setting at a cloud address
 *     ("LOCAL_LLM_URL at a cloud address", with and without a key, "... at another cloud", "FAST_LLM_URL at a
 *     cloud address") and "empty LOCAL_LLM_URL" (whose requests the OpenAI client sends to api.openai.com) now
 *     answer `via: "cloud"`, and a private request with nothing local for its role is a `RailRefusal`.
 *   - The empty `deep` slot is never sent to: a failed `fast` call with no key tries standard once and reports
 *     "deep: not configured" ("local + fast", "fast on standard's URL, other model", and the FAST one above).
 *   Every other row is as it was recorded before M1.1.
 *
 * Each env setup runs in its own child process, because `config.ts` reads the environment once
 * at import, and with a temp-dir `cwd` and an env built from nothing, because it also loads
 * `.env` from the working directory and the clone's real one must not leak in. Nothing is
 * dialled: the stub answers every request, so `10.0.0.9` is only ever a string.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, "fixtures", "routing-table.json");
const SRC = path.join(here, "..", "src");

const LAN = "http://10.0.0.9:8080/v1";
const LAN_FAST = "http://10.0.0.9:8081/v1";
const LAN_VISION = "http://10.0.0.9:8082/v1";
const OPENAI = "https://api.openai.com/v1";
const OTHER_CLOUD = "https://llm.example.com/v1";
const KEY = "sk-test-cloud";

/** Unset (`undefined`) and empty (`""`) are different here: config uses `??`. */
const SCENARIOS = {
  "defaults (nothing set)": {},
  "local on the LAN": { LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard" },
  "local + fast": { FAST_LLM_URL: LAN_FAST, FAST_MODEL: "m-fast", LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard" },
  "local + fast + cloud key (default cloud URL)": {
    FAST_LLM_URL: LAN_FAST,
    FAST_MODEL: "m-fast",
    LOCAL_LLM_URL: LAN,
    LOCAL_MODEL: "m-standard",
    OPENAI_API_KEY: KEY,
  },
  "local + cloud URL + key": {
    CLOUD_LLM_URL: OTHER_CLOUD,
    CLOUD_MODEL: "m-cloud",
    LOCAL_LLM_URL: LAN,
    LOCAL_MODEL: "m-standard",
    OPENAI_API_KEY: KEY,
  },
  "cloud URL without a key": { CLOUD_LLM_URL: OTHER_CLOUD, CLOUD_MODEL: "m-cloud", LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard" },
  "empty key": { LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard", OPENAI_API_KEY: "" },
  "everything: local + fast + vision + cloud": {
    CLOUD_LLM_URL: OTHER_CLOUD,
    CLOUD_MODEL: "m-cloud",
    FAST_LLM_URL: LAN_FAST,
    FAST_MODEL: "m-fast",
    LOCAL_LLM_URL: LAN,
    LOCAL_MODEL: "m-standard",
    OPENAI_API_KEY: KEY,
    VISION_LLM_URL: LAN_VISION,
    VISION_MODEL: "m-vision",
  },
  "vision only beside local": { LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard", VISION_LLM_URL: LAN_VISION, VISION_MODEL: "m-vision" },
  // The accident in PLATFORM section 7: a cloud address under the name "local". `cloud` since M1.15 B2.
  "LOCAL_LLM_URL at a cloud address, no key": { LOCAL_LLM_URL: OPENAI, LOCAL_MODEL: "gpt-4o" },
  "LOCAL_LLM_URL at a cloud address, with key": { LOCAL_LLM_URL: OPENAI, LOCAL_MODEL: "gpt-4o", OPENAI_API_KEY: KEY },
  "LOCAL_LLM_URL at another cloud, cloud key elsewhere": {
    CLOUD_LLM_URL: OTHER_CLOUD,
    CLOUD_MODEL: "m-cloud",
    LOCAL_LLM_URL: "https://llm.example.org/v1",
    LOCAL_MODEL: "m-hosted",
    OPENAI_API_KEY: KEY,
  },
  // The reverse: a cloud provider on loopback (what test/cloud-cap.test.mjs does) stays cloud.
  "CLOUD_LLM_URL on loopback with key": {
    CLOUD_LLM_URL: "http://127.0.0.1:9999/v1",
    CLOUD_MODEL: "m-cloud",
    LOCAL_LLM_URL: LAN,
    LOCAL_MODEL: "m-standard",
    OPENAI_API_KEY: KEY,
  },
  "FAST_LLM_URL at a cloud address": { FAST_LLM_URL: OTHER_CLOUD, FAST_MODEL: "m-fast", LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard" },
  "fast = standard (same URL and model)": { FAST_LLM_URL: LAN, FAST_MODEL: "m-standard", LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard" },
  "fast on standard's URL, other model": { FAST_LLM_URL: LAN, FAST_MODEL: "m-fast", LOCAL_LLM_URL: LAN, LOCAL_MODEL: "m-standard" },
  "cloud = standard (same URL and model) with key": {
    CLOUD_LLM_URL: LAN,
    CLOUD_MODEL: "m-standard",
    LOCAL_LLM_URL: LAN,
    LOCAL_MODEL: "m-standard",
    OPENAI_API_KEY: KEY,
  },
  "empty LOCAL_LLM_URL": { LOCAL_LLM_URL: "", LOCAL_MODEL: "m-standard" },
};

const ROLES = ["fast", "standard", "deep", "vision"];
const SENSITIVITIES = ["normal", "private"];

// ---------------------------------------------------------------------------------------------
// Child: one env setup, everything recorded as plain JSON on stdout.
// ---------------------------------------------------------------------------------------------
if (process.argv[2] === "--child") {
  const mode = process.argv[3];
  const keyLabel = (auth) => {
    if (!auth) return "none";
    const k = auth.replace(/^Bearer\s+/i, "");
    return k === KEY ? "cloud-key" : k;
  };
  let hits = [];
  let behaviour = "fail";
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
    let body = {};
    try {
      body = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    } catch {
      /* not JSON */
    }
    hits.push({ key: keyLabel(headers.get("authorization")), model: body.model, thinkingSwitch: "chat_template_kwargs" in body, url });
    if (behaviour === "fail") {
      return new Response(JSON.stringify({ error: { message: "stub down" } }), {
        headers: { "Content-Type": "application/json" },
        status: 503,
      });
    }
    return new Response(
      JSON.stringify({
        choices: [{ finish_reason: "stop", index: 0, message: { content: "OK", role: "assistant" } }],
        id: "x",
        model: body.model,
        object: "chat.completion",
        usage: { completion_tokens: 2, prompt_tokens: 3, total_tokens: 5 },
      }),
      { headers: { "Content-Type": "application/json" }, status: 200 },
    );
  };
  console.warn = () => {};

  const tiers = await import(path.join(SRC, "tiers.ts"));
  const { fallbacksFor, route } = await import(path.join(SRC, "router.ts"));
  const msgs = [{ content: "hello", role: "user" }];
  const requests = [];
  for (const role of ROLES) for (const s of SENSITIVITIES) requests.push({ label: `${role}/${s}`, opts: { sensitivity: s, tier: role } });
  for (const s of SENSITIVITIES) requests.push({ label: `prefer cloud/${s}`, opts: { prefer: "cloud", sensitivity: s } });

  const call = async (opts) => {
    hits = [];
    try {
      const r = await route(msgs, opts);
      return { hits, result: { model: r.model, tier: r.tier, via: r.via } };
    } catch (err) {
      return { error: { message: err.message, name: err.name }, hits };
    }
  };

  const out = {};
  if (mode === "plan") {
    const cfg = (c) => ({ baseUrl: c.baseUrl, configured: c.configured, key: keyLabel(c.apiKey), model: c.model, tier: c.tier });
    out.tierConfig = Object.fromEntries(ROLES.map((t) => [t, cfg(tiers.tierConfig(t))]));
    out.tierIsDistinct = Object.fromEntries(ROLES.map((t) => [t, tiers.tierIsDistinct(t)]));
    out.visionConfigured = tiers.visionConfigured();
    out.describeTiers = tiers.describeTiers();
    out.resolveTier = {};
    out.fallbacksFor = {};
    for (const t of ROLES) {
      for (const s of SENSITIVITIES) {
        // A refusal is a row like any other: since M1.15 B2 a model-host setting at a cloud address is `cloud`,
        // and a private request with nothing local for the role is refused here, before anything is sent.
        try {
          out.resolveTier[`${t}/${s}`] = cfg(tiers.resolveTier(t, s));
        } catch (err) {
          out.resolveTier[`${t}/${s}`] = { refused: err.name };
        }
        out.fallbacksFor[`${t}/${s}`] = fallbacksFor(t, s);
      }
    }
    out.allFail = {};
    behaviour = "fail";
    for (const r of requests) out.allFail[r.label] = await call(r.opts);
    out.allAnswer = {};
    behaviour = "answer";
    for (const r of requests) out.allAnswer[r.label] = await call(r.opts);
  } else if (mode === "cap") {
    // The day cap is already spent by a row stamped the way a cloud call is stamped today.
    const store = await import(path.join(SRC, "memory", "store.ts"));
    store.logLlmCall({ completionTokens: 5, model: "seed", ms: 1, promptTokens: 5, tier: "deep" });
    const cap = await import(path.join(SRC, "cloud-cap.ts"));
    const usage = cap.cloudUsage();
    out.cloudUsage = { enabled: usage.enabled, model: usage.model, used: usage.used };
    out.capFail = {};
    behaviour = "fail";
    for (const r of requests) out.capFail[r.label] = await call(r.opts);
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------
// Parent: run every setup, compare with the fixture.
// ---------------------------------------------------------------------------------------------
const runChild = (name, env, mode) => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-rt-")));
  const childEnv = {
    HOME: cwd,
    LLM_RETRIES: "0",
    LLM_RETRY_BASE_MS: "1",
    PATH: process.env.PATH ?? "",
    SECRETS_DIR: "/nonexistent/agentspine-test-secrets",
    SETTINGS_DIR: "/nonexistent/agentspine-test-settings",
    SPINE_DB_PATH: path.join(cwd, "t.db"),
    TZ: "UTC",
    ...(mode === "cap" ? { CLOUD_TOKENS_PER_DAY: "1" } : {}),
    ...env,
  };
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child", mode], {
    cwd,
    encoding: "utf8",
    env: childEnv,
    timeout: 60_000,
  });
  fs.rmSync(cwd, { force: true, recursive: true });
  if (r.status !== 0) throw new Error(`child "${name}" (${mode}) exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const table = {};
for (const [name, env] of Object.entries(SCENARIOS)) {
  table[name] = { env, ...runChild(name, env, "plan"), ...runChild(name, env, "cap") };
}

if (process.env.UPDATE_SNAPSHOT === "1") {
  fs.writeFileSync(FIXTURE, `${JSON.stringify(table, null, 2)}\n`);
  console.log(`routing table recorded: ${Object.keys(table).length} env setups → ${path.relative(process.cwd(), FIXTURE)}`);
  process.exit(0);
}

const expected = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
let passed = 0;
let failed = 0;
const diff = (pathLabel, a, b) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(`${pathLabel}.${k}`, a[k], b[k]);
    return;
  }
  console.log(`      ${pathLabel}\n        now:      ${JSON.stringify(a)}\n        recorded: ${JSON.stringify(b)}`);
};
console.log("\nthe routing table, against the one recorded before M1.1\n");
for (const name of new Set([...Object.keys(table), ...Object.keys(expected)])) {
  const ok = JSON.stringify(table[name]) === JSON.stringify(expected[name]);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) diff(name, table[name], expected[name]);
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
