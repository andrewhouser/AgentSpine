/**
 * board_read / board_add / board_update — the sticky-note boards (src/boards/store.ts).
 *
 * Reversible and always allowed, like the task tools: they touch only two local tables, and the Boards
 * page can edit or delete anything they write.
 *
 * What is on a board is the user's own planning, often about work, so `board_read` declares
 * `privateOutput` and the rest of that run stays on the local model. The two writers return only what
 * the model itself supplied, so they do not need it, and for the same reason neither may ever echo
 * another note or list the board names: a refusal that named the boards would hand them to a run that
 * was never pinned.
 *
 * There is no delete here on purpose. Taking a note off a board cannot be undone, and the page does it
 * in one click; a tool for it would have to queue for confirmation, which is slower than the click.
 */
import {
  NOTE_COLORS,
  NOTE_TEXT_MAX,
  addBoard,
  addNote,
  colorOf,
  describeNote,
  findBoard,
  getBoard,
  getNote,
  listBoards,
  listNotes,
  readingOrder,
  updateNote,
} from "../boards/store.ts";
import type { BoardRow, NoteColor } from "../boards/store.ts";
import type { ClassifiedAction, Policy, PolicyDecision, Tool } from "../types.ts";

const classify = (summary: string) => (): ClassifiedAction => ({ reversibility: "reversible", summary, target: "boards" });
const allow = (_p: Policy): PolicyDecision => ({ allowed: true, reason: "local sticky-note boards" });
const COLORS = NOTE_COLORS.map((c) => `"${c}"`).join(" | ");

/** A board by its name, or by its number as board_read shows it. */
const boardOf = (raw: unknown): BoardRow | undefined => {
  if (typeof raw === "number" || /^#?\d+$/.test(String(raw ?? "").trim())) {
    const byId = getBoard(Number(String(raw).replace("#", "")));
    if (byId) return byId;
  }
  const name = String(raw ?? "").trim();
  return name ? findBoard(name) : undefined;
};

/** `undefined` = not given; throws on a colour that is not one of the six, so a typo is not silently yellow. */
const pickColor = (raw: unknown): NoteColor | undefined => {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const c = colorOf(raw);
  if (!c) throw new Error(`no colour ${JSON.stringify(raw)}; the colours are ${NOTE_COLORS.join(", ")}`);
  return c;
};

const NO_BOARD = (raw: unknown): string =>
  `No board called ${JSON.stringify(raw ?? "")}. board_read with no arguments lists the boards; to start a new one, call board_add with "new_board": true.`;

export const boardRead: Tool = {
  name: "board_read",
  description:
    "Read the user's sticky-note boards (whiteboards of short notes: planning objectives, things to keep in view). " +
    "With no arguments it lists the boards and how many notes each holds; with board (a name or number) it returns " +
    "that board's notes, each with its id and colour.",
  argsSchema: '{ "board"?: string }',
  classify: classify("Read a board"),
  checkPolicy: allow,
  privateOutput: true,
  run: async (a: any) => {
    const raw = a?.board ?? a?.name ?? a?.id;
    if (raw === undefined || raw === null || raw === "") {
      const boards = listBoards();
      if (!boards.length) return "There are no boards yet. board_add with \"new_board\": true starts one.";
      return boards.map((b) => `#${b.id} ${b.name} (${b.notes} ${b.notes === 1 ? "note" : "notes"})`).join("\n");
    }
    const board = boardOf(raw);
    if (!board) return NO_BOARD(raw);
    const notes = readingOrder(listNotes(board.id));
    return notes.length ? `${board.name}:\n${notes.map(describeNote).join("\n")}` : `${board.name} has no notes yet.`;
  },
};

export const boardAdd: Tool = {
  name: "board_add",
  // Stated, not left out (M1.15): what this returns is none of the private kinds, so the run stays as it was.
  privateOutput: false,
  description:
    "Put a sticky note on one of the user's boards. board is the board's name or number. A note is a few lines at " +
    `most (${NOTE_TEXT_MAX} characters): one objective or one thought per note, so call it once for each. ` +
    'Set "new_board": true only when the user asks for a board that does not exist yet; without it an unknown ' +
    "board name is refused, so a misspelt name never starts a second board.",
  argsSchema: `{ "board": string, "text": string, "color"?: ${COLORS}, "new_board"?: boolean }`,
  classify: classify("Add a note to a board"),
  checkPolicy: allow,
  run: async (a: any) => {
    const text = String(a?.text ?? a?.note ?? "").trim();
    if (!text) return 'ERROR: board_add needs "text".';
    if (text.length > NOTE_TEXT_MAX) return `ERROR: a note holds ${NOTE_TEXT_MAX} characters and this is ${text.length}. Split it into several notes.`;
    let color: NoteColor | undefined;
    try {
      color = pickColor(a?.color ?? a?.colour);
    } catch (e) {
      return `ERROR: ${e instanceof Error ? e.message : String(e)}`;
    }
    let board = boardOf(a?.board);
    let started = false;
    if (!board) {
      const name = String(a?.board ?? "").trim();
      if (a?.new_board !== true || !name) return name ? NO_BOARD(a?.board) : 'ERROR: board_add needs "board".';
      try {
        board = getBoard(addBoard(name))!;
        started = true;
      } catch (e) {
        return `ERROR: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    const id = addNote(board.id, { color, text });
    return `${started ? `Started the board "${board.name}". ` : ""}Added to ${board.name}: ${describeNote(getNote(id)!)}`;
  },
};

export const boardUpdate: Tool = {
  name: "board_update",
  // Stated, not left out (M1.15): what this returns is none of the private kinds, so the run stays as it was.
  privateOutput: false,
  description:
    "Change a sticky note by its id (board_read shows the ids): its text, its colour, or which board it is on. " +
    "It cannot delete a note; the user removes one on the Boards page.",
  argsSchema: `{ "id": number, "text"?: string, "color"?: ${COLORS}, "board"?: string }`,
  classify: classify("Change a note on a board"),
  checkPolicy: allow,
  run: async (a: any) => {
    const id = Number(String(a?.id ?? a?.note_id ?? "").replace("#", ""));
    if (!Number.isInteger(id) || !getNote(id)) return `No note #${a?.id ?? "?"}. board_read with a board shows valid ids.`;
    const text = a?.text === undefined || a?.text === null ? undefined : String(a.text).trim();
    if (text !== undefined && !text) return "ERROR: a note needs some text. The user removes a note on the Boards page.";
    if (text !== undefined && text.length > NOTE_TEXT_MAX) return `ERROR: a note holds ${NOTE_TEXT_MAX} characters and this is ${text.length}.`;
    let color: NoteColor | undefined;
    try {
      color = pickColor(a?.color ?? a?.colour);
    } catch (e) {
      return `ERROR: ${e instanceof Error ? e.message : String(e)}`;
    }
    let boardId: number | undefined;
    if (a?.board !== undefined && a?.board !== null && a?.board !== "") {
      const board = boardOf(a.board);
      if (!board) return NO_BOARD(a.board);
      boardId = board.id;
    }
    if (text === undefined && color === undefined && boardId === undefined) return "ERROR: board_update needs text, color or board to change.";
    // Only what this call changed is said back, never the note's other text: this tool does not pin the run.
    const n = updateNote(id, { boardId, color, text })!;
    const changed = [text !== undefined ? "text" : "", color !== undefined ? `colour (${n.color})` : "", boardId !== undefined ? `board (${getBoard(n.board_id)!.name})` : ""];
    return `Updated note #${id}: ${changed.filter(Boolean).join(", ")}.`;
  },
};
