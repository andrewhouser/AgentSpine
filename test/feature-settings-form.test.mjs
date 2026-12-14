/**
 * The Features form's helpers (web/src/lib/featureSettings.ts, M3.9): an input's text becomes the value the
 * server takes, or a reason it cannot; only changed fields are sent, so a value still coming from .env is not
 * copied into the file by an unrelated save; and secrets are described without their values. Names invented.
 *
 * Run with `node test/feature-settings-form.test.mjs`.
 */
const { changes, fromDraft, pendingField, secretLine, showValue, sourceLine, toDraft } = await import("../web/src/lib/featureSettings.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const field = (type, extra = {}) => ({ default: null, describe: "d", key: "k", next: null, running: null, saved: null, source: "default", type, ...extra });

console.log("\nA FIELD BECOMES WHAT AN INPUT HOLDS");
check("a list is one item per line", toDraft(field("list", { next: ["Robin Vale", "Robin"] })), "Robin Vale\nRobin");
check("a map is one heard = meant per line", toDraft(field("map", { saved: { PLOD: "Claude" } })), "PLOD = Claude");
check("the file's value wins over what a restart would use", toDraft(field("string", { next: "x", saved: "y" })), "y");
check("a switch is a boolean", toDraft(field("boolean", { next: true })), true);

console.log("\nAND BACK, OR A REASON");
check("a number in range", fromDraft(field("number", { max: 60, min: 0 }), " 12 "), { value: 12 });
check("a number out of range", fromDraft(field("number", { max: 60, min: 0 }), "61"), { error: "at most 60" });
check("not a number", fromDraft(field("number"), "ten"), { error: "a number" });
check("an empty number", fromDraft(field("number"), ""), { error: "a number" });
check("a choice outside its set", fromDraft(field("string", { choices: ["senders", "subjects"] }), "all"), { error: "choose one of senders, subjects" });
check("a list drops blank lines and trims", fromDraft(field("list"), " a \n\n b "), { value: ["a", "b"] });
check("a map splits on the first =", fromDraft(field("map"), "PLOD = Claude\nx=y=z"), { value: { PLOD: "Claude", x: "y=z" } });
check("a map line with no key is refused", fromDraft(field("map"), "PLOD = Claude\nno pair here"), { error: "line 2 needs the form heard = meant" });

console.log("\nONLY WHAT CHANGED IS SENT");
const form = {
  fields: [
    field("string", { key: "home", next: "1 Owl Lane", source: "env" }),
    field("number", { key: "buffer", max: 240, min: 0, next: 10, saved: 10, source: "file" }),
    field("list", { key: "names", next: ["robin"], source: "env" }),
  ],
};
check("nothing touched: nothing sent", changes(form, {}), { errors: {}, values: {} });
check("an input put back as it was: nothing sent", changes(form, { home: "1 Owl Lane" }), { errors: {}, values: {} });
check("whitespace alone is not a change", changes(form, { names: "robin\n" }), { errors: {}, values: {} });
check("one change: that key alone", changes(form, { buffer: "15" }), { errors: {}, values: { buffer: 15 } });
check("a bad value is an error, not a send", changes(form, { buffer: "-1" }), { errors: { buffer: "at least 0" }, values: {} });

console.log("\nWHAT THE FORM SAYS");
check("from the file", sourceLine({ source: "file" }), "Saved here");
check("from .env, naming the line", sourceLine({ env: "HEADSUP_HOME", source: "env" }), "From .env (HEADSUP_HOME)");
check("the default", sourceLine({ source: "default" }), "Default");
check("a secret set from .env", secretLine({ env: "TOMTOM_API_KEY", source: "env" }), "Set, from .env (TOMTOM_API_KEY)");
check("a secret not set", secretLine({ source: "none" }), "Not set");
check("values shown on one line", [showValue(["a", "b"]), showValue({ PLOD: "Claude" }), showValue(false), showValue(""), showValue(null)], ["a, b", "PLOD → Claude", "off", "empty", "unreadable"]);
check("a field waiting for a restart", pendingField(field("number", { next: 15, running: 10 })), true);
check("one that is not", pendingField(field("number", { next: 10, running: 10 })), false);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
