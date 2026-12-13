/**
 * The Bluesky and Threads queue (src/social/queue.ts): seeding from the Instagram kit, approval
 * bound to the exact content, and history left alone. A throwaway database; no network.
 *
 * Run with `node test/social-queue.test.mjs`.
 */
import path from "node:path";
import { BASE_URL, checker, isolate, makeKit } from "./instagram-fixtures.mjs";

const root = isolate("social-queue");
process.env.BLUESKY_TOKEN_PATH = path.join(root, "config", "bluesky-session.json");
process.env.THREADS_TOKEN_PATH = path.join(root, "config", "threads-token.json");
const { rawDb } = await import("../src/memory/store.ts");
const q = await import("../src/social/queue.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(72);

const kit = makeKit(root);
const NOW = zonedToUtc("2026-11-30 09:00", "America/New_York");
const plan = {
  occurrences: [
    { at: "2026-12-01 12:00", post: "E1" },
    { at: "2026-12-04 19:00", post: "F1", surface: "story" },
    { at: "2026-12-04 19:00", post: "L1", require_live: true, surface: "story", window_minutes: 120 },
    { at: "2026-12-04 19:00", post: "L1", require_live: true },
    { at: "2026-12-02 12:00", post: "LONG" },
    { at: "2026-12-02 13:00", post: "N1" },
    { at: "2026-11-01 12:00", post: "E1" },
    { at: "2026-12-03 12:00", post: "NOPE" },
  ],
};
const seed = (platform, o = {}) => q.seed(platform, "@ExampleShow", kit.file, o.plan ?? plan, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: o.now ?? NOW });

