#!/usr/bin/env node
/**
 * Two measurements the plan waits on (docs/PLAN-open-work.md, section 10), on the real model host:
 *
 *   node bench/tool-protocol.mjs lp4 [--runs 3] [--target <url>/v1 --model <id>] [--out results.json]
 *   node bench/tool-protocol.mjs lp6 [--runs 3] ...
 *   node bench/tool-protocol.mjs --selftest      (no model: checks the scoring below)
 *
 * LP4: one JSON action per reply, as the loop works now, against the server's native tool calling. Both get the same
 *   invented tools, tasks and answers. The real tools describe their arguments in prose, not JSON Schema, so using
 *   them here would measure the conversion as well as the protocol. Counted per task: replies that could not be
 *   read, steps, seconds, calls made in one step (what native calling could add), and whether the final answer
 *   holds the facts the tools returned.
 * LP6: the real chat prompt with every tool description in full (`all`) against `core`. The tasks need tools that
 *   core mode only lists in one line. Counted: tokens and seconds for the first request, and what the model called
 *   first: tool_help for the tool it needs (read), the tool itself unread (guess), or something else. In `all` there
 *   is nothing to read first, so only its first-request numbers and its right-tool count are compared.
 *
 * Synthetic on purpose, like bench/h1-prefix.mjs: no profile, memory, mail or project text is sent, and the database
 * is a throwaway. NO TOOL IS EVER RUN. LP4's results are canned, and LP6 stops at the first call. A failed request
 * stops the bench, so a host that is down can never look like a result.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at > -1 && argv[at + 1] ? argv[at + 1] : fallback;
};
const RUNS = Math.max(1, Math.floor(Number(arg("runs", "3"))) || 3);
const MAX_STEPS = 6;

// --- LP4: invented tools, tasks and answers ---

const one = (name, description, key) => ({
  description,
  name,
  parameters: { additionalProperties: false, properties: { [key]: { type: "string" } }, required: [key], type: "object" },
});
export const TOOLS = [
  one("stock_level", "How many of an item are in the shop.", "item"),
  one("item_price", "The price of one item, in dollars.", "item"),
  one("shop_hours", "When the shop is open on a day of the week.", "day"),
  one("supplier_of", "Who supplies an item.", "item"),
  one("supplier_phone", "A supplier's phone number.", "supplier"),
];
const ANSWERS = {
  item_price: { lamp: "41 dollars", kettle: "27 dollars" },
  shop_hours: { saturday: "10am to 3pm" },
  stock_level: { kettle: "6 in stock", lamp: "13 in stock" },
  supplier_of: { lamp: "Northfold Lighting" },
  supplier_phone: { "northfold lighting": "555-0142" },
};
/** `needs` must all appear in the final answer. They are only in the tools' answers, so they cannot be guessed. */
export const TASKS = [
  { needs: ["13"], text: "How many lamps are in the shop?" },
  { needs: ["6", "27"], text: "How many kettles do we have, and what does one cost?" },
  { needs: ["555-0142"], text: "What is the phone number of the company that supplies our lamps?" },
  { needs: ["10", "3", "41"], text: "When are we open on Saturday, and how much is a lamp?" },
];

/** A canned answer, or an error the model can act on. Never the real thing. */
export const canned = (name, args) => {
  const table = ANSWERS[name];
  if (!table) return `ERROR: there is no tool called "${name}".`;
  const value = String(Object.values(args ?? {})[0] ?? "").trim().toLowerCase();
  const hit = Object.keys(table).find((k) => value === k || value === `${k}s`);
  return hit ? table[hit] : `ERROR: nothing found for "${value}".`;
};

/** Whether every needed fact is there as a whole number or phrase, so "6" is not found inside "16". */
export const answered = (text, needs) =>
  needs.every((n) => new RegExp(`(?<![\\d.])${n.replace(/[-.]/g, "\\$&")}(?![\\d]|\\.\\d)`).test(text));

