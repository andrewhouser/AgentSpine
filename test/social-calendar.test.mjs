/**
 * Queued posts on a Google calendar (src/social/calendar.ts; SPEC section 5, amendment of 2026-12-22).
 *
 * What this pins, because there is no calendar delete to tidy up after a mistake:
 *   1. It is off unless policy.json says so in three places, and off means no call at all.
 *   2. One event per queue row, under an id made from the row, so a create sent twice is one event.
 *   3. An event follows its row (approved, dry run, posted, skipped, removed) and is never removed itself.
 *   4. A pass with nothing changed calls nobody; a failure waits before it tries again; a burst is capped.
 *   5. An event deleted by hand stays deleted.
 *
 * A throwaway database and fake Google calls; the last section stubs fetch under the real write module.
 *
 * Run with `node test/social-calendar.test.mjs`.
 */
import fs from "node:fs";
import path from "node:path";
import { ACCOUNT, BASE_URL, checker, isolate, makeKit } from "./instagram-fixtures.mjs";

const root = isolate("social-calendar");
process.env.BLUESKY_TOKEN_PATH = path.join(root, "config", "bluesky-session.json");
process.env.THREADS_TOKEN_PATH = path.join(root, "config", "threads-token.json");
process.env.GOOGLE_CLIENT_ID = "id";
process.env.GOOGLE_CLIENT_SECRET = "secret";
process.env.GOOGLE_WRITE_TOKEN_PATH = path.join(root, "write.json");
fs.writeFileSync(process.env.GOOGLE_WRITE_TOKEN_PATH, JSON.stringify({ refresh_token: "w" }));

const { rawDb } = await import("../src/memory/store.ts");
const ig = await import("../src/instagram/queue.ts");
const igEdit = await import("../src/instagram/edit.ts");
const social = await import("../src/social/queue.ts");
const cal = await import("../src/social/calendar.ts");
const write = await import("../src/google/write.ts");
const { CALENDAR_SYNC } = await import("../src/social/rules.ts");
const { zonedToUtc } = await import("../src/instagram/time.ts");
const { check, done } = checker(78);

const kit = makeKit(root);
const at = (local) => zonedToUtc(local, "America/New_York");
const NOW = at("2026-11-30 09:00");
const later = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const PAST_BACKOFF = CALENDAR_SYNC.errorBackoffMs / 60_000 + 1;

const policy = (over = {}) => ({
  bluesky: { account: ACCOUNT, enabled: true },
  google: { enabled: true, write: { calendars: ["Bills", "Social posts"], enabled: true } },
  instagram: { account: ACCOUNT, enabled: true, publish: true },
  socialCalendar: { calendar: "social posts", enabled: true },
  ...over,
});

/** Google, as far as the sync can tell: calendars by name, events by id, and a log of every call. */
const fakeGoogle = () => {
  const g = { calendars: [{ id: "cal-bills", name: "Bills", primary: false }, { id: "cal-social", name: "Social posts", primary: false }], calls: [], deleted: new Set(), events: new Map(), failNext: null };
  const trip = (stage) => {
    if (g.failNext?.stage !== stage) return;
    const err = g.failNext.error;
    g.failNext = null;
    throw err;
  };
  g.deps = {
    create: async (calendarId, e) => {
      g.calls.push({ calendarId, kind: "create", ...e });
      trip("before-create");
      const key = `${calendarId}/${e.id}`;
      if (g.events.has(key) || g.deleted.has(key)) return { existed: true, id: e.id };
      g.events.set(key, { description: e.description, minutes: e.minutes, start: e.start, timeZone: e.timeZone, title: e.title });
      trip("after-create");
      return { id: e.id };
    },
    listCalendars: async () => {
      g.calls.push({ kind: "list" });
      return g.calendars;
    },
    update: async (calendarId, eventId, patch) => {
      g.calls.push({ calendarId, eventId, kind: "update", ...patch });
      const key = `${calendarId}/${eventId}`;
      if (g.deleted.has(key) || !g.events.has(key)) throw new write.GoogleHttpError("Google API HTTP 404 for PATCH", 404);
      const ev = g.events.get(key);
      if (patch.title !== undefined) ev.title = patch.title;
      if (patch.description !== undefined) ev.description = patch.description;
      if (patch.when) Object.assign(ev, { minutes: patch.when.minutes, start: patch.when.start, timeZone: patch.when.timeZone });
    },
  };
  g.take = () => g.calls.splice(0);
  g.titles = (calendarId = "cal-social") => [...g.events].filter(([k]) => k.startsWith(`${calendarId}/`)).map(([, e]) => e.title).sort();
  return g;
};

