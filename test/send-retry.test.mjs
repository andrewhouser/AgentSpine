/**
 * Sending a message is safe to retry (M0.11).
 *
 * A send whose reply is lost (cellular, Tailscale) used to come back as a second run when the client sent it
 * again: model time, cloud spend, a second card. The client now gives each message an id and keeps it through
 * that message's retries, and the server's unique index on (conversation_id, client_message_id) answers a repeat
 * with the first run. These start the real dashboard on a free port against a throwaway database that is seeded
 * in the shape it had before the column, so the upgrade is exercised too, and a stand-in model on another free
 * port answers every run at once. They count run rows, not response bodies, because a second row is the bug.
 *
 * Also here: a repeated confirmation answer starts no second run, and the web client's retry helper.
 *
 * Run with `node test/send-retry.test.mjs`.
 */
import "./helpers/example-policy.mjs";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-send-retry-"));
const DB = path.join(root, "t.db");
const TOKEN = "test-token-not-a-real-one";

// A database from before the column: the oldest shape of the two tables this touches, with one turn in it.
{
  const old = new DatabaseSync(DB);
  old.exec(`
    CREATE TABLE conversations (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, title TEXT,
      created TEXT NOT NULL, updated TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started TEXT NOT NULL, finished TEXT, status TEXT,
      kind TEXT, task TEXT, schedule_id INTEGER, conversation_id INTEGER, note TEXT);
    INSERT INTO conversations (title, created, updated) VALUES ('An old thread', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    INSERT INTO runs (started, finished, status, kind, task, conversation_id)
      VALUES ('2026-01-01T00:00:00Z', '2026-01-01T00:00:01Z', 'ok', 'chat', 'An old question', 1);
  `);
  old.close();
}

// A model that answers every call at once.
const model = http.createServer((req, res) => {
  req.on("data", () => {});
  req.on("end", () => {
    const content = '{"action":"final","reply":"done","summary":"done"}';
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content, role: "assistant" } }], usage: { total_tokens: 1 } }));
  });
});
await new Promise((r) => model.listen(0, "127.0.0.1", r));

// A free port for the dashboard, never 8787: bind port 0, note what it got, let it go.
const PORT = await new Promise((resolve) => {
  const probe = http.createServer();
  probe.listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

process.env.SPINE_DB_PATH = DB;
process.env.DASHBOARD_PORT = String(PORT);
process.env.DASHBOARD_HOST = "127.0.0.1";
process.env.DASHBOARD_TOKEN = TOKEN;
process.env.LOCAL_LLM_URL = `http://127.0.0.1:${model.address().port}/v1`;
process.env.LOCAL_MODEL = "test-local";
process.env.FAST_LLM_URL = "";
process.env.OPENAI_API_KEY = "";
process.env.LLM_RETRIES = "0";
process.env.EMBEDDINGS_URL = "";
// The old turn above is dated 2026-01-01, and the server prunes old runs as it starts: at the default 90 days it
// deletes the row this suite checks, unless the machine's .env keeps runs longer. 0 keeps them forever.
process.env.RUN_RETENTION_DAYS = "0";
process.env.NOTIFY_ON_CONFIRMATION = "false";
process.env.NOTIFY_ON_FAILURE = "false"; // a real push from a test would land on this Mac
process.env.CHAT_AUTO_TITLE = "false";
process.env.REFLECT_ENABLED = "false";
process.env.APNS_KEY_PATH = "";
process.env.APNS_KEY_ID = "";
process.env.APNS_TEAM_ID = "";
process.env.APNS_BUNDLE_ID = "";

await import("../src/server.ts");
const store = await import("../src/memory/store.ts");
const { registry } = await import("../src/tools/index.ts");
const { newClientMessageId, sendWithRetry } = await import("../web/src/lib/clientMessage.ts");
const { rawDb } = store;

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(62)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
};

const base = `http://127.0.0.1:${PORT}`;
const call = async (method, route, body) => {
  const res = await fetch(base + route, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Dashboard-Token": TOKEN },
    method,
  });
  return { json: await res.json().catch(() => null), status: res.status };
};
const send = (conversationId, body) => call("POST", `/api/conversations/${conversationId}/messages`, body);
const runsIn = (conversationId, kind = null) =>
  Number(
    rawDb
      .prepare("SELECT COUNT(*) AS n FROM runs WHERE conversation_id = ? AND (? IS NULL OR kind = ?)")
      .get(conversationId, kind, kind).n,
  );
