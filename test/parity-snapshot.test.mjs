/**
 * The parity snapshot (docs/PLAN-open-work.md section 22, M0.4): what the multi-user work must not change by
 * accident, recorded before it starts.
 *
 * M3 moves the tools, routes, jobs and hooks behind a host, and M1 rebuilds the model rail. Each of those is meant
 * to leave the spine doing exactly what it did. This suite is how "exactly" is checked: it records
 *   - the tools in registry order (the prompt's order): name, description, a hash of the argument schema, and
 *     whether each declares `privateOutput` and `confirmWhenUnattended` (and whether as a rule or a constant);
 *   - the system prompt assembled from the REAL registry, in chat and job mode. `prompt-snapshot.test.mjs` pins
 *     the prompt's own wording over stand-in tools so a tool's rewording does not fail it; this one pins the whole
 *     thing, because a registry that reorders or drops a tool must fail somewhere;
 *   - the database: every table the modules create when loaded, with its columns, and every table named in a
 *     `CREATE TABLE` anywhere in src/ (some are made on first use);
 *   - every environment variable src/ reads, with the default it falls back to;
 *   - the package.json scripts, and the suites `npm test` runs (a new suite passes; a missing one fails);
 *   - the menu items the three clients share (web, Mac, iPhone).
 * Routes join in M3.2 and jobs in M3.3.
 *
 * The recorded files are in test/fixtures/parity-snapshot/, which is on the protected list, so changing them from a
 * tool is a card you see. To accept a change you meant to make:
 *
 *   UPDATE_SNAPSHOT=1 node test/parity-snapshot.test.mjs
 *
 * then read the diff of test/fixtures/parity-snapshot/ before committing it with the change.
 *
 * Run with `node test/parity-snapshot.test.mjs`.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const REPO = path.dirname(import.meta.dirname);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-parity-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";
// Everything that can change a description or the prompt is fixed here: one machine's setup must not change what this
// pins. The settings and secrets folders do not exist, so no person's file reaches a description either.
Object.assign(process.env, {
  // generate_image describes the backends it has, so both are named here. Nothing is called.
  COMFY_URL: "http://127.0.0.1:9",
  IMAGE_URL: "http://127.0.0.1:9",
  LOCAL_DEEP_THINKING: "false",
  SECRETS_DIR: path.join(root, "no-secrets"),
  SETTINGS_DIR: path.join(root, "no-settings"),
  TOOL_DOCS_MODE: "all",
});

// config.ts loads `.env` from the working folder when it is first imported, and from an empty folder there is none
// (the same step as context-budget.test.mjs). Naming each setting above instead missed the weather tool, whose
// description carries the home town from `.env`: it failed the suite, and UPDATE_SNAPSHOT would have committed the town.
const cwd = process.cwd();
process.chdir(root);
const { tools } = await import("../src/tools/index.ts");
const { __test } = await import("../src/agent.ts");
process.chdir(cwd);
const { NAV_ITEMS, SETTINGS_ITEM } = await import("../web/src/lib/navLayout.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual).slice(0, 200)} (expected ${JSON.stringify(expected).slice(0, 200)})`}`);
};

const hash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 16);
// A mark (M1.10) is recorded by what it says, so a tool that changes the kinds it declares shows up here.
const declared = (v) =>
  v === undefined
    ? "no"
    : typeof v === "function"
      ? "rule"
      : v && typeof v === "object"
        ? `kinds: ${(v.kinds ?? []).join(", ") || "none"}${v.neverLeaves ? ", sealed" : ""}`
        : String(Boolean(v));

// --- what is recorded ---

const toolRows = tools.map((t) => ({
  argsSchema: hash(t.argsSchema ?? ""),
  confirmWhenUnattended: declared(t.confirmWhenUnattended),
  description: t.description,
  name: t.name,
  privateOutput: declared(t.privateOutput),
}));

const registry = Object.fromEntries(tools.map((t) => [t.name, t]));
const DATE = /^Today is .*$/m;
const prompt = (conversational) => __test.systemFor(registry, conversational).replace(DATE, "Today is <date>");

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.endsWith(".ts") ? [p] : [];
  });
const sources = walk(path.join(REPO, "src")).sort().map((p) => [path.relative(REPO, p), fs.readFileSync(p, "utf8")]);

const tables = (() => {
  const db = new DatabaseSync(process.env.SPINE_DB_PATH, { readOnly: true });
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
  const atLoad = Object.fromEntries(
    names.map((n) => [n, db.prepare(`PRAGMA table_info("${n.replace(/"/g, '""')}")`).all().map((c) => `${c.name} ${c.type}${c.notnull ? " NOT NULL" : ""}${c.dflt_value !== null ? ` DEFAULT ${c.dflt_value}` : ""}${c.pk ? ` PK${c.pk}` : ""}`)]),
  );
  db.close();
  const named = [...new Set(sources.flatMap(([, s]) => [...s.matchAll(/CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z_]\w*)/gi)].map((m) => m[1]).filter((n) => n.toUpperCase() !== "IF")))].sort(); // "IF" is a comment that wraps mid-phrase
  return { atLoad, namedInSource: named };
})();

const envNames = (() => {
  const found = {};
  const re = /(?:process\.env|\benv)(?:\.([A-Z][A-Z0-9_]*)|\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\])(?:\s*\?\?\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`[^`\n]*`|[\w.\-]+))?/g;
  for (const [, s] of sources)
    for (const m of s.matchAll(re)) {
      const name = m[1] ?? m[2];
      (found[name] ??= new Set()).add(m[3] ?? "(none)");
    }
  return Object.fromEntries(Object.keys(found).sort().map((k) => [k, [...found[k]].sort()]));
})();

// The test chain is recorded as its suites, and compared as "none went missing": adding a suite is ordinary work
// and must not need a re-record, but a suite dropped from `npm test` stops checking whatever it checked.
const { test: testChain, ...scripts } = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")).scripts;
const suites = [...testChain.matchAll(/node (test\/[\w.-]+\.mjs)/g)].map((m) => m[1]);

const menus = (() => {
  const swiftCases = (file, enumName) => {
    const src = fs.readFileSync(path.join(REPO, file), "utf8");
    const start = src.indexOf(`enum ${enumName}`);
    const body = src.slice(start, src.indexOf("\n}\n", start));
    // Only the case lines at the enum's own level (four spaces in), not cases inside a nested switch.
    return body
      .split("\n")
      .filter((l) => /^ {4}case /.test(l))
      .flatMap((l) => l.replace(/^ {4}case /, "").split(",").map((c) => c.trim().split(/\s|=/)[0]))
      .filter(Boolean);
  };
  const macSource = fs.readFileSync(path.join(REPO, "ios/AgentSpine Mac/MacSection.swift"), "utf8");
  const macDefault = macSource.slice(macSource.indexOf("static let defaultOrder"), macSource.indexOf("]", macSource.indexOf("static let defaultOrder")));
  return {
    iphoneTabs: swiftCases("ios/AgentSpine/Core/TabLayout.swift", "AppTab"),
    macDefaultOrder: [...macDefault.matchAll(/\.(\w+)/g)].map((m) => m[1]),
    macSections: swiftCases("ios/AgentSpine Mac/MacSection.swift", "MacSection"),
    web: [...NAV_ITEMS.map((i) => `${i.key}: ${i.label}`), `${SETTINGS_ITEM.key}: ${SETTINGS_ITEM.label}`],
  };
})();

// --- compare with what was committed ---

const dir = path.join(import.meta.dirname, "fixtures", "parity-snapshot");
const UPDATE = process.env.UPDATE_SNAPSHOT === "1";
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
const recorded = {
  "env.json": json(envNames),
  "menus.json": json(menus),
  "prompt-chat.txt": prompt(true),
  "prompt-job.txt": prompt(false),
  "scripts.json": json(scripts),
  "tables.json": json(tables),
  "tools.json": json(toolRows),
};

/** Where two texts first differ, as one readable line, so a failure names the place. */
const firstDifference = (a, b) => {
  const [x, y] = [a.split("\n"), b.split("\n")];
  const at = x.findIndex((line, i) => line !== y[i]);
  const i = at === -1 ? Math.min(x.length, y.length) : at;
  return `line ${i + 1}: now ${JSON.stringify((x[i] ?? "<end>").slice(0, 120))}, recorded ${JSON.stringify((y[i] ?? "<end>").slice(0, 120))}`;
};

