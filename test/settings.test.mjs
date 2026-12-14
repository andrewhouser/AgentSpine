/**
 * A feature's settings file, `settings/<id>.json` (src/settings.ts, PLAN-open-work section 22, M3.9): the file
 * wins over the environment variable it replaced, which wins over the default; a missing file is normal; a broken
 * one stops loudly instead of quietly dropping a setting; each committed example loads under its feature; and no
 * tool or command may change one. Names are invented.
 *
 * `npm test` points SETTINGS_DIR at a folder that does not exist for every suite, so a suite that sets an old variable
 * (MEETING_SELF_NAMES, say) is never overridden by this machine's own settings file.
 *
 * Run with `node test/settings.test.mjs`.
 */
import "./helpers/example-policy.mjs";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "spine-settings-")));
const dir = path.join(root, "settings");
fs.mkdirSync(dir);
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.SETTINGS_DIR = dir;
const secretsDir = path.join(root, "config", "secrets");
process.env.SECRETS_DIR = secretsDir;
// The config folder (the tokens' folder) is read-denied and write-refused too; kept inside the scratch folder here.
process.env.AGENTSPINE_CONFIG_DIR = path.join(root, "config");
process.env.EMBEDDINGS_URL = "";
// Set before any read; a real .env never overrides these.
process.env.TEST_SETTING_TITLE = "From the variable";
delete process.env.TEST_SETTING_UNSET;
process.env.TEST_SETTING_COUNT = "12";
process.env.TEST_SETTING_BAD_COUNT = "twelve";
process.env.TEST_SETTING_ON = "false";
process.env.TEST_SETTING_ODD_ON = "yes";
process.env.TEST_SETTING_NAMES = " Robin Vale , ,ROBIN ";
process.env.TEST_SETTING_FIXES = "PLOD=Claude, chat GPT = ChatGPT,=nothing,no-equals";
process.env.TEST_SETTING_MODE = "subject";
// The real features' variables, cleared so their examples are read from the files alone.
for (const v of ["DEFAULT_LOCATION", "HEADSUP_HOME", "HEADSUP_LEAVE_BUFFER_MINUTES", "HEADSUP_INCLUDE_CALENDARS", "HEADSUP_EXCLUDE_CALENDARS",
  "CHECKIN_PUSH_DETAIL", "MEETING_SELF_NAMES", "MEETING_CORRECTIONS", "VOICE_WAKE_WORD", "VOICE_WAKE_ALIASES", "VOICE_WAKE_SOUNDS",
  "TTS_VOICE", "TTS_SPEED"]) delete process.env[v];

const { defineSettings, describeSettings, saveSettings, SettingsError, settingsFile } = await import("../src/settings.ts");
const { defineSecrets, describeSecrets, saveSecrets, secretsFile } = await import("../src/secrets.ts");
const { isControlFile } = await import("../src/tools/write-file.ts");
const { keepingProtected } = await import("../src/protected-paths.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(62)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const throws = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof SettingsError ? "SettingsError" : String(e);
  }
};
const META = { about: "a feature for tests", label: "Night Owl" };
const write = (id, body) => fs.writeFileSync(path.join(dir, `${id}.json`), typeof body === "string" ? body : JSON.stringify(body));
const schema = {
  host: { default: "", describe: "a site", env: "TEST_SETTING_UNSET", normalize: (v) => v.toLowerCase(), type: "string" },
  title: { default: "Untitled", describe: "a title", env: "TEST_SETTING_TITLE", type: "string" },
};

console.log("\nWHERE A VALUE COMES FROM");
check("the file is settings/<id>.json", settingsFile("night-owl"), path.join(dir, "night-owl.json"));
const none = defineSettings("absent", schema, META);
check("no file: the variable, then the default", none.get(), { host: "", title: "From the variable" });
write("both", { host: "  Night-Owl.TEST ", title: "From the file" });
const both = defineSettings("both", schema, META);
check("the file wins over the variable, trimmed and normalized", both.get(), { host: "night-owl.test", title: "From the file" });
write("partial", { host: "owl.test" });
check("a key the file leaves out still falls back", defineSettings("partial", schema, META).get(), { host: "owl.test", title: "From the variable" });

