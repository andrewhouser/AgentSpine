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

const { defineSettings, SettingsError, settingsFile } = await import("../src/settings.ts");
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
const write = (id, body) => fs.writeFileSync(path.join(dir, `${id}.json`), typeof body === "string" ? body : JSON.stringify(body));
const schema = {
  host: { default: "", describe: "a site", env: "TEST_SETTING_UNSET", normalize: (v) => v.toLowerCase(), type: "string" },
  title: { default: "Untitled", describe: "a title", env: "TEST_SETTING_TITLE", type: "string" },
};

console.log("\nWHERE A VALUE COMES FROM");
check("the file is settings/<id>.json", settingsFile("night-owl"), path.join(dir, "night-owl.json"));
const none = defineSettings("absent", schema);
check("no file: the variable, then the default", none.get(), { host: "", title: "From the variable" });
write("both", { host: "  Night-Owl.TEST ", title: "From the file" });
const both = defineSettings("both", schema);
check("the file wins over the variable, trimmed and normalized", both.get(), { host: "night-owl.test", title: "From the file" });
write("partial", { host: "owl.test" });
check("a key the file leaves out still falls back", defineSettings("partial", schema).get(), { host: "owl.test", title: "From the variable" });

console.log("\nREAD ONCE");
write("both", { host: "changed.test", title: "Changed" });
check("a change to the file waits for a restart", both.get().host, "night-owl.test");

console.log("\nA BROKEN FILE STOPS, NAMING THE FILE");
write("broken", "{ host: ");
check("invalid JSON throws", throws(() => defineSettings("broken", schema).get()), "SettingsError");
write("array", "[]");
check("a file that is not one object throws", throws(() => defineSettings("array", schema).get()), "SettingsError");
write("wrongtype", { host: 7 });
check("a field of the wrong type throws", throws(() => defineSettings("wrongtype", schema).get()), "SettingsError");
check("an id that is not a file name is refused", throws(() => defineSettings("../escape", schema)), "SettingsError");
write("extra", { host: "owl.test", later: "from a newer version" });
const extra = defineSettings("extra", schema);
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
check("variables parse as the old reads did", defineSettings("typed-absent", typed).get(), {
  count: 12, badCount: 10, on: false, oddOn: true, names: ["robin vale", "robin"],
  fixes: { PLOD: "Claude", "chat GPT": "ChatGPT" }, mode: "senders",
});
write("typed", { count: 30, on: true, names: [" Night Owl "], fixes: { Vardant: "Guardant" }, mode: "subjects" });
check("the file's typed values win", defineSettings("typed", typed).get(), {
  count: 30, badCount: 10, on: true, oddOn: true, names: ["night owl"], fixes: { Vardant: "Guardant" }, mode: "subjects",
});
const typedBroken = (body) => {
  write("typed-broken", body);
  return throws(() => defineSettings("typed-broken", typed).get());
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

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
