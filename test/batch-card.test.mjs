/**
 * One card for many (PLAN-open-work section 16, A3).
 *
 * A tool that declares a batch argument (`gmail_triage`'s message ids) queues one card listing every item,
 * and the person may take rows off before approving. The rules this holds:
 *   - the card's rows come from the call's own arguments, in order, never from the stored labels;
 *   - an answer must name every row as kept or taken off, so a card cannot hide a row, and a row the card
 *     never showed voids the answer (the row stays pending, nothing runs);
 *   - an approval only narrows: the call runs on the kept rows in their queued order;
 *   - labels are best effort: a slow or failing lookup leaves the card showing the items themselves.
 *
 * Run with `node test/batch-card.test.mjs`. No network: the labels come from a stand-in.
 */
import "./helpers/example-policy.mjs";
import os from "node:os";
import path from "node:path";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-batch-card-${process.pid}-${Date.now()}.db`);
process.env.CONFIRM_EXPIRE_AFTER_MIN = "1440";
process.env.EMBEDDINGS_URL = "";
process.env.NOTIFY_ON_CONFIRMATION = "false";

const store = await import("../src/memory/store.ts");
const { approveConfirmation, narrowBatch } = await import("../src/confirmations.ts");
const { batchLabels, executeCall } = await import("../src/broker.ts");
const { batchRows, decisionCard } = await import("../src/decision-card.ts");
const { describeMessages, gmailTriage, rowLabel } = await import("../src/tools/gmail-triage.ts");
const { registry } = await import("../src/tools/index.ts");
const { loadPolicy } = await import("../src/config.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(70)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
};

const BATCH = { batch: { arg: "ids" } };
const ARGS = { action: "trash", ids: ["m1", "m2", "m3", "m4"] };

console.log("\nNARROWING — an answer must account for every row, and only narrows");
{
  check("no answer: the call as queued", narrowBatch(BATCH, ARGS, undefined, undefined).args, ARGS);
  const n = narrowBatch(BATCH, ARGS, ["m4", "m1"], ["m3", "m2"]);
  check("rows taken off: the rest run, in their queued order", [n.args, n.dropped, n.kept, n.of], [{ action: "trash", ids: ["m1", "m4"] }, ["m2", "m3"], 2, 4]);
  check("everything kept is the call as queued", narrowBatch(BATCH, ARGS, ARGS.ids, []).args, ARGS);
  const err = (keep, drop, tool = BATCH, args = ARGS) => "error" in narrowBatch(tool, args, keep, drop);
  check("a row the answer leaves out voids it (a hidden row)", err(["m1", "m2"], ["m3"]), true);
  check("a row the call does not hold voids it (an added row)", err(["m1", "m2", "m3", "m4", "m5"], []), true);
  check("a row both kept and taken off voids it", err(["m1", "m2", "m3", "m4"], ["m4"]), true);
  check("a row named twice voids it", err(["m1", "m1", "m2", "m3", "m4"], []), true);
  check("nothing kept is a rejection, not an approval", err([], ARGS.ids), true);
  check("rows that are not strings void it", err([1, 2, 3, 4], []), true);
  check("a tool with no batch cannot be narrowed", err(["m1"], ["m2", "m3", "m4"], {}), true);
  check("nor a call whose batch argument is not a list", err(["m1"], [], BATCH, { ids: "m1" }), true);
}

console.log("\nLABELS — best effort, and only ever a label");
{
  const slow = { batch: { arg: "ids", describe: () => new Promise((r) => setTimeout(() => r({ a: "late" }), 200)) } };
  check("a slow lookup gives none", await batchLabels(slow, { ids: ["a", "b"] }, 20), null);
  const broken = { batch: { arg: "ids", describe: async () => { throw new Error("no token"); } } };
  check("a failing lookup gives none", await batchLabels(broken, { ids: ["a", "b"] }), null);
  const one = { batch: { arg: "ids", describe: async () => ({ a: "x" }) } };
  check("one item is not a batch", await batchLabels(one, { ids: ["a"] }), null);
  const messy = { batch: { arg: "ids", describe: async () => ({ a: "Line one\nline two", b: "x".repeat(300), z: "not on the card" }) } };
  const got = await batchLabels(messy, { ids: ["a", "b"] });
  check("labels are flattened, clipped, and only for the call's items", [got.a, got.b.length, "z" in got], ["Line one line two", 140, false]);
  check("a sender's row: display name, then subject", rowLabel({ from: '"Sam Rivera" <sam@example.com>', subject: "Lease\n renewal" }), "Sam Rivera — Lease renewal");
  check("a bare address, and no subject", rowLabel({ from: "promo@shop.example", subject: "" }), "promo@shop.example — no subject");
  check("labels come from the read lookup, one per message found", await describeMessages(["a", "b"], async () => ({ a: { from: "A <a@x.example>", subject: "Hi" } })), { a: "A — Hi" });
  check("gmail_triage declares its ids as the batch", gmailTriage.batch?.arg, "ids");
}

console.log("\nEND TO END — queued by the broker, shown whole, approved in part");
{
  let ran = [];
  registry.__batch_probe = {
    argsSchema: "{}",
    batch: { arg: "ids", describe: async (ids) => Object.fromEntries(ids.filter((i) => i !== "m3").map((i) => [i, `Sender ${i} — Subject`])) },
    checkPolicy: () => ({ allowed: true, reason: "test" }),
    classify: (a) => ({ reversibility: "irreversible", summary: `Trash ${a.ids.length} messages`, target: "probe" }),
    description: "test only",
    name: "__batch_probe",
    run: async (a) => {
      ran = [...a.ids];
      return `trashed ${a.ids.join(", ")}`;
    },
  };
  const r = await executeCall({ args: ARGS, tool: "__batch_probe" }, loadPolicy(), null);
  const id = r.confirmationId;
  check("an irreversible batch queues one card", [r.status, typeof id], ["queued", "number"]);
  const card = decisionCard(id);
  check(
    "the card lists every row from the call, labelled where the lookup found one",
    card.batch.rows,
    [
      { key: "m1", label: "Sender m1 — Subject" },
      { key: "m2", label: "Sender m2 — Subject" },
      { key: "m3", label: null },
      { key: "m4", label: "Sender m4 — Subject" },
    ],
  );
  // Stored labels that disagree with the call cannot add or hide a row: the rows are the args.
  store.rawDb.prepare("UPDATE confirmations SET rows = ? WHERE id = ?").run(JSON.stringify({ m1: "a", extra: "smuggled" }), id);
  check("labels never add a row", decisionCard(id).batch.rows.map((x) => x.key), ["m1", "m2", "m3", "m4"]);

  const stale = await approveConfirmation(id, { drop: ["m2"], keep: ["m1", "m3"], resume: false });
  check("an answer missing a row runs nothing and leaves it pending", [stale.ok, ran, store.getConfirmation(id).state], [false, [], "pending"]);

  const ok = await approveConfirmation(id, { drop: ["m2", "m3"], keep: ["m1", "m4"], resume: false });
  check("the kept rows ran, and only those", [ok.ok, ran], [true, ["m1", "m4"]]);
  check("the record says what was taken off", store.getConfirmation(id).result.split("\n")[0], "Approved 2 of 4; taken off the card: m2, m3.");

  const whole = await executeCall({ args: ARGS, tool: "__batch_probe" }, loadPolicy(), null);
  await approveConfirmation(whole.confirmationId, { resume: false });
  check("an ordinary approval runs the whole call, as before", ran, ARGS.ids);

  check("a non-batch call has no rows", batchRows({ args: JSON.stringify(ARGS), rows: null, tool: "race_probe_none" }), null);
  delete registry.__batch_probe;
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