const IG_FEED = "2026-12-01T12:00/E1/feed";
const IG_STORY = "2026-12-04T19:00/F1/story";
const BSKY = "2026-12-01T12:00/E1/bluesky";
const plan = { occurrences: [{ at: "2026-12-01 12:00", post: "E1" }, { at: "2026-12-04 19:00", post: "F1", surface: "story" }] };
ig.seed(kit.file, plan, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW });
social.seed("bluesky", `@${ACCOUNT}`, kit.file, plan, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW });
social.seed("threads", `@${ACCOUNT}`, kit.file, plan, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW });

console.log("\nOFF UNLESS POLICY SAYS SO, THREE TIMES");
const offWhy = (p) => {
  const c = cal.configOf(p);
  return "off" in c ? c.off : "on";
};
check("no socialCalendar section", offWhy(policy({ socialCalendar: undefined })), "off");
check("enabled must be exactly true", offWhy(policy({ socialCalendar: { calendar: "Social posts", enabled: "yes" } })), "off");
check("a section that names no calendar", /names no calendar/.test(offWhy(policy({ socialCalendar: { calendar: " ", enabled: true } }))), true);
check("Google writes switched off", /google\.write\.enabled/.test(offWhy(policy({ google: { enabled: true, write: { calendars: ["Social posts"], enabled: false } } }))), true);
check("Google switched off", /google\.write\.enabled/.test(offWhy(policy({ google: { enabled: false, write: { calendars: ["Social posts"], enabled: true } } }))), true);
check("a calendar that google.write.calendars does not list", /not listed/.test(offWhy(policy({ socialCalendar: { calendar: "Family", enabled: true } }))), true);
check("a list left out names nothing, not even the bills default", /not listed/.test(offWhy(policy({ google: { enabled: true, write: { enabled: true } }, socialCalendar: { calendar: "Bills", enabled: true } }))), true);
check("all three, and the name matches without regard to case", offWhy(policy()), "on");
{
  const g = fakeGoogle();
  const r = await cal.createCalendarSync(g.deps).pass(policy({ socialCalendar: undefined }), NOW);
  check("off makes no call and writes nothing down", [r.state, g.calls.length, rawDb.prepare("SELECT COUNT(*) AS n FROM social_calendar_events").get().n], ["off", 0, 0]);
}

console.log("\nONE EVENT PER QUEUE ROW");
const g = fakeGoogle();
const sync = cal.createCalendarSync(g.deps);
let r = await sync.pass(policy(), NOW);
let calls = g.take();
const creates = calls.filter((c) => c.kind === "create");
check("a row from each queue that is switched on, and none from Threads, which is not", [r.created, r.updated, creates.length], [3, 0, 3]);
check("the calendar is looked up once, by the name in policy.json", [calls.filter((c) => c.kind === "list").length, [...new Set(creates.map((c) => c.calendarId))]], [1, ["cal-social"]]);
check("each says where it posts and that it waits for approval", g.titles(), ["Needs approval · Bluesky: Evergreen", "Needs approval · Instagram Story: Friday", "Needs approval · Instagram: Evergreen"]);
const feed = creates.find((c) => c.title.includes("Instagram: "));
check("at the slot's wall-clock time in the kit's zone, for the length the rules give", [feed.start, feed.timeZone, feed.minutes], ["2026-12-01T12:00", "America/New_York", CALENDAR_SYNC.eventMinutes]);
check("under an id Google accepts, made from the row", [creates.every((c) => /^[a-v0-9]{5,1024}$/.test(c.id)), feed.id, new Set(creates.map((c) => c.id)).size], [true, cal.eventIdOf(`instagram:${IG_FEED}`), 3]);
check("the description carries the post's text and the row it came from", [feed.description.includes("Every Friday at 7 PM Eastern."), feed.description.includes(`row ${IG_FEED}`), feed.description.includes(`@${ACCOUNT}`)], [true, true, true]);
check("no event names anyone to invite", creates.some((c) => "attendees" in c), false);

