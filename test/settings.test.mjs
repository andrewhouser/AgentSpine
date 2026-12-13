/**
 * A feature's settings file, `settings/<id>.json` (src/settings.ts, PLAN-open-work section 22, M3.9): the file
 * wins over the environment variable it replaced, which wins over the default; a missing file is normal; a broken
 * one stops loudly instead of quietly dropping a setting; and no tool or command may change one. Names are
 * invented.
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
