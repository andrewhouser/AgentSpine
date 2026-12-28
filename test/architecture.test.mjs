/**
 * The architecture test. Run with `node test/architecture.test.mjs`.
 *
 * It reads the source, runs nothing, and needs no network or database. It asserts the structural
 * promises that the rest of the system leans on, in one place, so that breaking one is a failing test
 * and not something a reviewer has to notice:
 *
 *   1. No tool can write AgentSpine's own control files (policy.json, profile.md, goals.md, agents/*.md).
 *      docs/LEARNING.md invariant 1: the write happens in the server, from a person's click, never from
 *      a tool. test/write-file.test.mjs proves the behaviour of the file tool; this proves nothing else
 *      has found a way round it.
 *   2. The Google write token (docs/SPEC.md section 5, amendment of 2026-11-21) is held by src/google/write.ts
 *      alone, that module is reached only by the two tools built for it, and it has no way to send mail
 *      or delete anything permanently.
 *   3. The gate files (src/protected-paths.ts) are a pinned list, every route by which a tool could change
 *      one checks it, only the approval code can mark a call as approved, the code map is read by one
 *      module and written by none, and one door leads to the builder (PLAN-open-work section 10, SC3, SC5, SC6).
 *
 * These are tripwires, not proofs. A static scan cannot see a shell command that redirects into a file,
 * so the set of tools that can run commands is pinned too: adding one fails this test until a person
 * has looked at what it can reach. When a list below has to change, change it on purpose and say why in
 * the commit.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.join(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

// ---- Reading the source ---------------------------------------------------------------------

/** Remove comments, so prose that names a file is not read as code. The TypeScript compiler does this,
 * not a regex, because a regex cannot tell a `/*` inside a line comment (as in "src/google/*") or a `//`
 * inside a string from the real thing. Imports are kept even when unused, so an unused import of
 * write.ts still counts as reaching it. */
const stripComments = (text) =>
  ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.ESNext, removeComments: true, target: ts.ScriptTarget.ESNext, verbatimModuleSyntax: true } }).outputText;

const sources = {};
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (full.endsWith(".ts")) sources[path.relative(ROOT, full).split(path.sep).join("/")] = stripComments(fs.readFileSync(full, "utf8"));
  }
};
walk(SRC);

/** The repo-relative paths of every source file whose code matches `re`, sorted. */
const filesMatching = (re) => Object.keys(sources).filter((f) => re.test(sources[f])).sort();

