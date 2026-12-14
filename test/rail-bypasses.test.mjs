/**
 * The ways round the router, closed (PLAN-open-work section 22, M1.2). Run with `node test/rail-bypasses.test.mjs`.
 *
 * Four model calls never pass `route()`: embeddings (src/memory/rag.ts), spoken replies (src/senses/voice.ts),
 * image generation (src/tools/generate-image.ts, with src/comfy.ts behind it) and the meeting-extraction knob
 * (src/meetings/extract.ts). Each now asks the same rail, `mayCarry`, with the address's class. This proves both
 * halves for each: an address that is not this home's gets no private text (nothing is fetched), and a local one,
 * today's install, still gets exactly what it got before.
 *
 * Each setup runs in its own child, because `config.ts` reads the environment once at import, with a temp-dir
 * `cwd` and an env built from nothing so the clone's `.env` cannot leak in (the same harness as
 * test/routing-table.test.mjs). `globalThis.fetch` is replaced before anything is imported, so every request,
 * the OpenAI client's included, is recorded and answered here. No network, no ports.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, "..", "src");
const src = (rel) => path.join(SRC, rel);

// ---------------------------------------------------------------------------------------------
// Child: one setup.
// ---------------------------------------------------------------------------------------------
if (process.argv[2] === "--child") {
  const scenario = process.argv[3];
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url instanceof Request ? url.url : url);
    let body = init?.body;
    if (typeof body !== "string") body = body == null ? "" : "(binary)";
    requests.push({ body, host: new URL(u).host, path: new URL(u).pathname });
    // Text about the owl points one way and anything else another, so two memories are not taken for duplicates.
    const vec = /owl/i.test(body) ? [1, 0, 0] : [0, 1, 0];
    if (u.includes("/embeddings")) return new Response(JSON.stringify({ data: [{ embedding: vec }] }), { headers: { "content-type": "application/json" }, status: 200 });
    if (u.includes("/audio/speech")) return new Response(new Uint8Array([82, 73, 70, 70]), { status: 200 });
    // Everything else (chat, images) is refused with a 400: not retryable, so nothing waits on a backoff.
    return new Response(JSON.stringify({ error: { message: "stub" } }), { headers: { "content-type": "application/json" }, status: 400 });
  };
  const out = { scenario };
  const err = (e) => ({ message: e instanceof Error ? e.message : String(e), name: e instanceof Error ? e.name : "?" });

  if (scenario.startsWith("embed")) {
    const rag = await import(src("memory/rag.ts"));
    const { rawDb } = await import(src("memory/store.ts"));
    await rag.remember("Night Owl Radio airs at nine", "note");
    await rag.remember("The sky over the test is blue", "note", { cloudSafe: true, origin: "tool" });
    out.rows = rawDb.prepare("SELECT text, embedding IS NOT NULL AS vec FROM memories ORDER BY id").all().map((r) => [r.text, r.vec === 1]);
    out.recall = await rag.recall("Night Owl", 3);
    out.privateEmbedder = (await rag.getEmbedder("private")) !== null;
    out.sealedEmbedder = (await rag.getEmbedder({ neverLeaves: true, sensitivity: "private" })) !== null;
    out.normalEmbedder = (await rag.getEmbedder("normal")) !== null;
  } else if (scenario.startsWith("speech")) {
    const voice = await import(src("senses/voice.ts"));
    try {
      out.bytes = (await voice.speak("Night Owl Radio is on in five minutes.")).length;
    } catch (e) {
      out.error = err(e);
    }
  } else if (scenario.startsWith("image")) {
    const { generateImage } = await import(src("tools/generate-image.ts"));
    out.result = await generateImage.run({ prompt: "an owl reading a radio schedule" }, { runId: null });
  } else if (scenario.startsWith("extract")) {
    const extract = await import(src("meetings/extract.ts"));
    try {
      await extract.verify({ quote: "I will send the schedule", task: "send the schedule" }, "Ana: I will send the schedule tomorrow.");
    } catch (e) {
      out.error = err(e);
    }
  }
  out.requests = requests;
  fs.writeFileSync(process.env.RESULT_FILE, JSON.stringify(out));
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------
// Parent.
// ---------------------------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(78)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const run = (scenario, env) => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-rail-")));
  const resultFile = path.join(cwd, "result.json");
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child", scenario], {
    cwd,
    encoding: "utf8",
    env: {
      HOME: cwd,
      LLM_RETRIES: "0",
      LLM_RETRY_BASE_MS: "1",
      OPENAI_API_KEY: "",
      PATH: process.env.PATH ?? "",
      RESULT_FILE: resultFile,
      SECRETS_DIR: "/nonexistent/agentspine-test-secrets",
      SETTINGS_DIR: "/nonexistent/agentspine-test-settings",
      SPINE_DB_PATH: path.join(cwd, "t.db"),
      TZ: "UTC",
      ...env,
    },
    timeout: 60_000,
  });
  const result = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, "utf8")) : null;
  fs.rmSync(cwd, { force: true, recursive: true });
  if (r.status !== 0 || !result) throw new Error(`child "${scenario}" exited ${r.status}: ${r.stderr}`);
  return result;
};
const hosts = (res) => [...new Set(res.requests.map((q) => q.host))];
const MODEL_HOST = "http://10.0.0.9:8080/v1";

// --- the classifier the direct calls share ----------------------------------------------------
console.log("classifying a direct address");
const p = await import("../src/providers.ts");
// Since M1.15 B2 a direct address is judged by its own address and the home-name lookups made at load, never by
// which providers were declared: `declared` is what the load would have found for these names.
const declared = new Map([["studio.local", true]]);
check("loopback is local", p.endpointClass("http://127.0.0.1:11434/v1", declared), "local");
check("a private LAN address is local", p.endpointClass("http://192.168.1.50:8081/v1", declared), "local");
check("a .local name that looked up private is local", p.endpointClass("http://studio.local:8880/v1", declared), "local");
check("a .local name nobody looked up is cloud", p.endpointClass("http://other.local:8880/v1", declared), "cloud");
check("a public name is cloud", p.endpointClass("https://api.nightowl.test/v1", declared), "cloud");
check("an address that does not parse is cloud, not local", p.endpointClass("not a url", declared), "cloud");
check("an empty address is cloud", p.endpointClass("", declared), "cloud");
check("a model host named by a public-looking name is not vouched for", p.endpointClass("http://modelhost.nightowl.test:11434/v1", declared), "cloud");
check("a cloud provider's host does not make an address local", p.endpointClass("https://api.openai.com/v1", declared), "cloud");
let threw = null;
try {
  p.guardEndpoint("speech", "https://tts.nightowl.test/v1", "private", declared);
} catch (e) {
  threw = e;
}
check("guardEndpoint refuses private text to a cloud address", [threw?.name, /Nothing was sent/.test(threw?.message ?? "")], ["RailRefusal", true]);
check("and passes it to a local one", p.guardEndpoint("speech", "http://127.0.0.1:8880/v1", "private", declared), undefined);
check("normal text may go to a cloud address", p.guardEndpoint("images", "https://img.nightowl.test/v1", "normal", declared), undefined);

// --- embeddings -------------------------------------------------------------------------------
console.log("embeddings");
{
  const r = run("embed-cloud", { EMBEDDINGS_URL: "https://embed.nightowl.test/v1", LOCAL_LLM_URL: MODEL_HOST });
  const embedded = r.requests.filter((q) => q.path.endsWith("/embeddings")).map((q) => JSON.parse(q.body).input);
  check("cloud EMBEDDINGS_URL: only the cloud-safe memory was sent", embedded, ["The sky over the test is blue"]);
  check("the private memory is stored, without a vector", r.rows, [["Night Owl Radio airs at nine", false], ["The sky over the test is blue", true]]);
  check("recall falls back to keyword search and still finds it", r.recall, ["Night Owl Radio airs at nine"]);
  check("no embedder for private or sealed text; one for normal", [r.privateEmbedder, r.sealedEmbedder, r.normalEmbedder], [false, false, true]);
}
{
  const r = run("embed-local", { EMBEDDINGS_URL: "http://127.0.0.1:11434/v1", LOCAL_LLM_URL: MODEL_HOST });
  const embedded = r.requests.filter((q) => q.path.endsWith("/embeddings")).map((q) => JSON.parse(q.body).input);
  check("local EMBEDDINGS_URL (today's install): both memories and the query are embedded", embedded, [
    "Night Owl Radio airs at nine",
    "The sky over the test is blue",
    "Night Owl",
  ]);
  check("both rows have vectors", r.rows.map((x) => x[1]), [true, true]);
  check("every embedder is available", [r.privateEmbedder, r.sealedEmbedder, r.normalEmbedder], [true, true, true]);
}
{
  const r = run("embed-modelhost", { EMBEDDINGS_URL: "http://10.0.0.9:11434/v1", LOCAL_LLM_URL: MODEL_HOST });
  check("an embedder on the model host's LAN address counts as local", [r.privateEmbedder, hosts(r)], [true, ["10.0.0.9:11434"]]);
}
{
  // M1.15 B2: a host used to count as local for being some provider's, so a cloud FAST_LLM_URL made its host's
  // embeddings "local". Now the provider is cloud and the embedder is judged by its own address.
  const r = run("embed-on-cloud-fast", {
    EMBEDDINGS_URL: "https://fast.nightowl.test:11434/v1",
    FAST_LLM_URL: "https://fast.nightowl.test/v1",
    LOCAL_LLM_URL: MODEL_HOST,
  });
  check("an embedder on a cloud FAST_LLM_URL's host is not local", r.privateEmbedder, false);
}

// --- spoken replies ---------------------------------------------------------------------------
console.log("speech");
{
  const r = run("speech-cloud", { LOCAL_LLM_URL: MODEL_HOST, TTS_URL: "https://tts.nightowl.test/v1" });
  check("cloud TTS_URL: refused, and nothing was fetched", [r.error?.name, r.requests.length], ["RailRefusal", 0]);
}
{
  const r = run("speech-local", { LOCAL_LLM_URL: MODEL_HOST, TTS_URL: "http://127.0.0.1:8880/v1" });
  check("local TTS_URL (today's install): spoken as before", [r.bytes, r.requests.map((q) => q.path)], [4, ["/v1/audio/speech"]]);
}

// --- image generation -------------------------------------------------------------------------
console.log("images");
{
  const r = run("image-cloud", { IMAGE_URL: "https://img.nightowl.test/v1", LOCAL_LLM_URL: MODEL_HOST });
  check("cloud IMAGE_URL: the prompt is refused, nothing fetched", [/^ERROR: No provider may receive this/.test(r.result), r.requests.length], [true, 0]);
}
{
  const r = run("image-cloud-comfy", { COMFY_URL: "https://comfy.nightowl.test", LOCAL_LLM_URL: MODEL_HOST });
  check("cloud COMFY_URL: the prompt is refused, nothing fetched", [/^ERROR: No provider may receive this/.test(r.result), r.requests.length], [true, 0]);
}
{
  const r = run("image-local", { IMAGE_URL: "http://127.0.0.1:8082/v1", LOCAL_LLM_URL: MODEL_HOST });
  check("local IMAGE_URL (today's install): the prompt reaches it as before", hosts(r), ["127.0.0.1:8082"]);
}

// --- the meeting-extraction knob --------------------------------------------------------------
console.log("meeting extraction");
{
  const r = run("extract-cloud", { LOCAL_LLM_URL: "http://127.0.0.1:8080/v1", MEETING_EXTRACT_BASE_URL: "https://extract.nightowl.test/v1" });
  check("cloud MEETING_EXTRACT_BASE_URL: never asked; the local tier is", hosts(r), ["127.0.0.1:8080"]);
}
{
  const r = run("extract-local", { LOCAL_LLM_URL: "http://127.0.0.1:8080/v1", MEETING_EXTRACT_BASE_URL: "http://192.168.1.50:8081/v1" });
  check("local MEETING_EXTRACT_BASE_URL: asked first, as before", hosts(r)[0], "192.168.1.50:8081");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
