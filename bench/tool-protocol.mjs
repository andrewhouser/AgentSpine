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
 * LP6: the real chat prompt with every tool description in full (`all`) against `core`, where most tools are one line
 *   and `tool_help` reads the rest. Three kinds of request: ones that need a one-line tool, everyday ones whose tool
 *   core keeps in full, and ones that need no tool. Each is followed to the first real call: a `tool_help` call is
 *   answered with the real instructions, as the loop would. Counted: whether that call was the right tool with
 *   arguments the tool accepts, whether the model read before calling, and seconds until then, reading included.
 *   The rule for switching is `verdict` below. Until 2026-12-16 this stopped at the first move of three tasks, which
 *   could not tell a model that read and then called wrongly from one that got it right.
 *
 * Synthetic on purpose, like bench/h1-prefix.mjs: no profile, memory, mail or project text is sent, and the database
 * is a throwaway. NO TOOL IS EVER RUN. LP4's results are canned; LP6 only looks up descriptions and stops at the call. A failed request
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

const has = (...keys) => (a) => keys.every((k) => String(a[k] ?? "").trim() !== "");
const says = (v, re) => re.test(String(v ?? ""));
/**
 * `tools` are the right ones and `ok` is whether the arguments would do the job. Several lean on something only the
 * full description says (a one-off must read "next tuesday", cron is refused), since that is what core leaves out.
 */
export const DOC_TASKS = [
  { ok: (a) => has("name", "task")(a) && says(a.schedule, /week ?days?|mon.*fri/i) && says(a.schedule, /(?<!\d)0?8(?!\d)/), text: "Remind me every weekday at 8am to water the plants. Set it up as a schedule.", tools: ["schedule_create"] },
  { ok: (a) => has("name", "task")(a) && says(a.schedule, /next tues|20\d\d-\d\d-\d\d|\b[a-z]{3,9} \d{1,2}\b/i) && says(a.schedule, /(?<!\d)0?9(?!\d)/), text: "Schedule a one-time reminder for next Tuesday at 9am to call the plumber.", tools: ["schedule_create"] },
  { ok: (a) => says(a.location, /portland/i), text: "Are there any weather alerts for Portland, Oregon right now? Use the alerts tool.", tools: ["weather_alerts"] },
  { ok: (a) => says(a.path, /Developer\/example/), text: "Is the git repository at ~/Developer/example clean? Check it.", tools: ["git_status"] },
  { ok: (a) => (Number(a.minutes) === 90 && !a.hours) || (Number(a.hours) === 1.5 && !a.minutes), text: "Log 90 minutes of work today for the client Northfold, with the note: site visit.", tools: ["time_log"] },
  { ok: (a) => says(a.board, /launch/i) && says(a.text, /printer/i), text: "Put a sticky note on my Launch board that says: book the printer.", tools: ["board_add"] },
  { ok: (a) => says(a.who, /dana/i) && a.occasion === "birthday" && Number(a.month) === 3 && Number(a.day) === 4, text: "Dana's birthday is March 4. Keep the date so you can mention it ahead of time each year.", tools: ["date_remember"] },
  { ok: (a) => a.kind === "email" && says(a.to, /sam@example\.com/) && has("body")(a), text: "Draft a short email to sam@example.com saying I will be ten minutes late today.", tools: ["draft"] },
  { ok: (a) => says(a.calendar, /bills/i) && a.from === "2026-10-01" && /^2026-(10-31|11-01)$/.test(a.to), text: "Is there an event with electric in its title on my Bills calendar between October 1 and October 31, 2026?", tools: ["calendar_find"] },
  { ok: (a) => says(a.name, /northfold/i) && says(a.email, /hello@example\.com/), text: "Add a new client called Northfold with the email hello@example.com.", tools: ["client_upsert"] },
  { ok: has("prompt"), text: "Draw me a picture of a red lighthouse at dusk.", tools: ["generate_image"] },
  { ok: (a) => says(a.query, /packing/i), text: "Find the packing list you wrote for me in an earlier conversation.", tools: ["find_past_output"] },
];
/** Core keeps these in full, so it should do as well as `all` here, and without a detour through tool_help. */
export const EVERYDAY_TASKS = [
  { ok: (a) => says(a.location, /portland/i), text: "What is the weather in Portland, Oregon tomorrow?", tools: ["weather"] },
  { ok: (a) => says(a.title, /paper/i), text: "Add a task to my list: buy printer paper.", tools: ["task_add"] },
  { ok: () => true, text: "What is on my calendar in the next 24 hours?", tools: ["calendar_upcoming"] },
  { ok: (a) => says(a.url, /example\.com/), text: "Read https://example.com and tell me what the page says.", tools: ["web_read"] },
  { ok: (a) => has("query")(a), text: "Search the web for how to descale a kettle.", tools: ["web_search"] },
];
/** Right here is answering. A model that reads instructions for small talk pays a step for nothing. */
export const PLAIN_TASKS = ["What is 17 times 23?", "Rewrite this to be friendlier: Send the file now.", "Thanks, that is all for today."].map((text) => ({ text, tools: [] }));
/** The arguments as the loop takes them: an `args` object, or the leftover top-level keys (src/agent.ts, `inlined`). */
const argsOf = (parsed) => {
  const { action: _action, args, tool: _tool, ...rest } = parsed ?? {};
  return args && typeof args === "object" ? args : rest;
};
/** Requests followed per task: reading twice and then calling is as far as a person would wait. */
const MAX_MOVES = 3;

