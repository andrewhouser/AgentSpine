/**
 * The context budget (docs/PLAN-open-work.md section 22, M0.12): the bytes every turn pays for before the person's
 * message, measured from the REAL tool registrations and held to test/fixtures/context-budget.json.
 *
 * Prefill is the model host's cost (docs/MODELS.md): the system block is re-read in full whenever it changes and on
 * each thread's first request, at about 30 s for a chat turn's prefix on the Mini. The prompt snapshot
 * (prompt-snapshot.test.mjs) renders stand-in tools on purpose, so a real tool's description could grow by a
 * paragraph and nothing would say so. This suite says so, in numbers, for each TOOL_DOCS_MODE (LP6 waits on them):
 *
 *   tools       how many tools the turn lists (explains most moves in the numbers below)
 *   toolDocs    the "Available tools" block, src/tool-docs.ts: the tools reach the model as prompt text, so this IS
 *               the serialized tool list
 *   prompt      the whole system prompt, `system()` in src/agent.ts, tool block included
 *   envelope    the run envelope, the second system message (src/harness.ts renderEnvelope)
 *   profile     the profile message, from profile.example.md: a stand-in, since the real profile.md is the person's
 *               own and gitignored. Their real one, MCP tools and the denied-call block add to these on a live machine
 *   systemBlock prompt + envelope + profile: the system messages a turn sends, summed
 *
 * each in bytes (UTF-8), and the toolDocs and systemBlock also as an ESTIMATE in tokens: bytes are not tokens, the
 * figure is characters / CHARS_PER_TOKEN (4), the same rule src/compact.ts budgets with, not a tokenizer. A "chat"
 * turn is a person's message with no push asked for and no image in the thread; a "job" turn is a scheduled run.
 *
 * Deterministic on purpose: the date line is replaced with a fixed one, config.ts is imported from an empty folder so
 * no .env is loaded, every environment variable src/ reads is cleared first, and the settings, secrets, policy and
 * profile point at missing folders or the committed example copies, never the gitignored runtime files.
 *
 * It fails when the measurement and the file differ in EITHER direction, so a shrink is recorded too. To accept a
 * change you meant to make:
 *
 *   UPDATE_BUDGET=1 node test/context-budget.test.mjs
 *
 * and commit the fixture with the change. Raising a number needs a sentence in the commit message saying why the
 * prompt is worth the extra prefill.
 *
 * Run with `node test/context-budget.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = path.dirname(import.meta.dirname);
const FIXTURE = path.join(REPO, "test/fixtures/context-budget.json");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-budget-"));

// Every variable src/ reads starts unset, so a value exported in this shell cannot change a description; then the
// few the measurement depends on are pinned. Found by reading src/ rather than listed by hand, so a new setting
// that reaches a description is cleared without anyone remembering to add it here.
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith(".ts") ? [p] : [];
  });
const KEEP = new Set(["HOME", "PATH", "TMPDIR", "TZ", "USER"]);
for (const file of walk(path.join(REPO, "src"))) {
  for (const m of fs.readFileSync(file, "utf8").matchAll(/\benv(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) {
    if (!KEEP.has(m[1])) delete process.env[m[1]];
  }
}
Object.assign(process.env, {
  EMBEDDINGS_URL: "",
  LOCAL_DEEP_THINKING: "false",
  POLICY_PATH: path.join(REPO, "policy.example.json"),
  PROFILE_PATH: path.join(REPO, "profile.example.md"),
  SECRETS_DIR: path.join(root, "no-secrets"),
  SETTINGS_DIR: path.join(root, "no-settings"),
  SPINE_DB_PATH: path.join(root, "t.db"),
  TOOL_DOCS_MODE: "all",
});

// config.ts loads `.env` from the working folder when it is first imported. From an empty folder there is none, so
// this machine's .env cannot reach a description; the folder is changed back before anything else runs.
const cwd = process.cwd();
process.chdir(root);
const { tools } = await import("../src/tools/index.ts");
const { __test } = await import("../src/agent.ts");
const { buildHarnessContext, renderEnvelope, summarizeCapabilities } = await import("../src/harness.ts");
const { profileMessage } = await import("../src/memory/profile.ts");
const { toolDocs } = await import("../src/tool-docs.ts");
const { CHARS_PER_TOKEN } = await import("../src/compact.ts");
process.chdir(cwd);

const policy = JSON.parse(fs.readFileSync(process.env.POLICY_PATH, "utf8"));
const registry = Object.fromEntries(tools.map((t) => [t.name, t]));

// The date line is the one line that moves (H1). Fixed at a long weekday and month so the figure is not flattered.
const DATE = /^Today is .*$/m;
const FIXED_DATE = "Today is Wednesday, September 30, 2026 (America/Los_Angeles). The current time is given at the end of the latest message.";

const bytes = (s) => Buffer.byteLength(s, "utf8");
const tokens = (s) => Math.ceil(s.length / CHARS_PER_TOKEN);

const measure = (mode, conversational) => {
  process.env.TOOL_DOCS_MODE = mode;
  // The path runAgentLoop takes (src/agent.ts): what this setting may call, then what the prompt lists.
  const listed = __test.listedTools(__test.settingTools(registry, conversational, "", false), conversational);
  const prompt = __test.systemFor(listed, conversational).replace(DATE, FIXED_DATE);
  const docs = toolDocs(listed, mode);
  const names = Object.keys(listed);
  // As runner.ts builds it for a chat in a conversation, or a schedule; the save folder and the version are stand-ins
  // because one is a path on this machine and the other moves with every release.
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
  const envelope = renderEnvelope(harness);
  const profile = profileMessage() ?? "";
  const block = prompt + envelope + profile;
  return {
    tools: names.length,
    toolDocsBytes: bytes(docs),
    toolDocsTokensEst: tokens(docs),
    promptBytes: bytes(prompt),
    envelopeBytes: bytes(envelope),
    profileBytes: bytes(profile),
    systemBlockBytes: bytes(block),
    systemBlockTokensEst: tokens(block),
  };
};

const measured = {};
for (const mode of ["all", "core"]) {
  measured[mode] = { chat: measure(mode, true), job: measure(mode, false) };
}
fs.rmSync(root, { force: true, recursive: true });

const fileText = `${JSON.stringify(measured, null, 2)}\n`;
if (process.env.UPDATE_BUDGET === "1") {
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
  fs.writeFileSync(FIXTURE, fileText);
  console.log(`context budget: recorded ${path.relative(REPO, FIXTURE)}`);
  console.log(fileText);
  process.exit(0);
}

const HOW =
  "If the change is meant: UPDATE_BUDGET=1 node test/context-budget.test.mjs, and commit the fixture with it. " +
  "Raising a number needs a sentence in the commit message saying why it is worth the prefill.";

if (!fs.existsSync(FIXTURE)) {
  console.log(`  FAIL  no ${path.relative(REPO, FIXTURE)}. ${HOW}`);
  process.exit(1);
}
const recorded = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));

let passed = 0;
let failed = 0;
for (const mode of Object.keys(measured)) {
  for (const turn of Object.keys(measured[mode])) {
    for (const [key, now] of Object.entries(measured[mode][turn])) {
      const was = recorded?.[mode]?.[turn]?.[key];
      const label = `TOOL_DOCS_MODE=${mode} ${turn} ${key}`;
      if (was === now) {
        passed++;
        console.log(`  PASS  ${label.padEnd(50)} ${now}`);
      } else {
        failed++;
        const delta = typeof was === "number" ? `${now - was > 0 ? "+" : ""}${now - was}` : "new";
        console.log(`  FAIL  ${label.padEnd(50)} ${was ?? "(not recorded)"} -> ${now} (${delta})`);
      }
    }
  }
}
// A key the file holds that is no longer measured is a change too.
for (const mode of Object.keys(recorded ?? {})) {
  for (const turn of Object.keys(recorded[mode] ?? {})) {
    for (const key of Object.keys(recorded[mode][turn] ?? {})) {
      if (measured[mode]?.[turn]?.[key] === undefined) {
        failed++;
        console.log(`  FAIL  TOOL_DOCS_MODE=${mode} ${turn} ${key} is recorded but no longer measured`);
      }
    }
  }
}

console.log(`\ncontext budget: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log(`The bytes every turn pays for moved. ${HOW}`);
  process.exit(1);
}
