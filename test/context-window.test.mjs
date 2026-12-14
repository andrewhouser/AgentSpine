/**
 * Compaction per provider (docs/PLAN-open-work.md section 22, M1.19; docs/MODELS.md "Context windows").
 * Run with `node test/context-window.test.mjs`.
 *
 * A provider may declare its context window, and a run compacts for the window of the provider its next request
 * goes to. What must hold:
 *   - nothing declared is today exactly: every role, rail and move compacts at COMPACT_AT_TOKENS, and the provider
 *     rows are the objects they were (no new key);
 *   - the point is min(COMPACT_AT_TOKENS, floor((window - reserve) * 0.75)), so a window only ever lowers it;
 *   - the provider is the one the router would send the step to first: where the run moved (`stayOn`) if that one
 *     may still carry it and is available, else the first available leg of its role under the rail as it is now;
 *     a rail nothing may carry falls back to the ceiling instead of throwing a different error than the step would;
 *   - a bad value stops config at load with a message naming the setting.
 *
 * The chooser reads the providers config.ts built at load, so each `.env` is its own child process, started in an
 * empty folder (no `.env` is read) with a temp database. No network: the addresses are never called.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const empty = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-context-window-")));
process.env.SPINE_DB_PATH = path.join(empty, "t.db");

const { compactPoint, MIN_COMPACT_POINT, parseContextWindow, WINDOW_SHARE } = await import("../src/compact.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(78)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const throwsWith = (label, fn, fragment) => {
  let message = "";
  try {
    fn();
  } catch (err) {
    message = err instanceof Error ? err.message : String(err);
  }
  check(label, message.includes(fragment) ? fragment : message || "(no error)", fragment);
};

console.log("\ncompaction per provider\n");

console.log("THE POINT");
check("the share is 0.75", WINDOW_SHARE, 0.75);
check("no window declared: exactly the ceiling", compactPoint(undefined, 30000, 8192), 30000);
check("a 32k window under the 8,192 reserve compacts at 18,432", compactPoint(32768, 30000, 8192), 18432);
check("a big window never raises it past the ceiling", compactPoint(1_000_000, 30000, 8192), 30000);
check("a raised ceiling lets a big window carry more", compactPoint(200_000, 100_000, 8192), 100_000);
check("and a 128k window under that ceiling gets its own share", compactPoint(128_000, 100_000, 8192), 89856);

console.log("\nREADING A SETTING");
check("unset is undeclared", parseContextWindow("X_CONTEXT_WINDOW", undefined, 8192), undefined);
check("empty is undeclared", parseContextWindow("X_CONTEXT_WINDOW", "", 8192), undefined);
check("spaces around a number are fine", parseContextWindow("X_CONTEXT_WINDOW", " 32768 ", 8192), 32768);
check("the smallest accepted with the default reserve is 30,038", parseContextWindow("X_CONTEXT_WINDOW", "30038", 8192), 30038);
check("which leaves at least the minimum point", compactPoint(30038, Infinity, 8192) >= MIN_COMPACT_POINT, true);
throwsWith("'128k' is refused, naming the setting", () => parseContextWindow("LOCAL_CONTEXT_WINDOW", "128k", 8192), 'LOCAL_CONTEXT_WINDOW must be the model\'s context window as a whole number of tokens, like 32768 (got "128k")');
throwsWith("a negative number is refused", () => parseContextWindow("FAST_CONTEXT_WINDOW", "-5", 8192), "FAST_CONTEXT_WINDOW must be");
throwsWith("a fraction or exponent is refused", () => parseContextWindow("CLOUD_CONTEXT_WINDOW", "1.5e5", 8192), "CLOUD_CONTEXT_WINDOW must be");
throwsWith("an extra digit is refused", () => parseContextWindow("CLOUD_CONTEXT_WINDOW", "20000000", 8192), "check for an extra digit");
throwsWith("one under the smallest is refused, saying the least", () => parseContextWindow("VISION_CONTEXT_WINDOW", "30037", 8192), "(at least 30038)");
throwsWith("a 16k model is too small for the loop", () => parseContextWindow("LOCAL_CONTEXT_WINDOW", "16384", 8192), "too small for the agent loop");
throwsWith("zero is too small, not undeclared", () => parseContextWindow("LOCAL_CONTEXT_WINDOW", "0", 8192), "too small for the agent loop");
throwsWith("a bigger reply reserve raises the least", () => parseContextWindow("LOCAL_CONTEXT_WINDOW", "32768", 20000), "(at least 41846)");

// One `.env`, in a child: the chooser reads the providers config.ts built when it loaded.
const BASE_ENV = {
  AGENT_STEP_MAX_TOKENS: "4096",
  CLOUD_CONTEXT_WINDOW: "",
  CLOUD_LLM_URL: "https://llm.example.com/v1",
  COMPACT_AT_TOKENS: "30000",
  FAST_CONTEXT_WINDOW: "",
  FAST_LLM_URL: "",
  LOCAL_CONTEXT_WINDOW: "",
  LOCAL_DEEP_MAX_TOKENS: "8192",
  LOCAL_LLM_URL: "http://127.0.0.1:9/v1",
  OPENAI_API_KEY: "",
  VISION_CONTEXT_WINDOW: "",
  VISION_LLM_URL: "",
};
const run = (env, body) => {
  const script =
    `const t = await import(${JSON.stringify(path.join(repo, "src/tiers.ts"))});\n` +
    `const v = await import(${JSON.stringify(path.join(repo, "src/provider-view.ts"))});\n` +
    `const router = await import(${JSON.stringify(path.join(repo, "src/router.ts"))});\n` +
    `const state = await import(${JSON.stringify(path.join(repo, "src/provider-state.ts"))});\n` +
    `const at = (tier, rail, stayOn, ceiling = 30000) => router.compactAtFor({ tier, ...rail, stayOn }, ceiling);\n` +
    `const out = await (async () => { ${body} })();\n` +
    `process.stdout.write("\\n@@" + JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: empty,
    encoding: "utf8",
    env: { ...process.env, ...BASE_ENV, ...env, SPINE_DB_PATH: path.join(empty, `c-${Math.random().toString(36).slice(2)}.db`) },
  });
  const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith("@@"));
  return { out: line ? JSON.parse(line.slice(2)) : undefined, status: r.status, stderr: r.stderr ?? "" };
};

const NORMAL = { sensitivity: "normal" };
const PRIVATE = { sensitivity: "private" };

console.log("\nNOTHING DECLARED IS TODAY");
{
  const r = run(
    { CLOUD_LLM_URL: "https://llm.example.com/v1", FAST_LLM_URL: "http://127.0.0.1:9/v1", OPENAI_API_KEY: "k" },
    `const tiers = ["fast", "standard", "deep"];
     const rails = [${JSON.stringify(NORMAL)}, ${JSON.stringify(PRIVATE)}];
     const points = [];
     for (const tier of tiers) for (const rail of rails) for (const stay of [undefined, "local", "fast", "cloud"]) points.push(at(tier, rail, stay));
     return { keys: t.PROVIDERS.map((p) => Object.keys(p).sort().join(",")), points: [...new Set(points)], view: v.providersView().providers.map((p) => "contextWindow" in p) };`,
  );
  check("it loads", r.status, 0);
  check("every role, rail and move compacts at COMPACT_AT_TOKENS", r.out?.points, [30000]);
  check("provider rows have no new key", r.out?.keys, ["apiKey,baseUrl,class,declaredBy,id,lease,model", "apiKey,baseUrl,class,declaredBy,id,lease,model", "apiKey,baseUrl,class,declaredBy,id,lease,model"]);
  check("and /api/providers shows no window", r.out?.view, [false, false, false]);
}

console.log("\nTHE PROVIDER THE RUN IS ON");
{
  const r = run(
    { CLOUD_CONTEXT_WINDOW: "200000", LOCAL_CONTEXT_WINDOW: "32768", OPENAI_API_KEY: "k" },
    `return {
       deepNormal: at("deep", ${JSON.stringify(NORMAL)}, undefined, 100000),
       deepPrivate: at("deep", ${JSON.stringify(PRIVATE)}, undefined, 100000),
       standard: at("standard", ${JSON.stringify(NORMAL)}, undefined, 100000),
       movedToLocal: at("deep", ${JSON.stringify(NORMAL)}, "local", 100000),
       movedToCloud: at("standard", ${JSON.stringify(NORMAL)}, "cloud", 100000),
       unknownStay: at("standard", ${JSON.stringify(NORMAL)}, "nowhere", 100000),
       todayCeiling: at("deep", ${JSON.stringify(NORMAL)}, undefined),
       movedToCloudThenPrivate: at("standard", ${JSON.stringify(PRIVATE)}, "cloud", 100000),
       movedThenNeverLeaves: at("deep", { neverLeaves: true, sensitivity: "private" }, "cloud", 100000),
       cooling: (() => {
         state.noteLimited("cloud", Date.now() + 60_000, "test: at its limit");
         const r = { deepHeadCooling: at("deep", ${JSON.stringify(NORMAL)}, undefined, 100000), stayOnCooling: at("standard", ${JSON.stringify(NORMAL)}, "cloud", 100000) };
         state.resetProviderStates();
         return r;
       })(),
       windows: Object.fromEntries(t.PROVIDERS.map((p) => [p.id, p.contextWindow ?? null])),
       view: v.providersView().providers.map((p) => [p.id, p.contextWindow ?? null]),
     };`,
  );
  check("it loads", r.status, 0);
  check("the windows are on the provider rows", r.out?.windows, { local: 32768, cloud: 200000 });
  check("/api/providers carries them", r.out?.view, [["local", 32768], ["cloud", 200000]]);
  check("deep, ordinary: the cloud window, held to the ceiling", r.out?.deepNormal, 100000);
  check("deep, pinned private: the local provider it is about to use", r.out?.deepPrivate, 18432);
  check("standard: the local window", r.out?.standard, 18432);
  check("a deep run that moved to local compacts for local", r.out?.movedToLocal, 18432);
  check("a standard run that moved to cloud compacts for cloud", r.out?.movedToCloud, 100000);
  check("a move to a provider not in the list is ignored, as the router ignores it", r.out?.unknownStay, 18432);
  check("at the default ceiling a big window changes nothing", r.out?.todayCeiling, 30000);
  check("a run that moved to cloud and turned private: local, where the router sends it", r.out?.movedToCloudThenPrivate, 18432);
  check("the same for a run sealed 'never leaves'", r.out?.movedThenNeverLeaves, 18432);
  check("deep with its cloud head at its limit: the local leg it will start at", r.out?.cooling?.deepHeadCooling, 18432);
  check("a run that moved to a cloud now at its limit: back to the head", r.out?.cooling?.stayOnCooling, 18432);
}

console.log("\nA RAIL NOTHING MAY CARRY");
{
  // A cloud-only home: the one model-host setting points at a cloud address, so a private request has nowhere to go.
  const r = run(
    { LOCAL_CONTEXT_WINDOW: "32768", LOCAL_LLM_URL: "https://llm.example.com/v1" },
    `let refused = "";
     try { t.resolveTier("standard", ${JSON.stringify(PRIVATE)}); } catch (err) { refused = err.name; }
     return { refused, point: at("standard", ${JSON.stringify(PRIVATE)}, undefined), ordinary: at("standard", ${JSON.stringify(NORMAL)}, undefined) };`,
  );
  check("the step itself would be refused", r.out?.refused, "RailRefusal");
  check("compaction does not throw: the ceiling", r.out?.point, 30000);
  check("an ordinary request there still gets its window", r.out?.ordinary, 18432);
}

console.log("\nA BAD VALUE STOPS THE LOAD");
for (const [setting, value, fragment] of [
  ["LOCAL_CONTEXT_WINDOW", "32k", 'LOCAL_CONTEXT_WINDOW must be the model\'s context window as a whole number of tokens, like 32768 (got "32k")'],
  ["CLOUD_CONTEXT_WINDOW", "8192", "CLOUD_CONTEXT_WINDOW=8192 is too small for the agent loop"],
]) {
  const r = run({ [setting]: value, OPENAI_API_KEY: "k" }, "return 1;");
  check(`${setting}=${value} does not load`, r.status !== 0, true);
  check(`and says why`, r.stderr.includes(fragment) ? fragment : r.stderr.split("\n").find((l) => l.includes("Error")) ?? "", fragment);
}

fs.rmSync(empty, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
