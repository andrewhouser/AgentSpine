/**
 * The spine (PLAN-open-work section 15, R1): Ahead's rules, the calendar copy the readers keep,
 * and the route's shape, which is Today plus Ahead. Names and events are invented.
 *
 * Run with `node test/spine.test.mjs`.
 */
import "./helpers/example-policy.mjs";

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "spine-line-")));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";

const store = await import("../src/memory/store.ts");
const meetings = await import("../src/meetings/store.ts");
const k = await import("../src/knowledge/store.ts");
const { addTask } = await import("../src/tasks/store.ts");
const cache = await import("../src/calendar-cache.ts");
const { assembleAhead, readSpine, SPINE_AHEAD_MAX } = await import("../src/day-line.ts");
const { readToday } = await import("../src/today.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`);
};

// Local times, so midnight is this machine's midnight, as it is for the server.
const NOW = new Date(2026, 10, 26, 9, 30);
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 10, 26 + dayOffset, h, m).toISOString();
const sched = (id, next, extra = {}) => ({ enabled: 1, id, name: `Job ${id}`, next_run: next, spec: "weekdays at 8am", task: "t", ...extra });

console.log("\nAHEAD'S RULES");
const ahead = assembleAhead(
  {
    events: [
      { allDay: false, calendar: "Work", start: at(8), title: "Already started" },
      { allDay: false, calendar: "Work", start: at(10), title: "1:1 with Lee Okafor" },
      { allDay: true, calendar: "Family", start: "2026-11-26", title: "Ada's birthday" },
      { allDay: false, calendar: "", start: at(15), title: "Staff   meeting\n  (weekly)" },
    ],
    schedules: [
      sched(1, at(13)),
      sched(2, at(7)),
      sched(3, at(8, 0, 1)),
      sched(4, at(17, 30), { enabled: 0 }),
      sched(5, null),
      sched(6, at(11, 30), { name: "", task: "Summarise the inbox" }),
    ],
  },
  NOW,
);
check("all-day first, then by time", ahead.map((a) => a.title), ["Ada's birthday", "1:1 with Lee Okafor", "Summarise the inbox", "Job 1", "Staff meeting (weekly)"]);
check("a schedule past, tomorrow, disabled or unset is left out", ahead.filter((a) => a.kind === "schedule").map((a) => a.scheduleId), [6, 1]);
check("an event that already started is left out", ahead.some((a) => a.title === "Already started"), false);
check("event titles are marked untrusted, schedule names are not", ahead.map((a) => a.untrusted), [true, true, false, false, true]);
check("a schedule row carries its spec and its id", [ahead[3].detail, ahead[3].scheduleId], ["weekdays at 8am", 1]);
const many = assembleAhead({ events: Array.from({ length: 50 }, (_, i) => ({ allDay: false, calendar: "", start: at(10, i), title: `E${i}` })), schedules: [] }, NOW);
check("cut at the most rows", many.length, SPINE_AHEAD_MAX);

console.log("\nTHE CALENDAR COPY");
const from = new Date(2026, 10, 26);
const to = new Date(2026, 10, 28);
const ev = (key, start, title, allDay = false) => ({ allDay, calendar: "Work", key, start, title });
cache.storeCalendar("headsup", [ev("a", at(10), "1:1 with Lee Okafor"), ev("b", at(14), "Design review"), ev("c", "2026-11-26", "Ada's birthday", true)], from, to, NOW);
check("today's events, all-day first", cache.eventsOnDay(NOW).map((e) => e.title), ["Ada's birthday", "1:1 with Lee Okafor", "Design review"]);
cache.storeCalendar("headsup", [ev("a", at(10), "1:1 with Lee Okafor")], from, to, NOW);
check("a re-read drops what was cancelled or moved", cache.eventsOnDay(NOW).map((e) => e.title), ["1:1 with Lee Okafor"]);
cache.storeCalendar("checkin", [ev(`${at(10)}|1:1 with Lee Okafor`, at(10), "1:1 with Lee Okafor"), ev("x", at(16), "Late add")], NOW, new Date(NOW.getTime() + 8 * 3_600_000), NOW);
check("both readers' copies merge, the same event once", cache.eventsOnDay(NOW).map((e) => e.title), ["1:1 with Lee Okafor", "Late add"]);
cache.storeCalendar("checkin", [], NOW, new Date(NOW.getTime() + 8 * 3_600_000), NOW);
check("one reader never erases the other's rows", cache.eventsOnDay(NOW).map((e) => e.title), ["1:1 with Lee Okafor"]);
cache.storeCalendar("headsup", [ev("t", at(9, 0, 1), "Tomorrow's thing")], from, to, NOW);
check("tomorrow's events are not today's", cache.eventsOnDay(NOW).map((e) => e.title), []);
cache.storeCalendar("headsup", [ev("long", at(11), "x".repeat(500))], from, to, NOW);
check("a title is kept to 200 characters", cache.eventsOnDay(NOW)[0].title.length, 200);
check("when it was last stored", cache.calendarAsOf(), NOW.toISOString());
let threw = false;
const oldPrepare = store.rawDb.prepare.bind(store.rawDb);
store.rawDb.prepare = () => {
  throw new Error("disk full");
};
try {
  cache.keepCalendar("headsup", [], from, to, NOW);
} catch {
  threw = true;
}
store.rawDb.prepare = oldPrepare;
check("a failed write never fails the reader that called it", threw, false);

