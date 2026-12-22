/**
 * A Bluesky or Threads post can be a video (2026-12-22, docs/SOCIAL.md).
 *
 *   1. What a file is comes from its bytes, and each platform's limits hold before anyone approves: Bluesky takes an
 *      MP4 of at most 10 minutes, Threads an MP4 or MOV of at most 5 with its header at the front. A post whose video
 *      does not fit a platform goes out there as its picture, and the row says so.
 *   2. Threads: the container carries `video_url`, is made ahead of the slot, and is published at the slot, not before.
 *   3. Bluesky: the file is sent to the video service once, ahead of the slot. That is not a post. The post is the one
 *      claimed write it always was, at the slot, under the record key stored first.
 *   4. Nothing here is a second way to post twice: an unknown outcome is still reconciled before anything is sent.
 *      And nothing posts from an old copy: a row changed while its video was fetched or sent is left alone.
 *   5. A database from before video keeps every row, each an image, and its approvals.
 *
 * Run: node test/social-video.test.mjs. No network: both platforms, the video service and the host are stand-ins.
 */
import fs from "node:fs";
import path from "node:path";

import { BASE_URL, LIVE_URL, checker, isolate, jpeg, makeKit, mp4 } from "./instagram-fixtures.mjs";

const root = isolate("social-video");
process.env.BLUESKY_TOKEN_PATH = path.join(root, "config", "bluesky-session.json");
process.env.THREADS_TOKEN_PATH = path.join(root, "config", "threads-token.json");
const { rawDb } = await import("../src/memory/store.ts");

// A table as it stood before video, with one row in it, made before the queue module first loads.
rawDb.exec(`CREATE TABLE social_posts (
  id TEXT PRIMARY KEY, platform TEXT NOT NULL, post_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', account TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '', alt_text TEXT NOT NULL DEFAULT '', image_path TEXT NOT NULL DEFAULT '', image_url TEXT, image_sha256 TEXT,
  publish_at TEXT NOT NULL, publish_local TEXT NOT NULL, tz TEXT NOT NULL, expires_at TEXT NOT NULL, require_live INTEGER NOT NULL DEFAULT 0,
  note TEXT, problem TEXT, approved INTEGER NOT NULL DEFAULT 0, approved_hash TEXT, approved_at TEXT, approved_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending', expedite INTEGER NOT NULL DEFAULT 0, remote_key TEXT, remote_created_at TEXT, publish_attempted_at TEXT,
  published_id TEXT, published_at TEXT, permalink TEXT, attempts INTEGER NOT NULL DEFAULT 0, reconcile_checks INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, hold_reason TEXT, hold_notified TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)`);
rawDb
  .prepare(
    `INSERT INTO social_posts (id, platform, post_id, account, text, alt_text, image_url, image_sha256, publish_at, publish_local, tz, expires_at, created, updated)
     VALUES ('old/E0/threads', 'threads', 'E0', 'exampleshow', 'Before video.', 'A poster.', 'https://media.example.test/old.jpg', 'abc', '2026-12-20T17:00:00.000Z', '2026-12-20 12:00', 'America/New_York', '2026-12-20T19:00:00.000Z', 'x', 'x')`,
  )
  .run();

