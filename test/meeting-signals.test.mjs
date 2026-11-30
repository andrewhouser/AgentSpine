/**
 * Meeting signals (PLAN-open-work section 18, W3): what code can see in the shape of a conversation.
 *
 * These decide *when* a whisper is worth asking the model for, so they are pure functions over numbers and words
 * and are tested without a model, an embedder or a clock. The failure that costs something is a signal that fires
 * on an ordinary meeting, so most cases here are ones that must stay quiet.
 *
 * Run with `node test/meeting-signals.test.mjs`.
 */
const { circling, cosine, decided, runningOut } = await import("../src/meetings/signals.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
};

const MIN = 60_000;
const opts = { minutes: 8, similarity: 0.7 };
/** A unit vector at `deg` degrees, so the cosine between two is the cosine of the angle between them. */
const at = (deg) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
/** One sample a minute, at the given angles, the last one at `endMin`. */
const samples = (angles, endMin = angles.length) =>
  angles.map((deg, i) => ({ atMs: (endMin - (angles.length - 1 - i)) * MIN, vector: at(deg) }));

console.log("\nCOSINE");
check("the same direction is 1", Math.round(cosine(at(10), at(10)) * 1000) / 1000, 1);
check("a right angle is 0", Math.round(cosine(at(0), at(90)) * 1000) / 1000, 0);
check("an empty vector is 0, not NaN", cosine([], [1, 0]), 0);
check("a zero vector is 0, not NaN", cosine([0, 0], [1, 0]), 0);

console.log("\nCIRCLING — the last minute still reads like every minute before it");
const same = samples([0, 5, 10, 5, 0, 5, 10, 5, 0, 5]);
check("ten minutes on one topic, nothing decided", circling(same, 10 * MIN, "we keep coming back to the login flow", opts), { minutes: 9 });
check("the topic moved four minutes ago", circling(samples([0, 0, 0, 0, 0, 0, 80, 80, 80, 80]), 10 * MIN, "", opts), null);
check("one topic, but only five minutes of it so far", circling(samples([0, 5, 0, 5, 0]), 5 * MIN, "", opts), null);
check("a wandering talk is not circling", circling(samples([0, 40, 80, 120, 160, 200, 240, 280, 320, 0]), 10 * MIN, "", opts), null);
check("no samples", circling([], 10 * MIN, "", opts), null);
check("it reports how long, not just that", circling(samples([90, 90, 0, 5, 0, 5, 0, 5, 0, 5, 0, 5, 0, 5]), 14 * MIN, "", opts), { minutes: 11 });
// A gap in listening (a paused capture) is not eight minutes of one topic.
const gappy = [...samples([0, 0], 2), ...samples([0, 0], 10)];
check("two minutes, a long gap, two minutes: too few to say", circling(gappy, 10 * MIN, "", opts), null);

console.log("\nCIRCLING — a decision ends it");
check("'let's go with' is a decision", circling(same, 10 * MIN, "okay let's go with the second option", opts), null);
check("'we decided' is a decision", circling(same, 10 * MIN, "so we decided to keep the old flow", opts), null);
check("an owner is a decision", circling(same, 10 * MIN, "I'll take that one and report back", opts), null);
check("'decide' as a wish is not", circling(same, 10 * MIN, "we need to decide this at some point", opts), { minutes: 9 });

console.log("\nDECIDED");
check("agreed", decided("Agreed, ship it."), true);
check("action item", decided("that's an action item for me"), true);
check("plain talk", decided("I think the cache is the problem"), false);

console.log("\nRUNNING OUT — minutes until the next thing on the calendar");
const start = new Date("2026-03-02T15:00:00Z");
const t = (hhmm) => new Date(`2026-03-02T${hhmm}:00Z`);
const ending = { minutes: 5 };
check("four minutes before the next event", runningOut(t("15:56"), start, [t("16:00")], ending), { minutesLeft: 4 });
check("exactly five", runningOut(t("15:55"), start, [t("16:00")], ending), { minutesLeft: 5 });
check("twenty minutes before", runningOut(t("15:40"), start, [t("16:00")], ending), null);
check("the next event has started: too late to say", runningOut(t("16:01"), start, [t("16:00")], ending), null);
check("nothing on the calendar", runningOut(t("15:56"), start, [], ending), null);
check("this meeting's own event is not the next one", runningOut(t("15:06"), start, [t("15:00"), t("15:10")], ending), null);
check("an event from before the meeting is ignored", runningOut(t("15:56"), start, [t("14:00")], ending), null);
check("the soonest of several", runningOut(t("15:57"), start, [t("17:00"), t("16:00")], ending), { minutesLeft: 3 });
check("a partial minute rounds up", runningOut(new Date("2026-03-02T15:57:30Z"), start, [t("16:00")], ending), { minutesLeft: 3 });
check("an unreadable date is ignored", runningOut(t("15:56"), start, [new Date("nope")], ending), null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