// Every run started here finishes against the stand-in model; wait for them so the process exits on a quiet queue.
const settle = async () => {
  for (let i = 0; i < 200; i++) {
    const open = rawDb.prepare("SELECT COUNT(*) AS n FROM runs WHERE finished IS NULL").get().n;
    if (!open) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("runs did not finish");
};

await new Promise((r) => setTimeout(r, 150));

console.log("\nUPGRADE — an old database gains the column and the unique index");
{
  const cols = rawDb.prepare("PRAGMA table_info(runs)").all().map((c) => c.name);
  check("runs has client_message_id", cols.includes("client_message_id"), true);
  const index = rawDb.prepare("PRAGMA index_list(runs)").all().find((i) => i.name === "idx_runs_client_message");
  check("the index exists and is unique", index?.unique, 1);
  const indexed = rawDb.prepare("PRAGMA index_info(idx_runs_client_message)").all().map((c) => c.name);
  check("on (conversation_id, client_message_id)", indexed, ["conversation_id", "client_message_id"]);
  const old = rawDb.prepare("SELECT task, client_message_id FROM runs WHERE id = 1").get();
  check("the old turn is kept, with no key", [old.task, old.client_message_id], ["An old question", null]);
}

const conv = (await call("POST", "/api/conversations", {})).json.id;
const other = (await call("POST", "/api/conversations", {})).json.id;

console.log("\nA REPEAT — answered with the first run, and nothing new is started");
{
  const key = "4F2C9A1E-7B3D-4C8E-9A10-2B3C4D5E6F70"; // Swift's UUID().uuidString is upper case
  const first = await send(conv, { clientMessageId: key, task: "How tall is the Larchmont water tower?" });
  check("the first send is accepted", first.status, 202);
  const again = await send(conv, { clientMessageId: key, task: "How tall is the Larchmont water tower?" });
  check("the repeat is accepted the same way", again.status, 202);
  check("with the first run's id", again.json, first.json);
  check("one run in the thread, so one user message", runsIn(conv), 1);
  await settle();
  const late = await send(conv, { clientMessageId: key, task: "How tall is the Larchmont water tower?" });
  check("a repeat after the run finished still lands on it", late.json.runId, first.json.runId);
  check("and still one run", runsIn(conv), 1);
  const thread = (await call("GET", `/api/conversations/${conv}`)).json;
  check("the thread shows one turn", thread.turns.length, 1);
}

console.log("\nAT ONCE — five copies arriving together still make one run");
{
  const key = newClientMessageId();
  const before = runsIn(conv);
  const all = await Promise.all(Array.from({ length: 5 }, () => send(conv, { clientMessageId: key, task: "Five taps" })));
  check("every copy is accepted", all.map((r) => r.status), [202, 202, 202, 202, 202]);
  check("all name the same run", new Set(all.map((r) => r.json.runId)).size, 1);
  check("one new run", runsIn(conv) - before, 1);
}

console.log("\nSCOPE — the same id in another conversation is another message");
{
  const key = newClientMessageId();
  const a = await send(conv, { clientMessageId: key, task: "Same words" });
  const b = await send(other, { clientMessageId: key, task: "Same words" });
  check("two different runs", a.json.runId !== b.json.runId, true);
  check("each in its own thread", [a.json.conversationId, b.json.conversationId], [conv, other]);
}

console.log("\nNO KEY — exactly as before: every send is a new run");
{
  const before = runsIn(conv);
  const a = await send(conv, { task: "No key" });
  const b = await send(conv, { task: "No key" });
  check("both accepted", [a.status, b.status], [202, 202]);
  check("two runs", runsIn(conv) - before, 2);
  check("the response shape is unchanged", Object.keys(a.json).sort(), ["conversationId", "runId"]);
}

console.log("\nBAD KEYS — refused before anything starts");
{
  const before = runsIn(conv);
  for (const [label, clientMessageId] of [
    ["too short", "abc"],
    ["too long", "a".repeat(65)],
    ["spaces and punctuation", "not a key; drop table"],
    ["a number", 12345678],
    ["null", null],
    ["empty", ""],
  ]) {
    const r = await send(conv, { clientMessageId, task: "Bad key" });
    check(`${label}: 400`, r.status, 400);
  }
  check("no run was started", runsIn(conv), before);
}

await settle();

console.log("\nCONFIRMATIONS — answering twice starts one resumed turn");
{
  // A stand-in for an irreversible tool, counted.
  let ran = 0;
  registry.retry_probe = {
    argsSchema: "{}",
    checkPolicy: () => ({ allowed: true }),
    classify: () => ({ reversibility: "irreversible", target: "probe" }),
    description: "test only",
    name: "retry_probe",
    run: async () => {
      ran++;
      await new Promise((r) => setTimeout(r, 25));
      return "probe ran";
    },
  };
  const thread = (await call("POST", "/api/conversations", {})).json.id;
  const asked = (await send(thread, { clientMessageId: newClientMessageId(), task: "Do the thing" })).json.runId;
  await settle();

  const id = store.queueConfirmation({ args: {}, tool: "retry_probe" }, "PROBE", asked);
  const first = await call("POST", `/api/confirmations/${id}/approve`, {});
  const again = await call("POST", `/api/confirmations/${id}/approve`, {});
  check("the first approval runs it", first.json.ok, true);
  check("the repeat is a no-op that says so", [again.status, again.json.ok, /already 'done'/.test(again.json.message)], [200, false, true]);
  check("the tool ran once", ran, 1);
  check("one resumed turn", runsIn(thread, "approval"), 1);

  const together = store.queueConfirmation({ args: {}, tool: "retry_probe" }, "PROBE", asked);
  const pair = await Promise.all([
    call("POST", `/api/confirmations/${together}/approve`, {}),
    call("POST", `/api/confirmations/${together}/approve`, {}),
  ]);
  check("two at once: one ok", pair.filter((r) => r.json.ok).length, 1);
  check("the tool ran once more", ran, 2);
  check("one more resumed turn", runsIn(thread, "approval"), 2);

  const no = store.queueConfirmation({ args: {}, tool: "retry_probe" }, "PROBE", asked);
  const r1 = await call("POST", `/api/confirmations/${no}/reject`, { reason: "not now" });
  const r2 = await call("POST", `/api/confirmations/${no}/reject`, { reason: "not now" });
  check("a repeated rejection is a no-op", [r1.json.ok, r2.json.ok], [true, false]);
  check("the tool did not run", ran, 2);
  check("one resumed turn for the rejection", runsIn(thread, "approval"), 3);
  await settle();
}

console.log("\nWEB CLIENT — one id per message, retried only when no reply came back");
{
  const id = newClientMessageId();
  check("a fresh id passes the server's check", /^[A-Za-z0-9_-]{8,64}$/.test(id), true);
  check("and is new each time", newClientMessageId() !== id, true);

  let tries = 0;
  const result = await sendWithRetry(
    async () => {
      if (++tries < 3) throw new TypeError("Failed to fetch");
      return "ok";
    },
    [1, 1],
    async () => {},
  );
  check("a lost reply is retried until it lands", [result, tries], ["ok", 3]);

  // The real `api.sendMessage`, with the browser's fetch and storage stood in: the first try lands, its reply is lost.
  const realFetch = globalThis.fetch;
  globalThis.localStorage = { getItem: () => TOKEN };
  const bodies = [];
  // The server runs in this process too, and its calls to the stand-in model go through fetch: only the page's own
  // relative calls are the browser's.
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("/")) return realFetch(url, init);
    bodies.push(JSON.parse(init.body));
    const res = await realFetch(base + url, init);
    // The first try reaches the server and starts its run; only the reply is lost on the way back.
    if (bodies.length === 1) throw new TypeError("Failed to fetch");
    return res;
  };
  const { api } = await import("../web/src/lib/api.ts");
  const before = runsIn(conv);
  const sent = await api.sendMessage(conv, "Sent from the web");
  const again = await api.sendMessage(conv, "Sent from the web");
  globalThis.fetch = realFetch;
  check("the web send retried after the lost reply", bodies.length, 3);
  check("its retry carried the same id", bodies[0].clientMessageId === bodies[1].clientMessageId, true);
  check("the next message got a new one", bodies[2].clientMessageId !== bodies[1].clientMessageId, true);
  check("two messages, two runs: the retry made none", [runsIn(conv) - before, sent.runId !== again.runId], [2, true]);
  await settle();

  let httpTries = 0;
  const httpError = await sendWithRetry(
    async () => {
      httpTries++;
      throw new Error("task required");
    },
    [1, 1],
    async () => {},
  ).catch((e) => e.message);
  check("an answer from the server is not retried", [httpError, httpTries], ["task required", 1]);

  let downTries = 0;
  const down = await sendWithRetry(
    async () => {
      downTries++;
      throw new TypeError("Failed to fetch");
    },
    [1, 1],
    async () => {},
  ).catch((e) => e.message);
  check("an outage gives up after the last delay", [down, downTries], ["Failed to fetch", 3]);
}

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
