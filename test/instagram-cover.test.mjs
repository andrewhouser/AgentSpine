/**
 * A Reel can have a chosen cover (2026-12-22): a JPEG at a public address, sent to Meta as `cover_url`.
 *
 *   1. The cover is part of what is approved, but only when there is one. A row without a cover hashes exactly as it
 *      did before covers existed, so a database from before them keeps every approval.
 *   2. Choosing a cover, changing it or taking it off ends the approval, in the kit and in the editor alike.
 *   3. Only a video on the feed takes one. A Story, a picture, and the create call for either refuse it.
 *   4. The runner checks the hosted cover's bytes against the approved digest before the container is made, and
 *      before it reads the video. A cover that was swapped holds the post; it does not go out without it.
 *   5. A cover has its own check (a JPEG, at most 8 MB, any shape) and its own upload kind, since the feed's check
 *      refuses 9:16 and a Story's allows a video.
 *
 * Run: node test/instagram-cover.test.mjs. No network: Meta, the host and the editor's fetch are stand-ins.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { ACCOUNT, BASE_URL, checker, fakeClient, isolate, jpeg, makeKit, mp4 } from "./instagram-fixtures.mjs";

const root = isolate("ig-cover");
const { rawDb } = await import("../src/memory/store.ts");

// A table as it stood before covers (video already in it), with one approved Reel, made before the queue module loads.
// The digest is a literal on purpose: it was computed by the hash as it was before covers, so it cannot drift with it.
const OLD_HASH = "de3ac47c50d59f31c1bece82d27d5d76ad6133083ec1206c33b0cb8b8dada0d9";
rawDb.exec(`CREATE TABLE instagram_posts (
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, surface TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', account TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '', image_path TEXT NOT NULL DEFAULT '', image_url TEXT, image_sha256 TEXT, publish_at TEXT NOT NULL,
  publish_local TEXT NOT NULL, tz TEXT NOT NULL, expires_at TEXT NOT NULL, require_live INTEGER NOT NULL DEFAULT 0, release_condition TEXT,
  note TEXT, problem TEXT, approved INTEGER NOT NULL DEFAULT 0, approved_hash TEXT, approved_at TEXT, approved_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending', expedite INTEGER NOT NULL DEFAULT 0, container_id TEXT, container_created_at TEXT,
  publish_attempted_at TEXT, published_media_id TEXT, published_at TEXT, permalink TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  reconcile_checks INTEGER NOT NULL DEFAULT 0, last_error TEXT, hold_reason TEXT, hold_notified TEXT, created TEXT NOT NULL, updated TEXT NOT NULL,
  title TEXT, edited_at TEXT, media_type TEXT NOT NULL DEFAULT 'image')`);
rawDb
  .prepare(
    `INSERT INTO instagram_posts (id, post_id, surface, account, caption, image_url, image_sha256, media_type, publish_at, publish_local, tz, expires_at, approved, approved_hash, approved_at, approved_by, created, updated)
     VALUES ('old/R0/feed', 'R0', 'feed', ?, 'Before covers.', 'https://media.example.test/old.mp4', 'abc', 'video', '2026-12-20T17:00:00.000Z', '2026-12-20 12:00', 'America/New_York', '2026-12-20T19:00:00.000Z', 1, ?, 'x', 'test', 'x', 'x')`,
  )
  .run(ACCOUNT, OLD_HASH);

const q = await import("../src/instagram/queue.ts");
const e = await import("../src/instagram/edit.ts");
const m = await import("../src/instagram/media.ts");
const rules = await import("../src/instagram/rules.ts");
const { createClient, InstagramApiError } = await import("../src/instagram/api.ts");
const { sweep } = await import("../src/instagram/runner.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(78);

const NY = "America/New_York";
const at = (local) => zonedToUtc(local, NY);
const sha = (b) => createHash("sha256").update(b).digest("hex");

console.log("\ninstagram: a Reel's cover\n");

console.log("an older database");
{
  const cols = rawDb.prepare("PRAGMA table_info(instagram_posts)").all().map((c) => c.name);
  const old = q.getRow("old/R0/feed");
  check("the three columns are added and the old row survives", [["cover_path", "cover_url", "cover_sha256"].every((c) => cols.includes(c)), old?.caption], [true, "Before covers."]);
  check("it has no cover", [old.cover_path, old.cover_url, old.cover_sha256], ["", null, null]);
  check("its content hash is what it was before covers existed", q.contentHash(old), OLD_HASH);
  check("so the approval it was given still stands", q.isApproved(old), true);
  check("a cover, once chosen, is part of the hash", q.contentHash({ ...old, cover_sha256: "c0", cover_url: "https://media.example.test/c.jpg" }) === OLD_HASH, false);
  check("and so are its bytes, at the same address", q.contentHash({ ...old, cover_sha256: "c0", cover_url: "https://a.test/c.jpg" }) === q.contentHash({ ...old, cover_sha256: "c1", cover_url: "https://a.test/c.jpg" }), false);
  rawDb.exec("DELETE FROM instagram_posts");
}

console.log("\nthe cover's own check");
{
  const tall = jpeg(1080, 1920, 1);
  check("a 9:16 JPEG: no problems, no note", [q.coverFactsOf(tall).problems, q.coverFactsOf(tall).note, q.coverFactsOf(tall).sha256 === sha(tall)], [[], "", true]);
  const feedShaped = q.coverFactsOf(jpeg(1080, 1350, 1));
  check("another shape is taken, with a note about the crop", [feedShaped.problems, feedShaped.note], [[], "cover: 1080x1350 is not 9:16, so Instagram shows its middle 9:16"]);
  check("a hair off 9:16 gets no note", q.coverFactsOf(jpeg(1080, 1921, 1)).note, "");
  check("a video is not a cover", /^the cover is not a JPEG/.test(q.coverFactsOf(mp4(10)).problems[0]), true);
  const big = Buffer.concat([jpeg(1080, 1920, 1), Buffer.alloc(rules.COVER_MAX_BYTES)]);
  check("over 8 MB: refused", /^the cover is 8\.0 MB, over Instagram's 8 MB$/.test(q.coverFactsOf(big).problems.join()), true);
  check("the feed's own check would refuse a 9:16 picture, which is why this one exists", q.imageFactsOf(tall, "feed").problems.length, 1);
}

console.log("\nthe kit: cover");
const kit = makeKit(root);
const CLIP = mp4(20, { fill: 7 });
const COVER = jpeg(1080, 1920, 21);
fs.mkdirSync(path.join(kit.kitDir, "images", "covers"), { recursive: true });
fs.writeFileSync(path.join(kit.kitDir, "images", "clip.mp4"), CLIP);
fs.writeFileSync(path.join(kit.kitDir, "images", "covers", "clip.jpg"), COVER);
const CLIP_URL = `${BASE_URL}images/clip.mp4`;
const COVER_URL = `${BASE_URL}images/covers/clip.jpg`;
// One post that is a Reel on the feed and a picture on its Story, with a cover named for the Reel.
kit.file.posts.push({ caption: "Clip.", cover: "images/covers/clip.jpg", id: "V1", image: "images/evergreen.jpg", kind: "evergreen", story_image: "images/stories/friday-story.jpg", video: "images/clip.mp4" });
// A picture post that names a cover anyway.
kit.file.posts.find((p) => p.id === "E1").cover = "images/covers/clip.jpg";
const SEEDED = at("2026-11-30 09:00");
const RID = "2026-12-01T13:00/V1/feed";
const PLAN = { occurrences: [{ at: "2026-12-01 13:00", post: "V1" }, { at: "2026-12-01 14:00", post: "V1", surface: "story" }, { at: "2026-12-01 15:00", post: "E1" }] };
const seed = () => q.seed(kit.file, PLAN, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
let bareHash;
{
  const rep = seed();
  const r = q.getRow(RID);
  check("the Reel's cover is the kit's file, by path, address and digest", [r.cover_path, r.cover_url, r.cover_sha256 === sha(COVER)], ["images/covers/clip.jpg", COVER_URL, true]);
  check("with nothing in the way and no note", [r.problem, q.blockers(r), r.note], [null, [], null]);
  bareHash = q.contentHash({ ...r, cover_sha256: null, cover_url: null });
  check("the cover is part of what will be approved", q.contentHash(r) === bareHash, false);
  check("the card names it by address, file and digest", q.describeRow(r).includes(`\n  Cover:     ${COVER_URL}\n             file images/covers/clip.jpg, sha256 ${sha(COVER)}`), true);
  const shown = q.rowForClient(r);
  check("and the screens are given it", [shown.coverUrl, shown.coverFile, shown.coverSha256], [COVER_URL, "images/covers/clip.jpg", sha(COVER)]);
  const story = q.getRow("2026-12-01T14:00/V1/story");
  check("the same post's Story has no cover", [story.cover_path, story.cover_url, story.cover_sha256, /Cover:/.test(q.describeRow(story))], ["", null, null, false]);
  const picture = q.getRow("2026-12-01T15:00/E1/feed");
  check("a picture post that names a cover has none", [picture.media_type, picture.cover_path, picture.cover_url, q.rowForClient(picture).coverUrl], ["image", "", null, null]);
  check("nothing was reported wrong, and a second seed changes nothing", [rep.problems, seed().unchanged.length], [[], 3]);

  check("the Reel is approved with its cover", [q.approve(RID, "test", SEEDED).ok, q.isApproved(q.getRow(RID))], [true, true]);
  const COVER2 = jpeg(1080, 1920, 22);
  fs.writeFileSync(path.join(kit.kitDir, "images", "covers", "clip.jpg"), COVER2);
  const redrawn = seed();
  check("a re-rendered cover at the same path ends the approval", [redrawn.voided, q.isApproved(q.getRow(RID)), q.getRow(RID).cover_sha256 === sha(COVER2)], [[RID], false, true]);
  fs.writeFileSync(path.join(kit.kitDir, "images", "covers", "clip.jpg"), COVER);
  seed();
  check("drawing it back does not revive the approval", q.isApproved(q.getRow(RID)), false);

  q.approve(RID, "test", SEEDED);
  const post = kit.file.posts.find((p) => p.id === "V1");
  delete post.cover;
  const dropped = seed();
  const bare = q.getRow(RID);
  check("a cover taken out of the kit is taken off the row", [bare.cover_path, bare.cover_url, bare.cover_sha256], ["", null, null]);
  check("which ends the approval too", [dropped.voided, q.isApproved(bare)], [[RID], false]);
  check("and the row hashes as a Reel without a cover does", q.contentHash(bare), bareHash);
  check("its card says the first frame will be used", /Cover: {5}\(none chosen: Instagram uses the video's first frame\)/.test(q.describeRow(bare)), true);

  post.cover = "images/covers/missing.jpg";
  seed();
  const gone = q.getRow(RID);
  check("a cover file that is not there is in the way", q.blockers(gone), ["the cover file was not found when the queue was seeded"]);
  check("so the Reel cannot be approved to go out without it", q.approve(RID, "test", SEEDED).ok, false);
  post.cover = "images/not-a-jpeg.jpg";
  seed();
  check("a cover that is not a JPEG is a problem", /^the cover is not a JPEG/.test(q.getRow(RID).problem ?? ""), true);
  post.cover = "images/evergreen.jpg";
  seed();
  check("a feed-shaped cover is taken, with the note", [q.getRow(RID).problem, q.getRow(RID).note], [null, "cover: 1080x1350 is not 9:16, so Instagram shows its middle 9:16"]);
  post.cover = "images/covers/clip.jpg";
  seed();
  check("and the 9:16 one again clears the note", [q.getRow(RID).note, q.getRow(RID).cover_sha256 === sha(COVER)], [null, true]);
}

console.log("\nMeta: cover_url, for a Reel only");
{
  const sent = [];
  const meta = async (url, init) => {
    sent.push({ body: init?.body ? JSON.parse(init.body) : null, url });
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: "C9" }) };
  };
  const c = createClient({ fetch: meta, token: () => "t" });
  await c.createContainer("1784", { caption: "Clip.", coverUrl: "https://media.example.test/c.jpg", videoUrl: "https://media.example.test/r.mp4" });
  check("a Reel with a cover sends cover_url", sent[0].body, { video_url: "https://media.example.test/r.mp4", media_type: "REELS", share_to_feed: "true", cover_url: "https://media.example.test/c.jpg", caption: "Clip." });
  await c.createContainer("1784", { caption: "Clip.", videoUrl: "https://media.example.test/r.mp4" });
  check("a Reel without one sends neither cover_url nor thumb_offset", ["cover_url" in sent[1].body, "thumb_offset" in sent[1].body], [false, false]);
  const refusals = await Promise.all([
    c.createContainer("1784", { coverUrl: "https://a.test/c.jpg", story: true, videoUrl: "https://a.test/s.mp4" }).catch((x) => x),
    c.createContainer("1784", { caption: "x", coverUrl: "https://a.test/c.jpg", imageUrl: "https://a.test/a.jpg" }).catch((x) => x),
    c.createContainer("1784", { coverUrl: "https://a.test/c.jpg", imageUrl: "https://a.test/a.jpg", story: true }).catch((x) => x),
  ]);
  check("a cover on a Story video, a picture or a Story picture: refused, not ambiguous", refusals.map((x) => x instanceof InstagramApiError && !x.ambiguous), [true, true, true]);
  check("and none of those was sent", sent.length, 2);
}

console.log("\nthe runner");
const LIVE = { autoExecute: { dryRun: false, irreversibleAlwaysConfirm: true, reversible: true }, instagram: { account: ACCOUNT, enabled: true, publish: true } };
/** The host, with each file served as its own type. `types` overrides one address. */
const host = (files, types = {}) => {
  const f = async (url) => {
    f.calls.push(url);
    const bytes = f.files[url];
    if (!bytes) return { ok: false, status: 404, text: async () => "" };
    const type = types[url] ?? (url.endsWith(".mp4") ? "video/mp4" : "image/jpeg");
    return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), headers: { get: (n) => (n.toLowerCase() === "content-type" ? type : null) }, ok: true, status: 200, text: async () => "" };
  };
  f.calls = [];
  f.files = files;
  return f;
};
{
  rawDb.exec("DELETE FROM instagram_posts");
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 13:00", post: "V1" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
  check("the Reel and its cover are approved", q.approve(RID, "test", SEEDED).ok, true);
  const client = fakeClient();
  const f = host({ [CLIP_URL]: CLIP, [COVER_URL]: jpeg(1080, 1920, 99) });
  const run = (when) => sweep({ client, fetch: f, now: at(when), policy: LIVE });
  await run("2026-12-01 12:46");
  check("a cover swapped at its address holds the post", q.getRow(RID).hold_reason, "the hosted cover is not the file that was approved (sha256 differs)");
  check("no container is made, with or without it", [client.count("createContainer"), q.getRow(RID).status], [0, "pending"]);
  check("and the video was not fetched to find that out", f.calls, [COVER_URL]);

  f.files[COVER_URL] = COVER;
  const png = host({ [CLIP_URL]: CLIP, [COVER_URL]: COVER }, { [COVER_URL]: "image/png" });
  await sweep({ client, fetch: png, now: at("2026-12-01 12:47"), policy: LIVE });
  check("a cover served as another type holds it too", q.getRow(RID).hold_reason, 'the hosted cover is served as "image/png", not image/jpeg');
  delete f.files[COVER_URL];
  await run("2026-12-01 12:48");
  check("and so does one that is gone", [q.getRow(RID).hold_reason, client.count("createContainer")], ["the hosted cover answered HTTP 404", 0]);

  f.files[COVER_URL] = COVER;
  f.calls.length = 0;
  await run("2026-12-01 12:49");
  check("the approved cover: checked first, then the video", f.calls, [COVER_URL, CLIP_URL]);
  check("the container is made with the cover", client.calls.find((c) => c.name === "createContainer")?.args[1], { caption: "Clip.", coverUrl: COVER_URL, videoUrl: CLIP_URL, story: false });
  await run("2026-12-01 13:00");
  check("published once at its slot", [q.getRow(RID).status, client.count("publishContainer"), client.count("createContainer")], ["published", 1, 1]);

  // No writer puts a cover on a Story. If one were there anyway, the runner still sends none.
  rawDb.exec("DELETE FROM instagram_posts");
  const SID = "2026-12-01T14:00/V1/story";
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 14:00", post: "V1", surface: "story" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
  rawDb.prepare("UPDATE instagram_posts SET cover_url = ?, cover_sha256 = ? WHERE id = ?").run(COVER_URL, sha(COVER), SID);
  q.approve(SID, "test", SEEDED);
  const story = fakeClient();
  const sf = host({ [`${BASE_URL}images/stories/friday-story.jpg`]: kit.files["images/stories/friday-story.jpg"], [COVER_URL]: COVER });
  await sweep({ client: story, fetch: sf, now: at("2026-12-01 13:56"), policy: LIVE });
  check("a Story's container never carries a cover", ["coverUrl" in (story.calls.find((c) => c.name === "createContainer")?.args[1] ?? { coverUrl: 1 }), sf.calls.includes(COVER_URL)], [false, false]);
}