const q = await import("../src/social/queue.ts");
const { SocialApiError } = await import("../src/social/http.ts");
const { createBlueskyClient } = await import("../src/bluesky/api.ts");
const { createThreadsClient } = await import("../src/threads/api.ts");
const { mp4Dimensions } = await import("../src/instagram/mp4.ts");
const { sweep } = await import("../src/social/runner.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(84);

const at = (local) => zonedToUtc(local, "America/New_York");
const plus = (d, min) => new Date(d.getTime() + min * 60_000);

console.log("\nBluesky and Threads: video\n");

console.log("an older database");
{
  const cols = rawDb.prepare("PRAGMA table_info(social_posts)").all().map((c) => c.name);
  const old = q.getRow("old/E0/threads");
  check("both columns are added and the old row survives", [cols.includes("media_type"), cols.includes("media_job"), old?.text], [true, true, "Before video."]);
  check("and it is an image with no video job, as every row before video was", [old.media_type, old.media_job, q.rowForClient(old).mediaType], ["image", null, "image"]);
  rawDb.exec("DELETE FROM social_posts");
}

console.log("\nreading a video's shown size");
check("width and height come from the track header", mp4Dimensions(mp4(10, { size: { height: 1080, width: 1920 } })), { height: 1080, width: 1920 });
check("a quarter turn swaps them: a phone's portrait video", mp4Dimensions(mp4(10, { size: { height: 1080, turned: true, width: 1920 } })), { height: 1920, width: 1080 });
check("the long form of the header reads the same", mp4Dimensions(mp4(10, { size: { height: 1920, v1: true, width: 1080 } })), { height: 1920, width: 1080 });
check("a file with no track says nothing, and nothing is guessed", [mp4Dimensions(mp4(10)), mp4Dimensions(jpeg(100, 100))], [null, null]);

// ---- the kit --------------------------------------------------------------------------------
const kit = makeKit(root);
const videos = {
  "video/long.mp4": mp4(400, { fill: 3, size: { height: 1920, width: 1080 } }),
  "video/longer.mp4": mp4(700, { fill: 7 }),
  "video/promo.mov": mp4(20, { brand: "qt  ", fill: 2 }),
  "video/promo.mp4": mp4(30, { fill: 1, size: { height: 1920, width: 1080 } }),
  "video/slow.mp4": mp4(20, { fill: 4, moovLast: true }),
  "video/story.mp4": mp4(12, { fill: 5 }),
  "video/still.mp4": mp4(0, { fill: 6 }),
};
fs.mkdirSync(path.join(kit.kitDir, "video"), { recursive: true });
for (const [rel, bytes] of Object.entries(videos)) fs.writeFileSync(path.join(kit.kitDir, rel), bytes);
kit.file.posts.push(
  { caption: "The promo.", id: "V1", image: "images/evergreen.jpg", kind: "evergreen", video: "video/promo.mp4" },
  { caption: "A long one.", id: "V2", image: "images/friday.jpg", kind: "evergreen", video: "video/long.mp4" },
  { caption: "From a phone.", id: "V3", kind: "evergreen", video: "video/promo.mov" },
  { caption: "Header last.", id: "V4", kind: "evergreen", video: "video/slow.mp4" },
  { caption: "Story only.", id: "V5", kind: "evergreen", story_video: "video/story.mp4" },
  { caption: "Both.", id: "V6", image: "images/friday.jpg", kind: "evergreen", story_video: "video/story.mp4" },
  { caption: "Not there.", id: "V7", kind: "evergreen", video: "video/missing.mp4" },
  { caption: "No length.", id: "V8", kind: "evergreen", video: "video/still.mp4" },
  { caption: "Too long for both.", id: "V10", kind: "evergreen", video: "video/longer.mp4" },
  { caption: "Live now.", id: "V9", kind: "showday", release_condition: "Only once the stream is actually up.", video: "video/promo.mp4" },
);
const SLOT = "2026-12-01 12:00";
const DUE = at(SLOT);
const SEEDED = at("2026-11-30 09:00");
const seedAll = (platform, posts, extra = {}) =>
  q.seed(platform, "exampleshow", kit.file, { occurrences: posts.map((post) => ({ at: SLOT, post, ...extra })) }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
const id = (post, platform) => `2026-12-01T12:00/${post}/${platform}`;
const row = (post, platform) => q.getRow(id(post, platform));

console.log("\n1. WHAT GOES OUT WHERE");
seedAll("bluesky", ["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V10"]);
seedAll("threads", ["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V10"]);
{
  const b = row("V1", "bluesky");
  const t = row("V1", "threads");
  check("a post with a video is a video on both", [b.media_type, t.media_type, b.image_path, t.image_url], ["video", "video", "video/promo.mp4", `${BASE_URL}video/promo.mp4`]);
  check("and can be approved: nothing blocks it", [q.blockers(b), q.blockers(t)], [[], []]);
  check("the page is told it is a video", [q.rowForClient(b).mediaType, /Video:/.test(q.describeRow(b))], ["video", true]);
  check("a video too long for Threads goes out there as the post's picture", [row("V2", "threads").media_type, row("V2", "threads").image_path, q.blockers(row("V2", "threads"))], ["image", "images/friday.jpg", []]);
  check("and the row says why, so nobody wonders where the video went", /the picture is posted, not the video: the video is 400\.0 seconds, over the 5 minutes Threads takes/.test(row("V2", "threads").note ?? ""), true);
  check("the same file fits Bluesky, which takes ten minutes", [row("V2", "bluesky").media_type, q.blockers(row("V2", "bluesky"))], ["video", []]);
  check("with no picture to fall back on, a video too long for a platform blocks the row", [/over the 10 minutes Bluesky takes/.test(row("V10", "bluesky").problem ?? ""), /over the 5 minutes Threads takes/.test(row("V10", "threads").problem ?? "")], [true, true]);
  check("a MOV with no picture to fall back on is refused on Bluesky", [row("V3", "bluesky").media_type, /Bluesky takes MP4 only/.test(row("V3", "bluesky").problem ?? "")], ["video", true]);
  check("and taken by Threads", [row("V3", "threads").media_type, q.blockers(row("V3", "threads"))], ["video", []]);
  check("Threads needs the header at the front; Bluesky does not say so", [/Threads needs it at the front/.test(row("V4", "threads").problem ?? ""), q.blockers(row("V4", "bluesky"))], [true, []]);
  check("a Story's video is used when the post has nothing else", [row("V5", "threads").media_type, row("V5", "threads").image_path], ["video", "video/story.mp4"]);
  check("but not when the post has a picture of its own", [row("V6", "threads").media_type, row("V6", "threads").image_path], ["image", "images/friday.jpg"]);
  check("a video that is not in the kit blocks the row in so many words", q.blockers(row("V7", "bluesky")).some((p) => p === "the video file was not found when the queue was seeded"), true);
  check("a video with no length is refused as that, not as too long", /the video has no length/.test(row("V8", "threads").problem ?? ""), true);
  check("a refused row cannot be approved", q.approve(id("V3", "bluesky"), "test", SEEDED).ok, false);
}
{
  // The type is not in the hash (the digest pins the bytes), so approvals made before the column are not void.
  const before = q.contentHash(row("V1", "threads"));
  check("the hash of a row's content does not depend on its type", q.contentHash({ ...row("V1", "threads"), media_type: "image" }), before);
}

console.log("\n2. WHAT IS ASKED OF EACH PLATFORM");
const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
{
  const seen = [];
  const client = createThreadsClient({
    fetch: async (url, init) => {
      seen.push({ body: Object.fromEntries(new URLSearchParams(String(init?.body ?? ""))), url: String(url) });
      return json({ id: "C9" });
    },
    token: () => "a-token",
  });
  const cid = await client.createThreadsContainer("77", { alt: "A promo.", text: "The promo.", videoUrl: "https://media.example.test/kit/video/promo.mp4" });
  check("Threads: a video's container names the video, as a VIDEO", [cid, seen[0].body.media_type, seen[0].body.video_url, "image_url" in seen[0].body, seen[0].body.text, new URL(seen[0].url).pathname.endsWith("/77/threads")], ["C9", "VIDEO", "https://media.example.test/kit/video/promo.mp4", false, "The promo.", true]);
  await client.createThreadsContainer("77", { alt: "A poster.", imageUrl: "https://media.example.test/kit/images/evergreen.jpg", text: "A poster." });
  check("Threads: a picture's container is as it was", [seen[1].body.media_type, seen[1].body.image_url, "video_url" in seen[1].body], ["IMAGE", "https://media.example.test/kit/images/evergreen.jpg", false]);
  const both = await client.createThreadsContainer("77", { alt: "", imageUrl: "https://x.test/a.jpg", text: "x", videoUrl: "https://x.test/a.mp4" }).catch((e) => e);
  const neither = await client.createThreadsContainer("77", { alt: "", text: "x" }).catch((e) => e);
  check("Threads: both, or neither, is refused before anything is sent", [both instanceof SocialApiError, neither instanceof SocialApiError, seen.length], [true, true, 2]);
}
const BLOB = { $type: "blob", mimeType: "video/mp4", ref: { $link: "bafyvideo" }, size: 1234 };
{
  const seen = [];
  let upload = () => json({ jobStatus: { did: "did:plc:example", jobId: "job-1", state: "JOB_STATE_CREATED" } });
  let status = () => json({ jobStatus: { did: "did:plc:example", jobId: "job-1", state: "JOB_STATE_ENCODING" } });
  const client = createBlueskyClient({
    fetch: async (url, init) => {
      const u = new URL(String(url));
      seen.push({ auth: init?.headers?.authorization ?? null, body: init?.body ?? null, host: u.host, method: init?.method, name: u.pathname.split("/").pop(), q: Object.fromEntries(u.searchParams), type: init?.headers?.["content-type"] ?? null });
      const name = u.pathname.split("/").pop();
      if (name === "com.atproto.server.getSession") return json({ did: "did:plc:example", didDoc: { service: [{ id: "#atproto_pds", serviceEndpoint: "https://oyster.example.test", type: "AtprotoPersonalDataServer" }] }, handle: "exampleshow.example.test" });
      if (name === "com.atproto.server.getServiceAuth") return json({ token: "service-token" });
      if (name === "app.bsky.video.uploadVideo") return upload();
      if (name === "app.bsky.video.getJobStatus") return status();
      if (name === "com.atproto.repo.createRecord") return json({ cid: "cid1", uri: "at://did:plc:example/app.bsky.feed.post/3aaaaaaaaaaaa" });
      return json({ error: "MethodNotImplemented" }, 501);
    },
  });
  const NOW = new Date("2026-12-01T16:50:00.000Z");
  const pds = await client.pdsDid("access-jwt");
  check("Bluesky: the account's own data server is read from its DID document", pds, "did:web:oyster.example.test");
  const bytes = new Uint8Array(videos["video/promo.mp4"]);
  const job = await client.uploadVideo("access-jwt", "did:plc:example", pds, bytes, "abc.mp4", NOW);
  const auth = seen.find((s) => s.name === "com.atproto.server.getServiceAuth");
  const up = seen.find((s) => s.name === "app.bsky.video.uploadVideo");
  check("Bluesky: the upload token is for uploading a blob to that server, for half an hour", [auth.q.aud, auth.q.lxm, Number(auth.q.exp) - Math.floor(NOW.getTime() / 1000), auth.auth], ["did:web:oyster.example.test", "com.atproto.repo.uploadBlob", 1800, "Bearer access-jwt"]);
  check("Bluesky: the file goes to the video service under that token, never the account's own", [up.host, up.method, up.auth, up.type, up.q, up.body === bytes], ["video.bsky.app", "POST", "Bearer service-token", "video/mp4", { did: "did:plc:example", name: "abc.mp4" }, true]);
  check("Bluesky: the answer is a job, with nothing to post yet", job, { blob: null, failed: null, jobId: "job-1" });
  check("Bluesky: a job still running has no blob and has not failed", await client.videoJob("job-1"), { blob: null, failed: null, jobId: "job-1" });
  check("Bluesky: the job is asked about without any credential", seen.at(-1), { auth: null, body: null, host: "video.bsky.app", method: "GET", name: "app.bsky.video.getJobStatus", q: { jobId: "job-1" }, type: null });
  status = () => json({ jobStatus: { blob: BLOB, did: "did:plc:example", jobId: "job-1", state: "JOB_STATE_COMPLETED" } });
  check("Bluesky: a finished job gives the blob a post embeds", (await client.videoJob("job-1")).blob, BLOB);
  status = () => json({ jobStatus: { did: "did:plc:example", error: "too long", failureCode: "validation_failure", jobId: "job-1", state: "JOB_STATE_FAILED" } });
  check("Bluesky: a failed job says so in the service's words", (await client.videoJob("job-1")).failed, "validation_failure: too long");
  status = () => json({ error: "InternalServerError" }, 500);
  const unknown = await client.videoJob("job-1").catch((e) => e);
  check("Bluesky: an answer that says nothing about the job is 'not known', not a failure", [unknown instanceof SocialApiError, unknown.ambiguous], [true, true]);

  // A file the service has seen before: an error, but with the earlier job's blob in it.
  upload = () => json({ blob: BLOB, did: "did:plc:example", error: "already_exists", jobId: "job-0", message: "Video already processed", state: "JOB_STATE_COMPLETED" }, 409);
  check("Bluesky: a file it already has is answered with its blob, and that is taken", await client.uploadVideo("access-jwt", "did:plc:example", pds, bytes, "abc.mp4", NOW), { blob: BLOB, failed: null, jobId: "job-0" });
  upload = () => json({ error: "Forbidden", message: "User is not allowed to upload videos: daily limit reached" }, 403);
  const refused = await client.uploadVideo("access-jwt", "did:plc:example", pds, bytes, "abc.mp4", NOW).catch((e) => e);
  check("Bluesky: a refusal is a definite no, in its words", [refused instanceof SocialApiError, refused.ambiguous, /daily limit reached/.test(refused.message)], [true, false, true]);
  check("Bluesky: and never carries the token", /service-token|access-jwt/.test(refused.message), false);

  seen.length = 0;
  await client.createPost("access-jwt", "did:plc:example", "3aaaaaaaaaaaa", { alt: "A promo.", aspectRatio: { height: 1920, width: 1080 }, createdAt: NOW.toISOString(), facets: [], text: "The promo.", video: BLOB });
  const sent = JSON.parse(seen[0].body);
  check("Bluesky: the post embeds the video, with its alt text and shape", sent.record.embed, { $type: "app.bsky.embed.video", alt: "A promo.", video: BLOB, aspectRatio: { height: 1920, width: 1080 } });
  check("Bluesky: under the record key it was given", [sent.rkey, sent.collection], ["3aaaaaaaaaaaa", "app.bsky.feed.post"]);
  const none = await client.createPost("access-jwt", "did:plc:example", "3aaaaaaaaaaab", { alt: "", aspectRatio: null, createdAt: NOW.toISOString(), facets: [], text: "x" }).catch((e) => e);
  check("Bluesky: a post with neither a picture nor a video is refused before it is sent", [none instanceof SocialApiError, seen.length], [true, 1]);
}

// ---- the runner -----------------------------------------------------------------------------
const base = { autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true } };
const section = { account: "exampleshow", enabled: true, liveStatusUrl: LIVE_URL };
const LIVE = { ...base, bluesky: { ...section, publish: true }, threads: { ...section, publish: true } };
const DRY = { ...base, bluesky: section, threads: section };
const state = { files: Object.fromEntries([...Object.entries(kit.files), ...Object.entries(videos)].map(([rel, bytes]) => [BASE_URL + rel, bytes])), fetched: [], live: "offline" };
const fetchFake = async (url) => {
  if (url === LIVE_URL) return { ok: true, status: 200, text: async () => JSON.stringify({ status: { replay: false, state: state.live } }) };
  state.fetched.push(url);
  const bytes = state.files[url];
  if (!bytes) return { ok: false, status: 404, text: async () => "" };
  return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), ok: true, status: 200, text: async () => "" };
};
const notes = [];
const notify = async (title, body) => notes.push(`${title}: ${body}`);
const run = (platform, publisher, now, policy = LIVE) => sweep({ fetch: fetchFake, notify, now, platform, policy, publisher });
const fresh = (platform, posts, extra) => {
  rawDb.exec("DELETE FROM social_posts;");
  notes.length = 0;
  state.fetched.length = 0;
  seedAll(platform, posts, extra);
  for (const r of q.listRows(platform)) q.approve(r.id, "test", SEEDED);
};

