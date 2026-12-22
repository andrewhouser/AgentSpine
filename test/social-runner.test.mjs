/**
 * The Bluesky and Threads runner (src/social/runner.ts), with both platforms, the image host and
 * the stream status page played by functions. Nothing here can reach the network.
 *
 * The promises under test:
 *
 *   1. DRY RUN IS THE DEFAULT: without `publish: true` a sweep calls nothing and changes nothing.
 *   2. Only an approved row whose hosted image is the approved file is posted.
 *   3. A post whose outcome is unknown is never sent again before it is reconciled; Bluesky
 *      retries under the SAME record key, Threads republishes the SAME container. One post,
 *      maybe late; never two.
 *   4. A post whose window has passed is skipped, not posted late.
 *   5. "Live now" waits for live, and a replay is not live.
 *
 * Run with `node test/social-runner.test.mjs`.
 */
import path from "node:path";
import { BASE_URL, LIVE_URL, checker, hosted, isolate, makeKit } from "./instagram-fixtures.mjs";

const root = isolate("social-runner");
process.env.BLUESKY_TOKEN_PATH = path.join(root, "config", "bluesky-session.json");
process.env.THREADS_TOKEN_PATH = path.join(root, "config", "threads-token.json");
const { rawDb } = await import("../src/memory/store.ts");
const q = await import("../src/social/queue.ts");
const { SocialApiError } = await import("../src/social/http.ts");
const { explain, modeOf, sweep } = await import("../src/social/runner.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(74);

const at = (local) => zonedToUtc(local, "America/New_York");
const plus = (d, ms) => new Date(d.getTime() + ms);
const kit = makeKit(root);
const base = { autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true } };
const section = { account: "exampleshow", enabled: true, liveStatusUrl: LIVE_URL };
const LIVE = { ...base, bluesky: { ...section, publish: true }, threads: { ...section, publish: true } };
const DRY = { ...base, bluesky: section, threads: section };

/** The image host and the status page. `state.live` is the stream state; `state.replay` the replay flag. */
const state = { images: hosted(kit.files), live: "offline", replay: false };
const fetchFake = async (url) => {
  if (url === LIVE_URL) return { ok: true, status: 200, text: async () => JSON.stringify({ status: { replay: state.replay, state: state.live } }) };
  const bytes = state.images[url];
  if (!bytes) return { ok: false, status: 404, text: async () => "" };
  return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), ok: true, status: 200, text: async () => "" };
};

const ambiguousError = () => new SocialApiError("create post: no answer (TimeoutError)", { ambiguous: true });
const definiteError = () => new SocialApiError("create post: HTTP 400, InvalidRequest", { ambiguous: false, code: "InvalidRequest", httpStatus: 400 });

/** Bluesky, played by a function. `posts` is every post attempt with the row as it stood on disk at that moment. */
const fakeBluesky = () => {
  const p = {
    account: async () => ({ ok: true }),
    find: async () => p.found,
    found: null,
    keys: 0,
    kind: "direct",
    newKey: () => `3aaaaaaaaaa${String(++p.keys).padStart(2, "a")}`,
    next: null,
    platform: "bluesky",
    post: async (r) => {
      p.posts.push({ key: r.remote_key, onDisk: q.getRow(r.id) });
      if (p.next) {
        const e = p.next;
        p.next = null;
        throw e;
      }
      return { id: `at://did:example/app.bsky.feed.post/${r.remote_key}`, permalink: `https://bsky.app/profile/exampleshow/post/${r.remote_key}` };
    },
    posts: [],
    quota: async () => ({ ok: true }),
  };
  return p;
};

/** Threads, played by a function. `status` is what every container reports. */
const fakeThreads = () => {
  let n = 0;
  const p = {
    account: async () => ({ ok: true }),
    containerStatus: async () => ({ error: null, status: p.status }),
    containers: [],
    kind: "container",
    makeContainer: async () => {
      const id = `C${++n}`;
      p.containers.push(id);
      return id;
    },
    next: null,
    permalink: async (id) => `https://www.threads.net/@exampleshow/post/${id}`,
    platform: "threads",
    publishes: [],
    quota: async () => ({ ok: true }),
    releaseContainer: async (r) => {
      p.publishes.push(r.remote_key);
      if (p.next) {
        const e = p.next;
        p.next = null;
        throw e;
      }
      return { id: `M${p.publishes.length}`, permalink: null };
    },
    status: "FINISHED",
  };
  return p;
};

