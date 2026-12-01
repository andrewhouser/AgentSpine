import type { KeyboardEvent, PointerEvent, ReactNode } from "react";

import { useEffect, useRef, useState } from "react";

import type { Board, BoardNote, BoardPage } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog.tsx";
import list from "../ListPage/ListPage.module.css";
import { PageHeader } from "../PageHeader/PageHeader.tsx";
import { PromptDialog } from "../PromptDialog/PromptDialog.tsx";
import styles from "./BoardsView.module.css";

/** Which board was open last. In localStorage for the reason the menu order is: it describes this browser. */
const CHOSEN_KEY = "boards-chosen";
const readChosen = (): null | number => {
  try {
    const n = Number(localStorage.getItem(CHOSEN_KEY));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
};
const saveChosen = (id: number): void => {
  try {
    localStorage.setItem(CHOSEN_KEY, String(id));
  } catch {
    // storage blocked: the page opens on the first board next time
  }
};

/** What a new note says until it is typed over. The server refuses an empty note, so it cannot start blank. */
const NEW_NOTE = "New note";
/** How far an arrow key moves a note, and with Shift. */
const NUDGE = 20;
const NUDGE_FAR = 100;

const colorClass = (color: string): string => styles[color] ?? styles.yellow;
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

interface StickyProps {
  canvas: BoardPage["canvas"];
  colors: string[];
  /** Put the cursor in the text and select it: a note that was just made. */
  focus: boolean;
  note: BoardNote;
  onDelete: () => void;
  onMove: (x: number, y: number) => void;
  onPatch: (fields: { color?: string; text?: string }) => void;
}

const Sticky = ({ canvas, colors, focus, note, onDelete, onMove, onPatch }: StickyProps) => {
  const [text, setText] = useState(note.text);
  // Where the note is while it is being dragged. Nothing is sent until it is let go.
  const [held, setHeld] = useState<{ x: number; y: number } | null>(null);
  const grab = useRef<{ fromX: number; fromY: number; x: number; y: number } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!focus) return;
    area.current?.focus();
    area.current?.select();
  }, [focus]);

  const within = (x: number, y: number) => ({
    x: Math.min(Math.max(0, x), canvas.width - canvas.note),
    y: Math.min(Math.max(0, y), canvas.height - canvas.note),
  });

  const down = (e: PointerEvent<HTMLButtonElement>): void => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { fromX: e.clientX, fromY: e.clientY, x: note.x, y: note.y };
    setHeld({ x: note.x, y: note.y });
  };
  const move = (e: PointerEvent<HTMLButtonElement>): void => {
    const g = grab.current;
    if (g) setHeld(within(g.x + e.clientX - g.fromX, g.y + e.clientY - g.fromY));
  };
  const up = (): void => {
    if (grab.current && held && (held.x !== note.x || held.y !== note.y)) onMove(held.x, held.y);
    grab.current = null;
    setHeld(null);
  };
  const nudge = (e: KeyboardEvent<HTMLButtonElement>): void => {
    const by = e.shiftKey ? NUDGE_FAR : NUDGE;
    const step: Record<string, [number, number]> = { ArrowDown: [0, by], ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by] };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    const to = within(note.x + d[0], note.y + d[1]);
    if (to.x !== note.x || to.y !== note.y) onMove(to.x, to.y);
  };

  const saveText = (): void => {
    const next = text.trim();
    // Emptied by mistake is far more likely than "delete this", which has its own button.
    if (!next) return setText(note.text);
    if (next !== note.text) onPatch({ text: next });
  };

  const at = held ?? note;
  return (
    <div
      className={`${styles.note} ${colorClass(note.color)} ${held ? styles.held : ""}`}
      style={{ height: canvas.note, left: at.x, top: at.y, width: canvas.note, zIndex: held ? 100_000 : note.z }}
    >
      <button
        aria-label={`Move the note "${note.text.slice(0, 40)}". Drag it, or use the arrow keys.`}
        className={styles.grip}
        onKeyDown={nudge}
        onPointerCancel={up}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        type="button"
      />
      <textarea
        aria-label="Note"
        className={styles.text}
        maxLength={canvas.textMax}
        onBlur={saveText}
        onChange={(e) => setText(e.target.value)}
        ref={area}
        value={text}
      />
      <div className={styles.tools}>
        {colors.map((c) => (
          <button
            aria-label={`Make it ${c}`}
            aria-pressed={c === note.color}
            className={`${styles.swatch} ${colorClass(c)}`}
            key={c}
            onClick={() => c !== note.color && onPatch({ color: c })}
            title={c}
            type="button"
          />
        ))}
        <button aria-label="Remove this note" className={styles.remove} onClick={onDelete} title="Remove" type="button">
          ×
        </button>
      </div>
    </div>
  );
};

