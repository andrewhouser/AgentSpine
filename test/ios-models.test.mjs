/**
 * The iOS models against real server output — a contract test across a language boundary.
 * Run with `node test/ios-models.test.mjs`.
 *
 * ## The failure this exists to catch
 *
 * `/api/builds` is produced by src/builds.ts and consumed by `Build` in
 * ios/AgentSpine/Core/Models.swift, and nothing connects the two but a field name. Rename a
 * column on the server, or make a nullable one non-optional in Swift, and **both sides still
 * compile**: the app type-checks, the server type-checks, and `JSONDecoder` throws on a real
 * device with a real user watching. Xcode cannot catch it, `tsc` cannot catch it, and the
 * iOS app has no test target of its own.
 *
 * So this runs the actual decode. The structs are **extracted from Models.swift**, never
 * retyped here — a copy would drift from the app and then pass forever while the app broke.
 * If the extraction markers go missing it throws rather than quietly testing nothing.
 *
 * ## Why it may skip
 *
 * It needs `swiftc`, which not every machine running `npm test` has. Without it the test
 * prints SKIP and exits 0: a missing compiler is not a failing contract. `Codable` needs no
 * SwiftUI macros, so this works where a full `-typecheck` of the app does not — which is the
 * whole reason this check is possible at all in a sandbox.
 *
 * It also compiles those structs against Foundation ALONE. If a future field drags SwiftUI
 * into `Build`, this fails at the compile step. That is intentional: a wire model should be
 * plain data.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = path.dirname(import.meta.dirname);

/**
 * How to invoke the compiler.
 *
 * On a Mac it has to go THROUGH `xcrun`, not via the path `xcrun --find` returns: that path
 * is real and executable, but running it directly leaves SDKROOT unset and the compiler
 * cannot load the standard library — `unable to load standard library for target …`, which
 * reads like a broken toolchain and is really a missing environment. Elsewhere (a Linux
 * toolchain, say) there is no xcrun and a plain `swiftc` on PATH is invoked directly.
 */