const notes = [];
const notify = async (title, body) => notes.push(`${title}: ${body}`);
const run = (platform, publisher, now, policy = LIVE) => sweep({ fetch: fetchFake, notify, now, platform, policy, publisher });

/** A fresh queue holding these occurrences for one platform, all approved unless named otherwise. */
const fresh = (platform, occurrences, o = {}) => {
  rawDb.exec("DELETE FROM social_posts;");
  q.seed(platform, "exampleshow", kit.file, { occurrences }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: at("2026-11-30 09:00") });
  for (const r of q.listRows(platform)) if (!(o.unapproved ?? []).includes(r.post_id)) q.approve(r.id, "test", at("2026-11-30 09:00"));
  return q.listRows(platform);
};
const row = (id) => q.getRow(id);

const SLOT = "2026-12-01 12:00";
const BID = "2026-12-01T12:00/E1/bluesky";
const TID = "2026-12-01T12:00/E1/threads";
const DUE = at(SLOT);

console.log("\n1. DRY RUN IS THE DEFAULT");
check("no section means off", modeOf(base, "bluesky"), "off");
check("enabled without publish: true is a dry run", modeOf(DRY, "threads"), "dry");
check("the global dry run wins over publish: true", modeOf({ ...LIVE, autoExecute: { ...base.autoExecute, dryRun: true } }, "bluesky"), "dry");
fresh("bluesky", [{ at: SLOT, post: "E1" }]);
let b = fakeBluesky();
const dry = await run("bluesky", b, DUE, DRY);
check("a due approved row in a dry run is only reported", [dry.actions.map((a) => a.did), b.posts.length, row(BID).status], [["dry run: would publish this now"], 0, "pending"]);
check("explain says publishing is switched off", explain(row(BID), DRY, DUE).includes("switched off (dry run)"), true);
check("an off platform's sweep does nothing at all", (await run("bluesky", b, DUE, base)).actions, []);

console.log("\n2. ONLY APPROVED, ONLY THE APPROVED FILE, ONLY AT THE SLOT");
fresh("bluesky", [{ at: SLOT, post: "E1" }], { unapproved: ["E1"] });
b = fakeBluesky();
await run("bluesky", b, DUE);
check("an unapproved row is not posted", [b.posts.length, row(BID).status], [0, "pending"]);
fresh("bluesky", [{ at: SLOT, post: "E1" }]);
await run("bluesky", b, plus(DUE, -60_000));
check("an approved row is not posted before its slot", b.posts.length, 0);
state.images[`${BASE_URL}images/evergreen.jpg`] = kit.files["images/friday.jpg"];
await run("bluesky", b, DUE);
check("a hosted image that is not the approved file holds the row", [b.posts.length, /sha256 differs/.test(row(BID).hold_reason ?? "")], [0, true]);
check("and you are told once", notes.filter((n) => n.includes("sha256 differs")).length, 1);
await run("bluesky", b, plus(DUE, 60_000));
check("not every minute", notes.filter((n) => n.includes("sha256 differs")).length, 1);
state.images = hosted(kit.files);
await run("bluesky", b, plus(DUE, 120_000));
check("with the right file it posts once", [b.posts.length, row(BID).status], [1, "published"]);
check("the row was claimed, with its record key on disk, before the post left", [b.posts[0].onDisk.status, b.posts[0].onDisk.remote_key], ["publishing", b.posts[0].key]);
check("the permalink is recorded", row(BID).permalink, `https://bsky.app/profile/exampleshow/post/${b.posts[0].key}`);
await run("bluesky", b, plus(DUE, 180_000));
check("a published row is never posted again", b.posts.length, 1);

console.log("\n3. AN UNKNOWN OUTCOME IS RECONCILED, NEVER RETRIED BLIND");
fresh("bluesky", [{ at: SLOT, post: "E1" }]);
b = fakeBluesky();
b.next = ambiguousError();
await run("bluesky", b, DUE);
const key = b.posts[0].key;
check("a timed-out post leaves the row in publishing", row(BID).status, "publishing");
await run("bluesky", b, plus(DUE, 60_000));
check("a minute later the key is looked up, and nothing is sent", [b.posts.length, row(BID).status], [1, "publishing"]);
await run("bluesky", b, plus(DUE, 3 * 60_000));
check("after the wait, 'not there' sends it back to pending with the same key", [row(BID).status, row(BID).remote_key], ["pending", key]);
await run("bluesky", b, plus(DUE, 4 * 60_000));
check("and the next try uses that same key", [b.posts.length, b.posts[1].key, row(BID).status], [2, key, "published"]);