r = await sync.pass(policy(), later(5));
check("a pass with nothing changed calls nobody, not even to find the calendar", [r.state, r.created + r.updated, g.take().length], ["ok", 0, 0]);

console.log("\nAN EVENT FOLLOWS ITS ROW");
ig.approve(IG_FEED, "alex", NOW);
social.approve(BSKY, "alex", NOW);
r = await sync.pass(policy(), later(10));
calls = g.take();
check("approving relabels the event and creates nothing", [r.created, r.updated, calls.every((c) => c.kind === "update")], [0, 2, true]);
check("live says nothing extra; a dry run says so", g.titles(), ["Dry run · Bluesky: Evergreen", "Instagram: Evergreen", "Needs approval · Instagram Story: Friday"]);
check("a relabel does not move the event", calls.some((c) => "when" in c), false);

ig.skipRow(IG_STORY, "show cancelled", later(11));
rawDb.prepare("UPDATE social_posts SET status = 'published', permalink = 'https://bsky.example.test/post/1' WHERE id = ?").run(BSKY);
r = await sync.pass(policy(), later(15));
g.take();
check("skipped and posted reach the calendar", g.titles(), ["Instagram: Evergreen", "Posted · Bluesky: Evergreen", "Skipped · Instagram Story: Friday"]);
check("a posted event links to the post", g.events.get(`cal-social/${cal.eventIdOf(`social:${BSKY}`)}`).description.includes("https://bsky.example.test/post/1"), true);
check("nothing was removed", g.events.size, 3);
r = await sync.pass(policy(), later(20));
check("a finished row is settled: no further call", g.take().length, 0);

r = await sync.pass(policy({ instagram: { account: ACCOUNT, enabled: false } }), later(25));
g.take();
check("a platform switched off after its event was made says so", g.titles()[2], "Switched off · Instagram: Evergreen");
r = await sync.pass(policy(), later(30));
g.take();
check("and switched back on, it is scheduled again", g.titles().includes("Instagram: Evergreen"), true);

check("the row can be given another time, under the same id", (await igEdit.editRow(IG_FEED, { publishLocal: "2026-12-02 08:30" }, { now: later(30) })).ok, true);
r = await sync.pass(policy(), later(31));
calls = g.take();
check("its event moves with it, and is not made a second time", [calls.map((c) => c.kind), calls[0].when, g.events.get(`cal-social/${cal.eventIdOf(`instagram:${IG_FEED}`)}`).start, g.events.size], [["update"], { minutes: CALENDAR_SYNC.eventMinutes, start: "2026-12-02T08:30", timeZone: "America/New_York" }, "2026-12-02T08:30", 3]);
check("a new time voids the approval, and the event says so", g.titles().includes("Needs approval · Instagram: Evergreen"), true);
ig.approve(IG_FEED, "alex", later(32));
r = await sync.pass(policy(), later(33));
g.take();

check("the row can be removed from its queue", igEdit.removeRow(IG_FEED).ok, true);
r = await sync.pass(policy(), later(35));
calls = g.take();
check("its event stays, relabelled", [g.titles().includes("Removed · Instagram: Evergreen"), g.events.size, calls.length], [true, 3, 1]);
r = await sync.pass(policy(), later(40));
check("and is then left alone", g.take().length, 0);