console.log("\nSEEDING");
const r = seed("bluesky");
check("feed posts and live-now Stories come in; other Stories do not", r.inserted, [
  "2026-12-01T12:00/E1/bluesky",
  "2026-12-04T19:00/L1/bluesky",
  "2026-12-02T12:00/LONG/bluesky",
  "2026-12-02T13:00/N1/bluesky",
]);
check("a slot whose window already passed is not added", r.past, ["2026-11-01T12:00/E1/bluesky"]);
check("a post missing from the kit is a problem", r.problems, ['2026-12-03T12:00/NOPE/bluesky: the plan names post "NOPE", which is not in the posts file']);
const e1 = q.getRow("2026-12-01T12:00/E1/bluesky");
check("the account is stored without @ and lowercased", e1.account, "exampleshow");
check("the text follows the rule: no 'Link in bio', tags kept", e1.text, "Every Friday at 7 PM Eastern.\n\n#breaks #house");
check("every row arrives unapproved, whatever the kit says", e1.approved, 0);
check("the image URL is under the base URL", e1.image_url, `${BASE_URL}images/evergreen.jpg`);
const live = q.getRow("2026-12-04T19:00/L1/bluesky");
check("the live-now Story and feed slot became one row that waits for live", [live.require_live, live.image_path], [1, "images/live.jpg"]);
check("an over-long caption is a problem on the row", /over Bluesky's 300/.test(q.getRow("2026-12-02T12:00/LONG/bluesky").problem ?? ""), true);
check("a file that is not a JPEG is a problem on the row", /not a JPEG/.test(q.getRow("2026-12-02T13:00/N1/bluesky").problem ?? ""), true);
check("Threads gets its own rows, under its own ids", seed("threads").inserted.length, 4);
check("Threads takes 500 characters, so the long caption is still too long", /over Threads' 500/.test(q.getRow("2026-12-02T12:00/LONG/threads").problem ?? ""), true);
check("Threads text carries no hashtags", q.getRow("2026-12-01T12:00/E1/threads").text, "Every Friday at 7 PM Eastern.");

console.log("\nAPPROVAL IS OF THE EXACT CONTENT");
check("a blocked row cannot be approved", q.approve("2026-12-02T13:00/N1/bluesky", "test", NOW).ok, false);
check("a clean row can", q.approve(e1.id, "test", NOW).ok, true);
check("and is approved", q.isApproved(q.getRow(e1.id)), true);
check("seeding the same kit again leaves it approved", [seed("bluesky").unchanged.includes(e1.id), q.isApproved(q.getRow(e1.id))], [true, true]);
kit.file.posts[0].caption = "Every Friday at 8 PM Eastern.\n\n#breaks #house";
const changed = seed("bluesky");
check("a changed caption voids the approval", [changed.voided, q.isApproved(q.getRow(e1.id))], [[e1.id], false]);
kit.file.posts[0].caption = "Every Friday at 7 PM Eastern.\n\nLink in bio. #breaks #house";
seed("bluesky");
q.approve(e1.id, "test", NOW);
kit.file.posts[0].bluesky = "Fridays, 7 PM Eastern. NightOwl.test";
check("a kit post's own bluesky text replaces the rule, and voids the approval", [seed("bluesky").voided, q.getRow(e1.id).text], [[e1.id], "Fridays, 7 PM Eastern. NightOwl.test"]);
check("but does not touch the Threads row", q.getRow("2026-12-01T12:00/E1/threads").text, "Every Friday at 7 PM Eastern.");
delete kit.file.posts[0].bluesky;

console.log("\nHISTORY IS NOT EDITED");
seed("bluesky");
q.approve(e1.id, "test", NOW);
q.transition(e1.id, "pending", "publishing", { remote_key: "3abcdefghijkl" }, NOW);
kit.file.posts[0].caption = "Changed after it went out.";
check("a row that left pending is locked against the seed", seed("bluesky").locked, [e1.id]);
check("and keeps its text", q.getRow(e1.id).text, "Every Friday at 7 PM Eastern.\n\n#breaks #house");
check("revoke is refused once a publish was attempted", q.revoke(e1.id, NOW).ok, false);
check("transition only moves a row from the status it is in", q.transition(e1.id, "pending", "published", {}, NOW), false);
check("an import cannot move a row to another account", q.seed("bluesky", "other", kit.file, plan, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW }).problems.some((p) => p.includes("another account")), true);

console.log("\nEDITING ON THE DASHBOARD");
const LID = "2026-12-02T12:00/LONG/bluesky";
const hashOf = (id) => q.contentHash(q.getRow(id));
const long = q.getRow(LID);
check("a stale page cannot edit", q.editText(LID, { altText: "Poster.", hash: "nope", text: "Short." }, NOW).ok, false);
check("an edit over the limit is refused, and says why", q.editText(LID, { altText: "Poster.", hash: hashOf(LID), text: "x".repeat(301) }, NOW), { ok: false, reason: "the text is 301 graphemes, over Bluesky's 300" });
check("an empty alt text is refused", q.editText(LID, { altText: "  ", hash: hashOf(LID), text: "Short." }, NOW).ok, false);
const ed = q.editText(LID, { altText: "  The   poster. ", hash: hashOf(LID), text: "Fridays at 7 PM Eastern.\r\n\nNightOwl.test " }, NOW);
check("a good edit is saved, tidied", [ed.ok, ed.row?.text, ed.row?.alt_text], [true, "Fridays at 7 PM Eastern.\n\nNightOwl.test", "The poster."]);
check("and clears the text problem the seed found", [long.problem != null, q.blockers(q.getRow(LID))], [true, []]);
check("so it can be approved now", q.approve(LID, "test", NOW).ok, true);
const again = q.editText(LID, { altText: "The poster.", hash: hashOf(LID), text: "Fridays, 7 PM Eastern." }, NOW);
check("editing an approved post takes the approval back", [again.ok, q.getRow(LID).approved, q.isApproved(q.getRow(LID))], [true, 0, false]);
kit.file.posts.find((p) => p.id === "LONG").caption = "A different kit caption.";
const reseed = seed("bluesky");
check("a seed leaves an edited row alone, and says so", [reseed.edited, q.getRow(LID).text], [[LID], "Fridays, 7 PM Eastern."]);
check("the dashboard row says it was edited", q.rowForClient(q.getRow(LID)).edited, true);
check("a picture problem survives an edit", (() => {
  const NID = "2026-12-02T13:00/N1/bluesky";
  q.editText(NID, { altText: "Poster.", hash: hashOf(NID), text: "Hello." }, NOW);
  return /not a JPEG/.test(q.getRow(NID).problem ?? "");
})(), true);
check("a row that left pending cannot be edited", q.editText(e1.id, { altText: "x", hash: hashOf(e1.id), text: "x" }, NOW).ok, false);

console.log("\nDESCRIBING A ROW");
const card = q.describeRow(q.getRow("2026-12-04T19:00/L1/bluesky"));
check("the card says it waits for live, not a replay", card.includes("held until the stream status is live (not a replay)"), true);
check("the card shows the text verbatim and the alt text", card.includes("    Live now.") && card.includes("Alt text:  Night Owl Radio poster. Live now."), true);

rawDb.close?.();
done();
