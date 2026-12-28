/**
 * The Mac shortcut that opens the ask box from any app. Run with `node test/mac-ask-shortcut.test.mjs`.
 *
 * A shortcut registered with macOS takes its keys away from every other app, so what matters is
 * what it refuses (⌘C everywhere would break copying) and that a damaged setting comes back as the
 * standard keys. Those rules are compiled from the real `MacAskShortcut.swift` and skip when there
 * is no `swiftc`, like menu-layout.test.mjs. The checks on the source always run: they hold the two
 * promises made about the box, that it never watches the keyboard or reads the screen.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAC = path.join(path.dirname(import.meta.dirname), "ios/AgentSpine Mac");
const SOURCE = path.join(MAC, "MacAskShortcut.swift");

let passed = 0;
let failed = 0;
const check = (name, got, want) => {
  if (got === want) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}\n        want ${want}\n        got  ${got}`);
  }
};

// Code only: the comments name the things that are not used, to say why.
const code = (name) => fs.readFileSync(path.join(MAC, name), "utf8").replace(/^\s*\/\/.*$/gm, "");
const box = ["MacAskBox.swift", "MacAskShortcut.swift", "MacHotKey.swift", "MacQuickAsk.swift"].map(code).join("\n");
for (const banned of ["addGlobalMonitorForEvents", "CGEvent", "AXUIElement", "NSPasteboard", "ScreenCaptureKit", "CGWindowList"]) {
  check(`the ask box does not use ${banned}`, box.includes(banned), false);
}
check("closing the box closes the microphone", /func hide\(\) \{(?:(?!\n    \}).)*ask\.leave\(\)/s.test(code("MacAskBox.swift")), true);
check("the menu bar uses the same ask box", code("MacMenuBar.swift").includes("MacQuickAskView(ask: ask"), true);

// What is stored, and the shortcut that results.
const STANDARD = "⌃⇧Space";
const stored = [
  { name: "nothing stored is the standard shortcut", from: null, expect: STANDARD },
  { name: "a stored shortcut is kept", from: "40|option+command|K", expect: "⌥⌘K" },
  { name: "modifiers read in macOS's order", from: "40|command+shift+option+control|K", expect: "⌃⌥⇧⌘K" },
  { name: "a key that is the separator", from: "42|control+command||", expect: "⌃⌘|" },
  { name: "words", from: "nonsense", expect: STANDARD },
  { name: "a key code off the keyboard", from: "900|control+command|K", expect: STANDARD },
  { name: "an unknown modifier", from: "40|hyper+command|K", expect: STANDARD },
  { name: "no key name", from: "40|control+command|", expect: STANDARD },
  { name: "one modifier, edited in by hand", from: "8|command|C", expect: STANDARD },
];
// What may be chosen.
const chosen = [
  { name: "⌘C is refused", modifiers: [".command"], ok: false },
  { name: "⌃A is refused", modifiers: [".control"], ok: false },
  { name: "a bare key is refused", modifiers: [], ok: false },
  { name: "⌥⇧ types characters, so it is refused", modifiers: [".option", ".shift"], ok: false },
  { name: "⌘⇧ is allowed", modifiers: [".command", ".shift"], ok: true },
  { name: "⌃⌥ is allowed", modifiers: [".control", ".option"], ok: true },
];
const names = [
  { name: "Space has a name", code: 49, typed: " ", expect: "Space" },
  { name: "a letter is shown as on the key", code: 40, typed: "k", expect: "K" },
  { name: "an arrow", code: 123, typed: "\uF702", expect: "←" },
  { name: "a key that types nothing", code: 10, typed: null, expect: "Key 10" },
];

let hasSwift = false;
try {
  hasSwift = fs.existsSync(execFileSync("xcrun", ["--find", "swiftc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
} catch {
  /* no Xcode here */
}

if (hasSwift) {
  const text = (s) => (s === null ? "nil" : `"${[...s].map((c) => `\\u{${c.codePointAt(0).toString(16)}}`).join("")}"`);
  const main = `import Foundation
let stored: [String?] = [${stored.map((c) => text(c.from)).join(", ")}]
for s in stored { print(AskShortcut.decode(s).display) }
let chosen: [AskShortcut.Modifiers] = [${chosen.map((c) => `[${c.modifiers.join(", ")}]`).join(", ")}]
for m in chosen { print(AskShortcut(keyCode: 8, modifiers: m, key: "C").refusal == nil) }
let names: [(Int, String?)] = [${names.map((c) => `(${c.code}, ${text(c.typed)})`).join(", ")}]
for (code, typed) in names { print(AskShortcut.keyName(code: code, typed: typed)) }
let odd = AskShortcut(keyCode: 42, modifiers: [.control, .option, .shift, .command], key: "|")
print(AskShortcut.decode(odd.encoded) == odd)
print(AskShortcut.standard.refusal == nil)
`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-ask-shortcut-"));
  try {
    fs.writeFileSync(path.join(dir, "main.swift"), main);
    const bin = path.join(dir, "run");
    const cache = path.join(dir, "mc");
    execFileSync("xcrun", ["swiftc", "-module-cache-path", cache, SOURCE, path.join(dir, "main.swift"), "-o", bin], {
      env: { ...process.env, CLANG_MODULE_CACHE_PATH: cache },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const lines = execFileSync(bin, { encoding: "utf8" }).trimEnd().split("\n");
    const want = [
      ...stored.map((c) => [c.name, c.expect]),
      ...chosen.map((c) => [c.name, String(c.ok)]),
      ...names.map((c) => [c.name, c.expect]),
      ["what is stored reads back the same", "true"],
      ["the standard shortcut passes its own rule", "true"],
    ];
    check("every case was answered", lines.length, want.length);
    want.forEach(([name, expect], i) => check(name, lines[i], expect));
  } catch (error) {
    failed++;
    console.log(`  FAIL  could not compile or run MacAskShortcut.swift\n${error.stderr?.toString() ?? error}`);
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
} else {
  console.log("  SKIP  no swiftc, so the shortcut rules did not run");
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
