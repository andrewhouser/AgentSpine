/**
 * Changing the queue by hand (src/instagram/edit.ts): edit a waiting post, write a new one, remove one.
 *
 *   1. An edit to anything a follower would see, or when, ends the approval. Changing it back does not revive it.
 *      A title alone leaves the approval, because the title is never posted.
 *   2. Only a waiting row can be edited. Only a row that never reached Instagram can be removed.
 *   3. A hand-typed caption and a pasted image are held to the checks an imported one is.
 *   4. A new post arrives unapproved, for the policy's account, in the queue's zone.
 *   5. A seed leaves a hand-edited row alone and does not add a slot whose window has passed.
 *
 * Run: node test/instagram-edit.test.mjs. No network: the image fetch is a stand-in.
 */
import { createHash } from "node:crypto";

import { ACCOUNT, BASE_URL, checker, isolate, jpeg, makeKit } from "./instagram-fixtures.mjs";

const root = isolate("ig-edit");
const { rawDb } = await import("../src/memory/store.ts");
const q = await import("../src/instagram/queue.ts");
const e = await import("../src/instagram/edit.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(74);

const NY = "America/New_York";
const at = (local) => zonedToUtc(local, NY);
const NOW = at("2026-12-01 10:00");
const kit = makeKit(root);
const seed = (occurrences, now = NOW) => q.seed(kit.file, { occurrences }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now });

const NEW_FEED = jpeg(1080, 1350, 21);
const NEW_STORY = jpeg(1080, 1920, 22);
const hosted = {
  "https://media.example.test/new/feed.jpg": NEW_FEED,
  "https://media.example.test/new/story.jpg": NEW_STORY,
  "https://media.example.test/new/wide.jpg": jpeg(3000, 1000, 23),
  "https://media.example.test/new/page.jpg": Buffer.from("<html>not a picture</html>"),
};
const asked = [];
const get = async (url, opts) => {
  asked.push({ opts, url });
  const body = hosted[url];
  return body ? { body, contentType: "image/jpeg", ok: true, status: 200, truncated: false, url } : { ok: false, reason: "refused: not a public address" };
};
const deps = { get, now: NOW };
const sha = (b) => createHash("sha256").update(b).digest("hex");

console.log("\ninstagram: the queue changed by hand\n");

const ID = "2026-12-04T12:00/F1/feed";
seed([{ at: "2026-12-04 12:00", post: "F1" }, { at: "2026-12-04 18:00", post: "F1", surface: "story" }]);
const STORY = "2026-12-04T18:00/F1/story";

console.log("an edit ends the approval");
{
  check("the seeded row is approved to begin with", [q.approve(ID, "test", NOW).ok, q.isApproved(q.getRow(ID))], [true, true]);
  const titled = await e.editRow(ID, { title: "  Friday   post  " }, deps);
  check("a title is tidied and stored", [titled.ok, titled.row.title], [true, "Friday post"]);
  check("and leaves the approval, because it is never posted", q.isApproved(q.getRow(ID)), true);
  check("the title is not part of what is approved", q.contentHash(q.getRow(ID)), q.getRow(ID).approved_hash);

  const before = q.getRow(ID);
  const edited = await e.editRow(ID, { caption: "It's Friday. Doors at seven." }, deps);
  check("a caption edit is stored word for word", [edited.ok, edited.row.caption], [true, "It's Friday. Doors at seven."]);
  check("and the row is no longer approved", [q.isApproved(edited.row), edited.row.approved, edited.row.approved_hash, edited.row.approved_at], [false, 0, null, null]);
  const back = await e.editRow(ID, { caption: before.caption }, deps);
  check("changing it back does not revive the old approval", [q.contentHash(back.row) === before.approved_hash, q.isApproved(back.row)], [true, false]);
  check("the row is marked as changed by hand", back.row.edited_at, NOW.toISOString());
  const same = await e.editRow(ID, { caption: before.caption }, { get, now: at("2026-12-01 11:00") });
  check("an edit that changes nothing writes nothing", same.row.updated, back.row.updated);
}

console.log("\nthe time");
{
  const r0 = q.getRow(ID);
  const window = Date.parse(r0.expires_at) - Date.parse(r0.publish_at);
  const moved = await e.editRow(ID, { publishLocal: "2026-12-05T09:30" }, deps);
  check("a new time is read in the row's own zone", [moved.row.publish_local, moved.row.publish_at], ["2026-12-05 09:30", at("2026-12-05 09:30").toISOString()]);
  check("the window keeps its length and moves with it", Date.parse(moved.row.expires_at) - Date.parse(moved.row.publish_at), window);
  check("the row keeps its id, which insights and the seed match on", moved.row.id, ID);
  const bad = await e.editRow(ID, { publishLocal: "2027-03-14 02:30" }, deps);
  check("a time that does not exist is refused", [bad.ok, /not a real local time/.test(bad.reason)], [false, true]);
  const past = await e.editRow(ID, { publishLocal: "2026-11-20 09:00" }, deps);
  check("a time whose window has passed is refused", [past.ok, /already passed/.test(past.reason), q.getRow(ID).publish_local], [false, true, "2026-12-05 09:30"]);
}