const fakeThreads = () => {
  const p = {
    account: async () => ({ ok: true }),
    containerStatus: async () => ({ error: null, status: p.status }),
    kind: "container",
    made: [],
    makeContainer: async (r) => {
      p.made.push({ at: r.media_type, url: r.image_url });
      return `C${p.made.length}`;
    },
    permalink: async (mid) => `https://www.threads.net/@exampleshow/post/${mid}`,
    platform: "threads",
    publishes: [],
    quota: async () => ({ ok: true }),
    releaseContainer: async (r) => {
      p.publishes.push(r.remote_key);
      return { id: `M${p.publishes.length}`, permalink: null };
    },
    status: "IN_PROGRESS",
  };
  return p;
};

console.log("\n3. THREADS: THE CONTAINER IS MADE EARLY AND PUBLISHED AT THE SLOT");
{
  fresh("threads", ["V1", "E1"]);
  const t = fakeThreads();
  await run("threads", t, plus(DUE, -11));
  check("eleven minutes ahead nothing is started", [t.made.length, row("V1", "threads").status], [0, "pending"]);
  await run("threads", t, plus(DUE, -10));
  check("ten minutes ahead the video's container is made, from the approved file", [t.made, row("V1", "threads").status, row("V1", "threads").remote_key], [[{ at: "video", url: `${BASE_URL}video/promo.mp4` }], "container", "C1"]);
  check("a picture gets no head start", row("E1", "threads").status, "pending");
  t.status = "FINISHED";
  await run("threads", t, plus(DUE, -5));
  check("a finished container is still not published before its slot", [t.publishes.length, row("V1", "threads").status], [0, "container"]);

  check("an edit is refused while a container waits: it holds what was approved", q.editText(id("V1", "threads"), { altText: "x", hash: q.contentHash(row("V1", "threads")), text: "Something else." }, plus(DUE, -4)).ok, false);
  check("the approval can be pulled: the row goes back to waiting and the container is let go", [q.revoke(id("V1", "threads"), plus(DUE, -4)).ok, row("V1", "threads").status, row("V1", "threads").remote_key], [true, "pending", null]);
  await run("threads", t, DUE);
  check("and then nothing is published at its slot, and no container is made for an unapproved row", [t.publishes.includes("C1"), t.made.filter((m) => m.at === "video").length, row("V1", "threads").status], [false, 1, "pending"]);
  check("it can be approved again", q.approve(id("V1", "threads"), "test", plus(DUE, 1)).ok, true);
  await run("threads", t, plus(DUE, 2));
  check("a new container is made for it", [t.made.filter((m) => m.at === "video").length, row("V1", "threads").status, row("V1", "threads").remote_key], [2, "container", "C3"]);
  await run("threads", t, plus(DUE, 3));
  check("and that one is published; the one that was let go never is", [t.publishes.includes("C3"), t.publishes.includes("C1"), row("V1", "threads").status], [true, false, "published"]);
}
{
  // A Bluesky row that failed once holds a record key; pulling its approval must not lose it.
  fresh("bluesky", ["E1"]);
  rawDb.prepare("UPDATE social_posts SET remote_key = '3aaaaaaaaaaaa' WHERE id = ?").run(id("E1", "bluesky"));
  q.revoke(id("E1", "bluesky"), plus(DUE, -4));
  check("a waiting Bluesky row keeps its record key when its approval is pulled", [row("E1", "bluesky").remote_key, row("E1", "bluesky").approved], ["3aaaaaaaaaaaa", 0]);
}
{
  fresh("threads", ["V1"]);
  const t = fakeThreads();
  await run("threads", t, plus(DUE, -10));
  await run("threads", t, plus(DUE, 1));
  check("a video Threads is still processing at its slot waits, and nobody is bothered yet", [t.publishes.length, row("V1", "threads").status, row("V1", "threads").hold_reason, notes.length], [0, "container", null, 0]);
  await run("threads", t, plus(DUE, 6));
  await run("threads", t, plus(DUE, 7));
  check("five minutes late it is held with the reason, and you are told once", [row("V1", "threads").status, /Threads is still processing the video/.test(row("V1", "threads").hold_reason ?? ""), notes.length], ["container", true, 1]);
  t.status = "FINISHED";
  await run("threads", t, plus(DUE, 8));
  check("when the processing ends it posts, and the hold is gone", [t.publishes, row("V1", "threads").status, row("V1", "threads").hold_reason], [["C1"], "published", null]);
}
{
  fresh("threads", ["V1"]);
  const t = fakeThreads();
  t.status = "ERROR";
  await run("threads", t, plus(DUE, -10));
  await run("threads", t, DUE);
  check("a video Threads could not process goes back to be made again; nothing was public", [row("V1", "threads").status, row("V1", "threads").remote_key, row("V1", "threads").attempts, t.publishes.length], ["pending", null, 1, 0]);
}
{
  fresh("threads", ["V9"], { require_live: true });
  const t = fakeThreads();
  state.live = "live";
  await run("threads", t, plus(DUE, -10));
  check("a live-now video gets no head start: whether there is a stream is only known at the slot", [row("V9", "threads").require_live, t.made.length], [1, 0]);
  await run("threads", t, DUE);
  check("at the slot, with the stream up, its container is made", [t.made.length, row("V9", "threads").status], [1, "container"]);
  state.live = "offline";
}