console.log("\nA CREATE THAT TIMED OUT IS SENT AGAIN, AND MAKES ONE EVENT");
const again = { occurrences: [{ at: "2026-12-08 12:00", post: "E1" }] };
social.seed("bluesky", `@${ACCOUNT}`, kit.file, again, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW });
const BSKY2 = "2026-12-08T12:00/E1/bluesky";
g.failNext = { error: new Error("The operation was aborted due to timeout"), stage: "after-create" };
r = await sync.pass(policy(), later(45));
g.take();
check("the pass reports the failure", [r.state, /timeout/.test(r.note)], ["error", true]);
check("the event is on the calendar, and nothing here knows it", [g.events.has(`cal-social/${cal.eventIdOf(`social:${BSKY2}`)}`), rawDb.prepare("SELECT COUNT(*) AS n FROM social_calendar_events WHERE row_key = ?").get(`social:${BSKY2}`).n], [true, 0]);
r = await sync.pass(policy(), later(50));
check("it waits before trying again, and calls nobody while it waits", [r.state, g.take().length], ["waiting", 0]);
r = await sync.pass(policy(), later(45 + PAST_BACKOFF));
calls = g.take();
check("then the same id is sent, found, and written over", [calls.filter((c) => c.kind === "create").map((c) => c.id), calls.filter((c) => c.kind === "update").length, r.updated], [[cal.eventIdOf(`social:${BSKY2}`)], 1, 1]);
check("one event for that row, not two", [g.events.size, g.titles().filter((t) => t.includes("Bluesky: Evergreen")).length], [4, 2]);
check("writing over an event of unknown content sets its time too", "when" in calls.find((c) => c.kind === "update"), true);

console.log("\nAN EVENT DELETED BY HAND STAYS DELETED");
const key2 = `cal-social/${cal.eventIdOf(`social:${BSKY2}`)}`;
g.events.delete(key2);
g.deleted.add(key2);
social.approve(BSKY2, "alex", later(100));
r = await sync.pass(policy(), later(101));
calls = g.take();
check("the change finds it gone", [r.gone, r.state, calls.map((c) => c.kind)], [1, "ok", ["update"]]);
social.skipRow(BSKY2, "pulled", later(102));
r = await sync.pass(policy(), later(105));
check("it is not made again, and not asked about again", [g.take().length, g.events.has(key2)], [0, false]);

console.log("\nA BURST IS CAPPED, AND THE FAR FUTURE WAITS");
const many = { occurrences: [...Array(40)].map((_, i) => ({ at: `2026-12-${String(10 + Math.floor(i / 2)).padStart(2, "0")} ${i % 2 ? "18" : "09"}:00`, post: "E1" })).concat([{ at: "2027-03-20 12:00", post: "E1" }]) };
social.seed("bluesky", `@${ACCOUNT}`, kit.file, many, { baseUrl: BASE_URL, kitDir: kit.kitDir, now: NOW });
r = await sync.pass(policy(), later(400));
calls = g.take();
check("one pass writes no more than the cap", [r.created, r.waiting, calls.filter((c) => c.kind === "create").length], [CALENDAR_SYNC.maxWritesPerPass, 40 - CALENDAR_SYNC.maxWritesPerPass, CALENDAR_SYNC.maxWritesPerPass]);
check("soonest first", calls.filter((c) => c.kind === "create")[0].start, "2026-12-10T09:00");
r = await sync.pass(policy(), later(405));
g.take();
check("the next pass finishes the rest", [r.created, r.waiting], [40 - CALENDAR_SYNC.maxWritesPerPass, 0]);
check("a slot past the horizon has no event yet", [...g.events.values()].some((e) => e.start.startsWith("2027-03")), false);
console.log("\nTHE HORIZON MOVES WITH THE CLOCK");
r = await sync.pass(policy(), at("2027-02-01 09:00"));
check("and gets one when it comes inside", [...g.events.values()].some((e) => e.start === "2027-03-20T12:00"), true);
g.take();
rawDb.prepare("UPDATE social_posts SET tz = 'Nowhere/Land' WHERE id = ?").run("2027-03-20T12:00/E1/bluesky");
r = await sync.pass(policy(), at("2027-02-01 09:10"));
check("a row whose zone cannot be read is counted, not written and not fatal", [r.state, r.unreadable, g.take().filter((c) => c.kind !== "list").length], ["ok", 1, 0]);
rawDb.prepare("UPDATE social_posts SET tz = 'America/New_York' WHERE id = ?").run("2027-03-20T12:00/E1/bluesky");
check("the log line counts what was done", cal.reportLine({ created: 2, gone: 1, state: "ok", unreadable: 1, updated: 0, waiting: 3 }), "social calendar: 2 created, 1 deleted by hand and left alone, 3 waiting for the next pass, 1 left out because their time or zone could not be read");
check("and is empty when nothing was", cal.reportLine({ created: 0, gone: 0, state: "ok", unreadable: 0, updated: 0, waiting: 0 }), "");

