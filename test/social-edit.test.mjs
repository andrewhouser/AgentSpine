/**
 * A waiting Bluesky or Threads post can be given another file (2026-12-25, docs/SOCIAL.md "Swapping the file").
 *
 *   1. A picture becomes a video, unapproved, and nothing said about the old file is left on the row.
 *   2. Each platform's own limits hold, on the edit and on the upload, and a refused file changes nothing.
 *   3. A slow fetch cannot overwrite a post that changed meanwhile, and a post that is on its way out is not touched.
 *   4. What was swapped in is what goes out, and a later seed leaves it alone.
 *
 * Run: node test/social-edit.test.mjs. No network: the file host, the bucket and Threads are stand-ins.
 */
import path from "node:path";

import { BASE_URL, checker, isolate, jpeg, makeKit, mp4 } from "./instagram-fixtures.mjs";

const root = isolate("social-edit");
process.env.BLUESKY_TOKEN_PATH = path.join(root, "config", "bluesky-session.json");
process.env.THREADS_TOKEN_PATH = path.join(root, "config", "threads-token.json");
const { rawDb } = await import("../src/memory/store.ts");
const q = await import("../src/social/queue.ts");
const { editPost, maxFileBytes } = await import("../src/social/edit.ts");
const { uploadImage } = await import("../src/instagram/media.ts");
const { intentOf } = await import("../src/social/runner.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(84);

const NOW = zonedToUtc("2026-11-30 09:00", "America/New_York");
const DUE = zonedToUtc("2026-12-01 12:00", "America/New_York");
const kit = makeKit(root);
const seed = (p) => q.seed(p, "exampleshow", kit.file, { occurrences: [{ at: "2026-12-01 12:00", post: "E1" }] }, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW });
seed("bluesky");
seed("threads");
const B = "2026-12-01T12:00/E1/bluesky";
const T = "2026-12-01T12:00/E1/threads";
const row = (id) => q.getRow(id);
const URL_ = "https://media.example.test/uploads/clip.mp4";
const clip = mp4(30, { fill: 9 });
let asked = [];
const serving = (body, during = () => undefined) => async (url, opts) => {
  asked.push({ maxBytes: opts.maxBytes, url });
  during();
  return { body, contentType: "", ok: true, status: 200, truncated: false, url };
};
const edit = (id, more, get) => editPost(id, { altText: "A clip.", hash: q.contentHash(row(id)), text: "New words.", ...more }, { get, now: NOW });

console.log("\nBluesky and Threads: another file for a waiting post\n");

console.log("1. A PICTURE BECOMES A VIDEO");
for (const id of [B, T]) {
  q.approve(id, "test", NOW);
  q.patch(id, { attempts: 2, hold_notified: "x", hold_reason: "the hosted image answered HTTP 404", last_error: "refused", media_job: "{}" }, NOW);
  rawDb.prepare("UPDATE social_posts SET note = 'kept · the picture is posted, not the video: too long', problem = 'the image is not a JPEG' WHERE id = ?").run(id);
  const r = await edit(id, { imageUrl: ` ${URL_} ` }, serving(clip));
  check(`${row(id).platform}: it is saved as a video at the new address`, [r.ok, r.row?.media_type, r.row?.image_url, r.row?.image_path, r.row?.text], [true, "video", URL_, "", "New words."]);
  check("the approval is gone, and it can be approved again", [r.row.approved, q.blockers(r.row)], [0, []]);
  check("nothing about the old file is left", [r.row.attempts, r.row.hold_reason, r.row.hold_notified, r.row.last_error, r.row.media_job, r.row.note], [0, null, null, null, null, "kept"]);
}
check("a fetch may read no more than the platform takes", asked.map((a) => a.maxBytes), [maxFileBytes("bluesky"), maxFileBytes("threads")]);
asked = [];
await edit(B, { imageUrl: URL_ }, serving(clip));
await edit(B, {}, serving(clip));
check("the same address, or none, fetches nothing and keeps the file", [asked.length, row(B).media_type], [0, "video"]);

console.log("\n2. EACH PLATFORM'S LIMITS");
const before = JSON.stringify([row(B), row(T)]);
const other = { imageUrl: "https://media.example.test/uploads/other" };
const why = async (id, get, more = other) => (await edit(id, more, get)).reason ?? "saved";
check("Bluesky refuses a MOV", /MP4 only/.test(await why(B, serving(mp4(20, { brand: "qt  " })))), true);
check("Threads refuses six minutes", /over the 5 minutes/.test(await why(T, serving(mp4(360)))), true);
check("Threads refuses a header at the end", /at the end of the file/.test(await why(T, serving(mp4(20, { moovLast: true })))), true);
check("a file that is neither is refused", /not a JPEG/.test(await why(B, serving(Buffer.from("<html>")))), true);
check("http, no address and a failed fetch are refused", [
  /https/.test(await why(B, serving(clip), { imageUrl: "http://media.example.test/a.mp4" })),
  /needs a picture or a video/.test(await why(B, serving(clip), { imageUrl: "  " })),
  /could not be fetched/.test(await why(B, async () => ({ ok: false, reason: "timed out" }))),
], [true, true, true]);
check("and none of those changed either post", JSON.stringify([row(B), row(T)]) === before, true);

const store = { access_key_id: "k", bucket: "b", endpoint: "https://store.example.test", public_base: "https://media.example.test", secret_access_key: "s" };
const puts = [];
const deps = { fetch: async (url) => (puts.push(url), { ok: true, status: 200 }), now: NOW, store };
check("the upload holds a file to the platform it is for", [(await uploadImage(mp4(20, { brand: "qt  " }), "bluesky", deps)).ok, (await uploadImage(mp4(360), "threads", deps)).ok, puts.length], [false, false, 0]);
const up = await uploadImage(mp4(360), "bluesky", deps);
check("and hosts one that fits, though Instagram's rules would differ", [up.ok, /\/uploads\/[0-9a-f]{64}\.mp4$/.test(up.url ?? "")], [true, true]);
check("a tall picture Instagram's feed refuses is fine here", [(await uploadImage(jpeg(1080, 1920), "feed", deps)).ok, (await uploadImage(jpeg(1080, 1920), "threads", deps)).ok], [false, true]);

console.log("\n3. A SLOW FETCH");
const raced = await edit(B, { imageUrl: "https://media.example.test/uploads/late.mp4" }, serving(mp4(40), () => q.editText(B, { altText: "A clip.", hash: q.contentHash(row(B)), text: "Newer words." }, NOW)));
check("a post changed while the file was fetched keeps the newer change", [raced.ok, row(B).text, row(B).image_url], [false, "Newer words.", URL_]);
asked = [];
check("a stale page is refused before anything is fetched", [(await edit(B, { ...other, hash: "nope" }, serving(clip))).ok, asked.length], [false, 0]);

console.log("\n4. WHAT GOES OUT");
check("a swapped-in video is started ahead of its slot", (q.approve(T, "test", NOW), intentOf(row(T), new Date(DUE.getTime() - 5 * 60_000))), "start");
check("a later seed leaves it alone", [seed("threads").edited, row(T).image_url], [[T], URL_]);
q.transition(T, "pending", "container", { remote_key: "c1" }, NOW);
check("a post already being prepared cannot be given another", [(await edit(T, other, serving(clip))).ok, row(T).image_url], [false, URL_]);
const back = await edit(B, { imageUrl: "https://media.example.test/uploads/p.jpg" }, serving(jpeg(1080, 1350)));
check("and a video can go back to a picture", [back.ok, back.row?.media_type], [true, "image"]);

rawDb.close?.();
done();
