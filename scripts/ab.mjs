#!/usr/bin/env node
/**
 * A/B timing of two prompt variants on the model host (M1.18), for the decisions that wait on a measured prefix:
 * LP6 (`TOOL_DOCS_MODE=core`) first. How to run it is in docs/MODELS.md, under the context-budget table.
 *
 *   node scripts/ab.mjs --a TOOL_DOCS_MODE=all --b TOOL_DOCS_MODE=core [--rounds 2] [--cache both] [--out file.json]
 *   node scripts/ab.mjs ... --dry-run      (builds both variants, prints their sizes and the request count, sends nothing)
 *
 * A variant is a settings overlay (`--a KEY=VALUE`, repeatable, any variable src/ reads) and/or a system block read
 * from a file (`--a-system file`), for trying a prompt's wording. Each variant's requests are built ONCE, before any
 * timing, in a child process of this script with every setting src/ reads cleared and the overlay applied: most of
 * src/config.ts is read when it is first imported, so two overlays applied in one process would quietly compare A
 * with A. The child follows test/context-budget.test.mjs (example policy and profile, no settings, no secrets, a
 * throwaway database, an empty working folder so no .env is read), and the requests have the loop's shape
 * (src/agent.ts and src/llm.ts): one system message (the prompt, the envelope and the profile, folded as
 * foldSystemMessages does), then the goal with its turn note, time note and budget note; streamed, thinking off.
 * Not included, as in that test: a live machine's own profile.md, MCP tools, recalled memory and history.
 *
 * The order is A, B, B, A for each workload message, repeated for every round with the messages rotated, so drift
 * on the host (heat, another process) lands on both arms alike and neither always goes first. The same schedule is
 * then run with A against itself (A/A): the gap between two copies of the same thing is the noise floor, and a
 * difference between A and B counts only when it is larger.
 *
 * The prompt cache. The model host keeps several prompts and reuses one only when it is an exact prefix of the new
 * request (bench/h1-prefix.mjs, 2026-11-26: 0.6 s to the first token against ~29 s). Without care the second B of
 * A, B, B, A would ride on the first while the A after it paid in full, and every arm would be a mix. Each row is
 * therefore one of two kinds, named in the results:
 *   cold   a unique first line on the system block, so nothing kept can be reused: full prefill. This is what
 *          TOOL_DOCS_MODE changes, and what the first turn of every thread pays on that server (a new thread's
 *          prompt is never an extension of an old one); about 30 s for `all` on the Mini.
 *   warm   the second turn of a thread, built as h1-prefix builds it: one unmeasured request (the system block and
 *          a short first message), then the measured one, which is that request plus the reply it got plus the
 *          workload message. Only the end is new.
 * `--cache both` (the default) measures both, cold first; the decision rests on cold, and the report says so when
 * warm was not clearly faster (the host did not reuse the prefix). The script cannot see what the host actually
 * reused (it records `cached_tokens` when the server reports it), and anything else using the same host meanwhile,
 * the dashboard included, evicts the cache and adds noise: run it when the spine is quiet.
 *
 * It never runs a tool, never touches the dashboard (a URL on :8787 is refused) or spine.db, and sends only the
 * example profile and the invented workload. Any failed request stops the run with no results file, so a host
 * that is down cannot look like a result. Not part of npm test; test/ab.test.mjs covers it against a stand-in.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const REPO = path.dirname(path.dirname(SELF));
const DASHBOARD_PORT = "8787";
const CACHE_MODES = ["cold", "warm", "both"];
/** The metrics a verdict is given for. Prompt tokens are reported, not judged: they do not vary between copies. */
export const TIMED = ["ttftMs", "totalMs"];
const PRIMER = "Say ok.";
const PRIMER_TOKENS = 16;
/** Overlay keys that would undo the child's isolation: they pick the database, the profile, policy and secrets. */
const PINNED = new Set(["POLICY_PATH", "PROFILE_PATH", "SECRETS_DIR", "SETTINGS_DIR", "SPINE_DB_PATH"]);

// --- arguments ---

const USAGE = `usage: node scripts/ab.mjs --a KEY=VALUE [--a ...] --b KEY=VALUE [--b ...]
  [--a-system file] [--b-system file] [--a-name label] [--b-name label]
  [--url <base>/v1] [--model id] [--rounds 2] [--messages N] [--cache cold|warm|both]
  [--turn chat|job] [--max-tokens 128] [--temperature 0.2] [--timeout-ms 600000]
  [--workload scripts/ab-workload.json] [--out results.json] [--dry-run]`;