console.log("\nthe image");
{
  asked.length = 0;
  const swapped = await e.editRow(ID, { imageUrl: "https://media.example.test/new/feed.jpg" }, deps);
  check("a new image is fetched once and its digest recorded", [swapped.ok, swapped.row.image_url, swapped.row.image_sha256, asked.length], [true, "https://media.example.test/new/feed.jpg", sha(NEW_FEED), 1]);
  // A feed address may be a Reel's video, so the fetch may read what one can be; an image is held to 8 MB after it.
  check("the fetch is capped at a Reel's 300 MB and fails past it", [asked[0].opts.maxBytes, asked[0].opts.onOverflow], [300 * 1024 * 1024, "fail"]);
  check("the kit file is no longer named", [swapped.row.image_path, /no kit file/.test(q.describeRow(swapped.row))], ["", true]);
  check("the row can still be approved", [q.blockers(swapped.row), q.approve(ID, "test", NOW).ok], [[], true]);
  const http = await e.editRow(ID, { imageUrl: "http://media.example.test/new/feed.jpg" }, deps);
  check("an http address is refused before any fetch", [http.ok, /https/.test(http.reason), asked.length], [false, true, 1]);
  const lan = await e.editRow(ID, { imageUrl: "https://192.168.1.50/a.jpg" }, deps);
  check("an address the guarded fetch refuses changes nothing", [lan.ok, /could not be fetched/.test(lan.reason), q.getRow(ID).image_sha256, q.isApproved(q.getRow(ID))], [false, true, sha(NEW_FEED), true]);
  const wide = await e.editRow(ID, { imageUrl: "https://media.example.test/new/wide.jpg" }, deps);
  check("a picture of the wrong shape is stored with its problem", [wide.ok, /outside the feed's/.test(wide.row.problem)], [true, true]);
  check("and cannot be approved", [q.blockers(wide.row).length > 0, q.approve(ID, "test", NOW).ok], [true, false]);
  const notJpeg = await e.editRow(ID, { imageUrl: "https://media.example.test/new/page.jpg" }, deps);
  check("something that is not a JPEG is stored with its problem too", /not a JPEG/.test(notJpeg.row.problem), true);
  const fixed = await e.editRow(ID, { imageUrl: "https://media.example.test/new/feed.jpg" }, deps);
  check("replacing the picture clears the picture's problem", fixed.row.problem, null);
}

console.log("\nthe caption is held to the import's checks");
{
  const long = await e.editRow(ID, { caption: "x".repeat(2201) }, deps);
  check("an over-long caption is stored with its problem", [long.ok, /2201 characters/.test(long.row.problem), q.approve(ID, "test", NOW).ok], [true, true, false]);
  const ok = await e.editRow(ID, { caption: "Short again.\r\nSecond line." }, deps);
  check("shortening it clears the problem, and line endings are plain", [ok.row.problem, ok.row.caption], [null, "Short again.\nSecond line."]);
  const story = await e.editRow(STORY, { caption: "A caption" }, deps);
  check("a Story takes no caption", [story.ok, /Story takes no caption/.test(story.reason)], [false, true]);
  const live = await e.editRow(STORY, { requireLive: true }, deps);
  check("the live gate can be set", [live.ok, live.row.require_live], [true, 1]);
}

console.log("\nonly a waiting row changes");
{
  q.approve(ID, "test", NOW);
  rawDb.prepare("UPDATE instagram_posts SET status = 'container' WHERE id = ?").run(ID);
  const r = await e.editRow(ID, { caption: "Too late." }, deps);
  check("a row with a container is refused", [r.ok, /only a post that is still waiting/.test(r.reason), q.getRow(ID).caption], [false, true, "Short again.\nSecond line."]);
  check("and it cannot be removed", [e.removeRow(ID).ok, Boolean(q.getRow(ID))], [false, true]);
  rawDb.prepare("UPDATE instagram_posts SET status = 'published' WHERE id = ?").run(ID);
  check("a published row cannot be removed either", [e.removeRow(ID).ok, /published/.test(e.removeRow(ID).reason)], [false, true]);
  check("a row that does not exist says so", [(await e.editRow("nope", { title: "x" }, deps)).reason, e.removeRow("nope").reason], ['no queue row "nope"', 'no queue row "nope"']);
}

console.log("\na new post");
{
  const made = await e.createRow({ caption: "New this week.", imageUrl: "https://media.example.test/new/feed.jpg", publishLocal: "2026-12-08T18:00", surface: "feed", title: "Midweek" }, `@${ACCOUNT}`, deps);
  check("it is stored for the policy's account, in the queue's zone", [made.ok, made.row.account, made.row.tz, made.row.publish_at], [true, ACCOUNT, NY, at("2026-12-08 18:00").toISOString()]);
  check("it arrives unapproved and waiting", [made.row.status, made.row.approved, q.isApproved(made.row)], ["pending", 0, false]);
  check("its id reads as slot, hand-made post, surface", /^2026-12-08T18:00\/M\d{12}\/feed$/.test(made.row.id), true);
  check("it has the default window", Date.parse(made.row.expires_at) - Date.parse(made.row.publish_at), 12 * 60 * 60_000);
  check("it carries the image's digest and no kit file", [made.row.image_sha256, made.row.image_path], [sha(NEW_FEED), ""]);
  check("its title heads the card", q.rowForClient(made.row).title, "Midweek");
  check("and it can be approved once read", q.approveIfUnchanged(made.row.id, q.contentHash(made.row), "dashboard", NOW).ok, true);
  const story = await e.createRow({ imageUrl: "https://media.example.test/new/story.jpg", publishLocal: "2026-12-08 19:00", surface: "story" }, ACCOUNT, deps);
  check("a Story is made with no caption", [story.ok, story.row.surface, story.row.caption], [true, "story", ""]);
  const refusals = [
    await e.createRow({ imageUrl: "https://media.example.test/new/feed.jpg", publishLocal: "2026-12-08 18:00", surface: "feed" }, "", deps),
    await e.createRow({ imageUrl: "https://media.example.test/new/feed.jpg", surface: "feed" }, ACCOUNT, deps),
    await e.createRow({ publishLocal: "2026-12-08 18:00", surface: "feed" }, ACCOUNT, deps),
    await e.createRow({ imageUrl: "https://media.example.test/new/feed.jpg", publishLocal: "2026-11-01 18:00", surface: "feed" }, ACCOUNT, deps),
    await e.createRow({ caption: "x", imageUrl: "https://media.example.test/new/story.jpg", publishLocal: "2026-12-08 20:00", surface: "story" }, ACCOUNT, deps),
  ];
  check("no account, no time, no image, a past time, a Story caption: all refused", refusals.map((r) => r.ok), [false, false, false, false, false]);
  check("a refused post leaves no row", rawDb.prepare("SELECT COUNT(*) AS n FROM instagram_posts WHERE kind = 'manual'").get().n, 2);
  check("a hand-made row can be removed while it waits", [e.removeRow(story.row.id).ok, q.getRow(story.row.id)], [true, undefined]);
}

console.log("\nthe card's title");
{
  const t = (image_path, title = null) => q.rowTitle({ image_path, post_id: "S16", title });
  check("read off the file name, without the id or the story suffix", [t("images/show/stories/S16-one-hour-out-story.jpg"), t("images/show/S01-new-here.jpg")], ["One hour out", "New here"]);
  check("a set title wins, and no file falls back to the post id", [t("images/a.jpg", "Mine"), t("")], ["Mine", "S16"]);
}

console.log("\na seed after hand edits");
{
  await e.editRow(STORY, { title: "Friday story" }, deps);
  const again = seed([{ at: "2026-12-04 18:00", post: "F1", surface: "story" }, { at: "2026-11-20 12:00", post: "F1" }, { at: "2026-12-11 12:00", post: "F1" }]);
  check("a hand-edited row is left alone and reported", [again.edited, q.getRow(STORY).require_live, q.getRow(STORY).title], [[STORY], 1, "Friday story"]);
  check("a slot whose window has passed is not added, and reported", [again.past, q.getRow("2026-11-20T12:00/F1/feed")], [["2026-11-20T12:00/F1/feed"], undefined]);
  check("a slot still ahead is added as before", again.inserted, ["2026-12-11T12:00/F1/feed"]);
}

console.log("\nclearing out what is over");
{
  const later = at("2026-12-09 10:00");
  rawDb.prepare("UPDATE instagram_posts SET status = 'skipped' WHERE id = ?").run(STORY);
  const before = rawDb.prepare("SELECT id, status FROM instagram_posts ORDER BY id").all();
  const gone = e.removeBefore("2026-12-09", later);
  check("closed rows dated before the day go", gone.includes(STORY), true);
  check("the published row from before the day stays: it is the record of a public post", Boolean(q.getRow(ID)), true);
  check("a row dated that day or later stays", Boolean(q.getRow("2026-12-11T12:00/F1/feed")), true);
  const open = await e.createRow({ imageUrl: "https://media.example.test/new/feed.jpg", publishLocal: "2026-12-08 23:30", surface: "feed" }, ACCOUNT, { get, now: later });
  check("an earlier row that could still go out stays too", [open.ok, e.removeBefore("2026-12-09", later).includes(open.row.id), Boolean(q.getRow(open.row.id))], [true, false, true]);
  check("nothing else was touched", before.filter((r) => r.status === "published").length, 1);
}

done();
