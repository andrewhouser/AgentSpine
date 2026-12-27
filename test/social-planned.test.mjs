/**
 * The calendar on the Social Media screen (src/social/planned.ts, web/src/lib/socialCalendar.ts; docs/SOCIAL.md).
 *
 * What this pins:
 *   1. Every post in the range is there, from all three queues, however many there are: a calendar cut to a number of
 *      rows shows an empty day that is not empty.
 *   2. A post is on the day its own zone gives it, across a zone, a month's edge and a clock change.
 *   3. How it stands is what the runner would do with it, and the same as the Google calendar says.
 *   4. The queue screens keep every waiting post when there are more finished ones than they show.
 *   5. The month grid is whole weeks, and is not moved by the zone of the machine drawing it.
 *
 * A throwaway database. Run with `node test/social-planned.test.mjs`.
 */
import fs from "node:fs";
import path from "node:path";
import { ACCOUNT, checker, isolate } from "./instagram-fixtures.mjs";

isolate("social-planned");
// West of UTC, where a day read as midnight UTC and drawn in local time is the day before.
process.env.TZ = "America/Los_Angeles";

const { rawDb } = await import("../src/memory/store.ts");
const ig = await import("../src/instagram/queue.ts");
const social = await import("../src/social/queue.ts");
const { plannedPosts } = await import("../src/social/planned.ts");
const cal = await import("../web/src/lib/socialCalendar.ts");
const { check, done } = checker(78);

const NOW = "2026-12-20T12:00:00.000Z";
const insert = (table, row) => {
  const keys = Object.keys(row);
  rawDb.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...Object.values(row));
};
const required = (table) => rawDb.prepare(`PRAGMA table_info(${table})`).all().filter((c) => c.notnull && c.dflt_value == null && !c.pk);
const filler = (table) => Object.fromEntries(required(table).map((c) => [c.name, c.type === "INTEGER" ? 0 : ""]));
const base = (publish_at, over) => ({ account: ACCOUNT, created: NOW, expires_at: "2027-12-31T00:00:00.000Z", publish_at, tz: "America/New_York", updated: NOW, ...over });
const addIg = (id, publish_at, over = {}) => insert("instagram_posts", { ...filler("instagram_posts"), ...base(publish_at), caption: "Every Friday.", id, image_path: "images/S1-one-hour-out.jpg", post_id: "S1", surface: "feed", ...over });
const addSocial = (platform, id, publish_at, over = {}) => insert("social_posts", { ...filler("social_posts"), ...base(publish_at), id, platform, post_id: "S1", text: "Doors at eight.", ...over });

const policy = { bluesky: { account: ACCOUNT, enabled: true }, instagram: { account: ACCOUNT, enabled: true, publish: true } };
const range = (from, to, p = policy) => plannedPosts(p, from, to);
const brief = (r) => r.posts.map((p) => `${p.day} ${p.time} ${p.label} ${p.state}`);

console.log("\nWHICH DAY\n");
addIg("ig/late", "2027-01-05T04:30:00.000Z"); // 11:30 PM on the 4th in New York, already the 5th in UTC
addSocial("bluesky", "bs/noon", "2027-01-04T17:00:00.000Z");
addSocial("threads", "th/noon", "2027-01-04T17:00:00.000Z");
check("all three queues, soonest first, on the day their own zone gives", brief(range("2027-01-04", "2027-01-04")), [
  "2027-01-04 12:00 PM Bluesky needs-approval",
  "2027-01-04 12:00 PM Threads off",
  "2027-01-04 11:30 PM Instagram needs-approval",
]);
check("and not on the next one", range("2027-01-05", "2027-01-05").posts, []);
addSocial("bluesky", "bs/tokyo", "2027-02-09T16:00:00.000Z", { tz: "Asia/Tokyo" });
check("a zone ahead of UTC", brief(range("2027-02-10", "2027-02-10")), ["2027-02-10 1:00 AM Bluesky needs-approval"]);
addIg("ig/before", "2027-03-13T14:00:00.000Z");
addIg("ig/after", "2027-03-14T13:00:00.000Z");
check("nine in the morning is nine either side of a clock change", range("2027-03-13", "2027-03-14").posts.map((p) => p.time), ["9:00 AM", "9:00 AM"]);
check("the full label is the queue card's", range("2027-01-04", "2027-01-04").posts[0].dueLabel, ig.rowForClient(ig.getRow("ig/late")).dueLabel.replace("11:30", "12:00"));

console.log("\nHOW IT STANDS\n");
const approve = (q, id) => q.approve(id, "test", new Date(NOW));
const ready = { image_sha256: "a".repeat(64), image_url: "https://img.example.test/a.jpg" };
addIg("ig/go", "2027-04-01T13:00:00.000Z", { ...ready, surface: "story" });
addIg("ig/reel", "2027-04-01T13:01:00.000Z", { media_type: "video", require_live: 1 });
addSocial("bluesky", "bs/dry", "2027-04-01T14:00:00.000Z", { ...ready, kind: "replay", require_live: 1 });
addSocial("bluesky", "bs/failed", "2027-04-01T15:00:00.000Z", { status: "failed" });
addSocial("bluesky", "bs/skipped", "2027-04-01T16:00:00.000Z", { status: "skipped" });
addSocial("bluesky", "bs/posted", "2027-04-01T17:00:00.000Z", { permalink: "https://bsky.app/x", status: "published" });
check("the approvals took", [approve(ig, "ig/go").ok, approve(social, "bs/dry").ok], [true, true]);
const april = range("2027-04-01", "2027-04-01").posts;
check("each as the runner would treat it", april.map((p) => `${p.label}: ${p.word}`), ["Instagram Story: Scheduled", "Instagram Reel: Needs approval", "Bluesky: Dry run", "Bluesky: Failed", "Bluesky: Skipped", "Bluesky: Posted"]);
check("what else it waits for is said", april.map((p) => p.onlyIf), [null, "Waits for the stream", "Waits for the replay to start", null, null, null]);
check("a posted one has its link", april[5].permalink, "https://bsky.app/x");
check("the global dry run counts", range("2027-04-01", "2027-04-01", { ...policy, autoExecute: { dryRun: true } }).posts[0].state, "dry-run");
check("a changed post has lost its approval", (rawDb.prepare("UPDATE instagram_posts SET caption = 'New words' WHERE id = 'ig/go'").run(), range("2027-04-01", "2027-04-01").posts[0].state), "needs-approval");