// A file-writing call of any kind: the fs module's writers, deleters and renamers.
const FS_WRITE = /\b(writeFileSync|writeFile|appendFileSync|appendFile|renameSync|rename|copyFileSync|copyFile|createWriteStream|unlinkSync|unlink|rmSync|rm|truncateSync|truncate|openSync)\s*\(/;
const FS_WRITE_STRICT = /\bfs\.(promises\.)?(writeFileSync|writeFile|appendFileSync|appendFile|renameSync|rename|copyFileSync|copyFile|createWriteStream|unlinkSync|unlink|rmSync|rm|truncateSync|truncate|openSync)\s*\(/;

// ---- The scanner has to be able to fail -----------------------------------------------------
// Without this, a typo in a regex above would turn every check below into a pass that proves nothing.

console.log("\nTHE SCANNER CAN SEE A VIOLATION");
check("a comment that contains /* does not swallow the code after it", /const k = 1/.test(stripComments("// see src/google/*.\nconst k = 1;")), true);
const stripped = stripComments('// POLICY_PATH\nconst u = "https://x.test"; /* GOALS_PATH */');
check("comments are stripped, https:// in a string is not", [stripped.includes('const u = "https://x.test"'), /POLICY_PATH|GOALS_PATH/.test(stripped)], [true, false]);
check("a write to the policy path is detected", FS_WRITE_STRICT.test("fs.writeFileSync(POLICY_PATH, x)"), true);
check("a read of the policy path is not a write", FS_WRITE_STRICT.test("fs.readFileSync(POLICY_PATH, 'utf8')"), false);
check("the source set is not empty", Object.keys(sources).length > 50, true);
check("the control-file constants are found where they are defined", filesMatching(/\bPOLICY_PATH\b/).includes("src/config.ts"), true);

// ---- 1. Control files -----------------------------------------------------------------------

console.log("\nCONTROL FILES: WHO CAN NAME THEM");
// The path constants for policy.json, goals.md, agents/ and profile.md. Each may be named only by config
// (which defines it) and by the one module that has a reason to. The three readers must never write.
// run-command.ts since M1.15 B5: it lists the live control files so that every command (and git_write's hooks and
// XcodeGen, through it) has them put back afterwards by keepingLiveFiles in protected-paths.ts. It names them to
// guard them; it never writes them itself.
const HOLDERS = {
  AGENTS_DIR: ["src/agents.ts", "src/config.ts"],
  GOALS_PATH: ["src/config.ts", "src/spine.ts", "src/tools/run-command.ts"],
  // acceptance.ts since M1.10: the record of a cloud provider a person accepted, written from one click.
  // write-file.ts since M1.15: it refuses the policy where .env actually puts it, so it names the path to refuse it.
  POLICY_PATH: ["src/acceptance.ts", "src/config.ts", "src/learn/promote.ts", "src/tools/run-command.ts", "src/tools/write-file.ts"],
  PROFILE_PATH: ["src/config.ts", "src/memory/profile.ts", "src/tools/run-command.ts"],
};
for (const [name, expected] of Object.entries(HOLDERS)) {
  check(`${name} is named only by ${expected.map((f) => path.basename(f)).join(" and ")}`, filesMatching(new RegExp(`\\b${name}\\b`)), expected);
}

console.log("\nCONTROL FILES: THE READERS NEVER WRITE");
for (const file of ["src/agents.ts", "src/spine.ts", "src/memory/profile.ts"]) {
  check(`${file} makes no file-writing call`, FS_WRITE.test(sources[file]), false);
}

console.log("\nCONTROL FILES: POLICY IS CHANGED ONLY BY A PERSON'S CLICK");
// applyProposal is the one function that writes policy from a proposal. It lives in learn/promote.ts and
// is reachable only from server.ts, from the single authenticated mutating route.
check("applyProposal is named only by promote.ts and server.ts", filesMatching(/\bapplyProposal\b/), ["src/learn/promote.ts", "src/server.ts"]);
check("server.ts calls applyProposal from exactly one place", (sources["src/server.ts"].match(/\bapplyProposal\s*\(/g) ?? []).length, 1);
check("promote.ts writes policy in exactly one place", (sources["src/learn/promote.ts"].match(new RegExp(FS_WRITE_STRICT.source, "g")) ?? []).length, 1);
check("no tool names applyProposal or promote.ts", filesMatching(/\bapplyProposal\b|learn\/promote/).filter((f) => f.startsWith("src/tools/")), []);
// The second writer, on purpose (M1.10, D3): accepting a cloud provider for a kind of private content. setAcceptance is
// reachable only from server.ts, from one route behind the dashboard token. It writes once, to a fresh name, renames that
// into place, and removes the fresh name if either failed: those three calls and no other.
check("setAcceptance is named only by acceptance.ts and server.ts", filesMatching(/\bsetAcceptance\b/), ["src/acceptance.ts", "src/server.ts"]);
check("server.ts calls setAcceptance from exactly one place", (sources["src/server.ts"].match(/\bsetAcceptance\s*\(/g) ?? []).length, 1);
check(
  "acceptance.ts touches the disk only to write a fresh name, rename it into place, and clean up",
  (sources["src/acceptance.ts"].match(new RegExp(FS_WRITE_STRICT.source, "g")) ?? []).map((m) => m.replace(/\s*\($/, "")),
  ["fs.writeFileSync", "fs.renameSync", "fs.rmSync"],
);
check("no tool names setAcceptance or acceptance.ts", filesMatching(/\bsetAcceptance\b|\/acceptance\.ts/).filter((f) => f.startsWith("src/tools/")), []);

console.log("\nCONTROL FILES: THE TOOLS THAT TOUCH THE DISK, AND THE ONES THAT RUN COMMANDS");
// Every tool that writes a file. write_file and scaffold_ios take a path from the model, so both must go
// through textTargetGate (which refuses control files: see test/write-file.test.mjs). draft and
// generate_image build their own file names inside a fixed directory. So does site_audit (2026-11-26):
// its one write is the report, named in code from the audited host and the day, under data/site-audits.
check("the tools with a file-writing call are exactly these five", filesMatching(FS_WRITE_STRICT).filter((f) => f.startsWith("src/tools/")), [
  "src/tools/draft.ts",
  "src/tools/generate-image.ts",
  "src/tools/scaffold-ios.ts",
  "src/tools/site-audit.ts",
  "src/tools/write-file.ts",
]);
check("site-audit.ts writes in exactly one place, and never takes a path from the model", [(sources["src/tools/site-audit.ts"].match(new RegExp(FS_WRITE_STRICT.source, "g")) ?? []).length, /args\??\.(path|file|dir)\b/.test(sources["src/tools/site-audit.ts"])], [1, false]);
for (const file of ["src/tools/write-file.ts", "src/tools/scaffold-ios.ts"]) {
  check(`${path.basename(file)} takes a model-supplied path through textTargetGate`, /\btextTargetGate\s*\(/.test(sources[file]), true);
}
check("write-file.ts refuses control files in its gate", /\bisControlFile\s*\(/.test(sources["src/tools/write-file.ts"]), true);
// A shell can redirect into any file, which no scan of the tools can see. The broker is what gates these;
// this list only makes sure a new command-running tool is noticed. git_status and git_write left it in M0.10: they
// reach git only through src/git-exec.ts, which test/git-hooks.test.mjs holds them to.
check("the tools that can run a command are exactly these four", filesMatching(/from\s+"(node:)?child_process"/).filter((f) => f.startsWith("src/tools/")), [
  "src/tools/apple.ts",
  "src/tools/mac-control.ts",
  "src/tools/run-command.ts",
  "src/tools/scaffold-ios.ts",
]);

// ---- 2. The Google write token --------------------------------------------------------------

console.log("\nTHE GOOGLE WRITE TOKEN: WHO CAN NAME IT");
check("only config, auth and write.ts name GOOGLE_WRITE_TOKEN_PATH", filesMatching(/\bGOOGLE_WRITE_TOKEN_PATH\b/), ["src/config.ts", "src/google/auth.ts", "src/google/write.ts"]);
check("the token's file name appears only where config sets it", filesMatching(/google-write-token/), ["src/config.ts"]);
check("only config and auth name the write scopes", filesMatching(/\bGOOGLE_WRITE_SCOPES\b/), ["src/config.ts", "src/google/auth.ts"]);

console.log("\nTHE GOOGLE WRITE TOKEN: WHO CAN REACH THE MODULE THAT HOLDS IT");
// The draft tool joined them on 2026-11-25 (SPEC section 5, third amendment, CP2): Gmail drafts and timed events.
// The calendar of queued posts joined on 2026-12-22 (fourth amendment): code on a timer, with no tool in front of it.
check("only the three tools built for it and the calendar of queued posts import src/google/write.ts", filesMatching(/from\s+"[^"]*google\/write(\.ts)?"/), ["src/social/calendar.ts", "src/tools/calendar-write.ts", "src/tools/draft.ts", "src/tools/gmail-triage.ts"]);
check("no tool can reach the calendar of queued posts: only the server's timer runs it", filesMatching(/from\s+"[^"]*social\/calendar(\.ts)?"/).concat(filesMatching(/from\s+"\.\/calendar\.ts"/).filter((f) => f.startsWith("src/social/"))), ["src/server.ts"]);
check("nothing imports it dynamically", filesMatching(/import\s*\(\s*["'`][^"'`]*google\/write/), []);

console.log("\nTHE GOOGLE WRITE TOKEN: WHAT THE MODULE CANNOT DO");
const writeTs = sources["src/google/write.ts"];
check("it has no send endpoint, a draft's included", /\/send\b|messages\/send|drafts\/send/.test(writeTs), false);
// Since CP2 it may save a draft: exactly one drafts endpoint, the plain create, and nothing under it.
check("its only drafts endpoint is the plain create", [...writeTs.matchAll(/drafts[^`"'\s]*/g)].map((m) => m[0]).filter((d) => d !== "drafts"), []);
check("no event it creates carries attendees", /attendees/.test(writeTs), false);
check("an event is created with no notifications sent", /events\?sendUpdates=none/.test(writeTs), true);
check("it has no permanent delete or empty-trash call", /batchDelete|trash\/empty|emptyTrash|["'`]DELETE["'`]/.test(writeTs), false);
// The type annotation is gone from the stripped text, so the signature is read from the raw file, and the
// methods actually used are read from the stripped code.
const writeRaw = fs.readFileSync(path.join(ROOT, "src/google/write.ts"), "utf8");
check("its request helper is typed to GET, PATCH and POST only", /call\s*=\s*async\s*\(\s*method:\s*"GET"\s*\|\s*"PATCH"\s*\|\s*"POST"\s*,/.test(writeRaw), true);
check("every call it makes uses GET, PATCH or POST", [...new Set([...writeTs.matchAll(/\bcall\(\s*"([A-Z]+)"/g)].map((m) => m[1]))].filter((m) => !["GET", "PATCH", "POST"].includes(m)), []);
check("it makes at least one call, so the line above is not vacuous", [...writeTs.matchAll(/\bcall\(\s*"[A-Z]+"/g)].length > 0, true);
check("it never calls the calendar's delete or the mail's delete", /\bcall\(\s*"DELETE"/.test(writeTs), false);
check("it names no export that sends, deletes or purges", [...writeTs.matchAll(/export const (\w+)/g)].map((m) => m[1]).filter((n) => /send|delete|empty|purge|remove(Message|Event)/i.test(n)), []);

console.log("\nTHE GOOGLE READ PATH STAYS READ-ONLY");
const clientTs = sources["src/google/client.ts"];
check("client.ts has no mail or calendar write endpoint", /\/modify\b|\/trash\b|\/untrash\b|\/batchModify|\/send\b|\/insert\b|["'`](PATCH|PUT|DELETE)["'`]/.test(clientTs), false);
check("the Gmail and Calendar APIs are called only from src/google and config", filesMatching(/(gmail|www)\.googleapis\.com\/(gmail|calendar)/), ["src/google/client.ts", "src/google/write.ts"]);

// ---- 3. Instagram: the token, and the two writes --------------------------------------------
// docs/INSTAGRAM.md. Publishing is a write to a public account, so the same kind of tripwires as the
// Google write token: who can name the token, who can reach the module that sends it, and what that
// module is able to ask Meta for.

console.log("\nTHE INSTAGRAM TOKEN: WHO CAN NAME IT");
check("only config and media.ts name MEDIA_STORE_PATH", filesMatching(/\bMEDIA_STORE_PATH\b/), ["src/config.ts", "src/instagram/media.ts"]);
check("only the dashboard's server can host a picture: no tool, no runner, no CLI", filesMatching(/instagram\/media(\.ts)?"/).concat(filesMatching(/"\.\/media\.ts"/).filter((f) => f.startsWith("src/instagram/"))).sort(), ["src/server.ts"]);
// The cleanup of hosted files (2026-12-23) is the one thing here that destroys something, so its reach is pinned too.
check("a hosted file is deleted from one line, inside the host module's own pass", [filesMatching(/\bdeleteUpload\s*\(/), (sources["src/instagram/media.ts"].match(/\bdeleteUpload\s*\(/g) ?? []).length], [["src/instagram/media.ts"], 1]);
check("only the host module reads or writes its record of what this database uploaded", filesMatching(/\bhosted_uploads\b/), ["src/instagram/media.ts"]);
check("that pass is started by the server's timer and nothing else", filesMatching(/\bsweepUploads\s*\(/), ["src/server.ts"]);
check("no tool names the cleanup or its policy section", Object.keys(sources).filter((f) => f.startsWith("src/tools/") && /mediaCleanup|sweepUploads|deleteUpload|listUploads/.test(sources[f])), []);
check("only config and token.ts name INSTAGRAM_TOKEN_PATH", filesMatching(/\bINSTAGRAM_TOKEN_PATH\b/), ["src/config.ts", "src/instagram/token.ts"]);
check("the token's file name appears only where config sets it", filesMatching(/instagram-token/), ["src/config.ts"]);
check("token.ts is imported only inside src/instagram", filesMatching(/from\s+"[^"]*\/token(\.ts)?"/).filter((f) => /instagram/.test(sources[f])), ["src/instagram/index.ts", "src/instagram/insights.ts", "src/instagram/runner.ts"]);
check("no tool imports the token module or the API client", filesMatching(/from\s+"[^"]*instagram\/(token|api)(\.ts)?"/).filter((f) => f.startsWith("src/tools/")), []);
check("no tool can store a token", filesMatching(/\b(storeToken|saveToken)\b/).filter((f) => f.startsWith("src/tools/")), []);
check("the token is written in exactly one place", filesMatching(/\bsaveToken\s*\(/).filter((f) => f !== "src/instagram/token.ts"), ["src/instagram/index.ts"]);

console.log("\nTHE INSTAGRAM API: WHAT THE CLIENT CAN ASK FOR");
const igApi = sources["src/instagram/api.ts"];
const igApiRaw = fs.readFileSync(path.join(ROOT, "src/instagram/api.ts"), "utf8");
check("its request helper is typed to GET and POST only", /const call = async \(\s*method:\s*"GET"\s*\|\s*"POST"\s*,/.test(igApiRaw), true);
check("every call it makes uses GET or POST", [...new Set([...igApi.matchAll(/\bcall\(\s*"([A-Z]+)"/g)].map((m) => m[1]))].sort(), ["GET", "POST"]);
check("it has exactly two writes: create a container, and publish one", [...igApi.matchAll(/\bcall\(\s*"POST",\s*"([^"]+)"/g)].map((m) => m[1]), ["create container", "publish"]);
check("it has no delete, comment, message or profile call", /["'`]DELETE["'`]|\/comments\b|\/messages\b|\/replies\b|comment_enabled/.test(igApi), false);
check("the API host is named in one place", filesMatching(/graph\.(facebook|instagram)\.com/), ["src/instagram/rules.ts"]);
check("only the dashboard's server and the CLI can write, change or remove a post by hand: no tool, no runner", filesMatching(/instagram\/edit(\.ts)?"/).concat(filesMatching(/"\.\/edit\.ts"/).filter((f) => f.startsWith("src/instagram/"))).sort(), ["src/instagram/cli.ts", "src/server.ts"]);
check("the client is built only inside src/instagram", filesMatching(/\bcreateClient\s*\(/), ["src/instagram/index.ts", "src/instagram/insights.ts", "src/instagram/runner.ts"]);

console.log("\nTHE INSTAGRAM RUNNER: ONE PLACE PUBLISHES, AND IT CLAIMS FIRST");
const igRunner = sources["src/instagram/runner.ts"];
check("publishContainer is called from the runner alone", filesMatching(/\.publishContainer\s*\(/), ["src/instagram/runner.ts"]);
check("and from exactly one line of it", (igRunner.match(/\.publishContainer\s*\(/g) ?? []).length, 1);
check("a container is created from exactly one line too", [filesMatching(/\.createContainer\s*\(/), (igRunner.match(/\.createContainer\s*\(/g) ?? []).length], [["src/instagram/runner.ts"], 1]);
const claimAt = igRunner.search(/transition\(r\.id,\s*"container",\s*"publishing"/);
check("the row is claimed as 'publishing' before the publish request is sent", claimAt > 0 && claimAt < igRunner.search(/\.publishContainer\s*\(/), true);
check("the tools reach publishing only through the runner's publishNow", /\bpublishNow\b/.test(sources["src/tools/instagram.ts"]) && !/publishContainer|createContainer/.test(sources["src/tools/instagram.ts"]), true);

// ---- 3b. Bluesky and Threads: the credentials, and the writes -----------------------------
// docs/SOCIAL.md. The same tripwires as Instagram: who can name the credentials, who can reach the clients that
// send them, what the clients can ask for, and that one runner claims a row before anything is posted.
console.log("\nBLUESKY AND THREADS: WHO CAN NAME THE CREDENTIALS");
check("only config and bluesky/token.ts name BLUESKY_TOKEN_PATH", filesMatching(/\bBLUESKY_TOKEN_PATH\b/), ["src/bluesky/token.ts", "src/config.ts"]);
check("only config and threads/token.ts name THREADS_TOKEN_PATH", filesMatching(/\bTHREADS_TOKEN_PATH\b/), ["src/config.ts", "src/threads/token.ts"]);
check("the credential file names appear only where config sets them", filesMatching(/bluesky-session|threads-token/), ["src/config.ts"]);
check("the Bluesky session is written only by session.ts", filesMatching(/\bsaveSession\s*\(/).filter((f) => f !== "src/bluesky/token.ts"), ["src/bluesky/session.ts"]);
check("the Threads token is written only by social/index.ts", filesMatching(/\bsaveThreadsToken\s*\(/).filter((f) => f !== "src/threads/token.ts"), ["src/social/index.ts"]);
check("no tool imports anything from src/bluesky, src/threads or src/social", filesMatching(/from\s+"[^"]*\/(bluesky|threads|social)\//).filter((f) => f.startsWith("src/tools/")), []);
check("only the dashboard's server can change a post's words or file: no tool, no runner, no CLI", filesMatching(/social\/edit(\.ts)?"/).concat(filesMatching(/"\.\/edit\.ts"/).filter((f) => f.startsWith("src/social/"))), ["src/server.ts"]);
check("both hosts, and Bluesky's video service, are named in one place", filesMatching(/bsky\.social|video\.bsky\.app|graph\.threads\.net/), ["src/social/rules.ts"]);

console.log("\nBLUESKY AND THREADS: WHAT THE CLIENTS CAN ASK FOR");
const bskyApi = sources["src/bluesky/api.ts"];
const threadsApi = sources["src/threads/api.ts"];
check("Bluesky's client calls only these XRPC methods", [...new Set([...bskyApi.matchAll(/xrpc\("([\w.]+)"\)/g)].map((m) => m[1]))].sort(), [
  "com.atproto.repo.createRecord",
  "com.atproto.repo.getRecord",
  "com.atproto.repo.uploadBlob",
  "com.atproto.server.createSession",
  // Video (docs/SOCIAL.md, decision of 2026-12-22): a token that can only upload a blob, and where the account's data is kept.
  "com.atproto.server.getServiceAuth",
  "com.atproto.server.getSession",
  "com.atproto.server.refreshSession",
]);
check("and asks Bluesky's video service only to take a video and to say how it is going", [...new Set([...bskyApi.matchAll(/videoXrpc\("([\w.]+)"\)/g)].map((m) => m[1]))].sort(), [
  "app.bsky.video.getJobStatus",
  "app.bsky.video.uploadVideo",
]);
check("the upload token is asked for one thing, uploading a blob", [...bskyApi.matchAll(/lxm: "([\w.]+)"/g)].map((m) => m[1]), ["com.atproto.repo.uploadBlob"]);
check("Bluesky's client has no delete, put, like, repost, follow or reply", /deleteRecord|putRecord|applyWrites|feed\.like|feed\.repost|graph\.follow|\breply\b/.test(bskyApi), false);
check("Threads' client posts to exactly two endpoints: make a container, publish one", [...threadsApi.matchAll(/\bpost\(`\$\{userId\}\/(\w+)`/g)].map((m) => m[1]), ["threads", "threads_publish"]);
check("Threads' client has no delete, reply, quote or manage call", /DELETE|reply_to_id|quote_post_id|manage_replies|\/replies\b|hide\b/.test(threadsApi), false);
check("the clients are built only by the publishers, the Bluesky session and the CLI's helpers", [...filesMatching(/\bcreateBlueskyClient\s*\(/), ...filesMatching(/\bcreateThreadsClient\s*\(/)].sort(), ["src/bluesky/session.ts", "src/social/index.ts", "src/social/publishers.ts", "src/social/publishers.ts"]);

console.log("\nBLUESKY AND THREADS: ONE RUNNER POSTS, AND IT CLAIMS FIRST");
const socialRunner = sources["src/social/runner.ts"];
check("the platform writes are called from the publishers alone", filesMatching(/\.(createPost|uploadBlob|uploadVideo|createThreadsContainer|publishThreadsContainer)\s*\(/), ["src/social/publishers.ts"]);
check("the publishers' posting steps are called from the runner alone", filesMatching(/\bp\.(post|releaseContainer|makeContainer|sendVideo)\s*\(/), ["src/social/runner.ts"]);
check("each from exactly one line of it", ["post", "releaseContainer", "makeContainer", "sendVideo"].map((m) => (socialRunner.match(new RegExp(`\\bp\\.${m}\\s*\\(`, "g")) ?? []).length), [1, 1, 1, 1]);
const bskyClaim = socialRunner.search(/transition\(r\.id,\s*"pending",\s*"publishing"/);
check("a Bluesky row is claimed, with its record key, before the post is sent", bskyClaim > 0 && bskyClaim < socialRunner.search(/\bp\.post\s*\(/) && /"publishing",\s*\{[^}]*remote_key: key/.test(socialRunner), true);
const thClaim = socialRunner.search(/transition\(r\.id,\s*"container",\s*"publishing"/);
check("a Threads row is claimed before its container is published", thClaim > 0 && thClaim < socialRunner.search(/\bp\.releaseContainer\s*\(/), true);
check("a live-now row waits out a replay, and a replay row waits for one", /status\?\.replay === true/.test(socialRunner) && /r\.kind === "replay" && !s\.replay/.test(socialRunner) && /r\.kind !== "replay" && s\.replay/.test(socialRunner), true);

console.log("\nSC6: THE FILES THAT ENFORCE THE GATES ARE PROTECTED");
// A builder that cannot write policy.json could still edit the code that reads it. These files queue with the change
// shown (src/protected-paths.ts). The list is pinned here, so shortening it means editing this file, which is itself on it.
{
  const { PROTECTED_PATHS } = await import("../src/protected-paths.ts");
  // Widened 2026-11-26 from the gates themselves to the code around them: what reads the policy, what carries a
  // model's call to the broker, and the tools that can change a checkout (the write tools enforce this very list).
  const PINNED = [
    // The acceptance record's reader and writer (M1.10): what lets private content reach a cloud provider.
    "src/acceptance.ts",
    "src/agent.ts",
    "src/bluesky/api.ts",
    "src/bluesky/token.ts",
    "src/broker.ts",
    "src/build-check.ts",
    "src/cloud-cap.ts",
    "src/config.ts",
    "src/confirmations.ts",
    "src/dashboard-address.ts",
    // The decision card (section 15, R2): what a person reads before approving, so it may not be edited unseen.
    "src/decision-card.ts",
    "src/feature-settings.ts",
    "src/fs-scope.ts",
    // Every git command, and the one place the repository's hooks may be let run (M0.10).
    "src/git-exec.ts",
    "src/google/write.ts",
    "src/harness.ts",
    "src/http-guard.ts",
    "src/instagram/api.ts",
    "src/instagram/token.ts",
    "src/judge.ts",
    "src/learn/critique.ts",
    "src/learn/promote.ts",
    // Which providers may be skipped, cooled or marked broken (M1.5, M1.6): what decides where a request goes.
    "src/limit-table.ts",
    "src/llm.ts",
    "src/mcp/register.ts",
    "src/meetings/extract.ts",
    "src/memory/rag.ts",
    "src/memory/store.ts",
    "src/model-profiles.ts",
    // The trust dials (section 15, R3): it decides whether the outgoing check refuses, so it is a gate.
    "src/modes.ts",
    "src/outgoing.ts",
    "src/outgoing-rail.ts",
    "src/projects/narrow-policy.ts",
    "src/projects/store.ts",
    "src/protected-paths.ts",
    "src/provider-state.ts",
    // The one model call outside the router and the rail: it may send its fixed question and nothing else.
    "src/provider-test.ts",
    "src/providers.ts",
    "src/queue.ts",
    "src/reflect.ts",
    "src/router.ts",
    "src/runner.ts",
    "src/secrets.ts",
    "src/senses/voice.ts",
    "src/sensitivity.ts",
    "src/server.ts",
    "src/settings.ts",
    // The six kinds acceptance can name, and the pin a tool adds from what it returned (M1.10, M1.4).
    "src/source-kinds.ts",
    "src/tools/add-to-pin.ts",
    "src/tools/browser.ts",
    "src/tools/generate-image.ts",
    "src/tools/git-write.ts",
    "src/tools/index.ts",
    "src/tools/propose-change.ts",
    "src/tools/run-command.ts",
    "src/tools/subagent.ts",
    "src/tools/web-read.ts",
    "src/threads/api.ts",
    "src/threads/token.ts",
    "src/tiers.ts",
    "src/tools/write-file.ts",
    "src/vision.ts",
    "test/architecture.test.mjs",
    "test/context-budget.test.mjs",
    "test/fixtures/context-budget.json",
    "test/fixtures/parity-snapshot/env.json",
    "test/fixtures/parity-snapshot/menus.json",
    "test/fixtures/parity-snapshot/prompt-chat.txt",
    "test/fixtures/parity-snapshot/prompt-job.txt",
    "test/fixtures/parity-snapshot/scripts.json",
    "test/fixtures/parity-snapshot/tables.json",
    "test/fixtures/parity-snapshot/test-suites.json",
    "test/fixtures/parity-snapshot/tools.json",
    "test/parity-snapshot.test.mjs",
  ];
  check("the protected list is exactly the pinned one", [...PROTECTED_PATHS], PINNED);
  check("every protected path exists, so a rename cannot quietly unprotect it", PINNED.filter((p) => !fs.existsSync(path.join(ROOT, p))), []);
  check("the write tools consult it", /protectedPathOf/.test(sources["src/tools/write-file.ts"]), true);
  check("a declared command runs inside keepingProtected, so code it runs cannot change one unseen", /\bkeepingProtected\s*\(/.test(sources["src/tools/run-command.ts"]), true);
}

console.log("\nTHE CODE MAP: READ BY ONE MODULE, WRITTEN BY NONE");
check("AREA_MAP_PATH is named only by area-map.ts and the control-file list", filesMatching(/\bAREA_MAP_PATH\b/), ["src/area-map.ts", "src/tools/write-file.ts"]);
check("area-map.ts makes no file-writing call", FS_WRITE.test(sources["src/area-map.ts"]), false);
check("the map is a control file", /real\(AREA_MAP_PATH\)/.test(sources["src/tools/write-file.ts"]), true);
check("only the runner asks for it", filesMatching(/\bareaMapFor\s*\(/).filter((f) => f !== "src/area-map.ts"), ["src/runner.ts"]);
check("the committed map exists", fs.existsSync(path.join(SRC, "area-map.md")), true);
console.log("\nA FEATURE'S SETTINGS AND SECRETS: READ BY ONE MODULE EACH, WRITTEN BY ONE ROUTE");
check("SETTINGS_DIR is named only where it is defined, read and guarded", filesMatching(/\bSETTINGS_DIR\b/), ["src/config.ts", "src/settings.ts", "src/tools/write-file.ts"]);
check("SECRETS_DIR is named only where it is defined, read and guarded", filesMatching(/\bSECRETS_DIR\b/), ["src/config.ts", "src/fs-scope.ts", "src/secrets.ts", "src/tools/write-file.ts"]);
{
  // The two modules write in one place, writeWhole (a fresh name opened "wx", renamed into place).
  const outsideWriteWhole = (src) => src.replace(/export const writeWhole[\s\S]*?\n};\n/, "");
  check("settings.ts writes only inside writeWhole", FS_WRITE.test(outsideWriteWhole(sources["src/settings.ts"])), false);
  check("secrets.ts makes no file-writing call of its own", FS_WRITE.test(sources["src/secrets.ts"]), false);
  check("writeWhole is used by those two alone", filesMatching(/\bwriteWhole\s*\(/), ["src/secrets.ts", "src/settings.ts"]);
  check("saveSettings is called only through the feature list", filesMatching(/\bsaveSettings\s*\(/), ["src/feature-settings.ts"]);
  check("saveSecrets is called only through the feature list", filesMatching(/\bsaveSecrets\s*\(/), ["src/feature-settings.ts"]);
  check("and the feature list's writers only by the dashboard route", filesMatching(/\bsaveFeature(Settings|Secrets)\s*\(/), ["src/server.ts"]);
  check("no tool imports the feature list", filesMatching(/feature-settings\.ts/).filter((f) => f.startsWith("src/tools/")), []);
}
// The "never leaves" mark on a project (M1.4) is a person's click: one setter, called by the dashboard route alone.
check("setProjectNeverLeaves is called only by the dashboard route", filesMatching(/\bsetProjectNeverLeaves\s*\(/), ["src/server.ts"]);
check("only the store writes the never_leaves column", filesMatching(/never_leaves\s*=/), ["src/projects/store.ts"]);
check("the settings folder is a control folder", /realForWrite\(SETTINGS_DIR\)/.test(sources["src/tools/write-file.ts"]), true);
check("a command's changes there are put back", /SETTINGS_FOLDER/.test(sources["src/protected-paths.ts"]), true);
{
  // Security review, 2026-12-13 (behaviour is tested in test/settings.test.mjs). readableDirs can hold the checkout, so
  // .env and the secrets and config folders are refused by a deny that every reader shares, checked after the allowlist.
  const scope = sources["src/fs-scope.ts"];
  check("the read deny names the secrets and config folders", /realForWrite\(SECRETS_DIR\)/.test(scope) && /realForWrite\(CONFIG_DIR\)/.test(scope), true);
  check("insideReadable applies it", /insideReadable[\s\S]{0,120}readDenial\(target\) === null/.test(scope), true);
  check("readableGate applies it", /readableGate[\s\S]{0,300}readDenial\(p\)/.test(scope), true);
  check("search_files applies it to every entry, not just the root", /readDenier\(\)/.test(sources["src/tools/search-files.ts"]) && (sources["src/tools/search-files.ts"].match(/sweep\.denied\(full\)/g) ?? []).length === 2, true);
  check("no reader of files gates on readableDirs without it", filesMatching(/\binsideAny\s*\(\s*policy\.fs\?\.readableDirs/).filter((f) => f !== "src/fs-scope.ts"), []);
  check("the control-file test ignores case, as the disk does", /realForWrite\(target\)\.toLowerCase\(\)/.test(sources["src/tools/write-file.ts"]), true);
  check("and refuses the secrets and config folders", /realForWrite\(SECRETS_DIR\)/.test(sources["src/tools/write-file.ts"]) && /realForWrite\(CONFIG_DIR\)/.test(sources["src/tools/write-file.ts"]), true);
}
console.log("\nEVERY SUITE RUNS: npm test lists each test/*.test.mjs");
{
  // `npm test` is a hand-kept list, so a new suite that is not added to it never runs in `npm run check` and its
  // passing proves nothing. Found 2026-11-28: three suites had been left off, one of them a security rule's (A3).
  const listed = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts.test;
  const missing = fs
    .readdirSync(path.join(ROOT, "test"))
    .filter((f) => f.endsWith(".test.mjs"))
    .filter((f) => !listed.includes(`test/${f} `) && !listed.endsWith(`test/${f}`));
  check("no suite in test/ is left out of npm test", missing, []);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
