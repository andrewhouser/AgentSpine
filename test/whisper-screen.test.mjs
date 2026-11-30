/**
 * The whisper's two screens (PLAN-open-work section 18, W5 and W6): the words that are not the model's.
 *
 * The closeout is the only place a line is seen while the dial is on Watch, and its header is the only thing that
 * says why nothing appeared during the meeting. So the sentence for each state is pinned here, along with the two
 * small rules a click depends on: pressing a mark again takes it back, and a line whose words were pruned with the
 * transcript still shows, with its mark.
 *
 * Run with `node test/whisper-screen.test.mjs`.
 */
const s = await import("../web/src/lib/whispers.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(64)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
};

const need = { lines: 50, meetings: 10 };
const status = (mode, live, lines, meetings) => ({ counts: { lines, marked: 0, meetings, useful: 0 }, live, mode, need });
const line = (over = {}) => ({
  at_ms: 0,
  created: "2026-03-06T15:10:00.000Z",
  id: 1,
  kind: "move",
  live: false,
  mark: null,
  meeting_id: 7,
  reason: "circling 9 min",
  ref: null,
  signal: "circling",
  source: null,
  text: "You could ask whether this needs a workshop.",
  ...over,
});

console.log("\nSTATUS — why nothing appeared during the meeting, and how far the count is");
check("Watch", s.statusLine(status("watch", false, 12, 3)), "Watch: lines are kept here and not shown during meetings. 3 of 10 meetings and 12 of 50 lines so far.");
check("Watch, nothing yet", s.statusLine(status("watch", false, 0, 0)), "Watch: lines are kept here and not shown during meetings. 0 of 10 meetings and 0 of 50 lines so far.");
check("On, but the count is short", s.statusLine(status("on", false, 30, 10)), "On, but not shown during meetings yet: that waits for the count. 10 of 10 meetings and 30 of 50 lines so far.");
check("a count past its target is shown at the target", s.statusLine(status("watch", false, 80, 14)), "Watch: lines are kept here and not shown during meetings. 10 of 10 meetings and 50 of 50 lines so far.");
check("live", s.statusLine(status("on", true, 60, 12)), "Lines are shown during meetings. A mark here still counts.");
check("Off, with lines from before", s.statusLine(status("off", false, 4, 1)), "Whispers are off. These lines were kept while they were on.");

console.log("\nWHETHER — nothing at all when there is nothing to say");
check("Off and no lines: no section", s.showCloseout(status("off", false, 0, 0), []), false);
check("Off, but this meeting has lines: shown", s.showCloseout(status("off", false, 1, 1), [line()]), true);
check("Watch and no lines: shown, so the state is said", s.showCloseout(status("watch", false, 0, 0), []), true);
check("no status yet (still loading): no section", s.showCloseout(null, []), false);
check("Watch, no lines: what the empty list says", s.emptyLine(status("watch", false, 0, 0)), "Nothing was offered in this meeting.");

console.log("\nWHEN — the minute of the meeting");
check("the first minute", s.minuteLabel(42_000), "first minute");
check("one minute in", s.minuteLabel(60_000), "1 min");
check("twelve and a half", s.minuteLabel(12.5 * 60_000), "12 min");
check("a bad number is the start, not NaN", s.minuteLabel(Number.NaN), "first minute");

console.log("\nMARK — pressing it again takes it back");
check("unmarked, Useful pressed", s.nextMark(null, "useful"), "useful");
check("useful, Useful pressed again", s.nextMark("useful", "useful"), null);
check("useful, Not pressed", s.nextMark("useful", "not"), "not");
check("not, Not pressed again", s.nextMark("not", "not"), null);
check("applied to the list, only that line changes", s.withMark([line(), line({ id: 2 })], 2, "not").map((w) => w.mark), [null, "not"]);

console.log("\nWORDS — a pruned line still shows");
check("the sentence", s.words(line()), "You could ask whether this needs a workshop.");
check("pruned", s.words(line({ text: "" })), "The words went with the transcript.");
check("pruned is known", [s.pruned(line({ text: "" })), s.pruned(line())], [true, false]);
check("a connection names its source", s.sourceLabel(line({ kind: "connection", source: "Login review" })), "Login review");
check("a move has none", s.sourceLabel(line({ source: "Login review" })), null);
check("the reason and the source, once", s.because(line({ kind: "connection", reason: "matches Login review, on Tuesday", source: "Login review" })), "matches Login review, on Tuesday");
check("a source the reason does not name is added", s.because(line({ kind: "connection", reason: "matches an earlier meeting", source: "Login review" })), "matches an earlier meeting · Login review");
check("a move's reason alone", s.because(line()), "circling 9 min");

console.log("\nDIAL — what Watch means for this one");
check("only the whisper has a note", [typeof s.dialNote("whisper"), s.dialNote("checkin")], ["string", null]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