interface CanvasProps {
  /** Rename and delete, which belong to the board and so to the page. */
  actions: ReactNode;
  boardId: number;
  /** A note was added or removed, so the count on the board's tab is stale. */
  onCount: () => void;
}

const BoardCanvas = ({ actions, boardId, onCount }: CanvasProps) => {
  const [page, refresh, setPage] = useResource<BoardPage | null>(() => api.getBoard(boardId), null);
  const [color, setColor] = useState("yellow");
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState<null | number>(null);
  const [gone, setGone] = useState<BoardNote | null>(null);

  // The assistant can add a note from chat while this page sits open in another window.
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  if (!page) return <div className={list.empty}>Loading…</div>;

  const put = (notes: BoardNote[]): void => setPage({ ...page, notes });
  const attempt = async (work: () => Promise<void>): Promise<void> => {
    setError("");
    try {
      await work();
    } catch (err) {
      setError(message(err));
      refresh();
    }
  };

  const add = (at?: { x: number; y: number }): Promise<void> =>
    attempt(async () => {
      const note = await api.addBoardNote(boardId, { color, text: NEW_NOTE, ...at });
      put([...page.notes, note]);
      setFresh(note.id);
      onCount();
    });

  const change = (note: BoardNote, fields: { color?: string; text?: string; x?: number; y?: number }): Promise<void> => {
    // Shown at once, then replaced by what the server kept (its clamping, its stacking order).
    put(page.notes.map((n) => (n.id === note.id ? { ...n, ...fields } : n)));
    return attempt(async () => {
      const saved = await api.updateBoardNote(note.id, fields);
      setPage((cur) => (cur ? { ...cur, notes: cur.notes.map((n) => (n.id === saved.id ? saved : n)) } : cur));
    });
  };

  const remove = (note: BoardNote): Promise<void> => {
    put(page.notes.filter((n) => n.id !== note.id));
    return attempt(async () => {
      await api.deleteBoardNote(note.id);
      setGone(note);
      onCount();
    });
  };

  const restore = (note: BoardNote): Promise<void> =>
    attempt(async () => {
      const back = await api.addBoardNote(boardId, { color: note.color, text: note.text, x: note.x, y: note.y });
      setPage((cur) => (cur ? { ...cur, notes: [...cur.notes, back] } : cur));
      setGone(null);
      onCount();
    });

  return (
    <>
      <div className={styles.toolbar}>
        <button className={`${list.button} ${list.primary}`} onClick={() => void add()} type="button">
          Add note
        </button>
        <span className={styles.swatches}>
          <span className={styles.label}>New notes</span>
          {page.colors.map((c) => (
            <button
              aria-label={`New notes are ${c}`}
              aria-pressed={c === color}
              className={`${styles.swatch} ${styles.pick} ${colorClass(c)}`}
              key={c}
              onClick={() => setColor(c)}
              title={c}
              type="button"
            />
          ))}
        </span>
        <span className={styles.spacer} />
        {actions}
      </div>
      {error && (
        <div className={list.error} role="alert">
          {error}
        </div>
      )}
      {gone && (
        <div className={styles.undo}>
          Note removed.{" "}
          <button className={list.button} onClick={() => void restore(gone)} type="button">
            Undo
          </button>
        </div>
      )}
      <div className={styles.frame}>
        <div
          className={styles.canvas}
          onDoubleClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const box = e.currentTarget.getBoundingClientRect();
            void add({ x: e.clientX - box.left - page.canvas.note / 2, y: e.clientY - box.top - page.canvas.note / 2 });
          }}
          style={{ height: page.canvas.height, width: page.canvas.width }}
        >
          {page.notes.length === 0 && <div className={styles.hint}>Nothing here yet. Add a note, or double-click anywhere on the board.</div>}
          {page.notes.map((note) => (
            // Keyed by the text too, so a note the assistant reworded shows the new words and not this page's stale copy.
            <Sticky
              canvas={page.canvas}
              colors={page.colors}
              focus={fresh === note.id}
              key={`${note.id}:${note.text}`}
              note={note}
              onDelete={() => void remove(note)}
              onMove={(x, y) => void change(note, { x, y })}
              onPatch={(fields) => void change(note, fields)}
            />
          ))}
        </div>
      </div>
    </>
  );
};

