/**
 * What can leave this machine (src/ways-out.ts). Run with `node test/ways-out.test.mjs`.
 *
 * The first half is what keeps the page true: it scans `src/` for anything that opens a connection, names a host or
 * starts a program, and fails when one has no row and no reason (NOT_A_WAY). The second half checks that a row
 * is open exactly when the code that enforces it says so, that an accepted cloud provider shows, and that no key is in
 * what the screen gets. No network and no model: a throwaway policy, database and config folder.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-ways-out-")));
const policyPath = path.join(root, "policy.json");
const base = JSON.parse(fs.readFileSync(new URL("../policy.example.json", import.meta.url), "utf8"));
const writePolicy = (extra = {}) => fs.writeFileSync(policyPath, JSON.stringify({ ...base, ...extra }));
writePolicy();
Object.assign(process.env, {
  AERODATABOX_RAPIDAPI_KEY: "",
  AGENTSPINE_CONFIG_DIR: root,
  APNS_BUNDLE_ID: "",
  CLOUD_LLM_URL: "https://api.cloud.test/v1",
  COMFY_URL: "",
  DASHBOARD_HOST: "127.0.0.1",
  DASHBOARD_PUBLIC_URL: "",
  DASHBOARD_TOKEN: "dash-token-never-shown",
  EMBEDDINGS_URL: "http://10.0.0.9:11434/v1",
  FAST_LLM_URL: "",
  IMAGE_URL: "",
  LOCAL_LLM_URL: "http://10.0.0.9:8080/v1",
  MEETING_EXTRACT_BASE_URL: "https://notes.cloud.test/v1",
  OPENAI_API_KEY: "sk-test-never-shown",
  OUTGOING_ENFORCE: "false",
  POLICY_PATH: policyPath,
  SECRETS_DIR: path.join(root, "secrets"),
  SETTINGS_DIR: path.join(root, "settings"),
  SPINE_DB_PATH: path.join(root, "t.db"),
  TAVILY_API_KEY: "tvly-never-shown",
  TTS_URL: "https://speech.cloud.test/v1",
  VISION_LLM_URL: "",
  WEB_SEARCH_ORDER: "tavily,browser",
  WAYS_OUT_MCP_TOKEN: "mcp-never-shown",
});
for (const k of ["GOOGLE_TOKEN_PATH", "GOOGLE_WRITE_TOKEN_PATH", "INSTAGRAM_TOKEN_PATH", "BLUESKY_TOKEN_PATH", "THREADS_TOKEN_PATH", "MEDIA_STORE_PATH"])
  process.env[k] = path.join(root, `${k}.json`);

const { COVERS, NOT_A_WAY } = await import("./fixtures/ways-out-covers.mjs");
const { WAYS, waysOut: view } = await import("../src/ways-out.ts");
const { OUTGOING } = await import("../src/outgoing-rail.ts");
const { registry } = await import("../src/tools/index.ts");
const { setAcceptance } = await import("../src/acceptance.ts");

/** What src/server.ts passes in, with nothing set up. */
const HELD = { blueskySession: false, threadsToken: false, calendar: null, dashboard: { host: "127.0.0.1", token: true }, googleWrite: false, instagramToken: false, mediaEndpoint: null };
const waysOut = (held = {}) => view({ ...HELD, ...held });

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(76)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