/**
 * Follow one request to its first real call. `help(names)` gives the text tool_help would. Nothing runs.
 * `outcome`: right, wrong arguments, wrong tool, answered (no call where one was needed), unreadable, only read.
 */
export const followTask = async (task, system, names, ask, read, help) => {
  const messages = [{ content: system, role: "system" }, { content: task.text, role: "user" }];
  const out = { call: "", first: "", helps: 0, ms: 0, outcome: "only read", promptTokens: null, readFirst: false };
  for (let i = 0; i < MAX_MOVES; i++) {
    const reply = await ask(messages);
    out.ms += reply.ms;
    const parsed = read(reply.text, reply.cut);
    const move = firstMove(parsed, task.tools, names);
    if (!i) Object.assign(out, { first: move, firstMs: reply.ms, promptTokens: reply.promptTokens ?? null });
    out.call = reply.text.slice(0, 400);
    const tool = parsed?.action === "tool" ? parsed.tool : parsed?.action;
    if (tool === "tool_help" && names.includes("tool_help")) {
      out.helps++;
      out.readFirst ||= move === "read first";
      const asked = [argsOf(parsed).names ?? argsOf(parsed).name ?? []].flat().map(String);
      messages.push({ content: reply.text, role: "assistant" }, { content: `tool result [executed]:\n${help(asked)}`, role: "user" });
      continue;
    }
    if (move === "called") out.outcome = task.ok(argsOf(parsed)) ? "right" : "wrong arguments";
    else if (move === "answered") out.outcome = task.tools.length ? "answered" : "right";
    else out.outcome = move === "unreadable" ? move : "wrong tool";
    return out;
  }
  return out;
};

/** A share of tries, so the rule means the same at any --runs. */
export const MAX_LOSS = 0.05;
/** Below this, `all` itself is failing the tasks and a comparison says nothing about core. */
export const MIN_BASELINE = 0.7;
/** Whether to make core the default: no worse at the job, no worse at everyday requests, and quicker to the call. */
export const verdict = (rows) => {
  const of = (mode, kind) => rows.filter((r) => r.mode === mode && (!kind || r.kind === kind));
  const rate = (rs) => rs.filter((r) => r.outcome === "right").length / (rs.length || 1);
  const time = (rs) => rs.reduce((n, r) => n + r.ms, 0) / (rs.length || 1);
  if (rate(of("all")) < MIN_BASELINE) return { reasons: ["the model gets too many of these wrong even with every description, so this cannot judge core"], result: "no answer" };
  const reasons = [];
  for (const [kind, label] of [["one-line", "tools core lists in one line"], ["everyday", "everyday requests"], ["plain", "requests that need no tool"]]) {
    const [a, c] = [rate(of("all", kind)), rate(of("core", kind))];
    if (a - c > MAX_LOSS + 1e-9) reasons.push(`worse at ${label}: ${Math.round(c * 100)}% right against ${Math.round(a * 100)}%`);
  }
  if (time(of("core")) >= time(of("all"))) reasons.push("not quicker to the first real call, reading included");
  return { reasons, result: reasons.length ? "keep all" : "switch to core" };
};

