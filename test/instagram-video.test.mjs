/**
 * A post can be a video (2026-12-22): an MP4 or a MOV, sent to Meta as `video_url`. On a Story it is a Story
 * (media_type STORIES); on the feed it is a Reel (media_type REELS, shared to the feed).
 *
 *   1. What a file is comes from its bytes. A JPEG is an image, an MP4 or MOV a video, and its length is read from
 *      the movie header wherever in the file that sits.
 *   2. Each surface's limits hold before anyone approves: a Story 3 to 60 seconds and 100 MB, a Reel 3 seconds to
 *      15 minutes, 300 MB, with its movie header at the front of the file.
 *   3. A Reel carries its caption; a Story still carries none.
 *   4. The rest of the queue is the image path unchanged: the same hash check of the hosted bytes before a container
 *      is made, the same claim and reconcile. A video's container is made earlier, because Meta transcodes it.
 *   5. A database from before video keeps every row, each an image, and its approvals.
 *
 * Run: node test/instagram-video.test.mjs. No network: Meta, the host and the editor's fetch are stand-ins.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { ACCOUNT, BASE_URL, checker, fakeClient, fakeFetch, hosted, isolate, jpeg, makeKit, mp4 } from "./instagram-fixtures.mjs";

const root = isolate("ig-video");
const { rawDb } = await import("../src/memory/store.ts");

// A table as it stood before video, with one approved row in it, made before the queue module first loads.
rawDb.exec(`CREATE TABLE instagram_posts (
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, surface TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', account TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '', image_path TEXT NOT NULL DEFAULT '', image_url TEXT, image_sha256 TEXT, publish_at TEXT NOT NULL,
  publish_local TEXT NOT NULL, tz TEXT NOT NULL, expires_at TEXT NOT NULL, require_live INTEGER NOT NULL DEFAULT 0, release_condition TEXT,
  note TEXT, problem TEXT, approved INTEGER NOT NULL DEFAULT 0, approved_hash TEXT, approved_at TEXT, approved_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending', expedite INTEGER NOT NULL DEFAULT 0, container_id TEXT, container_created_at TEXT,
  publish_attempted_at TEXT, published_media_id TEXT, published_at TEXT, permalink TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  reconcile_checks INTEGER NOT NULL DEFAULT 0, last_error TEXT, hold_reason TEXT, hold_notified TEXT, created TEXT NOT NULL, updated TEXT NOT NULL,
  title TEXT, edited_at TEXT)`);
rawDb
  .prepare(
    `INSERT INTO instagram_posts (id, post_id, surface, account, caption, image_url, image_sha256, publish_at, publish_local, tz, expires_at, created, updated)
     VALUES ('old/E0/feed', 'E0', 'feed', ?, 'Before video.', 'https://media.example.test/old.jpg', 'abc', '2026-12-20T17:00:00.000Z', '2026-12-20 12:00', 'America/New_York', '2026-12-20T19:00:00.000Z', 'x', 'x')`,
  )
  .run(ACCOUNT);

const q = await import("../src/instagram/queue.ts");
const e = await import("../src/instagram/edit.ts");
const m = await import("../src/instagram/media.ts");
const { createClient, InstagramApiError } = await import("../src/instagram/api.ts");
const { sweep } = await import("../src/instagram/runner.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(76);

const NY = "America/New_York";
const at = (local) => zonedToUtc(local, NY);
const sha = (b) => createHash("sha256").update(b).digest("hex");

console.log("\ninstagram: video Stories\n");

console.log("an older database");
{
  const cols = rawDb.prepare("PRAGMA table_info(instagram_posts)").all().map((c) => c.name);
  const old = q.getRow("old/E0/feed");
  check("the column is added and the old row survives", [cols.includes("media_type"), old?.caption], [true, "Before video."]);
  check("and it is an image, as every row before video was", old.media_type, "image");
  const approvedBefore = q.contentHash(old);
  check("its content hash is what it was: the type is not part of it", approvedBefore, createHash("sha256").update(JSON.stringify([ACCOUNT, "feed", "Before video.", "https://media.example.test/old.jpg", "abc", "2026-12-20T17:00:00.000Z", "2026-12-20T19:00:00.000Z", 0])).digest("hex"));
  rawDb.exec("DELETE FROM instagram_posts");
}

console.log("\nreading a video off its bytes");
{
  check("an MP4 is one", [q.isMp4(mp4(10)), q.isQuickTime(mp4(10))], [true, false]);
  check("a MOV is one too, and known as QuickTime", [q.isMp4(mp4(10, { brand: "qt  " })), q.isQuickTime(mp4(10, { brand: "qt  " }))], [true, true]);
  check("a JPEG is not", q.isMp4(jpeg(1080, 1920, 1)), false);
  check("its length, from a version 0 header", q.mp4Seconds(mp4(12.5)), 12.5);
  check("from a version 1 (64-bit) header", q.mp4Seconds(mp4(42, { v1: true })), 42);
  check("with the header after the media", q.mp4Seconds(mp4(8, { moovLast: true })), 8);
  check("no movie header: unknown, not zero", q.mp4Seconds(mp4(8).subarray(0, 20)), null);
  check("a box that claims more than the file holds: unknown", q.mp4Seconds(Buffer.concat([mp4(8).subarray(0, 20), Buffer.from([0, 0, 0xff, 0xff, 0x6d, 0x6f, 0x6f, 0x76])])), null);
  const served = [q.videoContentType(mp4(5)), q.videoContentType(mp4(5, { brand: "qt  " }))];
  check("served as video/mp4 or video/quicktime", served, ["video/mp4", "video/quicktime"]);
}

console.log("\nthe Story's limits, before anyone approves");
{
  const ok = q.imageFactsOf(mp4(15), "story");
  check("15 seconds as a Story: a video, no problems", [ok.kind, ok.problems, ok.sha256 === sha(mp4(15))], ["video", [], true]);
  check("on the feed it is a Reel, with no problems", [q.imageFactsOf(mp4(15), "feed").kind, q.imageFactsOf(mp4(15), "feed").problems], ["video", []]);
  check("2 seconds: too short", /2\.0 seconds, outside a Story's 3 to 60/.test(q.imageFactsOf(mp4(2), "story").problems.join()), true);
  check("61 seconds: too long", /61\.0 seconds/.test(q.imageFactsOf(mp4(61), "story").problems.join()), true);
  check("exactly 60 and exactly 3: fine", [q.imageFactsOf(mp4(60), "story").problems, q.imageFactsOf(mp4(3), "story").problems], [[], []]);
  const big = q.imageFactsOf(mp4(20, { mediaBytes: 101 * 1024 * 1024 }), "story");
  check("over 100 MB: refused", /over Instagram's 100 MB/.test(big.problems.join()), true);
  check("no header to read: refused, not guessed", /length could not be read/.test(q.imageFactsOf(mp4(8).subarray(0, 40), "story").problems.join()), true);
  check("a file that is neither: says what it takes", q.imageFactsOf(Buffer.from("GIF89a"), "story").problems[0], "the file is not a JPEG, nor an MP4 or MOV video: the formats a post takes here");
}

console.log("\na Reel's limits");
{
  check("a 61 second video is a fine Reel", q.imageFactsOf(mp4(61), "feed").problems, []);
  check("exactly 15 minutes: fine", q.imageFactsOf(mp4(900, { v1: true }), "feed").problems, []);
  check("a second over: too long", /900\.9|901\.0 seconds, outside a Reel's 3 seconds to 15 minutes/.test(q.imageFactsOf(mp4(901), "feed").problems.join()), true);
  check("2 seconds: too short", /outside a Reel's/.test(q.imageFactsOf(mp4(2), "feed").problems.join()), true);
  check("over 100 MB is fine for a Reel", q.imageFactsOf(mp4(20, { mediaBytes: 101 * 1024 * 1024 }), "feed").problems, []);
  check("over 300 MB is not", /over Instagram's 300 MB for a Reel/.test(q.imageFactsOf(mp4(20, { mediaBytes: 301 * 1024 * 1024 }), "feed").problems.join()), true);
  check("the header after the media: refused, with how to fix it", /needs it at the front .*fast start/.test(q.imageFactsOf(mp4(20, { moovLast: true }), "feed").problems.join()), true);
  check("but a Story with the header last is still taken", q.imageFactsOf(mp4(20, { moovLast: true }), "story").problems, []);
  check("which end the header is at, read off the boxes", [q.mp4MoovFirst(mp4(5)), q.mp4MoovFirst(mp4(5, { moovLast: true }))], [true, false]);
  check("a JPEG Story is still an image", q.imageFactsOf(jpeg(1080, 1920, 2), "story").kind, "image");
}

console.log("\nthe kit: story_video");
const kit = makeKit(root);
const CLIP = mp4(20, { fill: 7 });
fs.writeFileSync(path.join(kit.kitDir, "images", "stories", "live-story.mp4"), CLIP);
kit.file.posts.find((p) => p.id === "L1").story_video = "images/stories/live-story.mp4";
// A Reel with a picture beside it: Instagram takes the video, and Bluesky and Threads would still take the picture.
kit.file.posts.push({ caption: "Clip.", id: "V1", image: "images/evergreen.jpg", kind: "evergreen", story_image: null, video: "images/stories/live-story.mp4" });
const SEEDED = at("2026-11-30 09:00");
const SID = "2026-12-01T12:00/L1/story";
const seed = () =>
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 12:00", post: "L1", surface: "story" }, { at: "2026-12-01 13:00", post: "V1" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
{
  const rep = seed();
  const r = q.getRow(SID);
  check("the video is used in place of the Story image", [r.image_path, r.media_type, r.image_sha256 === sha(CLIP)], ["images/stories/live-story.mp4", "video", true]);
  check("its public address is under the kit's base", r.image_url, `${BASE_URL}images/stories/live-story.mp4`);
  check("with nothing in the way", [r.problem, q.blockers(r)], [null, []]);
  const reel = q.getRow("2026-12-01T13:00/V1/feed");
  check("a post's video is used in place of its feed image: a Reel", [reel.image_path, reel.media_type, reel.problem, reel.caption], ["images/stories/live-story.mp4", "video", null, "Clip."]);
  check("its card says it is a Reel", /Surface: {3}Reel \(also on the feed\)/.test(q.describeRow(reel)), true);
  check("the card says Video, not Image", [/\n {2}Video: {5}https:/.test(q.describeRow(r)), q.rowForClient(r).mediaType], [true, "video"]);
  check("a second seed of the same kit changes nothing", seed().unchanged.includes(SID), true);
  check("and nothing was reported wrong with the import", rep.problems, []);
}

console.log("\nMeta: one create call, a video by its URL");
{
  const sent = [];
  const meta = (body = { id: "C9" }) => async (url, init) => {
    sent.push({ body: init?.body ? JSON.parse(init.body) : null, url });
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const c = createClient({ fetch: meta(), token: () => "t" });
  await c.createContainer("1784", { story: true, videoUrl: "https://media.example.test/s.mp4" });
  check("a Story video sends video_url and media_type STORIES", sent[0].body, { video_url: "https://media.example.test/s.mp4", media_type: "STORIES" });
  await c.createContainer("1784", { caption: "Clip.\n#breaks", videoUrl: "https://media.example.test/r.mp4" });
  check("a feed video is a Reel, with its caption, shared to the feed", sent[1].body, { video_url: "https://media.example.test/r.mp4", media_type: "REELS", share_to_feed: "true", caption: "Clip.\n#breaks" });
  const refusals = await Promise.all([
    c.createContainer("1784", { imageUrl: "https://a.test/a.jpg", story: true, videoUrl: "https://a.test/s.mp4" }).catch((x) => x),
    c.createContainer("1784", { story: true }).catch((x) => x),
  ]);
  check("both, or neither: refused, not ambiguous", refusals.map((x) => x instanceof InstagramApiError && !x.ambiguous), [true, true]);
  check("and neither was sent", sent.length, 2);
}

console.log("\nthe runner");
const LIVE = { autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true }, instagram: { account: ACCOUNT, enabled: true, liveStatusUrl: "https://show.example.test/api/status", publish: true } };
{
  rawDb.exec("DELETE FROM instagram_posts");
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 12:00", post: "L1", surface: "story" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
  const ok = q.approve(SID, "test", SEEDED);
  check("the video Story can be approved", ok.ok, true);
  let status = "IN_PROGRESS";
  const client = fakeClient({ containerStatus: async () => ({ detail: null, statusCode: status }) });
  const f = fakeFetch({ images: { ...hosted(kit.files), [`${BASE_URL}images/stories/live-story.mp4`]: CLIP } });
  f.contentType = "video/mp4";
  const run = (when) => sweep({ client, fetch: f, now: at(when), policy: LIVE });

  await run("2026-12-01 11:44");
  check("sixteen minutes early: nothing yet", [q.getRow(SID).status, client.calls.length], ["pending", 0]);
  await run("2026-12-01 11:46");
  const made = client.calls.find((c) => c.name === "createContainer");
  check("fourteen minutes early: the container is made, a video gets the longer lead", q.getRow(SID).status, "container");
  check("with the video's URL and as a Story", made?.args[1], { caption: "", videoUrl: `${BASE_URL}images/stories/live-story.mp4`, story: true });
  await run("2026-12-01 12:00");
  check("still transcoding at the slot: it waits, nothing is published", [q.getRow(SID).status, client.count("publishContainer")], ["container", 0]);
  status = "FINISHED";
  await run("2026-12-01 12:01");
  check("ready: published once", [q.getRow(SID).status, client.count("publishContainer")], ["published", 1]);
}
{
  rawDb.exec("DELETE FROM instagram_posts");
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 12:00", post: "L1", surface: "story" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
  q.approve(SID, "test", SEEDED);
  const client = fakeClient();
  const f = fakeFetch({ images: { [`${BASE_URL}images/stories/live-story.mp4`]: CLIP } });
  f.contentType = "image/jpeg";
  await sweep({ client, fetch: f, now: at("2026-12-01 11:50"), policy: LIVE });
  check("hosted as the wrong type: held, no container", [q.getRow(SID).hold_reason, client.count("createContainer")], ['the hosted video is served as "image/jpeg", not video/mp4 or video/quicktime', 0]);
  f.contentType = "video/mp4";
  f.images[`${BASE_URL}images/stories/live-story.mp4`] = mp4(20, { fill: 8 });
  await sweep({ client, fetch: f, now: at("2026-12-01 11:51"), policy: LIVE });
  check("other bytes at the address: held, no container", [q.getRow(SID).hold_reason, client.count("createContainer")], ["the hosted video is not the file that was approved (sha256 differs)", 0]);
}

console.log("\nthe runner, for a Reel");
{
  rawDb.exec("DELETE FROM instagram_posts");
  const RID = "2026-12-01T13:00/V1/feed";
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 13:00", post: "V1" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
  check("the Reel can be approved", q.approve(RID, "test", SEEDED).ok, true);
  const client = fakeClient();
  const f = fakeFetch({ images: { [`${BASE_URL}images/stories/live-story.mp4`]: CLIP } });
  f.contentType = "video/mp4";
  const run = (when) => sweep({ client, fetch: f, now: at(when), policy: LIVE });
  await run("2026-12-01 12:44");
  check("sixteen minutes early: nothing yet", client.calls.length, 0);
  await run("2026-12-01 12:46");
  check("then the container, with the caption and not as a Story", client.calls.find((c) => c.name === "createContainer")?.args[1], { caption: "Clip.", videoUrl: `${BASE_URL}images/stories/live-story.mp4`, story: false });
  await run("2026-12-01 13:00");
  check("published once at its slot", [q.getRow(RID).status, client.count("publishContainer")], ["published", 1]);
}

console.log("\nthe dashboard's editor and its upload");
{
  rawDb.exec("DELETE FROM instagram_posts");
  const files = { "https://media.example.test/new/clip.mp4": mp4(30, { fill: 3 }), "https://media.example.test/new/clip.mov": mp4(30, { brand: "qt  ", fill: 4 }) };
  const asked = [];
  const get = async (url, opts) => {
    asked.push(opts);
    return files[url] ? { body: files[url], contentType: "video/mp4", ok: true, status: 200, truncated: false, url } : { ok: false, reason: "refused" };
  };
  const now = at("2026-12-01 10:00");
  const story = await e.createRow({ imageUrl: "https://media.example.test/new/clip.mp4", publishLocal: "2026-12-08 19:00", surface: "story" }, ACCOUNT, { get, now });
  check("a Story made from a video's address is a video", [story.ok, story.row?.media_type, story.row?.problem], [true, "video", null]);
  check("fetched with a Story's 100 MB cap", asked[0].maxBytes, 100 * 1024 * 1024);
  const feed = await e.createRow({ imageUrl: "https://media.example.test/new/clip.mp4", publishLocal: "2026-12-08 18:00", surface: "feed" }, ACCOUNT, { get, now });
  check("a feed post from a video is a Reel, with nothing in the way", [feed.ok, feed.row?.media_type, feed.row?.problem], [true, "video", null]);
  check("and a feed fetch may read a Reel's 300 MB", asked[1].maxBytes, 300 * 1024 * 1024);
  const swapped = await e.editRow(story.row.id, { imageUrl: "https://media.example.test/new/clip.mov" }, { get, now });
  check("a Story's video swapped for a MOV stays a video", [swapped.ok, swapped.row?.media_type], [true, "video"]);

  const STORE = { access_key_id: "AKIDEXAMPLE", bucket: "example-media", endpoint: "https://0123abcd.store.example.test", public_base: "https://media.example.test", secret_access_key: "not-a-real-secret" };
  const puts = [];
  const put = async (url, init) => {
    puts.push({ type: init.headers["content-type"], url });
    return { ok: true, status: 200, text: async () => "" };
  };
  const clip = mp4(30, { fill: 5 });
  const up = await m.uploadImage(clip, "story", { fetch: put, now, store: STORE });
  check("an MP4 is hosted under its digest with .mp4", [up.ok, up.url], [true, `https://media.example.test/uploads/${sha(clip)}.mp4`]);
  check("and served as video/mp4", puts[0].type, "video/mp4");
  const mov = mp4(30, { brand: "qt  ", fill: 6 });
  const upMov = await m.uploadImage(mov, "story", { fetch: put, now, store: STORE });
  check("a MOV as .mov, served as video/quicktime", [upMov.url.endsWith(`${sha(mov)}.mov`), puts[1].type], [true, "video/quicktime"]);
  const feedUp = await m.uploadImage(clip, "feed", { fetch: put, now, store: STORE });
  check("a Reel's video is hosted the same way", [feedUp.ok, puts[2].type], [true, "video/mp4"]);
  const late = await m.uploadImage(mp4(30, { fill: 7, moovLast: true }), "feed", { fetch: put, now, store: STORE });
  check("a Reel Meta would refuse is never uploaded", [late.ok, puts.length], [false, 3]);
  check("an image still goes up as a JPEG", [(await m.uploadImage(jpeg(1080, 1920, 9), "story", { fetch: put, now, store: STORE })).url.endsWith(".jpg"), puts[3].type], [true, "image/jpeg"]);
}

done();