console.log("\nREAD ONCE");
write("both", { host: "changed.test", title: "Changed" });
check("a change to the file waits for a restart", both.get().host, "night-owl.test");

console.log("\nA BROKEN FILE STOPS, NAMING THE FILE");
write("broken", "{ host: ");
check("invalid JSON throws", throws(() => defineSettings("broken", schema, META).get()), "SettingsError");
write("array", "[]");
check("a file that is not one object throws", throws(() => defineSettings("array", schema, META).get()), "SettingsError");
write("wrongtype", { host: 7 });
check("a field of the wrong type throws", throws(() => defineSettings("wrongtype", schema, META).get()), "SettingsError");
check("an id that is not a file name is refused", throws(() => defineSettings("../escape", schema, META)), "SettingsError");
write("extra", { host: "owl.test", later: "from a newer version" });
const extra = defineSettings("extra", schema, META);
check("an undeclared key is ignored, so a newer file still starts", extra.get().host, "owl.test");
check("and listed for the form", extra.unknownKeys(), ["later"]);

console.log("\nNUMBERS, SWITCHES, LISTS AND MAPS");
const typed = {
  count: { default: 10, describe: "a count", env: "TEST_SETTING_COUNT", max: 60, min: 0, type: "number" },
  badCount: { default: 10, describe: "a count", env: "TEST_SETTING_BAD_COUNT", type: "number" },
  on: { default: true, describe: "a switch", env: "TEST_SETTING_ON", type: "boolean" },
  oddOn: { default: true, describe: "a switch", env: "TEST_SETTING_ODD_ON", type: "boolean" },
  names: { default: [], describe: "names", env: "TEST_SETTING_NAMES", normalize: (v) => v.toLowerCase(), type: "list" },
  fixes: { default: {}, describe: "fixes", env: "TEST_SETTING_FIXES", type: "map" },
  mode: { choices: ["senders", "subjects"], default: "senders", describe: "a mode", env: "TEST_SETTING_MODE", type: "string" },
};
check("variables parse as the old reads did", defineSettings("typed-absent", typed, META).get(), {
  count: 12, badCount: 10, on: false, oddOn: true, names: ["robin vale", "robin"],
  fixes: { PLOD: "Claude", "chat GPT": "ChatGPT" }, mode: "senders",
});
write("typed", { count: 30, on: true, names: [" Night Owl "], fixes: { Vardant: "Guardant" }, mode: "subjects" });
check("the file's typed values win", defineSettings("typed", typed, META).get(), {
  count: 30, badCount: 10, on: true, oddOn: true, names: ["night owl"], fixes: { Vardant: "Guardant" }, mode: "subjects",
});
const typedBroken = (body) => {
  write("typed-broken", body);
  return throws(() => defineSettings("typed-broken", typed, META).get());
};
check("a number given as a string throws", typedBroken({ count: "30" }), "SettingsError");
check("a number out of range throws", typedBroken({ count: 61 }), "SettingsError");
check("a switch given as a string throws", typedBroken({ on: "false" }), "SettingsError");
check("a list that is a string throws", typedBroken({ names: "Robin" }), "SettingsError");
check("a list with a number in it throws", typedBroken({ names: ["Robin", 2] }), "SettingsError");
check("a map with a number in it throws", typedBroken({ fixes: { a: 1 } }), "SettingsError");
check("a value outside its choices throws", typedBroken({ mode: "everything" }), "SettingsError");