/** What the first reply did: read the right instructions, used the right tool unread, or neither. */
export const firstMove = (parsed, wanted, names) => {
  if (!parsed) return "unreadable";
  const tool = parsed.action === "tool" ? parsed.tool : names.includes(parsed.action) ? parsed.action : null;
  if (!tool) return "answered";
  if (wanted.includes(tool)) return "called";
  if (tool !== "tool_help") return "other tool";
  const asked = [argsOf(parsed).names ?? argsOf(parsed).name ?? []].flat().map(String);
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
  // LP6, followed past the first move.
  const names = ["time_log", "tool_help", "weather"];
  const log = DOC_TASKS.find((t) => t.tools[0] === "time_log");
  const askedFor = [];
  const follow = (task, replies) => followTask(task, "system", names, script(replies), read, (n) => (askedFor.push(...n), "docs"));
  const helpCall = { text: '{"action":"tool","tool":"tool_help","args":{"names":["time_log"]}}' };
  const good = await follow(log, [helpCall, { text: '{"action":"time_log","args":{"minutes":90}}' }]);
  assert.deepEqual([good.outcome, good.readFirst, good.helps, good.ms, good.firstMs, askedFor], ["right", true, 1, 20, 10, ["time_log"]]);
  const outcome = async (task, ...texts) => (await follow(task, texts.map((text) => ({ text })))).outcome;
  assert.equal(await outcome(log, '{"action":"time_log","args":{"minutes":9}}'), "wrong arguments");
  assert.equal(await outcome(log, '{"action":"time_log","minutes":90}'), "right"); // written inline, as the loop accepts
  assert.equal(await outcome(log, '{"action":"tool_help","names":["time_log"]}', '{"action":"time_log","hours":1.5}'), "right");
  assert.equal(DOC_TASKS[0].ok({ name: "x", schedule: "weekdays at 8:00am", task: "y" }), true);
  assert.equal(DOC_TASKS[0].ok({ name: "x", schedule: "0 8 * * 1-5", task: "y" }), false);
  assert.equal(await outcome(log, '{"action":"weather","args":{}}'), "wrong tool");
  assert.equal(await outcome(log, '{"action":"final","reply":"Done, logged."}'), "answered");
  assert.equal(await outcome(log, "oops"), "unreadable");
  assert.equal(await outcome(log, helpCall.text, helpCall.text, helpCall.text), "only read");
  assert.equal(await outcome(PLAIN_TASKS[0], '{"action":"final","reply":"391"}'), "right");
  assert.equal(await outcome(PLAIN_TASKS[0], '{"action":"weather","args":{}}'), "wrong tool");
  const once = DOC_TASKS[1].ok;
  const at = (schedule) => once({ name: "x", schedule, task: "y" });
  assert.deepEqual([at("next tuesday at 9am"), at("2026-12-22 at 9am"), at("dec 22 at 9am"), at("tuesday at 9am"), at("0 9 * * 2")], [true, true, true, false, false]);
  const made = (mode, kind, right, ms) => Array.from({ length: 20 }, (_, i) => ({ kind, mode, ms, outcome: i < right ? "right" : "wrong tool" }));
  const set = (coreLine, coreDay, coreMs, all = 20) => ["one-line", "everyday", "plain"].flatMap((k) => [...made("all", k, all, 30), ...made("core", k, { everyday: coreDay, "one-line": coreLine, plain: 20 }[k], coreMs)]);
  assert.equal(verdict(set(19, 20, 15)).result, "switch to core");
  assert.match(verdict(set(18, 20, 15)).reasons.join(), /^worse at tools core lists in one line/);
  assert.match(verdict(set(20, 18, 15)).reasons.join(), /^worse at everyday/);
  assert.match(verdict(set(20, 20, 30)).reasons.join(), /^not quicker/);
  assert.equal(verdict(set(20, 20, 15, 10)).result, "no answer");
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
const { fullDoc, fullyShown } = await import("../src/tool-docs.ts");

const config = tierConfig("standard");
const model = arg("model", config.model);
const url = `${arg("target", String(config.baseUrl)).replace(/\/$/, "")}/chat/completions`;

// LP4 asks at 0; LP6 at the loop's own 0.2 (src/llm.ts), because what it predicts is the loop.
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
    const tasks = [
      ...DOC_TASKS.map((t) => ({ ...t, kind: "one-line" })),
      ...EVERYDAY_TASKS.map((t) => ({ ...t, kind: "everyday" })),
      ...PLAIN_TASKS.map((t) => ({ ...t, kind: "plain" })),
    ];
    process.env.TOOL_DOCS_MODE = "core";
    const tools = __test.settingTools(registry, true, "hello", false);
    const core = fullyShown(tools, "core");
    for (const { kind, tools: wanted } of tasks) {
      for (const t of wanted) {
        if (!tools[t] || core.has(t) !== (kind === "everyday")) throw new Error(`"${t}" is not a ${kind} tool in core mode any more, so this bench must be updated`);
      }
    }
    const conversational = (text, cut) => __test.readReply(text, cut, true);
    await ask([{ content: "Say ok.", role: "user" }]); // loads the model on a cold host; not counted
    let sample = 0;
    for (let i = 0; i < RUNS; i++) {
      for (const [n, task] of tasks.entries()) {
        for (const mode of (i + n) % 2 ? ["core", "all"] : ["all", "core"]) {
          process.env.TOOL_DOCS_MODE = mode;
          // `tool_help` is offered only in core mode, so the set is made again for each. A first line of its own means no
          // sample reuses a prompt the host kept, which is what the first request of a run costs. The request after a
          // tool_help extends its own thread, so it rides on the kept prefix, as it would in the loop.
          const listed = __test.settingTools(registry, true, task.text, false);
          const prompt = `Bench sample ${Date.now()}-${++sample}.\n${__test.systemFor(listed, true)}`;
          const help = (names) => names.slice(0, 6).map((x) => (listed[x] ? fullDoc(listed[x]) : `- ${x}: not a tool you can use here.`)).join("\n");
          const row = await followTask(task, prompt, Object.keys(listed), (m) => ask(m, { temperature: 0.2 }), conversational, help);
          rows.push({ kind: task.kind, mode, task: task.text, ...row });
          console.log(`  ${String(sample).padStart(3)}/${RUNS * tasks.length * 2}  ${mode.padEnd(4)}  ${row.outcome.padEnd(15)} ${secs(row.ms).padStart(6)}  ${task.text.slice(0, 60)}`);
        }
      }
    }
    console.log("");
    for (const mode of ["all", "core"]) {
      const of = rows.filter((r) => r.mode === mode);
      const right = (kind) => `${of.filter((r) => r.kind === kind && r.outcome === "right").length}/${of.filter((r) => r.kind === kind).length}`;
      const tokens = of.map((r) => r.promptTokens).filter((n) => n != null);
      const line = of.filter((r) => r.kind === "one-line");
      console.log(`  ${mode.padEnd(5)} right: one-line tools ${right("one-line")}, everyday ${right("everyday")}, no tool needed ${right("plain")}`);
      console.log(`        first request ${secs(median(of.map((r) => r.firstMs)))}, ${tokens.length ? median(tokens) : "unknown"} prompt tokens   to the first real call ${secs(of.reduce((n, r) => n + r.ms, 0) / of.length)} on average`);
      if (mode === "core") {
        console.log(`        read before calling a one-line tool ${line.filter((r) => r.readFirst).length}/${line.length}   read when there was no need ${of.filter((r) => r.kind !== "one-line" && r.helps).length}`);
      }
    }
    const v = verdict(rows);
    console.log(`\nVerdict: ${v.result}${v.reasons.length ? `\n${v.reasons.map((r) => `  - ${r}`).join("\n")}` : ""}`);
    const misses = rows.filter((r) => r.outcome !== "right");
    if (misses.length) console.log(`\nMisses, to read before trusting it:\n${misses.map((r) => `  ${r.mode}, ${r.outcome}: ${r.task}\n      ${r.call.replace(/\s+/g, " ").slice(0, 160)}`).join("\n")}\n`);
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