console.log("\nthe dashboard's editor");
{
  rawDb.exec("DELETE FROM instagram_posts");
  const A = "https://media.example.test/new/";
  const files = {
    [`${A}clip.mp4`]: mp4(30, { fill: 3 }),
    [`${A}clip2.mp4`]: mp4(31, { fill: 4 }),
    [`${A}cover.jpg`]: jpeg(1080, 1920, 31),
    [`${A}cover2.jpg`]: jpeg(1080, 1920, 32),
    [`${A}feed-shaped.jpg`]: jpeg(1080, 1350, 33),
    [`${A}picture.jpg`]: jpeg(1080, 1350, 34),
    [`${A}text.jpg`]: Buffer.from("not a picture"),
  };
  const asked = [];
  const get = async (url, opts) => {
    asked.push({ ...opts, url });
    return files[url] ? { body: files[url], contentType: "x", ok: true, status: 200, truncated: false, url } : { ok: false, reason: "refused" };
  };
  const now = at("2026-12-01 10:00");
  const deps = { get, now };
  const made = await e.createRow({ caption: "New.", coverUrl: `${A}cover.jpg`, imageUrl: `${A}clip.mp4`, publishLocal: "2026-12-08 18:00", surface: "feed" }, ACCOUNT, deps);
  check("a new Reel can be made with a cover", [made.ok, made.row?.cover_url, made.row?.cover_sha256 === sha(files[`${A}cover.jpg`]), made.row?.cover_path, made.row?.problem], [true, `${A}cover.jpg`, true, "", null]);
  const coverAsk = asked.find((a) => a.url === `${A}cover.jpg`);
  check("the cover is fetched with its own 8 MB cap and half a minute, not a video's", [coverAsk.maxBytes, coverAsk.timeoutMs, coverAsk.onOverflow], [8 * 1024 * 1024, 30_000, "fail"]);
  const ID = made.row.id;
  const refused = await Promise.all([
    e.createRow({ coverUrl: `${A}cover.jpg`, imageUrl: `${A}picture.jpg`, publishLocal: "2026-12-08 19:00", surface: "feed" }, ACCOUNT, deps),
    e.createRow({ coverUrl: `${A}cover.jpg`, imageUrl: `${A}clip.mp4`, publishLocal: "2026-12-08 19:00", surface: "story" }, ACCOUNT, deps),
    e.createRow({ coverUrl: `${A}text.jpg`, imageUrl: `${A}clip.mp4`, publishLocal: "2026-12-08 19:00", surface: "feed" }, ACCOUNT, deps),
    e.createRow({ coverUrl: "http://media.example.test/c.jpg", imageUrl: `${A}clip.mp4`, publishLocal: "2026-12-08 19:00", surface: "feed" }, ACCOUNT, deps),
  ]);
  check("not on a picture, not on a Story, not a non-JPEG, not over http", refused.map((r) => r.ok || r.reason), [
    "only a Reel (a video on the feed) takes a cover",
    "only a Reel (a video on the feed) takes a cover",
    "the cover is not a JPEG, the one format a Reel's cover takes",
    "the cover address must start with https://",
  ]);
  check("and none of those left a row behind", q.listRows().length, 1);

  q.approve(ID, "test", now);
  const same = await e.editRow(ID, { coverUrl: `${A}cover.jpg` }, deps);
  check("saving the same cover changes nothing and keeps the approval", [same.ok, q.isApproved(q.getRow(ID))], [true, true]);
  const swapped = await e.editRow(ID, { coverUrl: `${A}cover2.jpg` }, deps);
  check("a different cover ends the approval", [swapped.ok, swapped.row?.cover_sha256 === sha(files[`${A}cover2.jpg`]), q.isApproved(swapped.row), swapped.row?.approved], [true, true, false, 0]);
  const back = await e.editRow(ID, { coverUrl: `${A}cover.jpg` }, deps);
  check("changing it back does not revive it", [back.row?.cover_url, q.isApproved(back.row)], [`${A}cover.jpg`, false]);
  const shaped = await e.editRow(ID, { coverUrl: `${A}feed-shaped.jpg` }, deps);
  check("a cover that is not 9:16 is taken, with the note", [shaped.ok, shaped.row?.note, shaped.row?.problem], [true, "cover: 1080x1350 is not 9:16, so Instagram shows its middle 9:16", null]);
  const bad = await e.editRow(ID, { coverUrl: `${A}text.jpg` }, deps);
  check("a bad cover is refused and the row keeps the one it had", [bad.ok, q.getRow(ID).cover_url], [false, `${A}feed-shaped.jpg`]);

  q.approve(ID, "test", now);
  const titled = await e.editRow(ID, { title: "Clip" }, deps);
  check("a title alone leaves the cover and the approval", [titled.row?.cover_url, q.isApproved(titled.row)], [`${A}feed-shaped.jpg`, true]);
  const newVideo = await e.editRow(ID, { imageUrl: `${A}clip2.mp4` }, deps);
  check("another video keeps the cover (and ends the approval, as any new file does)", [newVideo.row?.cover_url, newVideo.row?.note, q.isApproved(newVideo.row)], [`${A}feed-shaped.jpg`, "cover: 1080x1350 is not 9:16, so Instagram shows its middle 9:16", false]);
  q.approve(ID, "test", now);
  const off = await e.editRow(ID, { coverUrl: "" }, deps);
  check("an empty address takes the cover off: the way out", [off.ok, off.row?.cover_url, off.row?.cover_sha256, off.row?.note], [true, null, null, null]);
  check("which ends the approval, and the row hashes as one without a cover", [q.isApproved(off.row), q.contentHash(off.row) === q.contentHash({ ...off.row, cover_sha256: "c", cover_url: "u" })], [false, false]);
  check("taking it off twice is nothing", (await e.editRow(ID, { coverUrl: "" }, deps)).ok, true);

  await e.editRow(ID, { coverUrl: `${A}cover.jpg` }, deps);
  const picture = await e.editRow(ID, { imageUrl: `${A}picture.jpg` }, deps);
  check("a Reel turned into a picture loses its cover with the video", [picture.ok, picture.row?.media_type, picture.row?.cover_url, picture.row?.cover_sha256], [true, "image", null, null]);
  const onPicture = await e.editRow(ID, { coverUrl: `${A}cover.jpg` }, deps);
  check("and a picture takes none", onPicture.ok || onPicture.reason, "only a Reel (a video on the feed) takes a cover");
  const together = await e.editRow(ID, { coverUrl: `${A}cover.jpg`, imageUrl: `${A}clip.mp4` }, deps);
  check("a video and its cover in one save", [together.ok, together.row?.media_type, together.row?.cover_url], [true, "video", `${A}cover.jpg`]);

  // A kit row whose cover has a problem: the problem stays through other edits and goes when the cover does.
  rawDb.exec("DELETE FROM instagram_posts");
  kit.file.posts.find((p) => p.id === "V1").cover = "images/not-a-jpeg.jpg";
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 13:00", post: "V1" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: SEEDED });
  const captioned = await e.editRow(RID, { caption: "Clip, reworded." }, deps);
  check("the cover's problem stands through a caption edit", /^the cover is not a JPEG/.test(captioned.row?.problem ?? ""), true);
  const fixed = await e.editRow(RID, { coverUrl: `${A}cover.jpg` }, deps);
  check("and goes when the cover is replaced", [fixed.row?.problem, fixed.row?.cover_path, fixed.row?.cover_url], [null, "", `${A}cover.jpg`]);
  kit.file.posts.find((p) => p.id === "V1").cover = "images/covers/missing.jpg";
  rawDb.exec("DELETE FROM instagram_posts");
  q.seed(kit.file, { occurrences: [{ at: "2026-12-01 13:00", post: "V1" }] }, { baseUrl: null, kitDir: kit.kitDir, now: SEEDED });
  check("a kit cover with no file and no address is in the way", q.blockers(q.getRow(RID)).filter((b) => /cover/.test(b)).length, 2);
  const cleared = await e.editRow(RID, { coverUrl: "" }, deps);
  check("and can still be taken off by hand", [cleared.ok, cleared.row?.cover_path, q.blockers(cleared.row).filter((b) => /cover/.test(b))], [true, "", []]);
}

console.log("\nthe cover's upload");
{
  const STORE = { access_key_id: "AKIDEXAMPLE", bucket: "example-media", endpoint: "https://0123abcd.store.example.test", public_base: "https://media.example.test", secret_access_key: "not-a-real-secret" };
  const puts = [];
  const put = async (url, init) => {
    puts.push({ type: init.headers["content-type"], url });
    return { ok: true, status: 200, text: async () => "" };
  };
  const now = at("2026-12-01 10:00");
  const tall = jpeg(1080, 1920, 41);
  const up = await m.uploadImage(tall, "cover", { fetch: put, now, store: STORE });
  check("a 9:16 cover is hosted under its digest as a JPEG", [up.ok, up.url, puts[0]?.type], [true, `https://media.example.test/uploads/${sha(tall)}.jpg`, "image/jpeg"]);
  check("the same picture as a feed post would have been refused", (await m.uploadImage(tall, "feed", { fetch: put, now, store: STORE })).ok, false);
  const video = await m.uploadImage(mp4(10), "cover", { fetch: put, now, store: STORE });
  check("a video is not a cover, and is never uploaded as one", [video.ok || video.reason, puts.length], ["the cover is not a JPEG, the one format a Reel's cover takes", 1]);
}

done();