const VALUE_FLAGS = new Set([
  "a", "a-name", "a-system", "b", "b-name", "b-system", "cache", "emit-to", "max-tokens", "messages", "model",
  "out", "rounds", "set", "temperature", "timeout-ms", "turn", "url", "workload",
]);
const REPEATED = new Set(["a", "b", "set"]);
const SWITCHES = new Set(["dry-run", "emit-messages", "help"]);

const wholeNumber = (flag, raw, min) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`--${flag} must be a whole number of at least ${min}, not "${raw}"`);
  return n;
};

const overlay = (flag, pairs) =>
  Object.fromEntries(
    pairs.map((pair) => {
      const at = pair.indexOf("=");
      if (at < 1 || !/^[A-Z][A-Z0-9_]*$/.test(pair.slice(0, at))) throw new Error(`--${flag} takes KEY=VALUE with an upper-case key, not "${pair}"`);
      if (PINNED.has(pair.slice(0, at))) throw new Error(`--${flag} may not set ${pair.slice(0, at)}: the variants are built from the examples and a throwaway database`);
      return [pair.slice(0, at), pair.slice(at + 1)];
    }),
  );

/** The command line, checked. Pure: reads no files. */
export const parseArgs = (argv) => {
  const raw = { a: [], b: [], set: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected "${token}"\n${USAGE}`);
    const name = token.slice(2);
    if (SWITCHES.has(name)) {
      raw[name] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(name)) throw new Error(`unknown option --${name}\n${USAGE}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${name} needs a value`);
    if (REPEATED.has(name)) raw[name].push(value);
    else if (name in raw) throw new Error(`--${name} was given twice`);
    else raw[name] = value;
  }
  if (raw.help) return { help: true };

  const turn = raw.turn ?? "chat";
  if (turn !== "chat" && turn !== "job") throw new Error(`--turn is chat or job, not "${turn}"`);
  const workload = path.resolve(raw.workload ?? path.join(REPO, "scripts/ab-workload.json"));
  if (raw["emit-messages"]) {
    if (!raw["emit-to"]) throw new Error("--emit-messages needs --emit-to");
    return { emit: true, emitTo: raw["emit-to"], set: overlay("set", raw.set), turn, workload };
  }

  const cache = raw.cache ?? "both";
  if (!CACHE_MODES.includes(cache)) throw new Error(`--cache is one of ${CACHE_MODES.join(", ")}, not "${cache}"`);
  const temperature = Number(raw.temperature ?? "0.2");
  if (!Number.isFinite(temperature) || temperature < 0) throw new Error(`--temperature must be a number of at least 0`);
  const variant = (key) => {
    const set = overlay(key, raw[key]);
    const system = raw[`${key}-system`] ? path.resolve(raw[`${key}-system`]) : null;
    const described = [...Object.entries(set).map(([k, v]) => `${k}=${v}`), ...(system ? [`system from ${path.basename(system)}`] : [])];
    return { name: raw[`${key}-name`] ?? (described.join(" ") || "defaults"), set, system };
  };
  const a = variant("a");
  const b = variant("b");
  if (JSON.stringify([a.set, a.system]) === JSON.stringify([b.set, b.system])) {
    throw new Error(`--a and --b describe the same variant; give B a different overlay or system file\n${USAGE}`);
  }
  return {
    a,
    b,
    cache,
    dryRun: Boolean(raw["dry-run"]),
    maxTokens: wholeNumber("max-tokens", raw["max-tokens"] ?? "128", 1),
    messages: raw.messages === undefined ? null : wholeNumber("messages", raw.messages, 1),
    model: raw.model ?? null,
    out: raw.out ? path.resolve(raw.out) : null,
    rounds: wholeNumber("rounds", raw.rounds ?? "2", 1),
    temperature,
    timeoutMs: wholeNumber("timeout-ms", raw["timeout-ms"] ?? "600000", 1),
    turn,
    url: raw.url ?? null,
    workload,
  };
};

// --- the schedule and the arithmetic ---

/**
 * A, B, B, A for each message, every round, with the messages rotated a place each round so none is always first.
 * Each message gets both arms equally and both orders (A before B, then B before A) in every round.
 */
export const schedule = (messages, rounds, [first, second] = ["A", "B"]) => {
  const out = [];
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < messages; i++) {
      const message = (i + round) % messages;
      for (const arm of [first, second, second, first]) out.push({ arm, message, round });
    }
  }
  return out;
};

/**
 * The whole run: each round is its A/B block and then its A/A block, so the noise floor is measured under the same
 * drift as the difference it judges. In the A/A block both arms send variant A.
 */
export const plan = (messages, rounds) => {
  const out = [];
  for (let round = 0; round < rounds; round++) {
    for (const s of schedule(messages, 1)) out.push({ ...s, message: (s.message + round) % messages, phase: "ab", round, variant: s.arm });
    for (const s of schedule(messages, 1, ["A", "A2"])) out.push({ ...s, message: (s.message + round) % messages, phase: "aa", round, variant: "A" });
  }
  return out;
};

/** The true median: the mean of the middle two when the count is even, which A, B, B, A always makes it. */
export const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((p, q) => p - q);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};

/** Whether B's difference from A is more than A's difference from itself. Strict: equal to the floor is noise. */
export const exceedsFloor = (diff, floor) =>
  typeof diff === "number" && typeof floor === "number" && Math.abs(diff) > Math.abs(floor);

/** Medians per arm and cache kind, the A-to-B difference, the A/A floor and the verdict. */
export const summarize = (rows, cacheKinds) => {
  const pick = (phase, arm, cache, key) => rows.filter((r) => r.phase === phase && r.arm === arm && r.cache === cache).map((r) => r[key]);
  const out = {};
  for (const cache of cacheKinds) {
    const metrics = {};
    for (const key of TIMED) {
      const a = median(pick("ab", "A", cache, key));
      const b = median(pick("ab", "B", cache, key));
      const a1 = median(pick("aa", "A", cache, key));
      const a2 = median(pick("aa", "A2", cache, key));
      const diff = a === null || b === null ? null : b - a;
      const floor = a1 === null || a2 === null ? null : Math.abs(a2 - a1);
      metrics[key] = { a, b, diff, exceedsFloor: exceedsFloor(diff, floor), floor, relative: diff === null || !a ? null : diff / a };
    }
    metrics.promptTokens = { a: median(pick("ab", "A", cache, "promptTokens")), b: median(pick("ab", "B", cache, "promptTokens")) };
    metrics.cachedTokens = { a: median(pick("ab", "A", cache, "cachedTokens")), b: median(pick("ab", "B", cache, "cachedTokens")) };
    metrics.samples = { a: pick("ab", "A", cache, "ttftMs").length, b: pick("ab", "B", cache, "ttftMs").length };
    out[cache] = metrics;
  }
  return out;
};

// --- one streamed request ---

export const completionsUrl = (base) => {
  const url = new URL(base);
  if (url.port === DASHBOARD_PORT) throw new Error(`${base} is the dashboard's port; this script talks to the model host only`);
  return url.pathname.replace(/\/+$/, "").endsWith("/chat/completions") ? url.href : `${url.href.replace(/\/+$/, "")}/chat/completions`;
};

/** The body src/llm.ts sends for a step with thinking off, streamed with usage. `before` is the thread so far. */
export const requestBody = ({ before = [], maxTokens, model, system, temperature, user }) => ({
  chat_template_kwargs: { enable_thinking: false },
  max_tokens: maxTokens,
  messages: [{ content: system, role: "system" }, ...before, { content: user, role: "user" }],
  model,
  stream: true,
  stream_options: { include_usage: true },
  temperature,
});

/**
 * Sends one request and reads its event stream. Time to first token is to the first delta that carries text
 * (content, or reasoning if a server sends it there): the role-only chunk some servers send first is not a token.
 * A stream that closes without finishing, or a non-200, is an error, never a short sample.
 */
export const streamOnce = async (url, body, { fetchImpl = fetch, timeoutMs = 600_000 } = {}) => {
  const started = performance.now();
  const res = await fetchImpl(url, {
    body: JSON.stringify(body),
    headers: { accept: "text/event-stream", "content-type": "application/json" },
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from the model host: ${(await res.text()).slice(0, 200)}`);
  if (!res.body) throw new Error("the model host's answer had no body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let first = null;
  let finish = null;
  let usage = null;
  let text = "";
  let done = false;
  const line = (raw) => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data === "[DONE]") {
      done = true;
      return;
    }
    const chunk = JSON.parse(data);
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    const delta = choice?.delta ?? {};
    if (typeof delta.content === "string") text += delta.content;
    const said = [delta.content, delta.reasoning, delta.reasoning_content].some((t) => typeof t === "string" && t.length > 0);
    if (said && first === null) first = performance.now();
  };
  for (;;) {
    const { done: closed, value } = await reader.read();
    pending += closed ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = pending.split(/\r?\n/);
    pending = closed ? "" : (lines.pop() ?? "");
    for (const raw of lines) line(raw);
    if (done || closed) break;
  }
  await reader.cancel().catch(() => undefined);
  if (!done && !finish) throw new Error("the stream closed before the reply finished");
  const ended = performance.now();
  return {
    cachedTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
    completionTokens: usage?.completion_tokens ?? null,
    finishReason: finish,
    promptTokens: usage?.prompt_tokens ?? null,
    text,
    totalMs: ended - started,
    ttftMs: first === null ? null : first - started,
  };
};

// --- the run ---

export const requestCount = (slots, cache) => slots * ((cache === "warm" ? 0 : 1) + (cache === "cold" ? 0 : 2)) + 1;

/**
 * Runs the plan against `url`. `variants` holds each arm's built requests: { A: { system, users }, B: {...} }.
 * Every row's system block starts with a line no other request has, so the only thing a row can reuse is its own
 * primer (warm rows); see the header.
 */
export const runAb = async ({ cache, fetchImpl, log = () => {}, maxTokens, messages, model, rounds, temperature, timeoutMs, url, variants }) => {
  const tag = `${Date.now().toString(36)}`;
  let sample = 0;
  const fresh = (system) => `AB sample ${tag}-${++sample}.\n${system}`;
  const send = (system, user, max = maxTokens, before = []) =>
    streamOnce(url, requestBody({ before, maxTokens: max, model, system, temperature, user }), { fetchImpl, timeoutMs });
  const kinds = cache === "both" ? ["cold", "warm"] : [cache];

  // The first call on a host that has been idle can pay for loading the model, so it is made here and not counted.
  await send(fresh(variants.A.system), PRIMER, 1);

  const slots = plan(messages, rounds);
  const rows = [];
  for (const [i, slot] of slots.entries()) {
    const { system, users } = variants[slot.variant];
    for (const kind of kinds) {
      const block = fresh(system);
      // Warm: turn one of a thread, unmeasured, so the measured request is that prompt extended (see the header).
      const before = kind === "warm" ? [{ content: PRIMER, role: "user" }, { content: (await send(block, PRIMER, PRIMER_TOKENS)).text || "ok", role: "assistant" }] : [];
      const { text: _text, ...r } = await send(block, users[slot.message], maxTokens, before);
      if (r.ttftMs === null) throw new Error(`no token arrived for ${slot.phase} ${slot.arm}, message ${slot.message + 1}`);
      rows.push({ ...slot, cache: kind, ...r });
      log(`${String(i + 1).padStart(4)}/${slots.length} ${slot.phase} ${slot.arm.padEnd(2)} msg ${slot.message + 1} ${kind.padEnd(4)} ttft ${(r.ttftMs / 1000).toFixed(2)}s  total ${(r.totalMs / 1000).toFixed(2)}s  prompt ${r.promptTokens ?? "?"} tok`);
    }
  }
  return { rows, summary: summarize(rows, kinds) };
};

// --- building a variant's requests (the child) ---

const DATE = /^Today is .*$/m;
const FIXED_DATE = "Today is Wednesday, September 30, 2026 (America/Los_Angeles). The current time is given at the end of the latest message.";
const FIXED_NOW = new Date(2026, 8, 30, 9, 41);

const readWorkload = (file) => {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  const messages = Array.isArray(parsed) ? parsed : parsed.messages;
  if (!Array.isArray(messages) || !messages.length || !messages.every((m) => typeof m === "string" && m.trim())) {
    throw new Error(`${file} must hold a non-empty "messages" list of strings`);
  }
  return messages;
};

/** Runs in a child process: clears what src/ reads, applies the overlay, builds the requests, writes them as JSON. */
const emitMessages = async ({ emitTo, set, turn, workload }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-ab-"));
  try {
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p) : e.name.endsWith(".ts") ? [p] : [];
      });
    const keep = new Set(["HOME", "PATH", "TMPDIR", "TZ", "USER"]);
    const read = new Set();
    for (const file of walk(path.join(REPO, "src"))) {
      for (const m of fs.readFileSync(file, "utf8").matchAll(/\benv(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) {
        read.add(m[1]);
        if (!keep.has(m[1])) delete process.env[m[1]];
      }
    }
    Object.assign(process.env, {
      EMBEDDINGS_URL: "",
      LOCAL_DEEP_THINKING: "false",
      POLICY_PATH: path.join(REPO, "policy.example.json"),
      PROFILE_PATH: path.join(REPO, "profile.example.md"),
      SECRETS_DIR: path.join(root, "no-secrets"),
      SETTINGS_DIR: path.join(root, "no-settings"),
      SPINE_DB_PATH: path.join(root, "ab.db"),
    });
    Object.assign(process.env, set);

    // config.ts reads `.env` from the working folder on first import; from an empty folder there is none.
    const cwd = process.cwd();
    process.chdir(root);
    const { tools } = await import("../src/tools/index.ts");
    const { __test } = await import("../src/agent.ts");
    const { buildHarnessContext, renderEnvelope, renderTurnNote, summarizeCapabilities } = await import("../src/harness.ts");
    const { profileMessage } = await import("../src/memory/profile.ts");
    const { MAX_STEPS, RUN_MS_PER_STEP, RUN_TOKENS_PER_STEP } = await import("../src/config.ts");
    process.chdir(cwd);

    const conversational = turn === "chat";
    const policy = JSON.parse(fs.readFileSync(process.env.POLICY_PATH, "utf8"));
    const registry = Object.fromEntries(tools.map((t) => [t.name, t]));
    // The path runAgentLoop takes (src/agent.ts): what this setting may call, then what the prompt lists.
    const listed = __test.listedTools(__test.settingTools(registry, conversational, "", false), conversational);
    const names = Object.keys(listed);
    const prompt = __test.systemFor(listed, conversational).replace(DATE, FIXED_DATE);
    const harness = {
      ...buildHarnessContext({
        conversationId: conversational ? 1 : null,
        history: conversational,
        kind: conversational ? "chat" : "schedule",
        memory: true,
        runId: 1,
        tier: "standard",
        tools: names,
        writeDir: "~/AgentSpine/files",
      }),
      app: { name: "AgentSpine", version: "0.0.0" },
    };
    harness.capabilities = summarizeCapabilities(names, policy, {
      availability: (name) => listed[name]?.available?.(policy).allowed,
      conversational,
    });
    // The leading system messages as foldSystemMessages (src/llm.ts) joins them before they are sent.
    const system = [prompt, renderEnvelope(harness), profileMessage() ?? ""].filter(Boolean).join("\n\n");
    const budget = { ms: MAX_STEPS * RUN_MS_PER_STEP, tokens: MAX_STEPS * RUN_TOKENS_PER_STEP };
    const users = readWorkload(workload).map((goal) => {
      const push = __test.pushNote(__test.settingTools(registry, conversational, goal, false), listed);
      return `${goal}${push}\n\n${renderTurnNote(harness, false)} ${__test.timeNote(FIXED_NOW)}${__test.budgetNote(MAX_STEPS, budget)}`;
    });
    fs.writeFileSync(emitTo, JSON.stringify({ system, tools: names.length, unknownKeys: Object.keys(set).filter((k) => !read.has(k)), users }));
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
};

/** Builds one variant in a child process with its own settings; a system file, if given, replaces the system block. */
const buildVariant = (variant, opts, scratch, label) => {
  const file = path.join(scratch, `${label}.json`);
  const args = [SELF, "--emit-messages", "--emit-to", file, "--turn", opts.turn, "--workload", opts.workload];
  for (const [k, v] of Object.entries(variant.set)) args.push("--set", `${k}=${v}`);
  const child = spawnSync(process.execPath, args, { cwd: REPO, stdio: ["ignore", "ignore", "inherit"] });
  if (child.status !== 0) throw new Error(`building variant ${label} (${variant.name}) failed`);
  const built = JSON.parse(fs.readFileSync(file, "utf8"));
  if (variant.system) built.system = fs.readFileSync(variant.system, "utf8");
  return built;
};

/** --url, else LOCAL_LLM_URL; --model, else LOCAL_MODEL, else "local" as src/config.ts. Only these two lines of .env are read. */
const resolveHost = (opts) => {
  let dotenv = {};
  try {
    const text = fs.readFileSync(path.join(REPO, ".env"), "utf8");
    for (const key of ["LOCAL_LLM_URL", "LOCAL_MODEL"]) {
      const m = text.match(new RegExp(`^${key}=(.*)$`, "m"));
      if (m) dotenv[key] = m[1].trim().replace(/^(["'])(.*)\1$/, "$2");
    }
  } catch {
    dotenv = {};
  }
  const base = opts.url ?? process.env.LOCAL_LLM_URL ?? dotenv.LOCAL_LLM_URL;
  if (!base) throw new Error("no model host: pass --url <base>/v1 or set LOCAL_LLM_URL");
  return { model: opts.model ?? process.env.LOCAL_MODEL ?? dotenv.LOCAL_MODEL ?? "local", url: completionsUrl(base) };
};

const secs = (ms) => (ms === null ? "?" : `${(ms / 1000).toFixed(2)}s`);

const report = (summary, a, b) => {
  const lines = [];
  for (const [cache, m] of Object.entries(summary)) {
    lines.push(`\n${cache.toUpperCase()}  (${m.samples.a} samples of A, ${m.samples.b} of B; prompt tokens A ${m.promptTokens.a ?? "?"}, B ${m.promptTokens.b ?? "?"})`);
    for (const key of TIMED) {
      const x = m[key];
      const pct = x.relative === null ? "" : ` (${x.relative > 0 ? "+" : ""}${(x.relative * 100).toFixed(1)}%)`;
      lines.push(
        `  ${key === "ttftMs" ? "first token" : "total      "}  A ${secs(x.a)}  B ${secs(x.b)}  B-A ${x.diff === null ? "?" : `${x.diff > 0 ? "+" : ""}${secs(x.diff)}`}${pct}` +
          `  A/A floor ${secs(x.floor)}  ${x.exceedsFloor ? "BEYOND the noise floor" : "within the noise floor"}`,
      );
    }
  }
  if (summary.cold && summary.warm && !(summary.warm.ttftMs.a < summary.cold.ttftMs.a / 2)) {
    lines.push("\nWARNING: warm rows were not clearly faster than cold ones, so the host did not reuse the prefix. Judge on cold only.");
  }
  return `A = ${a}\nB = ${b}${lines.join("\n")}`;
};

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  if (opts.emit) {
    await emitMessages(opts);
    return;
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-ab-build-"));
  let variants;
  try {
    variants = { A: buildVariant(opts.a, opts, scratch, "A"), B: buildVariant(opts.b, opts, scratch, "B") };
  } finally {
    fs.rmSync(scratch, { force: true, recursive: true });
  }
  for (const [label, v] of Object.entries(variants)) {
    if (v.unknownKeys.length) console.warn(`warning: variant ${label} sets ${v.unknownKeys.join(", ")}, which nothing in src/ reads`);
  }
  if (variants.A.system === variants.B.system && JSON.stringify(variants.A.users) === JSON.stringify(variants.B.users)) {
    throw new Error("A and B build byte-identical requests, so there is nothing to compare; check the overlay's key and value");
  }
  const messages = Math.min(opts.messages ?? variants.A.users.length, variants.A.users.length);
  const slots = plan(messages, opts.rounds).length;
  const bytes = (s) => Buffer.byteLength(s, "utf8");
  console.log(`A = ${opts.a.name}: system block ${bytes(variants.A.system).toLocaleString("en-US")} B, ${variants.A.tools} tools listed`);
  console.log(`B = ${opts.b.name}: system block ${bytes(variants.B.system).toLocaleString("en-US")} B, ${variants.B.tools} tools listed`);
  console.log(`${messages} message(s) x ${opts.rounds} round(s) x (A,B,B,A + A,A2,A2,A) = ${slots} slots, cache ${opts.cache}: ${requestCount(slots, opts.cache)} requests`);
  if (opts.dryRun) return;

  const { model, url } = resolveHost(opts);
  console.log(`model ${model} at ${url}; a cold request of a full prompt takes about 30 s on the Mini\n`);
  const { rows, summary } = await runAb({ ...opts, log: (s) => console.log(s), messages, model, url, variants });
  const out = opts.out ?? path.join(os.tmpdir(), `agentspine-ab-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const describe = (key, v) => ({ name: opts[key].name, set: opts[key].set, system: opts[key].system, systemBytes: bytes(v.system), tools: v.tools, userBytes: v.users.slice(0, messages).map(bytes) });
  fs.writeFileSync(
    out,
    `${JSON.stringify({ at: new Date().toISOString(), cache: opts.cache, complete: true, maxTokens: opts.maxTokens, messages, model, rounds: opts.rounds, rows, summary, temperature: opts.temperature, turn: opts.turn, url, variants: { A: describe("a", variants.A), B: describe("b", variants.B) }, workload: opts.workload }, null, 2)}\n`,
  );
  console.log(report(summary, opts.a.name, opts.b.name));
  console.log(`\nresults: ${out}`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main().catch((err) => {
    console.error(`ab: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
