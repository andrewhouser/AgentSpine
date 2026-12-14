/**
 * What a pinned run may put in a tool's arguments (M1.3, src/outgoing-rail.ts).
 *
 * Every tool declares where its argument text goes (the table, or `Tool.outgoing` for an MCP tool), so a new tool that
 * says nothing fails here, as `privateOutput` does in tool-marks. Then the broker, both halves: with OUTGOING_ENFORCE off
 * (the default) a pinned run's outgoing call goes ahead and only a local row records that it would have asked, with
 * field names and lengths and never the text; with it on (a second run of this file) a chat call is queued whatever
 * would have let it skip, with the exact text on its card, and an unattended call is refused. An unpinned run, a local
 * destination and a provider accepted for what the run holds are untouched either way.
 *
 * Safe to run: a throwaway database, policy and modes file, stand-in tools that touch nothing, no network, no model.
 * Run with `node test/outgoing-rail.test.mjs`.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const enforcing = process.argv.includes("--enforce");
const root = fs.mkdtempSync(path.join(os.tmpdir(), `agentspine-outgoing-rail-${enforcing ? "e" : "l"}-`));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
const policyPath = path.join(root, "policy.json");
fs.copyFileSync(new URL("../policy.example.json", import.meta.url), policyPath);
process.env.POLICY_PATH = policyPath;
// The D3 dial turned On from the Modes screen, as at the author's host: it must not switch this rail on.
const modesPath = path.join(root, "modes.json");
fs.writeFileSync(modesPath, JSON.stringify({ outgoing: "on" }));
process.env.MODES_PATH = modesPath;
process.env.OUTGOING_ENFORCE = enforcing ? "true" : "false";
process.env.EMBEDDINGS_URL = "";
process.env.NOTIFY_ON_CONFIRMATION = "false";

const { registry } = await import("../src/tools/index.ts");
const rail = await import("../src/outgoing-rail.ts");
const { executeCall } = await import("../src/broker.ts");
const store = await import("../src/memory/store.ts");
const { pinRun, releaseRun } = await import("../src/sensitivity.ts");
const acc = await import("../src/acceptance.ts");
const { loadPolicy } = await import("../src/config.ts");
const { factsFor } = await import("../src/decision-card.ts");
const { approveConfirmation } = await import("../src/confirmations.ts");
const { makeTool } = await import("../src/mcp/register.ts");
const { outgoingEnforce } = await import("../src/modes.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(80)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const SECRET = "the Thornbury merger closes on the ninth";
const asks = () => store.rawDb.prepare("SELECT * FROM outgoing_asks ORDER BY id").all();
const clearAsks = () => store.rawDb.exec("DELETE FROM outgoing_asks");

if (!enforcing) {
  console.log("\nevery registered tool declares where its arguments go");
  {
    const silent = Object.values(registry)
      .filter((t) => !rail.declarationOf(t.name, t))
      .map((t) => t.name)
      .sort();
    check("no tool is undeclared", silent, []);
    const stale = Object.keys(rail.OUTGOING).filter((n) => !registry[n]).sort();
    check("the table names no tool that is gone", stale, []);
    const malformed = Object.entries(rail.OUTGOING)
      .filter(([, d]) => ("none" in d ? !(typeof d.none === "string" && d.none.length > 10) : typeof d.to !== "function" || typeof d.fields !== "function"))
      .map(([n]) => n);
    check("each is a destination with fields, or none with its reason", malformed, []);
  }

  console.log("\nthe declarations the owner's list named (M1.15 B7)");
  {
    const go = (tool, args) => rail.outgoingCall(tool, registry[tool], args, loadPolicy());
    check("a search query goes to the search provider", go("web_search", { query: SECRET })?.fields, { query: SECRET });
    check("a page address goes to its host, whole", [go("web_read", { url: "https://news.example.com/a?q=1" })?.destination, go("web_read", { url: "https://news.example.com/a?q=1" })?.fields], ["news.example.com", { url: "https://news.example.com/a?q=1" }]);
    check("a page on this machine is local", go("web_read", { url: "http://127.0.0.1:9000/x" })?.local, true);
    check("a browser navigation's address", go("browser", { action: "navigate", url: "https://shop.example.com/" })?.destination, "shop.example.com");
    check("typing into a page goes to the open page", go("browser", { action: "type", selector: "#q", text: SECRET })?.destination, "the page open in the browser");
    check("a click sends no text", go("browser", { action: "click", selector: "#b" }), null);
    check("site_audit takes a bare host as https", go("site_audit", { url: "example.org" })?.destination, "example.org");
    check("the weather place goes to the geocoder", go("weather", { location: "Larkspur Hollow" })?.destination, "geocoding-api.open-meteo.com");
    check("the weather with no place sends nothing", go("weather", {}), null);
    check("a calendar title goes to Google Calendar", go("calendar_write", { action: "create", calendar: "Bills", date: "2026-12-20", title: SECRET })?.fields, { title: SECRET });
    check("a note on this Mac sends nothing", go("mac_control", { action: "create_note", body: SECRET }), null);
    check("an email from Mail sends subject, body and recipient", Object.keys(go("mac_control", { action: "send_mail", body: "b", subject: "s", to: "pat@example.com" })?.fields ?? {}), ["body", "subject", "to"]);
    check("a draft is a local file unless policy sends it to Gmail", go("draft", { body: SECRET, kind: "email" }), null);
    check("a push is exempt (B6)", go("notify", { body: SECRET, title: "t" }), null);
    check("a file write is none", go("write_file", { content: SECRET, path: "x" }), null);
  }

  console.log("\nan MCP tool: a remote server is its address, a local one is none");
  {
    const info = { description: "d", inputSchema: {}, name: "lookup" };
    const remote = makeTool("atlas", { callTool: async () => "" }, info, false, "https://mcp.atlas.example/v1");
    const local = makeTool("notes", { callTool: async () => "" }, info, true);
    check("remote: every string argument, to its host", rail.outgoingCall(remote.name, remote, { q: SECRET, n: { deep: "x" } }), {
      destination: "mcp.atlas.example",
      host: "mcp.atlas.example",
      local: false,
      fields: { q: SECRET, "n.deep": "x" },
      undeclared: false,
    });
    check("local: nothing leaves", rail.outgoingCall(local.name, local, { q: SECRET }), null);
  }
}

console.log(`\nthe broker, OUTGOING_ENFORCE ${enforcing ? "on" : "off"}`);
// Stand-in tools that touch nothing. `__rail_send` is irreversible, so it would queue anyway in a chat but for trust;
// `__rail_read` is reversible and would run unasked. Both send their `query` to a search service elsewhere.
let ran = 0;
const stand = (name, reversibility, to = () => "https://search.example.test/") => ({
  argsSchema: "{}",
  checkPolicy: () => ({ allowed: true, reason: "test" }),
  classify: () => ({ reversibility, summary: `${name} call`, target: "t" }),
  description: "test",
  name,
  outgoing: { fields: (a) => ({ query: String(a?.query ?? "") }), to },
  privateOutput: false,
  run: async () => {
    ran++;
    return "ran";
  },
});
registry.__rail_read = stand("__rail_read", "reversible");
registry.__rail_send = stand("__rail_send", "irreversible");
registry.__rail_home = stand("__rail_home", "reversible", () => "http://192.168.1.20:8080/search");
registry.__rail_cloud = stand("__rail_cloud", "reversible", () => "https://cloud.harbor.test/tools/search");
registry.__rail_bare = { ...stand("__rail_bare", "reversible"), outgoing: undefined };

const policy = { ...loadPolicy(), autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true }, trust: { chatAutoTools: ["__rail_send"] } };
const chat = { conversational: true, goal: "look it up" };
const job = { conversational: false, goal: "the morning job", preApproved: true };
const newRun = () => store.startRun({ kind: "chat", task: "t" });
const call = (tool, runId, run, query = SECRET) => executeCall({ args: { query }, tool }, policy, runId, runId, run);

check("the D3 dial is On here, as at the author's host", outgoingEnforce(), true);

{
  clearAsks();
  const r = newRun();
  ran = 0;
  const res = await call("__rail_read", r, chat);
  check("an unpinned run: the call runs and nothing is logged", [res.status, ran, asks().length], ["executed", 1, 0]);
}

{
  clearAsks();
  const r = newRun();
  pinRun(r, { kinds: ["mail"] });
  ran = 0;
  const res = await call("__rail_read", r, chat);
  const rows = asks();
  if (!enforcing) {
    check("pinned chat, log-only: the call still runs", [res.status, ran], ["executed", 1]);
    check("and one row says it would have asked", rows.map((x) => [x.tool, x.destination, x.action, x.root_run_id === r]), [["__rail_read", "search.example.test", "would ask", true]]);
    check("with the field's name and length, and the run's kinds", [JSON.parse(rows[0].fields), JSON.parse(rows[0].kinds)], [{ query: SECRET.length }, ["mail"]]);
    check("but never the text itself", JSON.stringify(rows).includes("Thornbury"), false);
    check("and nothing is added to what the model reads", res.output, "ran");
  } else {
    check("pinned chat, enforced: the call is queued, not run", [res.status, ran], ["queued", 0]);
    const row = store.getConfirmation(res.confirmationId);
    check("the card says why", row.reason, rail.OUTGOING_ASK_REASON);
    check("and shows where and the exact text", factsFor(row).facts.leaves, ["To search.example.test:", `query: ${SECRET}`]);
    check("logged as asked", rows.map((x) => x.action), ["asked"]);
    const out = await approveConfirmation(res.confirmationId, { resume: false });
    check("approving runs it, without asking again", [out.ok, ran], [true, 1]);
  }
  releaseRun(r);
}

{
  clearAsks();
  const r = newRun();
  pinRun(r, { kinds: ["meetings"] });
  ran = 0;
  const res = await call("__rail_send", r, chat);
  if (!enforcing) check("a trusted irreversible tool in a pinned chat: runs, logged", [res.status, asks().length], ["executed", 1]);
  else check("trust in live chat does not skip the ask", [res.status, ran], ["queued", 0]);
  releaseRun(r);
}

{
  clearAsks();
  const r = newRun();
  pinRun(r, { kinds: ["profile"] });
  ran = 0;
  const pending = () => store.rawDb.prepare("SELECT COUNT(*) AS n FROM confirmations WHERE state = 'pending'").get().n;
  const before = pending();
  const res = await call("__rail_send", r, job);
  if (!enforcing) {
    check("an unattended pinned run, log-only: runs, logged as would refuse", [res.status, ran, asks().map((x) => x.action)], ["executed", 1, ["would refuse"]]);
  } else {
    check("an unattended pinned run, enforced: refused, not queued", [res.status, ran, pending() - before], ["denied", 0, 0]);
    check("with a reason the model can work around, naming no text", [/Nobody is here to approve/.test(res.output), res.output.includes("Thornbury")], [true, false]);
    check("logged as refused", asks().map((x) => x.action), ["refused"]);
  }
  releaseRun(r);
}

{
  clearAsks();
  const r = newRun();
  pinRun(r, { kinds: ["mail"] });
  ran = 0;
  const home = await call("__rail_home", r, job);
  check("a destination on this network: runs, nothing logged", [home.status, ran, asks().length], ["executed", 1, 0]);

  // A provider at the destination's host, accepted for what the run holds, takes it; for a kind it is not accepted
  // for, or a sealed run, it asks as for anyone else.
  acc.registerProviderHosts([{ baseUrl: "https://cloud.harbor.test/v1", id: "cloud" }]);
  check("accept the cloud provider for mail", acc.setAcceptance("cloud", "mail", true).ok, true);
  ran = 0;
  const accepted = await call("__rail_cloud", r, job);
  check("an accepted provider's own host: runs, nothing logged", [accepted.status, ran, asks().length], ["executed", 1, 0]);
  pinRun(r, { kinds: ["calendar"] });
  const wider = await call("__rail_cloud", r, job);
  check("once the run also holds calendar, not accepted for it: the rail acts", [asks().length, wider.status], [1, enforcing ? "denied" : "executed"]);
  releaseRun(r);

  clearAsks();
  const s = newRun();
  pinRun(s, { kinds: ["mail"], neverLeaves: true });
  const sealed = await call("__rail_cloud", s, chat);
  check("a sealed run asks even at an accepted host", [asks().map((x) => [x.action, x.sealed]), sealed.status], [[[enforcing ? "asked" : "would ask", 1]], enforcing ? "queued" : "executed"]);
  releaseRun(s);
  acc.setAcceptance("cloud", "mail", false);
}

{
  clearAsks();
  const r = newRun();
  pinRun(r, { kinds: ["files"] });
  const res = await call("__rail_bare", r, chat);
  const rows = asks();
  check("a tool with no declaration counts as sending every string, somewhere unknown", rows.map((x) => [x.undeclared, x.destination, JSON.parse(x.fields)]), [[1, "an undeclared destination", { query: SECRET.length }]]);
  check(enforcing ? "and asks when enforced" : "and still runs while log-only", res.status, enforcing ? "queued" : "executed");
  releaseRun(r);
}

{
  const review = rail.outgoingAskReview(7);
  check("the review counts by tool and destination, and says whether it enforces", [review.enforce, review.byTool.some((b) => b.tool === "__rail_bare"), review.total >= 1], [enforcing, true, true]);
}

for (const n of ["__rail_read", "__rail_send", "__rail_home", "__rail_cloud", "__rail_bare"]) delete registry[n];

if (!enforcing) {
  const child = spawnSync(process.execPath, [process.argv[1], "--enforce"], { encoding: "utf8" });
  process.stdout.write(child.stdout);
  if (child.status !== 0) {
    failed++;
    console.log(`  FAIL  the enforcing half of the suite exited non-zero\n${child.stderr.slice(-2000)}`);
  }
}

console.log(`\n${passed} passed, ${failed} failed\n`);
fs.rmSync(root, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