fresh("bluesky", [{ at: SLOT, post: "E1" }]);
b = fakeBluesky();
b.next = ambiguousError();
await run("bluesky", b, DUE);
b.found = { id: "at://did:example/app.bsky.feed.post/x", permalink: "https://bsky.app/x" };
await run("bluesky", b, plus(DUE, 60_000));
check("if the lost post is found, it is recorded and not sent again", [b.posts.length, row(BID).status, row(BID).permalink], [1, "published", "https://bsky.app/x"]);

fresh("bluesky", [{ at: SLOT, post: "E1" }]);
b = fakeBluesky();
b.find = async () => {
  throw new Error("network down");
};
b.next = ambiguousError();
await run("bluesky", b, DUE);
for (let i = 1; i <= 3; i++) await run("bluesky", b, plus(DUE, i * 5 * 60_000));
check("when the platform cannot be asked, the row stays held and nothing is sent", [b.posts.length, row(BID).status], [1, "publishing"]);
check("and after a few tries you are told its fate is unknown", notes.some((n) => n.includes("could not confirm whether it was posted")), true);

fresh("bluesky", [{ at: SLOT, post: "E1" }]);
b = fakeBluesky();
b.next = definiteError();
await run("bluesky", b, DUE);
check("a definite refusal goes back to pending, counted, keeping its key", [row(BID).status, row(BID).attempts, row(BID).remote_key], ["pending", 1, b.posts[0].key]);
b.next = definiteError();
await run("bluesky", b, plus(DUE, 60_000));
b.next = definiteError();
await run("bluesky", b, plus(DUE, 120_000));
check("three refusals fail the row and tell you", [row(BID).status, notes.some((n) => n.startsWith("Bluesky post failed"))], ["failed", true]);

console.log("\n4. A PASSED WINDOW IS A SKIP");
fresh("bluesky", [{ at: SLOT, post: "E1", window_minutes: 30 }]);
b = fakeBluesky();
await run("bluesky", b, plus(DUE, 31 * 60_000));
check("a row found after its window is skipped, not posted", [b.posts.length, row(BID).status], [0, "skipped"]);

console.log("\n5. LIVE NOW WAITS FOR LIVE, AND A REPLAY IS NOT LIVE");
const LID = "2026-12-04T19:00/L1/bluesky";
fresh("bluesky", [{ at: "2026-12-04 19:00", post: "L1", require_live: true, window_minutes: 120 }]);
b = fakeBluesky();
const L = at("2026-12-04 19:00");
state.live = "offline";
await run("bluesky", b, L);
check("offline: held quietly, no post, no push", [b.posts.length, /not live/.test(row(LID).hold_reason ?? ""), notes.some((n) => n.includes(LID))], [0, true, false]);
state.live = "live";
state.replay = true;
await run("bluesky", b, plus(L, 60_000));
check("live but a replay: still held", [b.posts.length, row(LID).hold_reason], [0, "the stream is a replay, not a live show"]);
state.replay = false;
await run("bluesky", b, plus(L, 120_000));
check("live and not a replay: posted", [b.posts.length, row(LID).status], [1, "published"]);
state.live = "offline";

kit.file.posts.push({ caption: "The replay is on now.", id: "R1", image: "images/live.jpg", kind: "replay" });
const RID = "2026-12-05T15:00/R1/bluesky";
fresh("bluesky", [{ at: "2026-12-05 15:00", post: "R1", require_live: true, surface: "story", window_minutes: 90 }]);
b = fakeBluesky();
const R = at("2026-12-05 15:00");
state.live = "live";
await run("bluesky", b, R);
check("a 'replay on now' row is held during a live show", [b.posts.length, row(RID).hold_reason], [0, "the stream is a live show, not a replay"]);
state.replay = true;
await run("bluesky", b, plus(R, 60_000));
check("and posted once the replay is on", [b.posts.length, row(RID).status], [1, "published"]);
state.live = "offline";
state.replay = false;
kit.file.posts.pop();