const JSON_RULES =
  `You help in a small shop. Use the tools for every fact; never guess. Reply with exactly one JSON object each time.\n` +
  `To use a tool: {"action":"tool","tool":"<name>","args":{...}}\nTo finish: {"action":"final","summary":"<the answer>"}\n` +
  `Tools:\n${TOOLS.map((t) => `- ${t.name}: ${t.description} args: ${JSON.stringify(t.parameters.properties)}`).join("\n")}`;
const NATIVE_RULES = "You help in a small shop. Use the tools for every fact; never guess. When you have what you need, answer in plain text.";

/** Run one task to its end under one protocol. `read` is the app's own reader for an unattended reply. */
export const runTask = async (task, protocol, ask, read) => {
  const native = protocol === "native";
  const messages = [{ content: native ? NATIVE_RULES : JSON_RULES, role: "system" }, { content: task.text, role: "user" }];
  const out = { correct: false, finished: false, most: 0, ms: 0, steps: 0, unreadable: 0 };
  while (out.steps < MAX_STEPS) {
    out.steps++;
    const reply = await ask(messages, native ? { tools: TOOLS.map((t) => ({ function: t, type: "function" })) } : {});
    out.ms += reply.ms;
    if (native && reply.toolCalls.length) {
      out.most = Math.max(out.most, reply.toolCalls.length);
      messages.push({ content: reply.text || null, role: "assistant", tool_calls: reply.toolCalls });
      for (const call of reply.toolCalls) {
        let result;
        try {
          const args = JSON.parse(call.function?.arguments || "{}");
          result = canned(call.function?.name, args);
        } catch {
          out.unreadable++;
          result = "ERROR: the arguments were not valid JSON.";
        }
        messages.push({ content: result, role: "tool", tool_call_id: call.id });
      }
      continue;
    }
    if (native) {
      // The model wrote the call out as text, so the server did not turn it into one. That is this protocol failing.
      if (!reply.text.trim() || /<tool_call>|^\s*\{\s*"(name|action|tool)"/.test(reply.text)) {
        out.unreadable++;
        messages.push({ content: reply.text || "(empty)", role: "assistant" }, { content: "That was not a tool call or an answer. Try again.", role: "user" });
        continue;
      }
      return { ...out, correct: answered(reply.text, task.needs), finished: true };
    }
    const parsed = read(reply.text, reply.cut);
    messages.push({ content: reply.text || "(empty)", role: "assistant" });
    if (parsed?.action === "final" && (parsed.summary ?? parsed.reply)) {
      return { ...out, correct: answered(String(parsed.summary ?? parsed.reply), task.needs), finished: true };
    }
    // As in the loop, the tool's own name is accepted as the action.
    const name = parsed?.action === "tool" ? parsed.tool : ANSWERS[parsed?.action] ? parsed.action : null;
    if (!name) {
      out.unreadable++;
      messages.push({ content: "That could not be read. Reply with one JSON object.", role: "user" });
      continue;
    }
    out.most = Math.max(out.most, 1);
    messages.push({ content: `Result of ${name}: ${canned(name, parsed.args)}`, role: "user" });
  }
  return out;
};

// --- LP6: the real prompt, and tasks whose tool is one line in core mode ---

export const DOC_TASKS = [
  { text: "Remind me every weekday at 8am to water the plants. Set it up as a schedule.", tools: ["schedule_create"] },
  { text: "Are there any weather alerts for Portland, Oregon right now? Use the alerts tool.", tools: ["weather_alerts"] },
  { text: "Is the git repository at ~/Developer/example clean? Check it.", tools: ["git_status"] },
];

/** What the first reply did: read the right instructions, used the right tool unread, or neither. */
export const firstMove = (parsed, wanted, names) => {
  if (!parsed) return "unreadable";
  const tool = parsed.action === "tool" ? parsed.tool : names.includes(parsed.action) ? parsed.action : null;
  if (!tool) return "answered";
  if (wanted.includes(tool)) return "called";
  if (tool !== "tool_help") return "other tool";
  const asked = [parsed.args?.names ?? parsed.args?.name ?? []].flat().map(String);
  return asked.some((n) => wanted.includes(n)) ? "read first" : "read another";
};

// --- the self-test ---

if (argv.includes("--selftest")) {
  const assert = (await import("node:assert/strict")).default;
  const read = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const script = (replies) => async () => ({ cut: false, ms: 10, text: "", toolCalls: [], ...replies.shift() });
  const call = (name, args, id = name) => ({ function: { arguments: args, name }, id, type: "function" });
  assert.equal(canned("stock_level", { item: "Lamps" }), "13 in stock");
  assert.match(canned("nope", {}), /^ERROR/);
  assert.equal(answered("We have 16.", ["6"]), false);
  assert.equal(answered("Each is 41.50.", ["41"]), false);
  assert.equal(answered("6 kettles at $27.", ["6", "27"]), true);
  const json = await runTask(TASKS[0], "json", script([{ text: "oops" }, { text: '{"action":"stock_level","args":{"item":"lamp"}}' }, { text: '{"action":"final","summary":"13 lamps"}' }]), read);
  assert.deepEqual(json, { correct: true, finished: true, most: 1, ms: 30, steps: 3, unreadable: 1 });
  const both = [call("stock_level", '{"item":"kettle"}'), call("item_price", '{"item":"kettle"}')];
  const native = await runTask(TASKS[1], "native", script([{ toolCalls: both }, { text: "6 in stock, 27 dollars each." }]), read);
  assert.deepEqual(native, { correct: true, finished: true, most: 2, ms: 20, steps: 2, unreadable: 0 });
  const bad = await runTask(TASKS[0], "native", script([{ toolCalls: [call("stock_level", "{oops")] }, { text: '<tool_call>{"name":"x"}' }, { text: "I think 12." }]), read);
  assert.deepEqual([bad.correct, bad.finished, bad.unreadable], [false, true, 2]);
  const stuck = await runTask(TASKS[0], "json", script(Array.from({ length: MAX_STEPS }, () => ({ text: "?" }))), read);
  assert.deepEqual([stuck.finished, stuck.steps, stuck.unreadable], [false, MAX_STEPS, MAX_STEPS]);
  const move = (p) => firstMove(p, ["git_status"], ["git_status", "weather"]);
  assert.equal(move({ action: "tool", args: { names: ["git_status"] }, tool: "tool_help" }), "read first");
  assert.equal(move({ action: "git_status", args: {} }), "called");
  assert.equal(move({ action: "final", reply: "yes" }), "answered");
  assert.equal(move(null), "unreadable");
  console.log("tool-protocol selftest: ok");
  process.exit(0);
}

const MODE = argv[0];
if (MODE !== "lp4" && MODE !== "lp6") {
  console.error("usage: node bench/tool-protocol.mjs lp4|lp6 [--runs 3] [--target <url>/v1 --model <id>] [--out file] | --selftest");
  process.exit(2);
}

// --- against the model host ---

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-protocol-"));
process.env.SPINE_DB_PATH = path.join(scratch, "bench.db");
const { __test } = await import("../src/agent.ts");
const { registry } = await import("../src/tools/index.ts");
const { tierConfig } = await import("../src/tiers.ts");
const { fullyShown } = await import("../src/tool-docs.ts");

const config = tierConfig("standard");
const model = arg("model", config.model);
const url = `${arg("target", String(config.baseUrl)).replace(/\/$/, "")}/chat/completions`;

const ask = async (messages, extra = {}) => {
  const started = performance.now();
  const res = await fetch(url, {
    body: JSON.stringify({ chat_template_kwargs: { enable_thinking: false }, max_tokens: 600, messages, model, temperature: 0, ...extra }),
    headers: { "content-type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(600_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from the model host: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  const choice = body.choices?.[0];
  if (!choice?.message) throw new Error("the model host's answer had no message in it");
  return {
    cut: choice.finish_reason === "length",
    ms: performance.now() - started,
    promptTokens: body.usage?.prompt_tokens ?? null,
    text: choice.message.content ?? "",
    toolCalls: choice.message.tool_calls ?? [],
  };
};

const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
const rows = [];

try {
  console.log(`\n${MODE.toUpperCase()} on ${model}, ${RUNS} run(s) of each task\n`);
  if (MODE === "lp4") {
    const strict = (text, cut) => __test.readReply(text, cut, false);
    // The first call on a cold host pays for loading the model, so it is made here and not counted.
    await ask([{ content: "Say ok.", role: "user" }]);
    for (let i = 0; i < RUNS; i++) {
      for (const task of TASKS) {
        // Alternated, so neither protocol always goes second.
        for (const protocol of i % 2 ? ["native", "json"] : ["json", "native"]) {
          rows.push({ protocol, task: task.text, ...(await runTask(task, protocol, ask, strict)) });
        }
      }
    }
    for (const protocol of ["json", "native"]) {
      const of = rows.filter((r) => r.protocol === protocol);
      const sum = (k) => of.reduce((n, r) => n + Number(r[k]), 0);
      console.log(
        `  ${protocol.padEnd(7)} correct ${sum("correct")}/${of.length}   finished ${sum("finished")}/${of.length}   unreadable ${sum("unreadable")} of ${sum("steps")} replies   ` +
          `steps ${(sum("steps") / of.length).toFixed(1)}   time ${secs(sum("ms") / of.length)} a task   most calls in one step ${Math.max(...of.map((r) => r.most))}`,
      );
    }
    console.log("\nSwitch only if native wins on correct and unreadable, and does not lose on time. This is a small, easy set of");
    console.log("tools. Before switching, the real tools need JSON Schema, and the full prompt needs its own run.\n");
  } else {
    const tools = __test.settingTools(registry, true, "hello", false);
    for (const t of DOC_TASKS.flatMap((d) => d.tools)) {
      if (!tools[t] || fullyShown(tools, "core").has(t)) throw new Error(`"${t}" is not a one-line tool in core mode, so this bench must be updated`);
    }
    let sample = 0;
    for (let i = 0; i < RUNS; i++) {
      for (const task of DOC_TASKS) {
        for (const mode of i % 2 ? ["core", "all"] : ["all", "core"]) {
          process.env.TOOL_DOCS_MODE = mode;
          // `tool_help` is offered only in core mode, so the set is made again for each. A first line of its own means no
          // sample reuses a prompt the host kept, which is what the first request of a run costs.
          const listed = __test.settingTools(registry, true, task.text, false);
          const prompt = `Bench sample ${Date.now()}-${++sample}.\n${__test.systemFor(listed, true)}`;
          const reply = await ask([{ content: prompt, role: "system" }, { content: task.text, role: "user" }]);
          const parsed = __test.readReply(reply.text, reply.cut, true);
          rows.push({ mode, move: firstMove(parsed, task.tools, Object.keys(listed)), ms: reply.ms, promptTokens: reply.promptTokens, task: task.text });
        }
      }
    }
    for (const mode of ["all", "core"]) {
      const of = rows.filter((r) => r.mode === mode);
      const moves = Object.entries(Object.groupBy(of, (r) => r.move)).map(([k, v]) => `${k} ${v.length}`).join(", ");
      const tokens = of.map((r) => r.promptTokens).filter((n) => n != null);
      console.log(`  ${mode.padEnd(5)} first request ${secs(median(of.map((r) => r.ms)))}, ${tokens.length ? median(tokens) : "unknown"} prompt tokens   first move: ${moves}`);
    }
    console.log('\nIn core mode "read first" is what you want and "called" is a guess: it used a tool whose instructions it had not');
    console.log("read. The time includes writing the reply. Make core the default only if it almost always reads first.\n");
  }
  if (arg("out", "")) {
    fs.writeFileSync(arg("out", ""), JSON.stringify({ at: new Date().toISOString(), mode: MODE, model, rows, runs: RUNS }, null, 2));
    console.log(`wrote ${arg("out", "")}`);
  }
} catch (err) {
  console.error(`The bench stopped, so there is no result: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(scratch, { force: true, recursive: true });
}