// These need rows still waiting, which the burst above left. Each has its own Google, and they come after
// everything `sync` does: they share its table, and a row written to another calendar is started again.
console.log("\nGOOGLE REFUSING, AND A CALENDAR THAT IS NOT THERE");
{
  const g2 = fakeGoogle();
  g2.calendars = [{ id: "cal-bills", name: "Bills", primary: false }];
  const s2 = cal.createCalendarSync(g2.deps);
  const r2 = await s2.pass(policy(), later(410));
  check("a missing calendar is reported and never created", [r2.state, /never created/.test(r2.note), g2.calls.map((c) => c.kind)], ["error", true, ["list"]]);
  check("the log line says when it will try again", /trying again in 30 minutes/.test(cal.reportLine(r2)), true);
  g2.calendars.push({ id: "cal-new", name: "Social posts", primary: false });
  g2.take();
  const r3 = await s2.pass(policy(), later(410 + PAST_BACKOFF));
  check("once it exists the events go there, under the same ids", [r3.state, g2.titles("cal-new").length > 0, g2.calls.filter((c) => c.kind === "create").every((c) => c.calendarId === "cal-new")], ["ok", true, true]);
}
{
  const g3 = fakeGoogle();
  g3.failNext = { error: new write.GoogleHttpError("Google API HTTP 403 for POST", 403), stage: "before-create" };
  const r4 = await cal.createCalendarSync(g3.deps).pass(policy(), later(410));
  check("a refusal stops the pass at the first call instead of repeating it for every row", [r4.state, g3.calls.filter((c) => c.kind === "create").length], ["error", 1]);
}


console.log("\nTHE WRITE MODULE, WITH FETCH STUBBED");
const sent = [];
let answer = () => Response.json({ id: "from-google" });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("oauth2.googleapis.com")) return Response.json({ access_token: "at" });
  sent.push({ body: init.body ? JSON.parse(init.body) : null, method: init.method ?? "GET", url: u });
  return answer();
};
const ev = { description: "d", id: "abc0123456789", minutes: 15, start: "2026-12-01T12:00", timeZone: "America/New_York", title: "t" };
check("a create carries the caller's id", [(await write.createTimedEvent("cal-social", ev)).id, sent[0].body.id, sent[0].method, sent[0].url.endsWith("/events?sendUpdates=none")], ["from-google", "abc0123456789", "POST", true]);
check("and still invites nobody", "attendees" in sent[0].body, false);
answer = () => new Response("{}", { status: 409 });
check("a 409 for that id means it is already there, not a failure", await write.createTimedEvent("cal-social", ev), { existed: true, id: "abc0123456789" });
check("a 409 with no id of ours is still a failure", await write.createTimedEvent("cal-social", { ...ev, id: undefined }).then(() => "ok", (e) => e.status), 409);
answer = () => new Response("{}", { status: 500 });
check("any other refusal is thrown with its status", await write.createTimedEvent("cal-social", ev).then(() => "ok", (e) => [e instanceof write.GoogleHttpError, e.status]), [true, 500]);
sent.length = 0;
check("an id Google would refuse is refused before any request", [await write.createTimedEvent("cal-social", { ...ev, id: "Not-Valid" }).then(() => "sent", (e) => /a to v/.test(e.message)), sent.length], [true, 0]);
answer = () => Response.json({});
await write.updateEvent("cal-social", "abc0123456789", { title: "new", when: { minutes: 15, start: "2026-12-02T09:50", timeZone: "America/New_York" } });
check("a timed move is a PATCH of start and end in the same zone", [sent[0].method, sent[0].body], ["PATCH", { summary: "new", start: { dateTime: "2026-12-02T09:50:00", timeZone: "America/New_York" }, end: { dateTime: "2026-12-02T10:05:00", timeZone: "America/New_York" } }]);
check("no call here used DELETE", sent.some((c) => c.method === "DELETE"), false);

done();