console.log("\n6. THREADS: CONTAINER, WAIT, PUBLISH");
fresh("threads", [{ at: SLOT, post: "E1" }]);
let t = fakeThreads();
await run("threads", t, DUE);
check("at the slot a container is made, nothing published", [t.containers, t.publishes, row(TID).status, row(TID).remote_key], [["C1"], [], "container", "C1"]);
await run("threads", t, plus(DUE, 10_000));
check("ten seconds later it is still waiting", t.publishes.length, 0);
await run("threads", t, plus(DUE, 31_000));
check("after the wait it is published, once", [t.publishes, row(TID).status, row(TID).published_id], [["C1"], "published", "M1"]);
check("with its permalink", row(TID).permalink, "https://www.threads.net/@exampleshow/post/M1");

fresh("threads", [{ at: SLOT, post: "E1" }]);
t = fakeThreads();
t.status = "IN_PROGRESS";
await run("threads", t, DUE);
await run("threads", t, plus(DUE, 31_000));
check("a container still processing is waited for", [t.publishes.length, row(TID).status], [0, "container"]);
t.status = "ERROR";
await run("threads", t, plus(DUE, 62_000));
check("a container in ERROR is dropped and the row goes back to pending", [row(TID).status, row(TID).remote_key, row(TID).attempts], ["pending", null, 1]);
t.status = "FINISHED";
await run("threads", t, plus(DUE, 93_000));
await run("threads", t, plus(DUE, 125_000));
check("a new container is made and published", [t.containers, t.publishes, row(TID).status], [["C1", "C2"], ["C2"], "published"]);

fresh("threads", [{ at: SLOT, post: "E1" }]);
t = fakeThreads();
await run("threads", t, DUE);
t.next = new SocialApiError("publish: no answer", { ambiguous: true });
await run("threads", t, plus(DUE, 31_000));
check("a timed-out publish leaves the row in publishing", row(TID).status, "publishing");
await run("threads", t, plus(DUE, 60_000));
check("FINISHED before the wait: nothing is sent", [t.publishes.length, row(TID).status], [1, "publishing"]);
await run("threads", t, plus(DUE, 4 * 60_000));
check("FINISHED after the wait: back to the same container", [row(TID).status, row(TID).remote_key], ["container", "C1"]);
await run("threads", t, plus(DUE, 5 * 60_000));
check("which is published again, with no second container", [t.containers, t.publishes, row(TID).status], [["C1"], ["C1", "C1"], "published"]);

fresh("threads", [{ at: SLOT, post: "E1" }]);
t = fakeThreads();
await run("threads", t, DUE);
t.next = new SocialApiError("publish: no answer", { ambiguous: true });
await run("threads", t, plus(DUE, 31_000));
t.status = "PUBLISHED";
await run("threads", t, plus(DUE, 60_000));
check("PUBLISHED on reconcile: recorded, never sent again", [t.publishes.length, row(TID).status], [1, "published"]);

console.log("\n7. THIS INSTALL'S OWN DAILY CAP");
const many = Array.from({ length: 7 }, (_, i) => ({ at: `2026-12-01 1${i}:00`, post: "E1" }));
fresh("bluesky", many);
b = fakeBluesky();
for (let i = 0; i < 7; i++) await run("bluesky", b, at(`2026-12-01 1${i}:05`));
check("the seventh post in a day is held, not sent", [b.posts.length, /limit of 6 posts a day/.test(row("2026-12-01T16:00/E1/bluesky").hold_reason ?? "")], [6, true]);

console.log("\n8. THREADS TOKEN REFRESH");
{
  // Meta's refresh endpoint reads the token from the query string only; a Bearer header got
  // HTTP 400 "The parameter access_token is required" on every tick (2026-12-12 to 12-22).
  const { createThreadsClient } = await import("../src/threads/api.ts");
  const seen = [];
  const client = createThreadsClient({
    fetch: async (url, init) => {
      seen.push({ headers: init?.headers ?? {}, url: String(url) });
      return new Response(JSON.stringify({ access_token: "fresh-token", expires_in: 5184000 }), { headers: { "content-type": "application/json" }, status: 200 });
    },
    token: () => "old-token",
  });
  const r = await client.refreshToken();
  const u = new URL(seen[0].url);
  check("refresh sends the token as access_token in the query", [u.pathname, u.searchParams.get("grant_type"), u.searchParams.get("access_token")], ["/refresh_access_token", "th_refresh_token", "old-token"]);
  check("refresh answer is read", [r.accessToken, r.expiresInSeconds], ["fresh-token", 5184000]);
}

done();