/** Whiteboards of sticky notes: the same boards the assistant reads and adds to in chat. */
export const BoardsView = () => {
  const [boards, refresh] = useResource<Board[] | null>(() => api.listBoards(), null);
  const [chosen, setChosen] = useState<null | number>(readChosen);
  const [dialog, setDialog] = useState<"delete" | "new" | "rename" | null>(null);

  const active = boards?.find((b) => b.id === chosen) ?? boards?.[0] ?? null;
  const open = (id: number): void => {
    setChosen(id);
    saveChosen(id);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        subtitle="Sticky notes for what you want to keep in view, like a quarter's objectives. Ask in chat ('add this to the Train A board') or write them here."
        title="Boards"
      />
      <div className={styles.tabs} role="tablist">
        {boards?.map((b) => (
          <button
            aria-selected={b.id === active?.id}
            className={`${styles.tab} ${b.id === active?.id ? styles.tabOn : ""}`}
            key={b.id}
            onClick={() => open(b.id)}
            role="tab"
            type="button"
          >
            {b.name}
            <span className={styles.count}>{b.notes ?? 0}</span>
          </button>
        ))}
        <button className={styles.tab} onClick={() => setDialog("new")} type="button">
          + New board
        </button>
      </div>

      {boards !== null && !active && <div className={list.empty}>No boards yet. Start one for each thing you are tracking.</div>}
      {active && (
        <BoardCanvas
          actions={
            <>
              <button className={list.button} onClick={() => setDialog("rename")} type="button">
                Rename
              </button>
              <button className={list.button} onClick={() => setDialog("delete")} type="button">
                Delete board
              </button>
            </>
          }
          boardId={active.id}
          key={active.id}
          onCount={refresh}
        />
      )}

      {dialog === "new" && (
        <PromptDialog
          label="Board name"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            open((await api.addBoard(name)).id);
            refresh();
          }}
          placeholder="Train A objectives"
          submitLabel="Create"
          title="New board"
        />
      )}
      {dialog === "rename" && active && (
        <PromptDialog
          initial={active.name}
          label="Board name"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api.renameBoard(active.id, name);
            refresh();
          }}
          title="Rename board"
        />
      )}
      {dialog === "delete" && active && (
        <ConfirmDialog
          confirmLabel="Delete board"
          danger
          message={`"${active.name}" and the ${active.notes ?? 0} ${active.notes === 1 ? "note" : "notes"} on it are removed for good.`}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api.deleteBoard(active.id);
            refresh();
          }}
          title="Delete this board?"
        />
      )}
    </div>
  );
};