console.log("\nNOTHING LEFT OUT\n");
for (let i = 0; i < 250; i++) addSocial("bluesky", `bs/many/${i}`, new Date(Date.parse("2027-05-01T12:00:00.000Z") + i * 3_600_000).toISOString(), { status: i < 150 ? "published" : "pending" });
check("250 posts in a month are 250", range("2027-05-01", "2027-05-31").posts.length, 250);
const screen = social.rowsForScreen("bluesky", 100).filter((r) => r.id.startsWith("bs/many/"));
check("the queue screen has every waiting one", screen.filter((r) => r.status === "pending").length, 100);
check("and no more finished ones than asked", social.rowsForScreen("bluesky", 100).filter((r) => ["published", "skipped"].includes(r.status)).length, 100);
check("in the order they go", screen.every((r, i) => i === 0 || screen[i - 1].publish_at <= r.publish_at), true);
check("another platform's rows are not among them", social.rowsForScreen("threads", 100).map((r) => r.id), ["th/noon"]);
check("Instagram's screen does the same", [ig.rowsForScreen(0).every((r) => r.status === "pending"), ig.rowsForScreen(0).length], [true, 5]);
addIg("ig/nowhere", "2027-06-02T12:00:00.000Z", { tz: "Mars/Olympus" });
check("a post in no zone is counted, not dropped in silence", [range("2027-06-01", "2027-06-30").posts.length, range("2027-06-01", "2027-06-30").unplaced], [0, 1]);

console.log("\nA RANGE THAT IS NOT ONE\n");
const refused = (from, to) => {
  try {
    range(from, to);
    return "";
  } catch (e) {
    return e.message;
  }
};
check("no days", refused("", ""), "from and to must be days, as YYYY-MM-DD");
check("a day that does not exist", refused("2027-02-31", "2027-03-05"), "from and to must be days, as YYYY-MM-DD");
check("backwards", refused("2027-03-05", "2027-03-01"), "to is before from");
check("a year", refused("2027-01-01", "2027-12-31"), "a calendar shows at most 62 days");

console.log("\nTHE GRID\n");
const jan = cal.monthDays("2027-01");
check("January 2027 is six whole weeks from Sunday the 27th", [jan.length, jan[0], jan.at(-1)], [42, "2026-12-27", "2027-02-06"]);
check("February 2026 is exactly four", [cal.monthDays("2026-02").length, cal.monthDays("2026-02")[0]], [28, "2026-02-01"]);
check("every day once, through a clock change", [new Set(cal.monthDays("2027-03")).size, cal.monthDays("2027-03").length], [35, 35]);
check("December rolls into January and back", [cal.shiftMonth("2026-12", 1), cal.shiftMonth("2027-01", -1)], ["2027-01", "2026-12"]);
check("labels name the day itself, west of UTC too", [cal.monthLabel("2027-01"), cal.dayLabel("2027-01-04")], ["January 2027", "Monday, January 4"]);
check("today is this machine's day", cal.todayText(new Date("2027-01-05T04:00:00.000Z")), "2027-01-04");
check("times are cut short for a square", ["9:00 AM", "12:30 PM", "11:05 PM"].map(cal.shortTime), ["9a", "12:30p", "11:05p"]);
const some = [{ day: "2026-12-31", state: "posted" }, { day: "2027-01-09", state: "needs-approval" }, { day: "2027-01-09", state: "scheduled" }];
check("the summary counts the month and not the days around it", cal.monthSummary(some, "2027-01"), "2 posts: 1 to approve, 1 scheduled");
check("an empty month says so", cal.monthSummary([], "2027-01"), "No posts this month");
check("the day listed: the one picked, today, else the first with a post", [cal.shownDay("2027-01-20", "2027-01", "2027-01-02", some), cal.shownDay(null, "2027-01", "2027-01-02", some), cal.shownDay(null, "2027-01", "2026-12-27", some), cal.shownDay(null, "2027-02", "2026-12-27", some)], ["2027-01-20", "2027-01-02", "2027-01-09", null]);

console.log("\nTHE APPS ASK FOR IT PROPERLY\n");
// The app's request() puts its first argument in the URL's path, which escapes a "?": the first build of this calendar
// asked for "/api/social/calendar%3Ffrom=…" and got a 404 for every month, with both apps compiling and every test green.
const client = fs.readFileSync(path.join(import.meta.dirname, "../ios/AgentSpine/Core/APIClient.swift"), "utf8");
check("no request in the apps has its query written into the path", client.match(/\brequest\("[^"]*\?[^"]*"/g) ?? [], []);

done();