console.log("\nTHE ROUTE'S SHAPE");
cache.storeCalendar("headsup", [ev("a", at(23, 50), "Late call")], from, to, NOW);
const spine = readSpine(new Date(2026, 10, 26, 23, 0));
const today = readToday(new Date(2026, 10, 26, 23, 0));
check("it is Today, field for field, plus Ahead", Object.keys(spine).sort(), [...Object.keys(today), "ahead", "calendarAsOf"].sort());
check("the count is Today's count", spine.count, today.count);
check("Ahead reads the stored copy", spine.ahead.map((a) => a.title), ["Late call"]);

/*
 * The app's half (R1): what the route sends must decode as `TodayScreen`, or the first screen of the iPhone
 * and Mac apps fails. The types span several sections of Models.swift (an approval's card, Heads-up's
 * model), so the whole file is compiled, which also holds it to Foundation alone. `undo` and `live`
 * are added by the route (server.ts), so they are put on here in the route's shape.
 */
console.log("\nWHAT THE APP DECODES");
const swiftc = (() => {
  for (const [find, args] of [["xcrun", ["--find", "swiftc"]], ["which", ["swiftc"]]]) {
    try {
      const found = execFileSync(find, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (found && fs.existsSync(found)) return find === "xcrun" ? { args: ["swiftc"], cmd: "xcrun" } : { args: [], cmd: found };
    } catch {
      // not here: try the next
    }
  }
  return null;
})();
if (!swiftc) {
  console.log("  SKIP  no swiftc on this machine");
} else {
  const late = new Date(2026, 10, 26, 9, 30);
  const person = k.upsertEntity("person", "Lee Okafor");
  cache.storeCalendar("headsup", [ev("b", at(15), "1:1 with Lee Okafor"), ev("c", "2026-11-26", "Ada's birthday", true)], from, to, NOW);
  const jobId = store.createSchedule("Evening summary", "Summarise today.", "every day at 5:30pm");
  store.rawDb.prepare("UPDATE schedules SET next_run = ? WHERE id = ?").run(at(17, 30), jobId);
  const mId = Number(store.rawDb.prepare("INSERT INTO meetings (title, device, started, status) VALUES (NULL, 'test', ?, 'done')").run(at(8)).lastInsertRowid);
  meetings.addWorkItem(mId, { owner: null, quote: null, startMs: null, task: "Send the numbers", verdict: "review", verdictNote: null });
  addTask({ due: at(9), title: "Call the dentist" });
  store.queueConfirmation({ args: { path: "a.md" }, tool: "write_file" }, "Write a.md", store.startRun({ kind: "job", scheduleId: jobId, task: "Summarise today." }));
  const route = {
    ...readSpine(late),
    live: { elapsedMs: 61_000, meetingId: mId, title: "Standup" },
    undo: [{ actionId: 7, at: at(9), line: "Added a task", undoLine: "Remove it" }],
  };
  const full = route.approvals.length && route.tasks.length && route.ahead.some((a) => a.personId === person.id) && route.meetingTodos.length;
  check("the fixture fills what the app reads", Boolean(full), true);
  const main = `import Foundation
func line(_ name: String) {
  do {
    let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(name))
    let s = try JSONDecoder().decode(TodayScreen.self, from: data)
    let ahead = (s.ahead ?? []).map { "\\($0.title)/\\($0.allDay)/\\($0.personId ?? 0)/\\($0.prep?.youOwe ?? -1)/\\($0.scheduleId ?? 0)" }.joined(separator: ",")
    print("\\(s.count) \\(s.approvals.count) \\(s.tasks.count) \\(s.meetingTodos?.first?.count ?? 0) \\(s.live?.elapsedMs ?? 0) \\(s.undo?.first?.actionId ?? 0) \\(s.calendarAsOf ?? "") [\\(ahead)]")
  } catch { print("DECODE FAILED: \\(error)") }
}
line("full.json")
line("quiet.json")
`;
  const expected = (r) =>
    `${r.count} ${r.approvals.length} ${r.tasks.length} ${r.meetingTodos?.[0]?.count ?? 0} ${r.live?.elapsedMs ?? 0} ${r.undo?.[0]?.actionId ?? 0} ${r.calendarAsOf ?? ""} ` +
    `[${r.ahead.map((a) => `${a.title}/${a.allDay}/${a.personId ?? 0}/${a.prep?.youOwe ?? -1}/${a.scheduleId ?? 0}`).join(",")}]`;
  // Nothing on, as the route answers it: the nulls and empty lists are what an optional gets wrong.
  const quiet = { ...spine, calendarAsOf: null, live: null, undo: [] };
  try {
    fs.writeFileSync(path.join(root, "main.swift"), main);
    fs.writeFileSync(path.join(root, "full.json"), JSON.stringify(route));
    fs.writeFileSync(path.join(root, "quiet.json"), JSON.stringify(quiet));
    const models = fileURLToPath(new URL("../ios/AgentSpine/Core/Models.swift", import.meta.url));
    const bin = path.join(root, "run");
    const env = { ...process.env, CLANG_MODULE_CACHE_PATH: path.join(root, "mc") };
    execFileSync(swiftc.cmd, [...swiftc.args, "-module-cache-path", path.join(root, "mc"), models, path.join(root, "main.swift"), "-o", bin], { env, stdio: ["ignore", "pipe", "pipe"] });
    const lines = execFileSync(bin, [root], { encoding: "utf8" }).trimEnd().split("\n");
    check("a full answer decodes", lines[0], expected(route));
    check("and a quiet one, with its nulls", lines[1], expected(quiet));
  } catch (err) {
    check("Models.swift compiles alone and runs", String(err?.stderr ?? err?.message ?? err).slice(0, 400), "");
  }
}

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