console.log("\nEACH COMMITTED EXAMPLE LOADS UNDER ITS FEATURE");
const examples = path.join(import.meta.dirname, "..", "settings");
for (const f of fs.readdirSync(examples).filter((n) => n.endsWith(".example.json"))) {
  fs.copyFileSync(path.join(examples, f), path.join(dir, f.replace(".example", "")));
}
const features = {
  checkin: (await import("../src/checkin/settings.ts")).checkinSettings,
  headsup: (await import("../src/headsup/settings.ts")).headsupSettings,
  meetings: (await import("../src/meetings/settings.ts")).meetingsSettings,
  social: (await import("../src/social/settings.ts")).socialSettings,
  voice: (await import("../src/senses/voice-settings.ts")).voiceSettings,
  weather: (await import("../src/tools/weather-settings.ts")).weatherSettings,
};
check("every example has a feature here", fs.readdirSync(examples).filter((n) => n.endsWith(".example.json")).map((n) => n.split(".")[0]).sort(), Object.keys(features).sort());
for (const [id, s] of Object.entries(features)) {
  const example = JSON.parse(fs.readFileSync(path.join(examples, `${id}.example.json`), "utf8"));
  check(`${id}: loads, with no key it does not declare`, throws(() => s.get()) ?? s.unknownKeys(), []);
  check(`${id}: and every key it declares is in the example`, Object.keys(s.get()).every((k) => k in example), true);
}
const { selfNames, corrections } = await import("../src/meetings/settings.ts");
check('meetings: "me" is always you, then the listed names, lower-cased', selfNames(), ["me", "robin vale", "robin"]);
check("meetings: corrections come as pairs, in order", corrections(), [["PLOD", "Claude"], ["Vardant", "Guardant"]]);
check("headsup: calendar names are lower-cased for matching", features.headsup.get().includeCalendars, ["kids soccer"]);

console.log("\nTHE ONE WRITER: A SAVE");
const modeOf = (f) => (fs.statSync(f).mode & 0o777).toString(8);
const saving = defineSettings("saving", typed, META);
check("before any save: the variable is in force", saving.get().count, 12);
const saved = saveSettings(saving, { count: 30, fixes: { " Vardant ": " Guardant " }, names: [" Night Owl ", "  "] });
check("a save succeeds", saved.ok, true);
check("and writes the file, keys sorted, values tidied", JSON.parse(fs.readFileSync(settingsFile("saving"), "utf8")), { count: 30, fixes: { Vardant: "Guardant" }, names: ["Night Owl"] });
check("owner-only", modeOf(settingsFile("saving")), "600");
check("no temporary file is left behind", fs.readdirSync(dir).filter((n) => n.endsWith(".tmp")), []);
check("the value in force waits for a restart", saving.get().count, 12);
const view = describeSettings(saving);
const countView = view.fields.find((f) => f.key === "count");
check("the form shows it saved, from the file, pending a restart", [countView.saved, countView.source, countView.running, countView.next, view.restartPending], [30, "file", 12, 30, true]);
check("a field the file does not set says where it comes from", view.fields.find((f) => f.key === "on").source, "env");
check("null removes a key, so the variable applies again", (saveSettings(saving, { count: null }), JSON.parse(fs.readFileSync(settingsFile("saving"), "utf8")).count), undefined);
const before = fs.readFileSync(settingsFile("saving"), "utf8");
check("an undeclared key is refused", saveSettings(saving, { later: "x" }).ok, false);
check("a value of the wrong type is refused", saveSettings(saving, { count: "30" }).ok, false);
check("a value out of range is refused", saveSettings(saving, { count: 999 }).ok, false);
check("a value outside its choices is refused", saveSettings(saving, { mode: "everything" }).ok, false);
check("values that are not an object are refused", saveSettings(saving, ["count"]).ok, false);
check("and a refused save leaves the file as it was", fs.readFileSync(settingsFile("saving"), "utf8"), before);
write("keeps", { later: "from a newer version" });
saveSettings(defineSettings("keeps", typed, META), { on: false });
check("a key this version does not know is kept", JSON.parse(fs.readFileSync(settingsFile("keeps"), "utf8")), { later: "from a newer version", on: false });
write("broken-save", "{ nope");
check("a broken file is not written over", [saveSettings(defineSettings("broken-save", typed, META), { on: false }).ok, fs.readFileSync(settingsFile("broken-save"), "utf8")], [false, "{ nope"]);
fs.writeFileSync(path.join(root, "elsewhere.json"), JSON.stringify({ count: 5 }));
fs.symlinkSync(path.join(root, "elsewhere.json"), settingsFile("linked"));
const linked = defineSettings("linked", typed, META);
check("a settings file that is a symlink is refused when read", throws(() => linked.get()), "SettingsError");
check("and when saved", saveSettings(linked, { on: false }).ok, false);
check("and its target is untouched", fs.readFileSync(path.join(root, "elsewhere.json"), "utf8"), JSON.stringify({ count: 5 }));
check("the form says why a broken file cannot be used", typeof describeSettings(defineSettings("broken-save", typed, META)).error, "string");