const fakeBluesky = () => {
  const p = {
    account: async () => ({ ok: true }),
    find: async () => p.found,
    found: null,
    job: { blob: null, failed: null },
    jobReads: 0,
    keys: 0,
    kind: "direct",
    newKey: () => `3aaaaaaaaaa${String(++p.keys).padStart(2, "a")}`,
    next: null,
    platform: "bluesky",
    post: async (r, media) => {
      p.posts.push({ key: r.remote_key, media, status: q.getRow(r.id).status });
      if (p.next) {
        const e = p.next;
        p.next = null;
        throw e;
      }
      return { id: `at://did:plc:example/app.bsky.feed.post/${r.remote_key}`, permalink: `https://bsky.app/profile/exampleshow/post/${r.remote_key}` };
    },
    posts: [],
    quota: async () => ({ ok: true }),
    sendNext: null,
    sendVideo: async (r, bytes) => {
      p.sent.push({ bytes: bytes.length, sha: r.image_sha256 });
      if (p.sendNext) {
        const e = p.sendNext;
        p.sendNext = null;
        throw e;
      }
      return { blob: null, failed: null, jobId: `job-${p.sent.length}`, ...p.sendAnswer };
    },
    sendAnswer: {},
    sent: [],
    videoJob: async (jobId) => {
      p.jobReads++;
      if (p.job instanceof Error) throw p.job;
      return { ...p.job, jobId };
    },
  };
  return p;
};