const findSwiftc = () => {
  try {
    const found = execFileSync("xcrun", ["--find", "swiftc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (found && fs.existsSync(found)) return { args: ["swiftc"], cmd: "xcrun" };
  } catch {
    /* no xcrun — fall through to a bare toolchain */
  }
  try {
    const found = execFileSync("which", ["swiftc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (found && fs.existsSync(found)) return { args: [], cmd: found };
  } catch {
    /* no swiftc at all */
  }
  return null;
};

const swiftc = findSwiftc();
if (!swiftc) {
  console.log("\n  SKIP  no swiftc on this machine — the iOS models cannot be checked here\n");
  process.exit(0);
}

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-ios-")));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
// A machine whose .env has HEADSUP_ENABLED=false would answer "disabled" to everything asserted here.
process.env.HEADSUP_ENABLED = "true";
process.env.AGENTSPINE_BACKUP_DIR = path.join(root, "backups");

// --- a repository with a branch, a commit, and an untracked file ---
const repo = path.join(root, "repo");
fs.mkdirSync(repo);
const policyPath = path.join(root, "policy.json");
fs.writeFileSync(
  policyPath,
  JSON.stringify({
    autoExecute: { irreversibleAlwaysConfirm: true, reversible: true },
    build: { enabled: true, repos: { [repo]: { defaultBranch: "main", gitWrite: true } } },
    fs: { readableDirs: [root], writableDirs: [root] },
    version: 1,
  }),
);
process.env.POLICY_PATH = policyPath;

const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
execFileSync("git", ["init", "-b", "main", repo], { stdio: "ignore" });
git("config", "user.email", "test@example.invalid");
git("config", "user.name", "Test");
fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
git("add", "-A");
git("commit", "-m", "initial");
git("switch", "-c", "agentspine/demo");
fs.writeFileSync(path.join(repo, "a.txt"), "one\ntwo\n");
git("add", "-A");
git("commit", "-m", "second line");
fs.writeFileSync(path.join(repo, "new.rs"), "fn main() {}\n");

const store = await import("../src/memory/store.ts");
const { recordDeliverable } = await import("../src/deliverables.ts");
const { buildDiff, listBuilds } = await import("../src/builds.ts");

const log = (runId, tool, args, target, decision, output) =>
  store.logAction(runId, { args, tool }, { reversibility: "reversible", summary: "", target }, decision, output);

// A full build…
const full = store.startRun({ kind: "subagent", task: "add a --json flag" });
log(full, "git_write", { branch: "agentspine/demo", repo, verb: "branch" }, `${repo}@main`, "executed", "created");
log(full, "run_command", { name: "test", repo }, `${repo}#test`, "executed", "$ cargo test\nin r — FAILED (exit 101) in 9.2s");
log(full, "run_command", { name: "test", repo }, `${repo}#test`, "executed", "$ cargo test\nin r — PASSED (exit 0) in 9.4s");
log(full, "git_write", { message: "second line", repo, verb: "commit" }, `${repo}@agentspine/demo`, "executed", "committed");
log(full, "run_command", { name: "deploy", repo }, `${repo}#deploy`, "denied", "DENIED: not declared");
recordDeliverable(path.join(repo, "a.txt"), "edit", full);
store.finishRun(full, "ok", "Done.");

// …and the null cases, which are the ones an optional in Swift gets wrong.
const branchOnly = store.startRun({ kind: "do", task: null });
log(branchOnly, "git_write", { branch: "agentspine/x", repo, verb: "branch" }, `${repo}@main`, "executed", "created");

const noTarget = store.startRun({ kind: "do", task: "unresolvable" });
log(noTarget, "run_command", { name: "test" }, "", "error", "ERROR: could not run");

fs.writeFileSync(path.join(root, "builds.json"), JSON.stringify(listBuilds()));
fs.writeFileSync(path.join(root, "diff.json"), JSON.stringify(await buildDiff(full)));

// --- /api/meetings/live while recording ---
// The phone polls this every few seconds. `elapsedMs` comes from the listener's byte count,
// and ffmpeg's pipe reads are arbitrary lengths, so the count is rarely a whole number of
// milliseconds. 2,749,066 bytes is the reading that produced 85908.3125 on a real device and
// failed the whole decode. Shaped exactly as `liveStatus()` in src/meetings/session.ts
// returns it, which can't be called here without a running ffmpeg capture.
const { Listener } = await import("../src/senses/listen.ts");
const listener = new Listener({ device: "USB PnP Sound Device", live: true });
listener.retainedBytes = 2_749_066;
fs.writeFileSync(
  path.join(root, "live.json"),
  JSON.stringify({
    device: "USB PnP Sound Device",
    elapsedMs: listener.elapsedMs,
    meetingId: 12,
    pendingChunks: listener.pendingChunks,
    recording: true,
  }),
);

// --- a provider test that failed at the first step: real output, with the optional fields absent ---
const testWords = await import("../web/src/lib/provider-test.ts");
const { testProvider } = await import("../src/provider-test.ts");
const providerTest = await testProvider({ apiKey: "", baseUrl: "http://127.0.0.1:1/v1", class: "local", declaredBy: "LOCAL_LLM_URL", id: "local", lease: null, model: "m" });

// --- /api/study, /api/study/due and a review, from src/study/review.ts ---
// The grade comes from a scripted asker; the shapes are the real ones. Two topics: one with a
// project, a goal, a level and a curriculum, and one with none of those, because the nulls
// are what an optional in Swift gets wrong.
const study = await import("../src/study/store.ts");
const { __setAsker } = await import("../src/study/roles.ts");
const { dueForScreen, reviewWithRecall, studyOverview } = await import("../src/study/review.ts");
__setAsker(async () => ({ feedback: "close enough", score: 0.8 }));
const okta = study.ensureTopic("OAuth and Okta");
study.updateTopic(okta.id, {
  goal: "answer identity questions at PI planning",
  level: 3,
  map: [{ dependsOn: [], name: "Tokens", stumbling: ["scopes"], summary: "what a token is" }],
  projectId: 7,
});
study.ensureTopic("Bare topic");
const c1 = study.addCard(okta.id, "What does PKCE protect?", "The authorization code.");
study.addCard(okta.id, "Name the PKCE values", "verifier, challenge, method");
fs.writeFileSync(path.join(root, "study-due.json"), JSON.stringify(dueForScreen()));
fs.writeFileSync(path.join(root, "study-review.json"), JSON.stringify(await reviewWithRecall(c1, "the auth code")));
fs.writeFileSync(path.join(root, "study-overview.json"), JSON.stringify(studyOverview()));

// --- heads-up: real server output, for the app's Headsup models ---
// Everything here is produced by the server's own functions, so a renamed field breaks this test
// instead of a phone. The cards are set explicitly so the assertions in Swift are exact.
process.env.EMBEDDINGS_URL = "";
const hLedger = await import("../src/headsup/ledger.ts");
const hCards = await import("../src/headsup/research/cards.ts");
const hDates = await import("../src/headsup/dates.ts");
const { researchHeadsup } = await import("../src/headsup/research/run.ts");
const { runMorningHeadsup } = await import("../src/headsup/morning.ts");
const hNow = new Date(2026, 10, 18, 8, 0);
const hCand = (kind, subject, key, extra = {}) => ({ daysUntil: 10, dedupeKey: key, fingerprint: "", kind, location: "", sourceId: key, startsAt: "2026-11-28", subject, timeSensitive: false, ...extra });

// A birthday, answered yes and researched. The first research run (no web) and a failing one are
// kept as the "what Look again reports" fixtures; then the cards are replaced with exact ones.
const bday = hLedger.markOffered(hCand("birthday", "Garrett's Birthday", "ios:b"), 0, hNow);
hLedger.answer(bday.id, "yes", hNow);
const researchDeps = (over = {}) => ({
  allNames: () => ["Garrett"], getPage: async () => ({ ok: false, reason: "HTTP 403" }), image: async () => null, now: () => hNow, place: () => "Asheville, NC",
  recipient: async () => ({ cuisines: [], interests: ["coffee"], namesSeen: [], relationship: "sibling" }),
  search: async () => [], searchAllowed: () => true, send: async () => {}, ...over,
});
const researchOk = await researchHeadsup(bday.id, researchDeps());
const researchErr = await researchHeadsup(bday.id, researchDeps({ search: async () => { throw new Error("provider down"); } }));
fs.writeFileSync(path.join(root, "headsup-research.json"), JSON.stringify([researchOk, researchErr]));
hCards.replaceCards(bday.id, [
  { amount: 42.5, currency: "USD", host: "shop.example", imageId: 3, kind: "gift", note: "A pour-over set", priceText: "$42.50", title: "Pour-Over Set", url: "https://shop.example/p/1" },
  { host: "guide.example", kind: "link", note: "A blocked page", title: "Best coffee gifts", url: "https://guide.example/best" },
], hNow);
hLedger.markResearched(bday.id, { note: "", query: "birthday gift ideas for a sibling who likes coffee" }, hNow);

hLedger.markOffered(hCand("bill", "Electric bill $140", "ios:bill", { amount: "$140", daysUntil: 5, startsAt: "2026-11-23T09:00:00-05:00" }), 0, hNow);
const anniv = hLedger.markOffered(hCand("anniversary", "Your Anniversary", "ios:a"), 0, hNow);
hLedger.answer(anniv.id, "later", hNow);
// A flight with a watch started: the "watch" object an app has to decode.
const { enableWatch: hEnableWatch } = await import("../src/headsup/watch/enable.ts");
const flightRow = hLedger.markOffered(hCand("flight", "Flight to Denver", "ios:f", { flightNumber: "UA 482", startsAt: "2026-11-20T14:00:00-05:00" }), 0, hNow);
hLedger.answer(flightRow.id, "yes", hNow);
hEnableWatch(hLedger.getById(flightRow.id), hNow);
const headsupsJson = JSON.stringify(hLedger.listForClient("all", 500));
// The narrow push token must never be part of what any client is sent.
if (/answer_token|answerToken|headsupToken/i.test(headsupsJson)) throw new Error("a push token leaked into the /api/headsups payload");
fs.writeFileSync(path.join(root, "headsups.json"), headsupsJson);

// Dates: one remembered, one noticed in chat and waiting to be confirmed.
hDates.addDate({ day: 4, month: 3, occasion: "birthday", who: "Garrett" }, hNow);
hDates.proposeDatesFromChat("Mia's birthday is June 9");
fs.writeFileSync(path.join(root, "headsup-dates.json"), JSON.stringify(hDates.datesForClient()));

// Preferences: one changed from the default, so the app has to decode a real mixture.
const { updatePrefs: hUpdatePrefs } = await import("../src/headsup/prefs.ts");
const { prefsForClient: hPrefsForClient } = await import("../src/headsup/prefs-view.ts");
// Both quiet hours are set here: this checks the wire shape, and leaning on the default end hour
// broke this suite when that default moved from 7 to 6 (3b6be95).
hUpdatePrefs({ dailyCap: 2, kinds: { bill: false }, quietEndHour: 7, quietStartHour: 22 });
fs.writeFileSync(path.join(root, "headsup-prefs.json"), JSON.stringify(hPrefsForClient()));

// What "Check now" reports: a quiet day, and a calendar that could not be read.
const runDeps = (fetchEvents) => ({ fetchEvents, googleEnabled: () => true, remembered: () => [], send: async () => {} });
const runNothing = await runMorningHeadsup(hNow, { force: true }, runDeps(async () => ({ errors: [], events: [] })));
const runError = await runMorningHeadsup(hNow, { force: true }, runDeps(async () => { throw new Error("Google API HTTP 401"); }));
fs.writeFileSync(path.join(root, "headsup-run.json"), JSON.stringify([runNothing, runError]));

// --- the models, taken from the app rather than restated ---
const modelsPath = path.join(REPO, "ios", "AgentSpine", "Core", "Models.swift");
const models = fs.readFileSync(modelsPath, "utf8");
const START = "// MARK: - Builds";
const END = "/// A file the assistant wrote for you.";
const from = models.indexOf(START);
const to = models.indexOf(END);
if (from < 0 || to < 0 || to < from) {
  throw new Error(`could not find the Builds section in ${modelsPath} (markers: "${START}" … "${END}")`);
}
const section = models.slice(from, to);
for (const needle of ["struct BuildCommand", "struct Build:", "struct BuildDiff"]) {
  if (!section.includes(needle)) throw new Error(`the extracted section is missing ${needle} — markers moved?`);
}
const liveFrom = models.indexOf("struct MeetingLiveStatus:");
const liveTo = liveFrom < 0 ? -1 : models.indexOf("\n}\n", liveFrom);
if (liveFrom < 0 || liveTo < 0) throw new Error(`could not find struct MeetingLiveStatus in ${modelsPath}`);
const liveSection = models.slice(liveFrom, liveTo + 3);

const studyFrom = models.indexOf("// MARK: - Study");
const studyTo = studyFrom < 0 ? -1 : models.indexOf("\n// MARK:", studyFrom + 1);
if (studyFrom < 0 || studyTo < 0) throw new Error(`could not find the Study section in ${modelsPath}`);
const studySection = models.slice(studyFrom, studyTo);
for (const needle of ["struct StudyOverview", "struct StudyTopic", "struct StudyDueCard", "struct StudyReview"]) {
  if (!studySection.includes(needle)) throw new Error(`the Study section is missing ${needle} — markers moved?`);
}

const hFrom = models.indexOf("// MARK: - Heads-up");
const hTo = hFrom < 0 ? -1 : models.indexOf("\n// MARK:", hFrom + 1);
if (hFrom < 0 || hTo < 0) throw new Error(`could not find the Heads-up section in ${modelsPath}`);
const headsupSection = models.slice(hFrom, hTo);
for (const needle of ["struct HeadsupPrefs", "struct HeadsupUnavailable", "struct HeadsupCard", "struct HeadsupWatch", "struct Headsup:", "struct HeadsupProposal", "struct RememberedDate", "struct HeadsupDates", "struct HeadsupRunResult", "struct HeadsupResearchResult"]) {
  if (!headsupSection.includes(needle)) throw new Error(`the Heads-up section is missing ${needle} — markers moved?`);
}

// --- refused calls, run notes, the Instagram queue and a client's project, as the server builds them ---
const { REFUSED_PREFIX } = await import("../src/broker.ts");
const { describeRunNote } = await import("../web/src/lib/runNotes.ts");
const igQueue = await import("../src/instagram/queue.ts");
const clientStore = await import("../src/clients/store.ts");
const { createProject } = await import("../src/projects/store.ts");
const { clientView } = await import("../src/clients/prospects.ts");

const noteRun = store.startRun({ kind: "schedule", task: "nightly" });
store.logAction(noteRun, { args: {}, tool: "browser" }, null, "denied", `${REFUSED_PREFIX} moving money is refused`);
store.logAction(null, { args: {}, tool: "web_fetch" }, null, "denied", `${REFUSED_PREFIX} a never-visit domain`);
store.logAction(noteRun, { args: {}, tool: "write_file" }, null, "denied", "DENIED: outside the writable folders");
const refusalRows = store.listRefusals(20);
const noteCases = [
  ["paused_for_person", { waitedMs: 42_400 }],
  ["paused_for_person", { waitedMs: 200 }],
  ["paused_for_person", { waitedMs: 59_600 }],
  ["paused_for_person", { waitedMs: 185_000 }],
  ["paused_for_person", {}],
  ["compacted", { after: 17_900, before: 31_200, stubs: 3 }],
  ["compacted", { after: 600, before: 999.6, stubs: 1 }],
  ["compacted", { after: 1500, before: 1_234_567, stubs: 0 }],
  ["budget", { reason: "tokens", tokens: 221_400 }],
  ["budget", { elapsedMs: 720_000, reason: "time" }],
  ["budget", { elapsedMs: 90_000.5, reason: "time" }],
  ["budget", { reason: "steps", steps: 10 }],
  ["budget", { reason: "steps" }],
  ["budget", { reason: "steps", steps: 0 }],
  ["problem", { area: "credential", text: "The Gmail read token was refused (401)." }],
  ["problem", { area: "missing", text: "  ~/Inbox/weekly.csv is not there  " }],
  ["problem", { area: "other", text: "The page asked me to email it a password." }],
  ["problem", { area: "nonsense", text: "" }],
  ["problem", {}],
  ["something_new", { reason: { nested: true }, tokens: "many" }],
];
for (const [kind, detail] of noteCases) store.addRunNote(noteRun, kind, detail);
fs.writeFileSync(path.join(root, "refusals.json"), JSON.stringify(refusalRows));
fs.writeFileSync(path.join(root, "run-notes.json"), JSON.stringify(store.runNotes(noteRun)));
fs.writeFileSync(path.join(root, "run-notes-expected.json"), JSON.stringify(noteCases.map(([kind, detail]) => describeRunNote({ detail, kind }) ?? "")));
// The same notes as live events: the detail's fields beside the envelope.
fs.writeFileSync(path.join(root, "run-note-events.json"), JSON.stringify(noteCases.map(([type, detail], seq) => JSON.stringify({ ...detail, seq, ts: "2026-11-29T10:00:00.000Z", type }))));

const clientProject = createProject("Ridgeline");
const inProject = clientStore.setClientProject(clientStore.upsertClient("Ridgeline Cabinets", {}).id, clientProject);
fs.writeFileSync(path.join(root, "clients.json"), JSON.stringify([clientView(inProject.row), clientView(clientStore.upsertClient("No Project Co", {}))]));

// The Features form, from the server's own code over the committed example files (invented values), in a process of
// its own: settings and secrets are read once and cached, and this suite has already read them with no key set. One
// key comes from the variable and the other is unset, so both of a secret's states are decoded.
const featureDir = path.join(root, "features");
fs.mkdirSync(path.join(featureDir, "settings"), { recursive: true });
for (const f of fs.readdirSync(path.join(REPO, "settings")).filter((n) => n.endsWith(".example.json")))
  fs.copyFileSync(path.join(REPO, "settings", f), path.join(featureDir, "settings", f.replace(".example", "")));
// Empty rather than deleted: config.ts loads .env, which never overrides a variable already set, so a real key in
// this machine's .env cannot turn "not set" into "set".
const featureEnv = { ...process.env, AERODATABOX_RAPIDAPI_KEY: "invented-key", SECRETS_DIR: path.join(featureDir, "secrets"), SETTINGS_DIR: path.join(featureDir, "settings"), TOMTOM_API_KEY: "" };
fs.writeFileSync(
  path.join(root, "settings-features.json"),
  execFileSync(process.execPath, ["--input-type=module", "-e", `const f = await import(${JSON.stringify(path.join(REPO, "src/feature-settings.ts"))}); process.stdout.write(JSON.stringify(f.listFeatureForms()));`], {
    encoding: "utf8",
    env: featureEnv,
  }),
);

const igRow = {
  account: "example.studio", approved: 0, approved_at: null, approved_by: null, approved_hash: null, caption: "First line\n\nLast line", expires_at: "2026-11-27T20:00:00.000Z",
  hold_reason: null, id: "2026-11-27T12:00/S14/feed", image_path: "a.jpg", image_sha256: "ab", image_url: "https://img.example/a.jpg", kind: "post", note: null, permalink: null,
  problem: null, publish_at: "2026-11-27T18:00:00.000Z", publish_local: "2026-11-27T12:00", release_condition: null, require_live: 0, status: "pending", surface: "feed", tz: "America/Chicago",
};
const igSeen = igQueue.contentHash(igRow);
const igRows = [
  igRow,
  { ...igRow, approved: 1, approved_hash: igSeen },
  { ...igRow, approved: 1, approved_hash: igSeen, caption: "Edited" },
  { ...igRow, image_url: null },
  { ...igRow, status: "published" },
  // A Reel with a chosen cover (2026-12-22).
  { ...igRow, cover_sha256: "cd", cover_url: "https://img.example/c.jpg", image_url: "https://img.example/a.mp4", media_type: "video" },
].map(igQueue.rowForClient);
fs.writeFileSync(path.join(root, "instagram.json"), JSON.stringify({ cleanup: "Cleanup dry run: nothing to remove among 1 hosted file.", enabled: true, live: false, rows: igRows }));

// The Bluesky and Threads queues, as the server builds them (src/social/queue.ts).
const socialQueue = await import("../src/social/queue.ts");
const socialText = await import("../src/social/text.ts");
const socialRules = await import("../src/social/rules.ts");
const socialRow = {
  account: "example.studio", alt_text: "A poster", approved: 0, approved_at: null, approved_by: null, approved_hash: null, attempts: 0, created: "2026-11-20T00:00:00.000Z", edited_at: null, expedite: 0,
  expires_at: "2026-11-27T20:00:00.000Z", hold_notified: null, hold_reason: null, id: "2026-11-27T12:00/S14/bluesky", image_path: "a.jpg", image_sha256: "ab", image_url: "https://img.example/a.jpg", kind: "post",
  last_error: null, note: null, permalink: null, platform: "bluesky", post_id: "S14", problem: null, publish_at: "2026-11-27T18:00:00.000Z", publish_attempted_at: null, publish_local: "2026-11-27T12:00",
  published_at: null, published_id: null, reconcile_checks: 0, remote_created_at: null, remote_key: null, require_live: 0, status: "pending", text: "Doors at eight. https://show.example/live", tz: "America/Chicago", updated: "2026-11-20T00:00:00.000Z",
};
const socialSeen = socialQueue.contentHash(socialRow);
const socialRows = [
  socialRow,
  { ...socialRow, approved: 1, approved_hash: socialSeen },
  { ...socialRow, approved: 1, approved_hash: socialSeen, edited_at: "2026-11-21T00:00:00.000Z", text: "Edited" },
  { ...socialRow, approved: 1, approved_hash: socialQueue.contentHash({ ...socialRow, require_live: 1 }), kind: "replay", require_live: 1, status: "container" },
  { ...socialRow, status: "skipped" },
].map(socialQueue.rowForClient);
fs.writeFileSync(path.join(root, "social.json"), JSON.stringify({ account: "example.studio", canUpload: true, credential: "an app password, saved 2026-11-20", enabled: true, live: false, rows: socialRows }));
// The calendar of every channel: the server's own answer, and the web's own month arithmetic to hold the app's against.
const { plannedPosts } = await import("../src/social/planned.ts");
const webCalendar = await import("../web/src/lib/socialCalendar.ts");
{
  const { rawDb } = await import("../src/memory/store.ts");
  const keys = Object.keys(socialRow).filter((k) => socialRow[k] !== undefined);
  const put = rawDb.prepare(`INSERT INTO social_posts (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`);
  for (const over of [{ id: "cal/1" }, { id: "cal/2", publish_at: "2026-11-28T03:00:00.000Z", status: "published" }]) put.run(...keys.map((k) => ({ ...socialRow, ...over })[k]));
}
const plannedNov = plannedPosts({ bluesky: { account: "x", enabled: true } }, "2026-11-01", "2026-12-05");
fs.writeFileSync(path.join(root, "planned.json"), JSON.stringify(plannedNov));
const months = ["2026-02", "2026-11", "2027-01", "2027-03", "2028-02"];
// Texts whose length the two platforms count differently, with the server's own counts.
const socialSamples = ["Doors at eight", "Tonight 🎧🔥 two rooms", "Flag 🇺🇸 and thumbs 👍🏽", "#1 * 2", "naïve café"];
const socialCounts = socialSamples.map((t) => [socialText.lengthOn("bluesky", t), socialText.lengthOn("threads", t)]);

const cut = (start, end) => {
  const a = models.indexOf(start);
  const b = a < 0 ? -1 : models.indexOf(end, a + 1);
  if (a < 0) throw new Error(`could not find "${start}" in ${modelsPath}`);
  return models.slice(a, b < 0 ? undefined : b);
};
const notesSection = cut("// MARK: - Refused calls and run notes", "\n// MARK:");
const instagramSection = cut("// MARK: - Instagram queue", "\n// MARK:");
const clientSection = `${cut("struct Client:", "\n}\n")}\n}\n`;
const projectSection = `${cut("struct Project:", "\n}\n")}\n}\n`;
const socialSection = cut("// MARK: - Social queues (Bluesky, Threads)", "\n// MARK:");
const calendarSection = cut("// MARK: - Social calendar (every channel, by day)", "\n// MARK:");
const featureSection = cut("// MARK: - Feature settings (the Features screen)", "\n// MARK:");
// Settings → Models: the providers view, the quiet line's data on a served model, and the dates the state line prints.
const providersSection = cut("// MARK: - Model providers (Settings → Models)", "\n// MARK:");
const datesSection = cut("// MARK: - Dates", "\n// MARK:");
const servedSection = `${cut("struct ServedModel:", "\n}\n")}\n}\n\n${cut("struct FirstChoice:", "\n}\n")}\n}\n`;
const privacySection = cut("// MARK: - Privacy rail", "\n// MARK:");

// The web's sentences are in its component, so they are looked for there rather than imported.
const igWeb = fs.readFileSync(path.join(REPO, "web/src/components/InstagramView/InstagramView.tsx"), "utf8");
for (const m of instagramSection.matchAll(/static let \w+ = "([^"]+)"/g)) {
  if (!igWeb.includes(m[1])) throw new Error(`the web's Instagram page no longer says "${m[1]}"`);
}
const socialWeb = fs.readFileSync(path.join(REPO, "web/src/components/SocialChannelView/SocialChannelView.tsx"), "utf8");
for (const m of socialSection.matchAll(/static let \w+ = "([^"]+)"/g)) {
  if (!socialWeb.includes(m[1])) throw new Error(`the web's Bluesky and Threads page no longer says "${m[1]}"`);
}

const main = [
  "",
  "let dec = JSONDecoder()",
  'func load(_ p: String) -> Data { try! Data(contentsOf: URL(fileURLWithPath: p)) }',
  "var failed = 0",
  "var passed = 0",
  'func check(_ label: String, _ ok: Bool, _ detail: String = "") {',
  '    print("  \\(ok ? "PASS" : "FAIL")  \\(label.padding(toLength: 54, withPad: " ", startingAt: 0))\\(ok ? "" : detail)")',
  "    if ok { passed += 1 } else { failed += 1 }",
  "}",
  "do {",
  "    let builds = try dec.decode([Build].self, from: load(CommandLine.arguments[1]))",
  '    check("the list decodes at all", builds.count == 3, "got \\(builds.count)")',
  '    let b = builds.first(where: { $0.branch == "agentspine/demo" })!',
  '    check("run_id maps onto runID", b.runID > 0, "\\(b.runID)")',
  '    check("id is the run id", b.id == b.runID)',
  '    check("every command survives the wire", b.commands.count == 5, "\\(b.commands.count)")',
  '    check("a verdict string arrives intact", b.commands[2].verdict == "PASSED (exit 0)", b.commands[2].verdict)',
  '    check("a denial keeps its decision", b.commands[4].decision == "denied", b.commands[4].decision)',
  '    check("ok true renders as passed", b.verdict == "passed", b.verdict)',
  '    check("repoName shortens the path", b.repoName == "repo", b.repoName)',
  '    check("commits are a number", b.commits == 1, "\\(b.commits)")',
  '    check("files written", b.files == ["a.txt"], "\\(b.files)")',
  '    check("the task comes through", b.task == "add a --json flag", b.task ?? "nil")',
  "    let none = builds.first(where: { $0.ok == nil })",
  '    check("a null ok decodes to nil, not false", none != nil)',
  '    check("and stays three-valued in the UI", none?.verdict == "no command ran", none?.verdict ?? "nil")',
  '    check("a null task decodes to nil", builds.contains { $0.task == nil })',
  '    check("a null repo never breaks repoName", builds.allSatisfy { !$0.repoName.isEmpty })',
  "",
  "    let diff = try dec.decode(BuildDiff.self, from: load(CommandLine.arguments[2]))",
  '    check("the diff decodes", diff.branch == "agentspine/demo", diff.branch ?? "nil")',
  '    check("against the right base", diff.base == "main", diff.base ?? "nil")',
  '    check("stat is populated", diff.stat.contains("a.txt"), diff.stat)',
  '    check("the patch carries the change", diff.patch.contains("+two"))',
  '    check("untracked is a list of names", diff.untracked == ["new.rs"], "\\(diff.untracked)")',
  "} catch {",
  '    print("  FAIL  decoding threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  "    let live = try dec.decode(MeetingLiveStatus.self, from: load(CommandLine.arguments[3]))",
  '    check("live status decodes mid-recording", live.recording)',
  '    check("elapsedMs is whole milliseconds", live.elapsedMs == 85908, "\\(live.elapsedMs)")',
  '    check("meetingId maps onto meetingID", live.meetingID == 12, "\\(live.meetingID ?? -1)")',
  "} catch {",
  '    print("  FAIL  live status threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  '    let pj = { (extra: String) in try dec.decode(Project.self, from: Data("{\\"id\\":1,\\"name\\":\\"Demo\\"\\(extra)}".utf8)) }',
  '    check("never_leaves 0 decodes as off", try pj(",\\"never_leaves\\":0").neverLeavesOn == false)',
  '    check("never_leaves 1 decodes as on", try pj(",\\"never_leaves\\":1").neverLeavesOn == true)',
  '    check("a missing never_leaves reads as on", try pj("").neverLeavesOn == true)',
  "} catch {",
  '    print("  FAIL  project threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  `    let pt = try dec.decode(ProviderTestAnswer.self, from: Data(#"${JSON.stringify({ test: providerTest })}"#.utf8))`,
  '    check("a provider test decodes with its three steps", pt.test?.steps.map { $0.state } == ["failed", "todo", "todo"] && pt.test?.isLive == false)',
  '    check("only the failed step carries a remedy", pt.test?.steps[0].remedy != nil && pt.test?.steps[1].remedy == nil && pt.test?.reply == nil)',
  '    check("no test yet decodes as nil", try dec.decode(ProviderTestAnswer.self, from: Data("{\\"test\\":null}".utf8)).test == nil)',
  ...["local", "cloud"].flatMap((c) => [
    `    check("the ${c} test button reads as on the web", ProviderTestWords.label(isLocal: ${c === "local"}) == ${JSON.stringify(testWords.testLabel(c))})`,
    `    check("and so does its note", ProviderTestWords.note(isLocal: ${c === "local"}) == ${JSON.stringify(testWords.testNote(c))})`,
  ]),
  ...["ok", "failed", "running", "waiting", "todo", "unknown"].map((s) => `    check("a step that is ${s} is said as on the web", ProviderTestWords.step("${s}") == ${JSON.stringify(testWords.stepWord(s))})`),
  '    let v = try dec.decode(ProvidersView.self, from: Data("""',
  '    {"order":{"standard":{"normal":["local","cloud"],"private":["local"]},"deep":{"normal":["cloud"],"private":[]}},',
  '     "providers":[{"id":"local","class":"local","model":"m1","host":"10.0.0.9:8080","declaredBy":"LOCAL_LLM_URL","state":"ready"},',
  '                  {"id":"cloud","class":"cloud","model":"gpt-x","host":"api.example.com","declaredBy":"OPENAI_API_KEY","state":"broken","at":"2026-12-13T15:10:00.000Z","why":"401 invalid_api_key"}]}',
  '    """.utf8))',
  '    check("providers decode with their class and state", v.providers.map { "\\($0.id):\\($0.class):\\($0.state)" } == ["local:local:ready", "cloud:cloud:broken"])',
  '    check("a private list may be empty", v.order["deep"]?.private == [] && v.order["standard"]?.private == ["local"])',
  '    check("the order table names a provider by model and place", v.name("local") == "m1 (your machine)" && v.name("cloud") == "gpt-x (api.example.com)")',
  '    check("an empty private list reads as refused", v.list(v.order["deep"]!.private, none: "Nowhere: private work is refused") == "Nowhere: private work is refused")',
  '    check("a list reads in order with arrows", v.list(["local", "cloud"], none: "None") == "m1 (your machine) → gpt-x (api.example.com)")',
  '    check("a ready provider reads In use, which is all its state knows", v.providers[0].stateLine == "In use")',
  '    check("a broken one says it stays down until fixed", v.providers[1].stateLine.hasPrefix("Not working since ") && v.providers[1].stateLine.hasSuffix("until you say it is fixed"))',
  '    check("the roles are labelled as on the web", ProvidersView.roles.map { $0.label } == ["Quick steps", "Most work", "Hard questions", "Pictures"])',
  '    let cooling = try dec.decode(ProviderRow.self, from: Data("{\\"id\\":\\"c\\",\\"class\\":\\"cloud\\",\\"model\\":\\"m\\",\\"host\\":\\"h\\",\\"declaredBy\\":\\"K\\",\\"state\\":\\"cooling\\",\\"at\\":\\"2026-12-13T15:10:00.000Z\\"}".utf8))',
  '    check("a cooling one says when it is tried again", cooling.stateLine.hasPrefix("At its limit, tried again at "))',
  '    let sv = try dec.decode(ServedModel.self, from: Data("{\\"cloud\\":false,\\"model\\":\\"m\\",\\"tier\\":\\"standard\\",\\"via\\":\\"local\\",\\"firstChoice\\":{\\"provider\\":\\"cloud\\",\\"reason\\":\\"cooling\\",\\"until\\":\\"2026-12-13T15:10:00.000Z\\"}}".utf8))',
  '    let acc = try dec.decode(ProviderAcceptance.self, from: Data("{\\"provider\\":\\"cloud\\",\\"kinds\\":[{\\"kind\\":\\"mail\\",\\"label\\":\\"Mail\\",\\"on\\":true,\\"at\\":\\"2026-12-13T15:10:00.000Z\\"},{\\"kind\\":\\"files\\",\\"label\\":\\"Files\\",\\"on\\":false,\\"at\\":null}]}".utf8))',
  '    check("acceptance: on carries a date, off carries null", acc.kinds[0].on && acc.kinds[0].at != nil && !acc.kinds[1].on && acc.kinds[1].at == nil)',
  '    check("acceptance kinds keep their order and label", acc.provider == "cloud" && acc.kinds.map { $0.id } == ["mail", "files"] && acc.kinds[0].label == "Mail")',
  '    let rowJSON = { (lease: String) in "{\\"id\\":\\"c\\",\\"class\\":\\"cloud\\",\\"model\\":\\"m\\",\\"host\\":\\"h\\",\\"declaredBy\\":\\"K\\",\\"state\\":\\"ready\\",\\"lease\\":\\(lease)}" }',
  '    let leased = try dec.decode(ProviderRow.self, from: Data(rowJSON("{\\"held\\":false,\\"pool\\":\\"p\\",\\"slots\\":1}").utf8))',
  '    let unleased = try dec.decode(ProviderRow.self, from: Data(rowJSON("null").utf8))',
  '    check("a lease decodes when present and is nil when null", leased.lease?.slots == 1 && leased.lease?.held == false && unleased.lease == nil && v.providers[0].lease == nil)',
  '    check("a served model carries its first choice", sv.firstChoice?.reason == "cooling" && sv.firstChoice?.provider == "cloud")',
  '    let plain = try dec.decode(ServedModel.self, from: Data("{\\"cloud\\":false,\\"model\\":\\"m\\",\\"tier\\":\\"standard\\",\\"via\\":\\"local\\"}".utf8))',
  '    check("a served model without one still decodes", plain.firstChoice == nil && PrivacyWords.turnDetour(reason: plain.firstChoice?.reason) == "")',
  "} catch {",
  '    print("  FAIL  providers threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  "    let ov = try dec.decode(StudyOverview.self, from: load(CommandLine.arguments[4]))",
  '    check("the study overview decodes", ov.topics.count == 2, "\\(ov.topics.count)")',
  '    let t = ov.topics.first(where: { $0.name == "OAuth and Okta" })!',
  '    check("projectId maps onto projectID", t.projectID == 7, "\\(t.projectID ?? -1)")',
  '    check("a level and a goal come through", t.level == 3 && t.goal != nil)',
  '    check("the curriculum decodes in order", t.map.first?.name == "Tokens")',
  '    let bare = ov.topics.first(where: { $0.name == "Bare topic" })!',
  '    check("a topic with no goal/level/project decodes nils", bare.goal == nil && bare.level == nil && bare.projectID == nil)',
  '    check("an empty curriculum is an empty list", bare.map.isEmpty)',
  "    let due = try dec.decode([StudyDueCard].self, from: load(CommandLine.arguments[5]))",
  '    check("due cards decode", due.count == 2, "\\(due.count)")',
  '    check("topicId maps onto topicID", due[0].topicID == t.id, "\\(due[0].topicID)")',
  "    let r = try dec.decode(StudyReview.self, from: load(CommandLine.arguments[6]))",
  '    check("a review decodes", r.score == 0.8, "\\(r.score)")',
  '    check("cardId maps onto cardID", r.cardID == due[0].id, "\\(r.cardID)")',
  '    check("interval arrives as a number of days", r.interval == 1, "\\(r.interval)")',
  "} catch {",
  '    print("  FAIL  study threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  "    let hs = try dec.decode([Headsup].self, from: load(CommandLine.arguments[7]))",
  '    check("heads-ups decode", hs.count == 4, "\\(hs.count)")',
  '    let b = hs.first(where: { $0.kind == "birthday" })!',
  '    check("a researched birthday keeps its state", b.state == "researched", b.state)',
  '    check("its cards arrive in order", b.cards.map { $0.title } == ["Pour-Over Set", "Best coffee gifts"], "\\(b.cards.map { $0.title })")',
  '    check("the exact query comes through", b.query == "birthday gift ideas for a sibling who likes coffee", b.query ?? "nil")',
  '    let g = b.cards[0]',
  '    check("priceText arrives", g.priceText == "$42.50", g.priceText ?? "nil")',
  '    check("amount is a number", g.amount == 42.5, "\\(g.amount ?? -1)")',
  '    check("imageUrl maps onto imageURL", g.imageURL == "/api/headsups/images/3", g.imageURL ?? "nil")',
  '    check("a card kind is a string", g.kind == "gift", g.kind)',
  '    let l = b.cards[1]',
  '    check("a link card has no price or photo", l.priceText == nil && l.imageURL == nil && l.amount == nil)',
  '    check("a note survives", l.note == "A blocked page", l.note ?? "nil")',
  '    let bill = hs.first(where: { $0.kind == "bill" })!',
  '    check("a bill keeps its amount", bill.amount == "$140", bill.amount ?? "nil")',
  '    check("a bill is open and has no cards", bill.state == "offered" && bill.cards.isEmpty)',
  '    check("a timed due date is a string", bill.dueAt == "2026-11-23T09:00:00-05:00", bill.dueAt)',
  '    check("unset fields decode as nil, not absent", bill.query == nil && bill.researchError == nil && bill.researchNote == nil && bill.snoozeUntil == nil)',
  '    check("an all-day due date stays a bare date", b.dueAt == "2026-11-28", b.dueAt)',
  '    let a = hs.first(where: { $0.kind == "anniversary" })!',
  '    check("a snoozed item has its snooze time", a.state == "snoozed" && a.snoozeUntil != nil)',
  '    check("the server says what Yes does on a birthday", b.yesAction == "research" && b.yesLabel == "Yes, find gift ideas", b.yesLabel)',
  '    check("... and on a bill", bill.yesAction == "ack" && bill.yesLabel == "Got it", bill.yesLabel)',
  '    check("... and an item with no watch has none", b.watch == nil && bill.watch == nil)',
  '    let fl = hs.first(where: { $0.kind == "flight" })!',
  '    check("a flight offers to track itself", fl.yesAction == "watch" && fl.yesLabel == "Yes, track this flight", fl.yesLabel)',
  '    check("its watch decodes", fl.watch != nil && fl.watch!.kind == "flight" && fl.watch!.active)',
  '    check("... lastPolled is nil before the first check", fl.watch!.lastPolled == nil)',
  '    check("... and the note says what is needed", (fl.watch!.note ?? "").contains("Tracking starts once it is"), fl.watch!.note ?? "nil")',
  '    check("the answer is recorded", a.answer == "later", a.answer ?? "nil")',
  "",
  "    let d = try dec.decode(HeadsupDates.self, from: load(CommandLine.arguments[8]))",
  '    check("remembered dates decode", d.remembered.count == 1 && d.remembered[0].who == "Garrett", "\\(d.remembered.count)")',
  '    check("with their month and day", d.remembered[0].month == 3 && d.remembered[0].day == 4)',
  '    check("and a readable title", d.remembered[0].title == "Garrett\'s Birthday, every March 4", d.remembered[0].title)',
  '    check("a proposal decodes", d.proposals.count == 1, "\\(d.proposals.count)")',
  '    check("confirmationId maps onto confirmationID", d.proposals[0].confirmationID > 0, "\\(d.proposals[0].confirmationID)")',
  '    check("the proposal names who and when", d.proposals[0].who == "Mia" && d.proposals[0].month == 6 && d.proposals[0].day == 9)',
  '    check("id is the confirmation id", d.proposals[0].id == d.proposals[0].confirmationID)',
  '    check("the card text is the server\'s", d.proposals[0].summary.hasPrefix("REMEMBER A DATE:"), d.proposals[0].summary)',
  "",
  "    let runs = try dec.decode([HeadsupRunResult].self, from: load(CommandLine.arguments[9]))",
  '    check("run results decode", runs.count == 2, "\\(runs.count)")',
  '    check("a quiet day", runs[0].status == "nothing" && runs[0].offered == 0 && runs[0].errors.isEmpty)',
  '    check("a calendar failure carries its reason", runs[1].status == "error" && runs[1].errors == ["Google API HTTP 401"], "\\(runs[1].errors)")',
  "",
  "    let rs = try dec.decode([HeadsupResearchResult].self, from: load(CommandLine.arguments[10]))",
  '    check("research results decode", rs.count == 2, "\\(rs.count)")',
  '    check("a finished run has no error and reports its query", rs[0].status == "done" && rs[0].error == nil && rs[0].query != nil)',
  '    check("a failed run has an error and no query", rs[1].status == "error" && rs[1].error == "provider down" && rs[1].query == nil)',
  "",
  "    let pf = try dec.decode(HeadsupPrefs.self, from: load(CommandLine.arguments[11]))",
  '    check("preferences decode", pf.dailyCap == 2, "\\(pf.dailyCap)")',
  '    check("kinds is a map of booleans", pf.kinds["bill"] == false && pf.kinds["birthday"] == true && pf.kinds["booking"] == true && pf.kinds.count == 7, "\\(pf.kinds)")',
  '    check("quiet hours are whole hours", pf.quietStartHour == 22 && pf.quietEndHour == 7, "\\(pf.quietStartHour)-\\(pf.quietEndHour)")',
  '    check("the floor is carried, read-only", pf.floorMinutes == 30, "\\(pf.floorMinutes)")',
  '    check("unavailable carries reasons as strings", (pf.unavailable.flights ?? "").contains("flightKey") && (pf.unavailable.drive ?? "").contains("routingKey"), "\\(pf.unavailable)")',
  "} catch {",
  '    print("  FAIL  heads-up threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  "    let calls = try dec.decode([RefusedCall].self, from: load(CommandLine.arguments[12]))",
  '    check("refused calls decode, without the ordinary denial", calls.map(\\.tool) == ["web_fetch", "browser"], "\\(calls)")',
  '    check("runId maps onto runID, and may be absent", calls[0].runID == nil && (calls[1].runID ?? 0) > 0)',
  '    check("the reason has no prefix", calls[1].reason == "moving money is refused", calls[1].reason)',
  `    check("the refusal prefix is the broker's", RefusalWords.prefix == ${JSON.stringify(REFUSED_PREFIX)})`,
  '    check("a refusal is told from a denial", RefusalWords.isRefused(RefusalWords.prefix + " x") && !RefusalWords.isRefused("DENIED: x") && !RefusalWords.isRefused(nil))',
  "",
  "    let notes = try dec.decode([RunNote].self, from: load(CommandLine.arguments[13]))",
  "    let wanted = try dec.decode([String].self, from: load(CommandLine.arguments[14]))",
  "    let events = try dec.decode([String].self, from: load(CommandLine.arguments[15]))",
  '    check("run notes decode, unknown kinds and all", notes.count == wanted.count, "\\(notes.count)")',
  "    for (i, note) in notes.enumerated() {",
  '        let said = RunNoteWords.describe(note) ?? ""',
  '        check("note \\(i) (\\(note.kind)) reads as on the web", said == wanted[i], "\\n        want \\(wanted[i])\\n        got  \\(said)")',
  "        let live = RunNote(eventType: note.kind, ts: nil, data: Data(events[i].utf8)).flatMap(RunNoteWords.describe) ?? \"\"",
  '        check("and the same from its live event", live == wanted[i], live)',
  "    }",
  '    check("any other event is not a note", RunNote(eventType: "tool_call", ts: nil, data: Data("{}".utf8)) == nil)',
  "",
  "    let clients = try dec.decode([Client].self, from: load(CommandLine.arguments[16]))",
  '    check("a client\'s project_id maps onto projectID", (clients[0].projectID ?? 0) > 0)',
  '    check("a client in no project decodes nil", clients[1].projectID == nil)',
  "",
  "    let ig = try dec.decode(InstagramQueue.self, from: load(CommandLine.arguments[17]))",
  "    let post = ig.rows[0]",
  '    check("the Instagram queue decodes", ig.enabled && !ig.live && ig.rows.count == 6)',
  `    check("the hash is the server's, untouched", post.hash == ${JSON.stringify(igSeen)})`,
  `    check("so is the whole card, caption and image", post.card == ${JSON.stringify(igRows[0].card)} && post.card.hasSuffix("Last line") && post.card.contains("https://img.example/a.jpg"))`,
  '    check("only a pending, unapproved, unblocked post can be approved", ig.rows.map(\\.canApprove) == [true, false, true, false, false, true], "\\(ig.rows.map(\\.canApprove))")',
  '    check("only a pending, approved one can be taken back", ig.rows.map(\\.canTakeBack) == [false, true, false, false, false, false])',
  '    check("an edited post has a new hash and says so", ig.rows[2].approvedChanged && ig.rows[2].hash != post.hash)',
  '    let off = InstagramWords.mode(enabled: false, live: false), live = InstagramWords.mode(enabled: true, live: true), dry = InstagramWords.mode(enabled: true, live: false)',
  '    check("off, live and dry run are told apart", off == InstagramWords.off && live == InstagramWords.live && dry == InstagramWords.dryRun)',
  '    check("the title, picture and time of a post decode", post.title == "A" && post.imageLink?.absoluteString == "https://img.example/a.jpg?v=ab" && ig.rows[3].imageLink == nil && post.publishLocal == "2026-11-27T12:00")',
  '    check("only a finished post is closed, and only a waiting one is edited", ig.rows.map(\\.isClosed) == [false, false, false, false, true, false] && ig.rows.map(\\.canEdit) == [true, true, true, true, false, true] && !ig.rows[4].canDelete)',
  '    var draft = InstagramDraft(post)',
  '    check("an untouched draft sends nothing", draft.changes(from: post).isEmpty && draft.canSave)',
  '    draft.caption = "New words"; draft.title = "Friday"; draft.imageUrl = " https://img.example/a.jpg "',
  '    let sent = draft.changes(from: post)',
  '    check("an edit sends only what changed", sent.keys.sorted() == ["caption", "title"] && sent["caption"] as? String == "New words")',
  '    draft.story = true',
  '    check("a Story never sends a caption", draft.changes(from: post).keys.sorted() == ["title"] && draft.created["caption"] as? String == "" && draft.created["surface"] as? String == "story")',
  '    check("a new post needs a time and a picture", !InstagramDraft().canSave)',
  '    check("the cleanup\'s sentence arrives as the server wrote it", ig.cleanup == "Cleanup dry run: nothing to remove among 1 hosted file.")',
  '    let reel = ig.rows[5]',
  '    check("a Reel\'s cover decodes and is asked for by fingerprint", reel.isReel && reel.coverLink?.absoluteString == "https://img.example/c.jpg?v=cd" && post.coverUrl == nil && post.coverLink == nil && reel.hash != post.hash)',
  '    var cover = InstagramDraft(reel)',
  '    check("an untouched Reel sends no cover", cover.changes(from: reel).isEmpty && cover.isReel(was: reel))',
  '    cover.coverUrl = " "',
  '    check("emptying the field takes the cover off", cover.changes(from: reel).keys.sorted() == ["coverUrl"] && cover.changes(from: reel)["coverUrl"] as? String == "")',
  '    cover.coverUrl = "https://img.example/d.jpg"; cover.imageUrl = "https://img.example/p.jpg"',
  '    check("a Reel turned into a picture sends the picture and no cover", cover.changes(from: reel).keys.sorted() == ["imageUrl"] && !cover.isReel(was: reel))',
  '    var fresh = InstagramDraft(); fresh.imageUrl = "https://img.example/n.mp4"; fresh.coverUrl = "https://img.example/c.jpg"',
  '    let asReel = fresh.created["coverUrl"] as? String',
  '    fresh.story = true',
  '    check("a new Reel sends its cover, a new Story never does", asReel == "https://img.example/c.jpg" && fresh.created["coverUrl"] == nil)',
  '    check("a waiting post says whether it is approved, a posted one does not", InstagramWords.statusLine("pending", approved: false, approvedChanged: true) == "waiting · approval no longer matches: the post changed" && InstagramWords.statusLine("published", approved: true, approvedChanged: false) == "posted")',
  "",
  "    let social = try dec.decode(SocialQueue.self, from: load(CommandLine.arguments[18]))",
  "    let sp = social.rows[0]",
  `    check("a Bluesky queue decodes, hash and text untouched", social.rows.count == 5 && sp.platform == .bluesky && sp.hash == ${JSON.stringify(socialSeen)} && sp.text == ${JSON.stringify(socialRow.text)} && sp.links == ${JSON.stringify(socialRows[0].links)})`,
  '    check("only a waiting, unapproved post can be approved", social.rows.map(\\.canApprove) == [true, false, true, false, false] && social.rows.map(\\.canTakeBack) == [false, true, false, true, false])',
  '    check("a waiting post is edited; a waiting or prepared one deleted", social.rows.map(\\.canEdit) == [true, true, true, false, false] && social.rows.map(\\.canDelete) == [true, true, true, true, false])',
  '    check("an edited post says so and its approval is stale", social.rows[2].edited && social.rows[2].staleApproval && social.rows[3].requireLive == "replay" && social.rows[4].isClosed)',
  '    check("its picture is asked for by fingerprint", sp.imageLink?.absoluteString == "https://img.example/a.jpg?v=ab")',
  `    check("the limits are the server's", SocialPlatform.bluesky.textMax == ${socialRules.TEXT_MAX.bluesky} && SocialPlatform.threads.textMax == ${socialRules.TEXT_MAX.threads} && SocialWords.altMax == ${socialRules.ALT_MAX_CHARS} && SocialPlatform.bluesky.imageMax == ${socialRules.IMAGE_MAX_BYTES.bluesky} && SocialPlatform.threads.imageMax == ${socialRules.IMAGE_MAX_BYTES.threads})`,
  `    let samples = ${JSON.stringify(socialSamples)}`,
  `    let counts = ${JSON.stringify(socialCounts)}`,
  '    let mine = samples.map { [SocialPlatform.bluesky.length($0), SocialPlatform.threads.length($0)] }',
  '    check("a text is counted each platform\'s way, as the server counts it", mine == counts, "\\(mine) vs \\(counts)")',
  '    check("the mode line says dry run and the sign-in", SocialWords.mode(.bluesky, queue: social) == "Dry run: nothing is posted until policy.json sets bluesky.publish to true. Sign-in: an app password, saved 2026-11-20.")',
  "} catch {",
  '    print("  FAIL  refusals, notes, clients, Instagram or social threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  "    let cal = try dec.decode(Planned.self, from: load(CommandLine.arguments[20]))",
  '    check("the calendar decodes, each post on its day", cal.posts.map(\\.day) == ["2026-11-27", "2026-11-27"] && cal.posts[0].postID == "cal/1" && cal.posts[0].id == "bluesky:cal/1" && cal.posts[0].channelName == "Bluesky")',
  `    check("the month in a sentence is the web's", SocialMonth(key: "2026-11").summary(cal.posts) == ${JSON.stringify(webCalendar.monthSummary(plannedNov.posts, "2026-11"))} && SocialMonth(key: "2027-01").summary(cal.posts) == ${JSON.stringify(webCalendar.monthSummary([], "2027-01"))})`,
  `    check("a month has the web's squares and name", ${JSON.stringify(months)}.map { SocialMonth(key: $0).days } == ${JSON.stringify(months.map((m) => webCalendar.monthDays(m)))} && ${JSON.stringify(months)}.map { SocialMonth(key: $0).label } == ${JSON.stringify(months.map((m) => webCalendar.monthLabel(m)))})`,
  '    check("a year rolls over both ways", SocialMonth(key: "2026-12").shifted(by: 1).key == "2027-01" && SocialMonth(key: "2027-01").shifted(by: -1).key == "2026-12")',
  `    check("a day and a time read as the web's", SocialMonth.dayLabel("2027-01-04") == ${JSON.stringify(webCalendar.dayLabel("2027-01-04"))} && ["9:00 AM", "12:30 PM"].map(SocialMonth.shortTime) == ${JSON.stringify(["9:00 AM", "12:30 PM"].map(webCalendar.shortTime))})`,
  '    check("today is the day on this clock", SocialMonth.today(Date(timeIntervalSince1970: 1799121600), in: TimeZone(identifier: "America/Los_Angeles")!) == "2027-01-04")',
  '    check("the day listed: picked, today, else the first with a post", SocialMonth(key: "2026-11").shownDay(picked: "2026-11-03", today: "2026-11-02", posts: cal.posts) == "2026-11-03" && SocialMonth(key: "2026-11").shownDay(picked: nil, today: "2026-11-02", posts: cal.posts) == "2026-11-02" && SocialMonth(key: "2026-11").shownDay(picked: nil, today: "2026-12-27", posts: cal.posts) == "2026-11-27")',
  "} catch {",
  '    print("  FAIL  the social calendar threw: \\(error)")',
  "    failed += 1",
  "}",
  "do {",
  "    let features = try dec.decode([FeatureForm].self, from: load(CommandLine.arguments[19]))",
  '    check("the Features form decodes, every feature of it", features.count == 6 && features.map(\\.id).contains("headsup"), "\\(features.count)")',
  '    let hf = features.first(where: { $0.id == "headsup" })!',
  '    let ex = hf.fields.first(where: { $0.key == "excludeCalendars" })!',
  '    check("saved and next are kept apart, and a form starts from saved", ex.saved != ex.next && ex.baseline == ex.saved && ex.baselineText == "Work Shifts\\nFamily Chores", ex.baselineText)',
  '    let lm = hf.fields.first(where: { $0.key == "leaveBufferMinutes" })!',
  '    check("a number has its bounds and refuses outside them", lm.min == 0 && lm.max == 240 && (try? lm.parse("241")) == nil && (try? lm.parse("-1")) == nil && (try? lm.parse("15")) == .number(15) && (try? lm.parse("x")) == nil)',
  '    check("an untouched field is not a change, an edited one is", !lm.isChanged(lm.baselineText) && lm.isChanged("99") && lm.isChanged("999"))',
  '    check("a list is one item per line and blank lines go", (try? ex.parse(" a \\n\\n b ")) == .array([.string("a"), .string("b")]))',
  '    let mf = features.first(where: { $0.id == "meetings" })!.fields.first(where: { $0.key == "corrections" })!',
  '    check("a map is heard = meant, and a line without = is refused", mf.baselineText == "PLOD = Claude\\nVardant = Guardant" && (try? mf.parse(mf.baselineText)) == mf.saved && (try? mf.parse("oops")) == nil)',
  '    let cf = features.first(where: { $0.id == "checkin" })!.fields.first(where: { $0.key == "pushDetail" })!',
  '    check("a choice carries its choices", cf.choices == ["senders", "subjects"] && cf.sourceLine == "Saved here")',
  '    let vf = features.first(where: { $0.id == "voice" })!.fields.first(where: { $0.key == "wakeSoundsAlike" })!',
  '    check("a switch decodes as a switch", vf.saved == .bool(true) && vf.baselineText == "true" && vf.defaultValue == .bool(true))',
  '    let sec = hf.secrets!.fields',
  '    check("secrets carry a status and never a value", sec.count == 2 && sec[0].statusLine == "Set, from .env (AERODATABOX_RAPIDAPI_KEY)" && sec[1].statusLine == "Not set")',
  '    check("a feature without secrets decodes to nil", features.first(where: { $0.id == "weather" })!.secrets == nil)',
  "} catch {",
  '    print("  FAIL  the Features form threw: \\(error)")',
  "    failed += 1",
  "}",
  'print("RESULT \\(passed) \\(failed)")',
  "exit(failed == 0 ? 0 : 1)",
].join("\n");

const swiftFile = path.join(root, "decode.swift");
fs.writeFileSync(swiftFile, "import Foundation\n\n" + section + "\n" + liveSection + "\n" + studySection + "\n" + headsupSection + "\n" + notesSection + "\n" + clientSection + "\n" + projectSection + "\n" + instagramSection + "\n" + socialSection + "\n" + calendarSection + "\n" + featureSection + "\n" + providersSection + "\n" + datesSection + "\n" + servedSection + "\n" + privacySection + main);

// --- compile and run ---
const binary = path.join(root, "decode");
try {
  execFileSync(swiftc.cmd, [...swiftc.args, "-module-cache-path", path.join(root, "mc"), swiftFile, "-o", binary], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  console.log("\n  FAIL  the models do not compile against Foundation alone\n");
  console.log(String(err.stderr ?? err.message).split("\n").slice(0, 20).join("\n"));
  fs.rmSync(root, { force: true, recursive: true });
  process.exit(1);
}

let output = "";
let code = 0;
try {
  output = execFileSync(binary, [
    path.join(root, "builds.json"),
    path.join(root, "diff.json"),
    path.join(root, "live.json"),
    path.join(root, "study-overview.json"),
    path.join(root, "study-due.json"),
    path.join(root, "study-review.json"),
    path.join(root, "headsups.json"),
    path.join(root, "headsup-dates.json"),
    path.join(root, "headsup-run.json"),
    path.join(root, "headsup-research.json"),
    path.join(root, "headsup-prefs.json"),
    path.join(root, "refusals.json"),
    path.join(root, "run-notes.json"),
    path.join(root, "run-notes-expected.json"),
    path.join(root, "run-note-events.json"),
    path.join(root, "clients.json"),
    path.join(root, "instagram.json"),
    path.join(root, "social.json"),
    path.join(root, "settings-features.json"),
    path.join(root, "planned.json"),
  ], {
    encoding: "utf8",
  });
} catch (err) {
  output = String(err.stdout ?? "");
  code = 1;
}

console.log("\nthe app's own Build/BuildCommand/BuildDiff, MeetingLiveStatus, Study, Heads-up, refusal, run note, Client and Instagram models, decoding real server output\n");
console.log(output.split("\n").filter((l) => !l.startsWith("RESULT")).join("\n").trimEnd());

const tally = /RESULT (\d+) (\d+)/.exec(output);
const [, passed, failed] = tally ? tally : [null, "0", code ? "1" : "0"];
console.log(`\n${passed} passed, ${failed} failed\n`);
fs.rmSync(root, { force: true, recursive: true });
process.exit(Number(failed) ? 1 : 0);