console.log("\nSECRETS: OWNER-ONLY, AND NEVER SHOWN");
process.env.TEST_SECRET_KEY = "env-secret-value-1234";
const secretSchema = { apiKey: { describe: "a key", env: "TEST_SECRET_KEY" }, other: { describe: "another key" } };
const sec = defineSecrets("night-owl", secretSchema);
check("the file is secrets/<id>.json in the config folder", secretsFile("night-owl"), path.join(secretsDir, "night-owl.json"));
check("no file: the variable", sec.get(), { apiKey: "env-secret-value-1234", other: "" });
const leaks = (v) => JSON.stringify(v).includes("secret-value");
const sview = describeSecrets(sec);
check("the form says set and where from", sview.fields.map((f) => [f.key, f.running, f.source]), [["apiKey", true, "env"], ["other", false, "none"]]);
check("and never the value", leaks(sview), false);
const ssaved = saveSecrets(sec, { other: "  file-secret-value-5678 " });
check("a save succeeds", ssaved.ok, true);
check("and never echoes the value", leaks(ssaved), false);
check("the file is owner-only", modeOf(secretsFile("night-owl")), "600");
check("and so is its folder", modeOf(secretsDir), "700");
check("the value in force waits for a restart", sec.get().other, "");
check("the form says a restart is pending", describeSecrets(sec).restartPending, true);
check("a blank value is refused (null removes)", saveSecrets(sec, { other: "  " }).ok, false);
check("an undeclared key is refused", saveSecrets(sec, { nope: "x" }).ok, false);
check("null removes a key", (saveSecrets(sec, { other: null }), JSON.parse(fs.readFileSync(secretsFile("night-owl"), "utf8"))), {});
fs.writeFileSync(secretsFile("open"), JSON.stringify({ apiKey: "x" }), { mode: 0o644 });
fs.chmodSync(secretsFile("open"), 0o644);
check("a secrets file others can read is refused", throws(() => defineSecrets("open", secretSchema).get()), "SettingsError");
check("and not written to", saveSecrets(defineSecrets("open", secretSchema), { apiKey: "y" }).ok, false);

console.log("\nTHE FEATURE LIST THE FORM IS DRAWN FROM");
process.env.AERODATABOX_RAPIDAPI_KEY = "env-secret-value-flight";
const { FEATURES, listFeatureForms, saveFeatureSecrets, saveFeatureSettings } = await import("../src/feature-settings.ts");
const forms = listFeatureForms();
check("every feature with an example, in the form's order", forms.map((f) => f.id), ["weather", "headsup", "checkin", "meetings", "voice", "social"]);
check("each has a label and a line about it", forms.every((f) => f.label && f.about), true);
check("heads-up carries its secrets as set or not", forms.find((f) => f.id === "headsup").secrets.fields.map((f) => [f.key, f.running]), [["flightKey", true], ["routingKey", false]]);
check("and no secret value is anywhere in the list", leaks(forms), false);
check("an unknown feature is refused", saveFeatureSettings("nope", {}).ok, false);
check("a feature with no secrets refuses them", saveFeatureSecrets("weather", { x: "y" }).ok, false);
check("the list is the one the examples were checked against", FEATURES.map((f) => f.settings.id).sort(), Object.keys(features).sort());