console.log("\n4. BLUESKY: THE FILE IS SENT ONCE, AHEAD; THE POST IS AT THE SLOT");
{
  fresh("bluesky", ["V1", "E1"]);
  const b = fakeBluesky();
  await run("bluesky", b, plus(DUE, -11));
  check("eleven minutes ahead nothing is sent", b.sent.length, 0);
  const first = await run("bluesky", b, plus(DUE, -10));
  const r = row("V1", "bluesky");
  check("ten minutes ahead the approved file is sent to be processed", [b.sent, state.fetched.filter((u) => u.endsWith("promo.mp4")).length], [[{ bytes: videos["video/promo.mp4"].length, sha: r.image_sha256 }], 1]);
  check("that is not a post: nothing is posted, claimed or keyed", [b.posts.length, r.status, r.remote_key, r.publish_attempted_at], [0, "pending", null, null]);
  check("the job is written down against the file it is for", [q.videoJobOf(r)?.jobId, JSON.parse(r.media_job).sha256 === r.image_sha256, q.videoJobOf(r).width, q.videoJobOf(r).height], ["job-1", true, 1080, 1920]);
  check("the sweep says it is processing", first.actions.find((a) => a.id === r.id)?.did, "Bluesky is still processing the video");
  check("a picture gets no head start", row("E1", "bluesky").status, "pending");
  await run("bluesky", b, plus(DUE, -9));
  check("the next sweep asks about the job; the file is not sent or fetched again", [b.sent.length, b.jobReads, state.fetched.filter((u) => u.endsWith("promo.mp4")).length], [1, 1, 1]);
  b.job = { blob: BLOB, failed: null };
  const ready = await run("bluesky", b, plus(DUE, -5));
  check("a processed video is still not posted before its slot", [b.posts.length, row("V1", "bluesky").status, ready.actions.find((a) => a.id === r.id)?.did], [0, "pending", "the video is processed; it is posted at its slot"]);
  await run("bluesky", b, DUE);
  const posted = b.posts.find((p) => "video" in p.media);
  check("at the slot it is posted: the processed video, in its shape", [posted.media, row("V1", "bluesky").status], [{ size: { height: 1920, width: 1080 }, video: BLOB }, "published"]);
  check("the processed video was written down, so the service was not asked again at the slot", b.jobReads, 2);
  check("claimed, with its record key on disk, before the post left", [posted.status, posted.key, row("V1", "bluesky").remote_key], ["publishing", posted.key, posted.key]);
  check("the picture beside it went out as a picture", [row("E1", "bluesky").status, b.posts.filter((p) => "image" in p.media).length], ["published", 1]);
  await run("bluesky", b, plus(DUE, 1));
  check("and once: a later sweep posts nothing more", [b.posts.length, b.sent.length], [2, 1]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.sendAnswer = { blob: BLOB, jobId: "job-0" };
  await run("bluesky", b, DUE);
  check("a file the service already had is posted at once, without asking about a job", [b.posts.length, b.jobReads, row("V1", "bluesky").status], [1, 0, "published"]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  await run("bluesky", b, plus(DUE, -10));
  await run("bluesky", b, plus(DUE, 1));
  check("still processing at the slot: it waits, and nobody is bothered yet", [b.posts.length, row("V1", "bluesky").hold_reason, notes.length], [0, null, 0]);
  await run("bluesky", b, plus(DUE, 6));
  await run("bluesky", b, plus(DUE, 7));
  check("five minutes late it is held with the reason, and you are told once", [/Bluesky is still processing the video/.test(row("V1", "bluesky").hold_reason ?? ""), notes.length, row("V1", "bluesky").attempts], [true, 1, 0]);
  b.job = new SocialApiError("read the video job: HTTP 500", { ambiguous: true });
  await run("bluesky", b, plus(DUE, 8));
  check("a job that cannot be read costs no try and sends nothing", [row("V1", "bluesky").attempts, b.sent.length, b.posts.length, row("V1", "bluesky").status], [0, 1, 0, "pending"]);
  b.job = { blob: BLOB, failed: null };
  await run("bluesky", b, plus(DUE, 9));
  check("when the processing ends it posts, and the hold is gone", [b.posts.length, row("V1", "bluesky").status, row("V1", "bluesky").hold_reason], [1, "published", null]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  await run("bluesky", b, plus(DUE, -10));
  b.job = { blob: null, failed: "encoding_failure: could not read it" };
  await run("bluesky", b, plus(DUE, -9));
  check("a video the service could not process: the job is dropped and a try is spent", [row("V1", "bluesky").media_job, row("V1", "bluesky").attempts, row("V1", "bluesky").status, /could not process the video \(encoding_failure/.test(row("V1", "bluesky").last_error ?? "")], [null, 1, "pending", true]);
  await run("bluesky", b, plus(DUE, -8));
  check("the next sweep sends the file again, as a new job", [b.sent.length, q.videoJobOf(row("V1", "bluesky"))?.jobId], [2, "job-2"]);
  await run("bluesky", b, plus(DUE, -7));
  await run("bluesky", b, plus(DUE, -6));
  await run("bluesky", b, plus(DUE, -5));
  check("after three tries the row is failed and you are told; nothing was ever posted", [row("V1", "bluesky").status, b.posts.length, notes.some((n) => n.startsWith("Bluesky post failed"))], ["failed", 0, true]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.sendNext = new SocialApiError("upload video: HTTP 403, daily limit reached", { ambiguous: false, httpStatus: 403 });
  await run("bluesky", b, plus(DUE, -10));
  check("a refused upload is a try spent, with the service's words kept", [row("V1", "bluesky").attempts, row("V1", "bluesky").media_job, /daily limit reached/.test(row("V1", "bluesky").last_error ?? "")], [1, null, true]);
  b.sendNext = new SocialApiError("upload video: no answer (TimeoutError)", { ambiguous: true });
  await run("bluesky", b, plus(DUE, -9));
  check("an upload with no answer is tried again too: an upload is not a post, so there is nothing to reconcile", [row("V1", "bluesky").status, row("V1", "bluesky").attempts, b.posts.length], ["pending", 2, 0]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  await run("bluesky", b, plus(DUE, -10));
  // The row's file is replaced (a seed with a new video): the job on the row is for the old bytes.
  const other = mp4(25, { fill: 9, size: { height: 1080, width: 1080 } });
  fs.writeFileSync(path.join(kit.kitDir, "video/promo.mp4"), other);
  state.files[`${BASE_URL}video/promo.mp4`] = other;
  seedAll("bluesky", ["V1"]);
  const changed = row("V1", "bluesky");
  check("a new file takes the approval back", [changed.approved, q.videoJobOf(changed)], [0, null]);
  q.approve(changed.id, "test", plus(DUE, -8));
  b.job = { blob: BLOB, failed: null };
  await run("bluesky", b, plus(DUE, -7));
  check("the old file's job is never used for the new file: the new one is sent", [b.sent.length, b.sent[1].sha === changed.image_sha256, b.posts.length], [2, true, 0]);
  fs.writeFileSync(path.join(kit.kitDir, "video/promo.mp4"), videos["video/promo.mp4"]);
  state.files[`${BASE_URL}video/promo.mp4`] = videos["video/promo.mp4"];
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  state.files[`${BASE_URL}video/promo.mp4`] = mp4(30, { fill: 8 });
  await run("bluesky", b, plus(DUE, -10));
  check("a hosted video that is not the approved file is held, and never sent", [b.sent.length, /the hosted video is not the file that was approved/.test(row("V1", "bluesky").hold_reason ?? "")], [0, true]);
  state.files[`${BASE_URL}video/promo.mp4`] = videos["video/promo.mp4"];
}

{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  // An answer with the video and no job to ask about: the video itself is what is kept.
  b.sendAnswer = { blob: BLOB, jobId: "" };
  await run("bluesky", b, plus(DUE, -10));
  await run("bluesky", b, plus(DUE, -9));
  check("a video that came back with no job is kept, and the file is not sent again each sweep", [b.sent.length, b.jobReads, q.videoJobOf(row("V1", "bluesky"))?.blob], [1, 0, BLOB]);
  await run("bluesky", b, DUE);
  check("and it is posted at its slot", [b.posts.length, row("V1", "bluesky").status], [1, "published"]);
}

console.log("\n5. ONE POST, MAYBE LATE; NEVER TWO");
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.job = { blob: BLOB, failed: null };
  await run("bluesky", b, plus(DUE, -10));
  b.next = new SocialApiError("create post: no answer (TimeoutError)", { ambiguous: true });
  await run("bluesky", b, DUE);
  const key = row("V1", "bluesky").remote_key;
  check("a post with no answer is left claimed, not tried again", [row("V1", "bluesky").status, b.posts.length], ["publishing", 1]);
  await run("bluesky", b, plus(DUE, 1));
  check("the next sweep only looks; it sends nothing", [b.posts.length, b.sent.length, row("V1", "bluesky").status], [1, 1, "publishing"]);
  await run("bluesky", b, plus(DUE, 3));
  check("not found after the wait: back to be tried, under the same key, with its job kept", [row("V1", "bluesky").status, row("V1", "bluesky").remote_key, q.videoJobOf(row("V1", "bluesky"))?.jobId], ["pending", key, "job-1"]);
  await run("bluesky", b, plus(DUE, 4));
  check("the second try is the same record key and the same processed video; the file is not sent again", [b.posts.length, b.posts[1].key, b.posts[1].media.video, b.sent.length, row("V1", "bluesky").status], [2, key, BLOB, 1, "published"]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.job = { blob: BLOB, failed: null };
  await run("bluesky", b, plus(DUE, -10));
  b.next = new SocialApiError("create post: no answer (TimeoutError)", { ambiguous: true });
  await run("bluesky", b, DUE);
  b.found = { id: "at://did:plc:example/app.bsky.feed.post/x", permalink: "https://bsky.app/profile/exampleshow/post/x" };
  await run("bluesky", b, plus(DUE, 1));
  check("found after all: marked published, and never posted a second time", [row("V1", "bluesky").status, b.posts.length], ["published", 1]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.job = { blob: BLOB, failed: null };
  await run("bluesky", b, plus(DUE, -10));
  b.next = new SocialApiError("create post: HTTP 400, InvalidRequest", { ambiguous: false, code: "InvalidRequest", httpStatus: 400 });
  await run("bluesky", b, DUE);
  check("a refused post drops its video job, so the next try does not lean on a video that may be gone", [row("V1", "bluesky").status, row("V1", "bluesky").media_job, row("V1", "bluesky").attempts], ["pending", null, 1]);
}

{
  // A long upload is time for a person to change the post. What goes out must be what is approved when it goes.
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.sendAnswer = { blob: BLOB, jobId: "job-0" };
  const sendVideo = b.sendVideo;
  b.sendVideo = async (r, bytes) => {
    q.editText(r.id, { altText: "A promo.", hash: q.contentHash(q.getRow(r.id)), text: "Different words." }, DUE);
    q.approve(r.id, "test", DUE);
    return sendVideo(r, bytes);
  };
  const did = await run("bluesky", b, DUE);
  check("edited and approved again while the video was sent: nothing is posted from the older copy", [b.posts.length, row("V1", "bluesky").status, did.actions[0]?.did], [0, "pending", "changed while it was being prepared; left alone, and nothing was posted"]);
  b.sendVideo = sendVideo;
  await run("bluesky", b, plus(DUE, 1));
  check("the next sweep posts what is approved now", [b.posts.length, q.getRow(id("V1", "bluesky")).text, row("V1", "bluesky").status], [1, "Different words.", "published"]);
}
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  b.sendAnswer = { blob: BLOB, jobId: "job-0" };
  const sendVideo = b.sendVideo;
  b.sendVideo = async (r, bytes) => {
    q.revoke(r.id, DUE);
    return sendVideo(r, bytes);
  };
  await run("bluesky", b, DUE);
  check("an approval pulled while the video was sent wins: nothing is posted", [b.posts.length, row("V1", "bluesky").status, row("V1", "bluesky").approved], [0, "pending", 0]);
}
{
  fresh("threads", ["V1"]);
  const t = fakeThreads();
  const make = t.makeContainer;
  t.makeContainer = async (r) => {
    q.editText(r.id, { altText: "A promo.", hash: q.contentHash(q.getRow(r.id)), text: "Different words." }, DUE);
    q.approve(r.id, "test", DUE);
    return make(r);
  };
  await run("threads", t, DUE);
  check("Threads: a container made from an older copy is not kept, so it is never published", [row("V1", "threads").status, row("V1", "threads").remote_key], ["pending", null]);
  t.makeContainer = make;
  t.status = "FINISHED";
  await run("threads", t, plus(DUE, 1));
  await run("threads", t, plus(DUE, 2));
  check("the next one is made from what is approved now, and that is what goes out", [t.publishes, t.made.length, row("V1", "threads").status], [["C2"], 2, "published"]);
}

console.log("\n6. THE DRY RUN SAYS WHAT WOULD HAPPEN, AND DOES NONE OF IT");
{
  fresh("bluesky", ["V1"]);
  const b = fakeBluesky();
  const early = await run("bluesky", b, plus(DUE, -10), DRY);
  const due = await run("bluesky", b, DUE, DRY);
  check("ahead of the slot it would send the video to be processed, not publish", early.actions.map((a) => a.did), ["dry run: would send the video to Bluesky to be processed now, and publish it at its slot"]);
  check("at the slot it would publish", due.actions.map((a) => a.did), ["dry run: would publish this now"]);
  check("and nothing was sent, posted or changed", [b.sent.length, b.posts.length, row("V1", "bluesky").status, row("V1", "bluesky").media_job], [0, 0, "pending", null]);
}

done();
