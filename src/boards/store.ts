/**
 * Boards: whiteboards of sticky notes, for things worth keeping in view that are not to-dos.
 *
 * The first use was a quarter's planning objectives, one board per team (2026-12-01). A task has a
 * due time and gets ticked off; an objective is neither due on a day nor done in one sitting, so it
 * sat badly on the Tasks list, and `goals.md` is a standing instruction no tool may write. A board is
 * just named, and a note is just text, a colour and a place: no status, no due time, no nudges. If a
 * note needs a deadline it is a task.
 *
 * Same SQLite file as everything else, like tasks. The numbers (sizes, limits, the colours) live
 * here so the tools, the API and both clients agree on them.
 */
import { rawDb } from "../memory/store.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS boards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS board_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'yellow',
    x REAL NOT NULL DEFAULT 0,
    y REAL NOT NULL DEFAULT 0,
    z INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_board_notes_board ON board_notes (board_id);
`);

const now = () => new Date().toISOString();

/** The sticky colours. The first is the default; the clients draw each from its own name. */
export const NOTE_COLORS = ["yellow", "pink", "blue", "green", "orange", "purple"] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];

/** A note is a square of this many canvas units; the web draws one unit as one CSS pixel. */
export const NOTE_SIZE = 180;
/** The canvas. Wide enough for about ten notes across, which is more than a board should hold in a row. */
export const BOARD_WIDTH = 2400;
export const BOARD_HEIGHT = 1600;
/** A sticky is a few lines. Anything longer is a document and belongs in a file. */
export const NOTE_TEXT_MAX = 500;
export const BOARD_NAME_MAX = 80;
/** A note added without a place (by the assistant, or from the phone) fills rows this wide. */
const AUTO_COLUMNS = 5;
const AUTO_GAP = 20;

export interface BoardRow {
  created: string;
  id: number;
  name: string;
  updated: string;
}

/** A board with how many notes are on it, for the list. */
export interface BoardSummary extends BoardRow {
  notes: number;
}

export interface NoteRow {
  board_id: number;
  color: NoteColor;
  created: string;
  id: number;
  text: string;
  updated: string;
  x: number;
  y: number;
  /** Stacking order: the note moved or written last sits on top. */
  z: number;
}

export const colorOf = (raw: unknown): NoteColor | undefined => NOTE_COLORS.find((c) => c === String(raw ?? "").trim().toLowerCase());

const cleanName = (raw: string): string => raw.replace(/\s+/g, " ").trim().slice(0, BOARD_NAME_MAX);
const cleanText = (raw: string): string => raw.trim().slice(0, NOTE_TEXT_MAX);
const clamp = (n: number, max: number): number => (Number.isFinite(n) ? Math.min(Math.max(0, Math.round(n)), max) : 0);
const clampX = (x: number): number => clamp(x, BOARD_WIDTH - NOTE_SIZE);
const clampY = (y: number): number => clamp(y, BOARD_HEIGHT - NOTE_SIZE);

// --- boards ---

export const getBoard = (id: number): BoardRow | undefined =>
  rawDb.prepare("SELECT * FROM boards WHERE id = ?").get(id) as BoardRow | undefined;

/** By name, ignoring case and spacing, so "train a" finds "Train A". */
export const findBoard = (name: string): BoardRow | undefined =>
  rawDb.prepare("SELECT * FROM boards WHERE lower(name) = ? ORDER BY id LIMIT 1").get(cleanName(name).toLowerCase()) as BoardRow | undefined;

/** In the order they were made, so the tabs do not shuffle as boards are edited. */
export const listBoards = (): BoardSummary[] =>
  rawDb
    .prepare("SELECT b.*, (SELECT COUNT(*) FROM board_notes n WHERE n.board_id = b.id) AS notes FROM boards b ORDER BY b.id")
    .all() as unknown as BoardSummary[];

/** Refuses an empty name and a name already taken: two boards with one name cannot be told apart in chat. */
export const addBoard = (name: string): number => {
  const clean = cleanName(name);
  if (!clean) throw new Error("a board needs a name");
  if (findBoard(clean)) throw new Error(`there is already a board called "${clean}"`);
  const ts = now();
  return Number(rawDb.prepare("INSERT INTO boards (name, created, updated) VALUES (?,?,?)").run(clean, ts, ts).lastInsertRowid);
};

export const renameBoard = (id: number, name: string): BoardRow | undefined => {
  if (!getBoard(id)) return undefined;
  const clean = cleanName(name);
  if (!clean) throw new Error("a board needs a name");
  const taken = findBoard(clean);
  if (taken && taken.id !== id) throw new Error(`there is already a board called "${clean}"`);
  rawDb.prepare("UPDATE boards SET name = ?, updated = ? WHERE id = ?").run(clean, now(), id);
  return getBoard(id);
};

/** The board and every note on it. */
export const deleteBoard = (id: number): boolean => {
  rawDb.prepare("DELETE FROM board_notes WHERE board_id = ?").run(id);
  return rawDb.prepare("DELETE FROM boards WHERE id = ?").run(id).changes > 0;
};

const touchBoard = (id: number): void => {
  rawDb.prepare("UPDATE boards SET updated = ? WHERE id = ?").run(now(), id);
};

// --- notes ---

export const getNote = (id: number): NoteRow | undefined =>
  rawDb.prepare("SELECT * FROM board_notes WHERE id = ?").get(id) as NoteRow | undefined;

/** Bottom of the stack first, which is the order to draw them in. */
export const listNotes = (boardId: number): NoteRow[] =>
  rawDb.prepare("SELECT * FROM board_notes WHERE board_id = ? ORDER BY z, id").all(boardId) as unknown as NoteRow[];

const topZ = (boardId: number): number =>
  Number((rawDb.prepare("SELECT COALESCE(MAX(z), 0) AS z FROM board_notes WHERE board_id = ?").get(boardId) as { z: number }).z);

/**
 * Where a note lands when nobody placed it: the first free cell of a grid read left to right, top to
 * bottom. A cell is free when no note's corner is within half a note of it, so notes dragged slightly
 * off the grid still hold their cell. With every cell taken it goes at the bottom right, overlapping,
 * and the board is by then too full to care.
 */
export const freeSpot = (boardId: number): { x: number; y: number } => {
  const taken = listNotes(boardId);
  const step = NOTE_SIZE + AUTO_GAP;
  const rows = Math.floor((BOARD_HEIGHT - AUTO_GAP) / step);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < AUTO_COLUMNS; col++) {
      const x = AUTO_GAP + col * step;
      const y = AUTO_GAP + row * step;
      if (!taken.some((n) => Math.abs(n.x - x) < NOTE_SIZE / 2 && Math.abs(n.y - y) < NOTE_SIZE / 2)) return { x, y };
    }
  }
  return { x: clampX(BOARD_WIDTH), y: clampY(BOARD_HEIGHT) };
};

export interface NewNote {
  color?: NoteColor;
  text: string;
  /** Both or neither: a note with half a place is put in the next free spot. */
  x?: number;
  y?: number;
}

export const addNote = (boardId: number, n: NewNote): number => {
  if (!getBoard(boardId)) throw new Error(`no board #${boardId}`);
  const text = cleanText(n.text);
  if (!text) throw new Error("a note needs some text");
  const placed = Number.isFinite(n.x) && Number.isFinite(n.y);
  const at = placed ? { x: clampX(n.x!), y: clampY(n.y!) } : freeSpot(boardId);
  const ts = now();
  const r = rawDb
    .prepare("INSERT INTO board_notes (board_id, text, color, x, y, z, created, updated) VALUES (?,?,?,?,?,?,?,?)")
    .run(boardId, text, n.color ?? NOTE_COLORS[0], at.x, at.y, topZ(boardId) + 1, ts, ts);
  touchBoard(boardId);
  return Number(r.lastInsertRowid);
};