console.log("\nthe parity snapshot\n");
console.log("WHAT IS RECORDED MATCHES WHAT WAS COMMITTED");
for (const [file, now] of Object.entries(recorded)) {
  const at = path.join(dir, file);
  if (UPDATE) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(at, now);
    console.log(`  wrote ${path.relative(REPO, at)} (${now.length} characters)`);
    continue;
  }
  const committed = fs.existsSync(at) ? fs.readFileSync(at, "utf8") : null;
  if (committed === null) {
    check(`${file}: recorded (run with UPDATE_SNAPSHOT=1 to create it)`, false, true);
    continue;
  }
  const same = now === committed;
  check(`${file}: unchanged`, same, true);
  if (!same) {
    console.log(`        ${firstDifference(now, committed)}`);
    console.log("        If you meant this, rerun with UPDATE_SNAPSHOT=1 and commit the fixture with the change.");
  }
}

console.log("\nNO SUITE LEFT npm test");
{
  const at = path.join(dir, "test-suites.json");
  if (UPDATE) fs.writeFileSync(at, json(suites));
  const was = fs.existsSync(at) ? JSON.parse(fs.readFileSync(at, "utf8")) : [];
  check("every recorded suite is still in the npm test chain", was.filter((t) => !suites.includes(t)), []);
  check("  and each one is a file that exists", suites.filter((t) => !fs.existsSync(path.join(REPO, t))), []);
}

console.log("\nWHAT IT RECORDS IS WORTH RECORDING");
check("the registry has tools, each with a name and description", tools.length > 20 && tools.every((t) => t.name && t.description), true);
check("no tool name appears twice", new Set(tools.map((t) => t.name)).size, tools.length);
check("the prompt lists every tool, in registry order", (() => {
  const p = prompt(true);
  const at = tools.map((t) => p.indexOf(`- ${t.name}:`));
  return at.every((i) => i >= 0) && at.every((i, k) => k === 0 || i > at[k - 1]);
})(), true);
check("the same registry renders the same bytes twice", prompt(true) === prompt(true), true);
check("tables were created at load, and every one is named in src/", Object.keys(tables.atLoad).length > 5 && Object.keys(tables.atLoad).filter((t) => !/_(?:data|idx|content|docsize|config)$/.test(t)).every((t) => tables.namedInSource.includes(t)), true);
check("the environment list holds the names the dashboard binds with", ["DASHBOARD_PORT", "DASHBOARD_TOKEN", "LOCAL_LLM_URL"].every((n) => n in envNames), true);
check("the three clients each list a menu", menus.web.length > 5 && menus.macSections.length > 5 && menus.iphoneTabs.length > 2, true);
check("no person's settings reached a description (the folders do not exist)", fs.existsSync(process.env.SETTINGS_DIR) || fs.existsSync(process.env.SECRETS_DIR), false);

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(root, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