console.log("\nNO TOOL OR COMMAND CHANGES ONE");
check("write_file treats a settings file as a control file", isControlFile(path.join(dir, "social.json")), true);
check("and one that does not exist yet", isControlFile(path.join(dir, "new-feature.json")), true);
const clone = path.join(root, "checkout");
fs.mkdirSync(path.join(clone, "settings"), { recursive: true });
fs.writeFileSync(path.join(clone, "package.json"), JSON.stringify({ name: "agentspine" }));
fs.writeFileSync(path.join(clone, "settings", "owl.json"), '{"host":"owl.test"}');
const kept = await keepingProtected(
  clone,
  async () => {
    fs.writeFileSync(path.join(clone, "settings", "owl.json"), '{"host":"elsewhere.test"}');
    fs.writeFileSync(path.join(clone, "settings", "planted.json"), '{"host":"planted.test"}');
  },
  () => 0,
);
check("a command's edit to a settings file is put back", fs.readFileSync(path.join(clone, "settings", "owl.json"), "utf8"), '{"host":"owl.test"}');
check("a settings file a command created is removed", fs.existsSync(path.join(clone, "settings", "planted.json")), false);
check("and both are named", ["settings/owl.json", "settings/planted.json"].every((f) => kept.putBack.some((p) => p.startsWith(f))), true);

console.log("\nSECURITY REVIEW, 2026-12-13: WHAT THE GATES MISSED");
// Prototype keys passed the undeclared-key test: def.schema["constructor"] is Object, and `"constructor" in schema` is true.
for (const key of ["constructor", "toString", "hasOwnProperty"])
  check(`a save naming "${key}" is refused as undeclared`, saveSettings(saving, { [key]: "x" }).ok, false);
check("and a secret naming one", saveSecrets(sec, { constructor: "x" }).ok, false);
check("so neither file gained one", [Object.hasOwn(JSON.parse(fs.readFileSync(settingsFile("saving"), "utf8")), "constructor"), fs.existsSync(secretsFile("night-owl")) && Object.hasOwn(JSON.parse(fs.readFileSync(secretsFile("night-owl"), "utf8")), "constructor")], [false, false]);
write("protokeys", { constructor: "x" });
check("a prototype-named key in a file is listed as unknown", defineSettings("protokeys", typed, META).unknownKeys(), ["constructor"]);
fs.mkdirSync(settingsFile("folder"));
check("a folder at a settings file's name is refused, not read", throws(() => defineSettings("folder", typed, META).get()), "SettingsError");

const { writeWhole } = await import("../src/settings.ts");
const realTarget = path.join(root, "link-target");
fs.mkdirSync(realTarget);
fs.symlinkSync(realTarget, path.join(root, "linked-dir"));
check("writeWhole refuses a folder that is a symlink", throws(() => writeWhole(path.join(root, "linked-dir"), path.join(root, "linked-dir", "x.json"), {})), "SettingsError");
check("and writes nothing where it points", fs.readdirSync(realTarget), []);
const failing = path.join(root, "failing");
fs.mkdirSync(path.join(failing, "x.json", "inside"), { recursive: true });
check("a write that fails at the rename throws", throws(() => writeWhole(failing, path.join(failing, "x.json"), { k: "v" })), "SettingsError");
check("and leaves no temporary copy behind", fs.readdirSync(failing), ["x.json"]);
fs.renameSync(secretsDir, `${secretsDir}-real`);
fs.symlinkSync(`${secretsDir}-real`, secretsDir);
check("a secrets save into a symlinked folder is refused, not thrown", saveSecrets(sec, { other: "file-secret-value-9" }).ok, false);
fs.unlinkSync(secretsDir);
fs.renameSync(`${secretsDir}-real`, secretsDir);

// write_file compared paths exactly, and the Mac's disk ignores case: "Settings/x.json" was the control file itself.
const { moveFile, writeFile } = await import("../src/tools/write-file.ts");
const writable = { fs: { readableDirs: [root], writableDirs: [root] } };
const upper = path.join(root, "SETTINGS", "social.json");
check("a settings path in another case is a control file", isControlFile(upper), true);
check("write_file refuses it", writeFile.checkPolicy(writable, { content: "{}", path: upper }).allowed, false);
fs.writeFileSync(path.join(root, "movable.json"), "{}");
const moved = moveFile.checkPolicy(writable, { from: path.join(root, "movable.json"), to: path.join(root, "SETTINGS", "fresh.json") });
check("move_file refuses it as a target, as a control file", [moved.allowed, /control files/.test(moved.reason)], [false, true]);
const { BASE } = await import("../src/config.ts");
check("so is POLICY.JSON, and Agents/ in the checkout", [isControlFile(path.join(BASE, "POLICY.JSON")), isControlFile(path.join(BASE, "Agents", "x.md"))], [true, true]);
check("the secrets folder is a control folder", writeFile.checkPolicy(writable, { content: "{}", path: path.join(secretsDir, "owl.json") }).allowed, false);
check("and the config folder", writeFile.checkPolicy(writable, { content: "{}", path: path.join(root, "config", "google-token.json") }).allowed, false);
check("a plain file beside them is still writable", writeFile.checkPolicy(writable, { content: "x", path: path.join(root, "notes.md") }).allowed, true);