export interface NotePatch {
  /** Move the note to another board. It lands in that board's next free spot unless x and y come with it. */
  boardId?: number;
  color?: NoteColor;
  text?: string;
  x?: number;
  y?: number;
}

export const updateNote = (id: number, p: NotePatch): NoteRow | undefined => {
  const cur = getNote(id);
  if (!cur) return undefined;
  const text = p.text === undefined ? cur.text : cleanText(p.text);
  if (!text) throw new Error("a note needs some text");
  const boardId = p.boardId ?? cur.board_id;
  if (!getBoard(boardId)) throw new Error(`no board #${boardId}`);
  const moved = boardId !== cur.board_id;
  const placed = Number.isFinite(p.x) && Number.isFinite(p.y);
  const at = placed ? { x: clampX(p.x!), y: clampY(p.y!) } : moved ? freeSpot(boardId) : { x: cur.x, y: cur.y };
  // Whatever was touched last comes to the top, as a real sticky does when it is picked up.
  const z = moved || placed ? topZ(boardId) + 1 : cur.z;
  rawDb
    .prepare("UPDATE board_notes SET board_id = ?, text = ?, color = ?, x = ?, y = ?, z = ?, updated = ? WHERE id = ?")
    .run(boardId, text, p.color ?? cur.color, at.x, at.y, z, now(), id);
  touchBoard(boardId);
  if (moved) touchBoard(cur.board_id);
  return getNote(id);
};

export const deleteNote = (id: number): boolean => {
  const cur = getNote(id);
  if (!cur) return false;
  touchBoard(cur.board_id);
  return rawDb.prepare("DELETE FROM board_notes WHERE id = ?").run(id).changes > 0;
};

/** One line per note, for the model. Reading order: top to bottom, then left to right. */
export const describeNote = (n: NoteRow): string => `#${n.id} [${n.color}] ${n.text.replace(/\s*\n\s*/g, " / ")}`;

export const readingOrder = (notes: NoteRow[]): NoteRow[] =>
  [...notes].sort((a, b) => Math.round(a.y / NOTE_SIZE) - Math.round(b.y / NOTE_SIZE) || a.x - b.x || a.id - b.id);
