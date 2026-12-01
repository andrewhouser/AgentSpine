/**
 * Boards: the store, where an unplaced note lands, and the three tools.
 * Run with `node test/boards.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dbPath = path.join(os.tmpdir(), `agentspine-boards-${process.pid}-${Date.now()}.db`);
process.env.SPINE_DB_PATH = dbPath;

const boards = await import("../src/boards/store.ts");
const { boardAdd, boardRead, boardUpdate } = await import("../src/tools/boards.ts");
const { registry } = await import("../src/tools/index.ts");
const { READ_ONLY_TOOLS } = await import("../src/harness.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(62)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

console.log("\nboards\n");
const river = boards.addBoard("  River   train ");
const harbour = boards.addBoard("Harbour train");
check("a name is trimmed and its spaces collapsed", boards.getBoard(river).name, "River train");
check("found by name whatever the case", boards.findBoard("river TRAIN")?.id, river);
check("a second board with the same name is refused", throws(() => boards.addBoard("river train")), true);
check("an empty name is refused", throws(() => boards.addBoard("   ")), true);
check("renaming onto another board's name is refused", throws(() => boards.renameBoard(harbour, "River Train")), true);
check("renaming to its own name in another case is fine", boards.renameBoard(river, "River Train").name, "River Train");
check("listed in the order they were made", boards.listBoards().map((b) => [b.id, b.notes]), [[river, 0], [harbour, 0]]);

console.log("\nnotes\n");
const step = boards.NOTE_SIZE + 20;
const a = boards.addNote(river, { text: "Cut build time to ten minutes" });
const b = boards.addNote(river, { text: "Ship the new sign-in", color: "blue" });
check("the first unplaced note takes the first cell", [boards.getNote(a).x, boards.getNote(a).y], [20, 20]);
check("the second takes the next cell along", [boards.getNote(b).x, boards.getNote(b).y], [20 + step, 20]);
check("yellow unless told otherwise", [boards.getNote(a).color, boards.getNote(b).color], ["yellow", "blue"]);
boards.updateNote(a, { x: 900, y: 700 });
const c = boards.addNote(river, { text: "Third" });
check("a cell someone dragged a note out of is used again", [boards.getNote(c).x, boards.getNote(c).y], [20, 20]);
check("a moved note comes to the top of the stack", boards.listNotes(river).at(-2).id, a);
const far = boards.addNote(river, { text: "Off the edge", x: 99_999, y: -50 });
check("a place is kept on the canvas", [boards.getNote(far).x, boards.getNote(far).y], [boards.BOARD_WIDTH - boards.NOTE_SIZE, 0]);
check("half a place is no place", boards.getNote(boards.addNote(harbour, { text: "Half", x: 400 })).x, 20);
check("an empty note is refused", throws(() => boards.addNote(river, { text: "  " })), true);
check("a note cannot be emptied either", throws(() => boards.updateNote(a, { text: "" })), true);
check("text is cut at the limit", boards.getNote(boards.addNote(harbour, { text: "x".repeat(900) })).text.length, boards.NOTE_TEXT_MAX);
check("editing the text leaves the note where it is", (() => {
  const n = boards.updateNote(a, { text: "Cut build time to eight minutes" });
  return [n.x, n.y, n.text];
})(), [900, 700, "Cut build time to eight minutes"]);
const before = boards.listNotes(harbour).length;
boards.updateNote(b, { boardId: harbour });
check("a note moved to another board lands in a free cell there", [boards.getNote(b).board_id, boards.listNotes(harbour).length, boards.getNote(b).x], [harbour, before + 1, 20 + 2 * step]);
check("moving to a board that does not exist is refused", throws(() => boards.updateNote(b, { boardId: 9999 })), true);
check("reading order is rows, then left to right", boards.readingOrder(boards.listNotes(river)).map((n) => n.id), [c, far, a]);
check("deleting a note", [boards.deleteNote(c), boards.getNote(c)], [true, undefined]);

console.log("\nthe tools\n");
check("all three are registered", ["board_read", "board_add", "board_update"].map((n) => Boolean(registry[n])), [true, true, true]);
check("reading pins the run to the local model", [boardRead.privateOutput, boardAdd.privateOutput, boardUpdate.privateOutput], [true, undefined, undefined]);
check("reading is observed, not applied", READ_ONLY_TOOLS.has("board_read"), true);
check("every call is reversible", [boardRead, boardAdd, boardUpdate].map((t) => t.classify({}, {}).reversibility), ["reversible", "reversible", "reversible"]);

const list = await boardRead.run({}, {});
check("no arguments lists the boards with their counts", /#\d+ River Train \(2 notes\)/.test(list) && /Harbour train/.test(list), true);
const read = await boardRead.run({ board: "river train" }, {});
check("a board's notes come with id and colour", read.includes(`#${a} [yellow] Cut build time to eight minutes`), true);
check("a board can be named by its number", (await boardRead.run({ board: String(river) }, {})).startsWith("River Train:"), true);

const unknown = await boardAdd.run({ board: "Rivr train", text: "Typo" }, {});
check("a misspelt board is refused, not created", [/^No board called/.test(unknown), boards.listBoards().length], [true, 2]);
check("and the refusal names no board", /River|Harbour/.test(unknown), false);
const started = await boardAdd.run({ board: "Estuary train", text: "First objective", new_board: true }, {});
check("new_board starts one", [/^Started the board "Estuary train"/.test(started), boards.listBoards().length], [true, 3]);
check("a known colour is used", /\[green\]/.test(await boardAdd.run({ board: "Estuary train", text: "Second", color: "Green" }, {})), true);
check("an unknown colour is refused, not turned yellow", /^ERROR: no colour/.test(await boardAdd.run({ board: "Estuary train", text: "Third", color: "teal" }, {})), true);
check("a note too long is refused, not cut", /^ERROR: a note holds/.test(await boardAdd.run({ board: "Estuary train", text: "y".repeat(600) }, {})), true);

const upd = await boardUpdate.run({ id: a, color: "pink", board: "Harbour train" }, {});
check("update changes colour and board", [boards.getNote(a).color, boards.getNote(a).board_id], ["pink", harbour]);
check("and says only what it changed", [upd.includes("colour (pink)"), upd.includes("Cut build time")], [true, false]);
check("update with nothing to change is an error", /^ERROR/.test(await boardUpdate.run({ id: a }, {})), true);
check("an unknown note id is named", /^No note #99999/.test(await boardUpdate.run({ id: 99_999, text: "x" }, {})), true);
check("emptying a note is refused", /^ERROR/.test(await boardUpdate.run({ id: a, text: " " }, {})), true);

console.log("\ndeleting a board\n");
check("takes its notes with it", [boards.deleteBoard(harbour), boards.getNote(a), boards.getBoard(harbour)], [true, undefined, undefined]);

for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) fs.rmSync(f, { force: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