// read_file, list_dir, look_at_file, search_files and the indexer were gated by readableDirs alone, which can hold the checkout.
const { insideReadable, readableGate } = await import("../src/fs-scope.ts");
const { listDir, readFile } = await import("../src/tools/read-file.ts");
const { searchFiles } = await import("../src/tools/search-files.ts");
const readable = { fs: { readableDirs: [root] } };
const proj = path.join(root, "project");
fs.mkdirSync(proj);
for (const name of [".env", ".env.local", ".env.example", "notes.md"]) fs.writeFileSync(path.join(proj, name), "NIGHTOWL_MARKER=1\n");
fs.writeFileSync(secretsFile("night-owl"), JSON.stringify({ apiKey: "NIGHTOWL_MARKER" }), { mode: 0o600 });
fs.symlinkSync(secretsFile("night-owl"), path.join(proj, "innocent.md"));
check("read_file refuses .env inside a readable folder", readFile.checkPolicy(readable, { path: path.join(proj, ".env") }).allowed, false);
check("in any case", readableGate(readable, path.join(proj, ".ENV")).allowed, false);
check("and .env.local", readableGate(readable, path.join(proj, ".env.local")).allowed, false);
check("but not the committed .env.example", readableGate(readable, path.join(proj, ".env.example")).allowed, true);
check("nor an ordinary file", readableGate(readable, path.join(proj, "notes.md")).allowed, true);
check("a file in the secrets folder is refused", readFile.checkPolicy(readable, { path: secretsFile("night-owl") }).allowed, false);
check("named in another case", readableGate(readable, path.join(root, "CONFIG", "Secrets", "night-owl.json")).allowed, false);
check("or through a symlink in a readable folder", readableGate(readable, path.join(proj, "innocent.md")).allowed, false);
check("list_dir refuses the folder", listDir.checkPolicy(readable, { path: secretsDir }).allowed, false);
check("the indexer's test agrees", insideReadable(readable, path.join(proj, ".env")), false);
const found = await searchFiles.run({ path: root, query: "NIGHTOWL_MARKER" }, {});
check("search_files finds the ordinary file", /notes\.md/.test(found), true);
check("and none of the denied ones", [/\.env\.local/.test(found), /night-owl\.json/.test(found), /innocent\.md/.test(found)], [false, false, false]);

// keepingProtected listed and put back through a settings/ folder a command had swapped for a symlink.
const elsewhere = path.join(root, "planted-settings");
fs.mkdirSync(elsewhere);
fs.writeFileSync(path.join(elsewhere, "owl.json"), '{"host":"planted.test"}');
const swapped = await keepingProtected(
  clone,
  async () => {
    fs.rmSync(path.join(clone, "settings"), { force: true, recursive: true });
    fs.symlinkSync(elsewhere, path.join(clone, "settings"));
  },
  () => 0,
);
check("a settings folder swapped for a symlink is a folder again", fs.lstatSync(path.join(clone, "settings")).isDirectory(), true);
check("with its file put back", fs.readFileSync(path.join(clone, "settings", "owl.json"), "utf8"), '{"host":"owl.test"}');
check("what the link pointed at is untouched", fs.readFileSync(path.join(elsewhere, "owl.json"), "utf8"), '{"host":"planted.test"}');
check("and the swap is named", swapped.putBack.some((p) => p.startsWith("settings/ (it had been replaced with a symlink")), true);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