console.log("\nevery way out in src/ has a row\n");
const repo = path.dirname(import.meta.dirname);
const files = fs.readdirSync(path.join(repo, "src"), { recursive: true }).filter((f) => f.endsWith(".ts")).map((f) => `src/${f.split(path.sep).join("/")}`);
/** The file without its comment lines: a comment may talk about fetching. */
const code = (f) =>
  fs.readFileSync(path.join(repo, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
/** What opens a connection or starts a program that could. The last three are this repo's own wrappers around one. */
const OPENS = new RegExp(
  [
    String.raw`(?<![.\w])fetch\s*(\(|\)\()`,
    String.raw`globalThis\.fetch`,
    String.raw`deps\.fetch`,
    String.raw`from "node:(http|https|http2|net|tls|dgram|child_process)"`,
    String.raw`new (WebSocket|OpenAI|EventSource)\(`,
    String.raw`\.goto\(`,
    String.raw`chromium\.`,
    String.raw`import \{[^}]*\b(realFetch|safeGet|openScratchPage)\b[^}]*\} from`,
  ].join("|"),
);
check("each way on the page says what it covers, and nothing else does", Object.keys(COVERS).sort(), WAYS.map((w) => w.key).sort());
const named = new Set(Object.values(COVERS).flatMap((w) => w.files));
const opening = files.filter((f) => OPENS.test(code(f)));
check("each file that opens a connection or starts a program is named", opening.filter((f) => !named.has(f) && !NOT_A_WAY[f]), []);
check("no named file is gone", [...named, ...Object.keys(NOT_A_WAY)].filter((f) => !files.includes(f)), []);
check("no exemption is stale", Object.keys(NOT_A_WAY).filter((f) => !opening.includes(f)), []);
check("no file is both a way and exempt", Object.keys(NOT_A_WAY).filter((f) => named.has(f)), []);
check("the scan still finds what it should", ["src/push/apns.ts", "src/tools/weather.ts", "src/headsup/research/net.ts", "src/mcp/stdio.ts"].every((f) => opening.includes(f)), true);

// A host written in code is a destination, except a documentation link in a string and the invented ones.
const hosts = new Set(Object.values(COVERS).flatMap((w) => w.hosts ?? []));
const NOT_SENT_TO = { "docs.anthropic.com": "a reference in a table", "openrouter.ai": "a reference in a table", "platform.openai.com": "a reference in a table" };
const literal = [...new Set(files.flatMap((f) => [...code(f).matchAll(/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/g)].map((m) => m[1])))].filter(
  (h) => !/^(127|10|192\.168)\./.test(h) && !/(^|\.)example(\.com)?$/.test(h) && !h.endsWith(".ts.net"),
);
check("each host named in code is named by a row", literal.filter((h) => !hosts.has(h) && !NOT_SENT_TO[h]), []);

const covered = new Set(Object.values(COVERS).flatMap((w) => w.tools ?? []));
check("each tool whose text goes out is under a row", Object.entries(OUTGOING).filter(([n, d]) => !("none" in d) && !covered.has(n)).map(([n]) => n), []);
check("no row names a tool that is gone or sends nothing", [...covered].filter((n) => !registry[n] || !OUTGOING[n] || "none" in OUTGOING[n]), []);

console.log("\na row is open when the code behind it is\n");
const rows = (extra, held) => {
  if (extra) writePolicy(extra);
  return Object.fromEntries(waysOut(held).groups.flatMap((g) => g.rows).map((r) => [r.id, r]));
};
let r = rows();
check("ids are unique", waysOut().groups.flatMap((g) => g.rows).length, Object.keys(r).length);
check("the example policy: search and weather on, the rest off", ["web-search", "weather", "browser", "google-read", "git-push", "instagram", "push"].map((id) => r[id].on), [true, true, false, false, false, false, false]);
check("search off shuts search, gift pages and model releases", (() => {
  const off = rows({ web: { ...base.web, searchEnabled: false } });
  return ["web-search", "gift-pages", "model-releases"].map((id) => off[id].on);
})(), [false, false, false]);
check("Google on with no sign-in is still shut", (() => {
  const g = rows({ google: { enabled: true, write: { calendars: [], enabled: true } } });
  return [g["google-read"].on, g["google-read"].credential];
})(), [false, "not set"]);
fs.writeFileSync(process.env.GOOGLE_TOKEN_PATH, "{}");
check("and open with one; the write sign-in is its own", (() => {
  const g = rows({ google: { enabled: true, write: { calendars: [], enabled: true } } });
  return [g["google-read"].on, g["google-write"].on];
})(), [true, false]);
check("an MCP server: its token by name, its host, open", (() => {
  const m = rows({ mcp: { enabled: true, servers: { atlas: { tokenEnv: "WAYS_OUT_MCP_TOKEN", url: "https://mcp.atlas.example/v1?key=hidden" }, notes: { command: ["notes"] } } } });
  return [m["mcp:atlas"].on, m["mcp:atlas"].to, m["mcp:atlas"].credential, m["mcp:atlas"].place, m["mcp:notes"].place];
})(), [true, "mcp.atlas.example", "set", "outside", "yours"]);
check("Mail allowed but not Messages says so", (() => {
  const m = rows({ apps: { allow: ["com.apple.mail"] } })["mail-and-messages"];
  return [m.on, m.to];
})(), [true, "The person it is addressed to, by email only"]);
check("a dry-run Instagram with no token is shut, and says dry run", (() => {
  const i = rows({ instagram: { account: "northside", enabled: true } }).instagram;
  return [i.on, i.why?.startsWith("Dry run")];
})(), [false, true]);

check("what the server holds opens its rows", (() => {
  const h = rows(
    { google: { enabled: true, write: { calendars: [], enabled: true } }, instagram: { account: "northside", enabled: true } },
    { calendar: "Posts", dashboard: { host: "0.0.0.0", token: false }, googleWrite: true, instagramToken: true, mediaEndpoint: "https://bucket.example/x" },
  );
  return ["google-write", "social-calendar", "instagram", "hosted-media", "dashboard"].map((id) => [h[id].on, h[id].to, h[id].credential]);
})(), [[true, "Google", "set"], [true, 'Google, on the calendar "Posts"', "set"], [true, "Meta, then anyone", "set"], [true, "bucket.example", "set"], [true, "Your own devices", "not set"]]);

console.log("\nmodels, and what was accepted\n");
r = rows({});
check("the model on the home network is yours", [r["model:local"].place, r["model:local"].on, "accepted" in r["model:local"]], ["yours", true, false]);
check("the cloud model is outside, with nothing accepted", [r["model:cloud"].place, r["model:cloud"].to, r["model:cloud"].accepted], ["outside", "api.cloud.test", []]);
check("and says private material is refused", r["model:cloud"].stops.startsWith("Private material is refused"), true);
setAcceptance("cloud", "mail", true, new Date("2026-12-20T10:00:00Z"));
r = rows();
check("accepting mail shows on the row, with its date", r["model:cloud"].accepted, [{ at: "2026-12-20T10:00:00.000Z", kind: "mail", label: "Mail" }]);
check("and the row stops saying it is refused", r["model:cloud"].stops.includes("refused"), false);
setAcceptance("cloud", "mail", false);
check("taking it back clears it", rows()["model:cloud"].accepted, []);
check("speech and meeting notes at an outside address are shut: the rail refuses them", [r.speech.place, r.speech.on, r["meeting-extraction"].on], ["outside", false, false]);
check("the search index at home is yours and open", [r.embeddings.place, r.embeddings.on], ["yours", true]);

console.log("\nwhat the screen gets\n");
rows({ mcp: { enabled: true, servers: { atlas: { tokenEnv: "WAYS_OUT_MCP_TOKEN", url: "https://mcp.atlas.example/v1?key=hidden" } } } });
const page = waysOut();
const text = JSON.stringify(page);
check("no key and no query string is in it", ["never-shown", "hidden", "/v1"].filter((s) => text.includes(s)), []);
check("every row fills in its words", page.groups.flatMap((g) => g.rows).filter((x) => ![x.name, x.to, x.sends, x.stops, x.change].every((s) => typeof s === "string" && s.length > 2)).map((x) => x.id), []);
check("the count is the open rows that go outside", page.open, page.groups.flatMap((g) => g.rows).filter((x) => x.on && x.place === "outside").length);
check("it says the outgoing check only logs while it does", page.groups.flatMap((g) => g.rows).find((x) => x.id === "browser").stops.includes("only keeps a log"), true);
check("and that it is not a record of what was sent", page.limits[0].includes("not a record"), true);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
