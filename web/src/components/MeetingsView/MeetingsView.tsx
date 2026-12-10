/**
 * Meetings — the live transcript, and everything recorded before it.
 *
 * ## Why this is its own section and not a button inside a project
 *
 * There is one microphone. "Is something recording right now" is a fact about the machine,
 * not about any project, and a Record button living inside each project view would let you
 * press two of them. Capture is global; *filing* is per-project, which is the dropdown on
 * each finished meeting.
 *
 * ## Assign after, not before
 *
 * The dropdown on each meeting's row stays available afterwards, because
 * you often do not know which project a meeting was about until it is over. Choosing one on
 * a finished meeting is what indexes its transcript into that project. The selector beside the
 * Record button only presets the next recording, and says so: it used to read just "Project",
 * and changing it with a finished meeting open looked like a filing that silently did nothing.
 *
 * ## Why the rejected work items are on screen
 *
 * Extraction proposes work items; a strict second pass throws most of them out. The thrown-out
 * ones are listed here, greyed, with the reason. It would look tidier to show only survivors,
 * and it would be the wrong call: measured on a real recording the first pass was wrong 5
 * times out of 5, and a UI that hides that is asking you to trust a number you cannot see.
 * The rejects are also the fastest way to notice the verifier has started rejecting real work.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import type { HistoryLine, MeetingMark } from "../../lib/moments.ts";
import type {
  AudioDevices,
  ChatMessage,
  CoachAnswer,
  ContextCard,
  ContextCards,
  Meeting,
  MeetingEvent,
  MeetingExtraction,
  MeetingQuestion,
  MeetingSegment,
  MeetingSpeaker,
  MeetingWorkItem,
  Project,
} from "../../lib/types.ts";
import type { Whisper } from "../../lib/whispers.ts";

import { useMeetingStream } from "../../hooks/useMeetingStream.ts";
import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { markLine, placeMarks } from "../../lib/moments.ts";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog.tsx";
import { ImportRecording } from "../ImportRecording/ImportRecording.tsx";
import { ChatThread, MeetingChat } from "../MeetingChat/MeetingChat.tsx";
import { MeetingCloseout, MeetingRunbook } from "../MeetingCloseout/MeetingCloseout.tsx";
import { MeetingQuestions } from "../MeetingQuestions/MeetingQuestions.tsx";
import { WhisperCloseout, WhisperLine } from "../MeetingWhispers/MeetingWhispers.tsx";
import { PageHeader } from "../PageHeader/PageHeader.tsx";
import { PromptDialog } from "../PromptDialog/PromptDialog.tsx";
import { MomentLink } from "../Sources/Sources.tsx";
import { TagDialog } from "../TagDialog/TagDialog.tsx";
import styles from "./MeetingsView.module.css";
import { KnownVoicesDialog, VoiceSuggestions } from "./VoiceSuggestions.tsx";

const NO_MEETINGS: Meeting[] = [];
const NO_DEVICES: AudioDevices = { allowed: [], devices: [], enabled: false };

const clock = (ms: number): string => {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
};

const when = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", hour: "numeric", minute: "2-digit", month: "short" });

/** Plain-English reason a candidate never reached the queue. */
const REJECTION: Record<string, string> = {
  "already-done": "already done",
  dismissed: "you said not a to-do",
  "not-a-task": "not a task",
  unanchored: "quote not in the transcript",
  unverified: "not checked",
};

interface MeetingDetail {
  chat: ChatMessage[];
  extraction: MeetingExtraction | null;
  marks: MeetingMark[];
  questions: MeetingQuestion[];
  segments: MeetingSegment[];
  speakers: MeetingSpeaker[];
  workItems: MeetingWorkItem[];
}

const NO_DETAIL: MeetingDetail = { chat: [], extraction: null, marks: [], questions: [], segments: [], speakers: [], workItems: [] };

/** A meeting and the moments marked in it. The marks are extra: without them the meeting still opens. */
const fetchDetail = async (id: number): Promise<MeetingDetail> => {
  const [{ chat, extraction, questions, segments, speakers, workItems }, marks] = await Promise.all([
    api.meeting(id),
    api.meetingMarks(id).catch(() => [] as MeetingMark[]),
  ]);
  return { chat: chat ?? [], extraction, marks, questions: questions ?? [], segments, speakers: speakers ?? [], workItems };
};

/**
 * One to-do on "To-dos found" (section 15, R12): the words and owner can be fixed first, because the
 * meeting's phrasing is rarely the task's best title. Add puts it on Tasks; Not a to-do keeps the row,
 * and offers a reason without demanding one, as rejecting an approval does. Unlike that one, this reason
 * stays with the meeting and teaches nothing.
 */
const TodoReview = ({ item, onAnswered }: { item: MeetingWorkItem; onAnswered: (items: MeetingWorkItem[]) => void }) => {
  const [task, setTask] = useState(item.task);
  const [owner, setOwner] = useState(item.owner ?? "");
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const answer = async (action: "add" | "dismiss"): Promise<void> => {
    setBusy(true);
    setError("");
    try {
      const r = await api.answerWorkItem(item.meeting_id, item.id, { action, owner: owner.trim() || null, task, ...(action === "dismiss" ? { reason } : {}) });
      onAnswered(r.workItems);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <li className={`${styles.item} ${styles.todo}`}>
      <input aria-label="To-do" className={styles.todoTask} disabled={busy} onChange={(e) => setTask(e.target.value)} value={task} />
      <input aria-label="Whose it is" className={styles.todoOwner} disabled={busy} onChange={(e) => setOwner(e.target.value)} placeholder="whose" value={owner} />
      {item.quote && (
        <span className={styles.quote}>
          {clock(item.start_ms ?? 0)} · “{item.quote}”
        </span>
      )}
      <span className={styles.todoActions}>
        {dismissing ? (
          <>
            <input
              aria-label="Why is this not a to-do? Optional"
              autoFocus
              className={styles.todoTask}
              disabled={busy}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) void answer("dismiss");
                if (e.key === "Escape") setDismissing(false);
              }}
              placeholder="Why not? (optional, kept with this meeting only)"
              value={reason}
            />
            <button className={styles.todoSkip} disabled={busy} onClick={() => void answer("dismiss")} type="button">
              Not a to-do
            </button>
            <button className={styles.todoSkip} disabled={busy} onClick={() => setDismissing(false)} type="button">
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className={styles.todoAdd} disabled={busy || !task.trim()} onClick={() => void answer("add")} type="button">
              Add to tasks
            </button>
            <button className={styles.todoSkip} disabled={busy} onClick={() => setDismissing(true)} type="button">
              Not a to-do
            </button>
          </>
        )}
        {error && <span className={styles.hint}>{error}</span>}
      </span>
    </li>
  );
};

/** Words with the marks that fall in them, each in front of the line being said when it was made (R4). */
const MarkedText = ({ marksAt, segments }: { marksAt: Map<number, MeetingMark[]>; segments: MeetingSegment[] }) =>
  segments.map((s, i) => (
    <Fragment key={s.id}>
      {i > 0 && " "}
      <MarkChips marks={marksAt.get(s.id)} />
      {s.text}
    </Fragment>
  ));

const MarkChips = ({ marks }: { marks: MeetingMark[] | undefined }) =>
  marks?.map((k) => (
    <Fragment key={k.id}>
      <span className={styles.markChip}>{markLine(k.atMs)}</span>{" "}
    </Fragment>
  ));

/** The marks by the transcript line they go in front of. `TAIL` holds those after the last line. */
const TAIL = -1;
const marksBySegment = (segments: MeetingSegment[], marks: MeetingMark[]): Map<number, MeetingMark[]> => {
  const at = new Map<number, MeetingMark[]>();
  const places = placeMarks(segments.map((s) => s.end_ms), marks.map((k) => k.atMs));
  for (const [i, mark] of marks.entries()) {
    const key = segments[places[i]]?.id ?? TAIL;
    at.set(key, [...(at.get(key) ?? []), mark]);
  }
  return at;
};

interface Turn {
  segments: MeetingSegment[];
  speaker: null | number;
  speakerName: null | string;
}

/** A colour per distinct name, in order of first appearance, so one person is one colour. */
const voiceOf = (turns: Turn[], turn: Turn): number => {
  const names = [...new Set(turns.filter((t) => t.speaker !== null).map((t) => t.speakerName))];
  return names.indexOf(turn.speakerName) % 6;
};

/** Consecutive sentences by the same speaker read as one paragraph under their name. */
const toTurns = (segments: MeetingSegment[]): Turn[] => {
  const turns: Turn[] = [];
  for (const s of segments) {
    const last = turns.at(-1);
    const speaker = s.speaker ?? null;
    // By name, not index: two detected voices you have both called "Julie" are one person.
    if (last && speaker !== null && last.speakerName === (s.speaker_name ?? null)) last.segments.push(s);
    else turns.push({ segments: [s], speaker, speakerName: s.speaker_name ?? null });
  }
  return turns;
};

/**
 * The sidecar: what we already know about whatever is being said right now.
 *
 * Retrieval only — three rankings, no generation. Generation runs at 35 tok/s on this
 * hardware, which is fine for one deliberate ask and impossible for a panel that refreshes
 * while people are talking.
 *
 * **A card with nothing strong in it renders as nothing.** No placeholder, no "no results",
 * no least-irrelevant chunk padded out to three. A ranking always returns something, so a
 * card that always has content teaches you to stop reading it; a card that is usually empty
 * and occasionally right is worth the glance. That is also why the whole strip disappears
 * rather than sitting there empty.
 */
const CardGroup = ({ cards, title }: { cards: ContextCard[]; title: string }) => {
  if (!cards.length) return null;
  return (
    <div className={styles.cardGroup}>
      <h4 className={styles.cardHead}>{title}</h4>
      {cards.map((card) => (
        <div className={styles.card} key={`${card.source}-${card.text.slice(0, 24)}`}>
          <p className={styles.cardText}>{card.text}</p>
          <span className={styles.cardSource}>{card.source}</span>
        </div>
      ))}
    </div>
  );
};

/**
 * The coaching answer.
 *
 * Rendered as notes and never as prose to recite. Five seconds is a long silence and reading
 * off a second screen is visible on camera, so the useful shape is the one you would have
 * written on a card beforehand — a number, a name, a decision already made — not a sentence
 * to say. The question it answered is shown underneath because the transcript is rough, and
 * an answer to a misheard question should be obvious at a glance rather than puzzling.
 */
const CoachPanel = ({ answer, coaching }: { answer: CoachAnswer | null; coaching: boolean }) => {
  if (!coaching && !answer) return null;
  return (
    <div className={styles.coach}>
      <h4 className={styles.coachHead}>
        Notes
        {answer && !coaching && <span className={styles.coachTime}>{(answer.elapsedMs / 1000).toFixed(1)}s</span>}
      </h4>
      {coaching && <p className={styles.waiting}>thinking — about five seconds…</p>}
      {answer && (
        <>
          <div className={styles.coachNotes}>{answer.notes || "nothing on this."}</div>
          {answer.question && <p className={styles.coachQuestion}>answering: “{answer.question}”</p>}
        </>
      )}
    </div>
  );
};

interface SidecarProps {
  answer: CoachAnswer | null;
  cards: ContextCards | null;
  chat: ChatMessage[];
  chatBusy: boolean;
  coaching: boolean;
  onAsk: (question: string) => Promise<void>;
  onCoach: () => void;
  projectId: null | number;
  /** The newest line offered unasked, if any (section 18, W6). */
  whisper: null | Whisper;
}

const Sidecar = ({ answer, cards, chat, chatBusy, coaching, onAsk, onCoach, projectId, whisper }: SidecarProps) => {
  const total = cards ? cards.documents.length + cards.meetings.length + cards.memories.length : 0;
  // By id, so the next line shows even though this one was waved away, and a reconnect that
  // replays the same line does not bring it back.
  const [dismissed, setDismissed] = useState<null | number>(null);

  return (
    <aside className={styles.sidecar}>
      <WhisperLine onDismiss={() => setDismissed(whisper?.id ?? null)} whisper={whisper && whisper.id !== dismissed ? whisper : null} />
      <div className={styles.sidecarTop}>
        <h3 className={styles.sidecarHead}>Context</h3>
        <button className={styles.coachButton} disabled={coaching} onClick={onCoach} type="button">
          {coaching ? "Thinking…" : "Help me"}
          <kbd className={styles.kbd}>⌘/</kbd>
        </button>
      </div>

      <CoachPanel answer={answer} coaching={coaching} />
      <MeetingChat busy={coaching} messages={chat} onAsk={onAsk} pending={chatBusy} />
      {total === 0 && (
        <p className={styles.waiting}>
          {cards === null
            ? "listening — context appears once there is something to search on…"
            : "nothing relevant to what is being said right now."}
        </p>
      )}
      {cards && (
        <>
          <CardGroup cards={cards.meetings} title="Said before" />
          <CardGroup cards={cards.documents} title="In the project" />
          <CardGroup cards={cards.memories} title="Remembered" />
        </>
      )}
      {projectId === null && (
        <p className={styles.hint}>
          No project assigned, so only memories are searched. Pick one above to include this
          project's documents and earlier meetings.
        </p>
      )}
    </aside>
  );
};

interface ExtractionPanelProps {
  busy: boolean;
  detail: MeetingDetail;
  onExtract: () => void;
  onWorkItems: (items: MeetingWorkItem[]) => void;
}

/**
 * What was made of the transcript.
 *
 * Note what is absent: the model's own confidence in any of this. It reports one, it reported
 * `high` on five consecutive wrong answers, and a number that survives being wrong every time
 * is worse than no number — a reader will spend trust on it.
 */
const NO_STATUS = null;

const ExtractionPanel = ({ busy, detail, onExtract, onWorkItems }: ExtractionPanelProps) => {
  // Older work items (before 2026-11-27) were asked about in the AgentSpine thread, like any approval.
  const [status] = useResource(api.status, NO_STATUS);
  const { extraction, segments, workItems } = detail;
  const review = workItems.filter((w) => w.verdict === "review");
  const queued = workItems.filter((w) => w.verdict === "queued");
  const filed = workItems.filter((w) => w.verdict === "filed");
  const rejected = workItems.filter((w) => w.verdict !== "review" && w.verdict !== "queued" && w.verdict !== "filed");

  if (!extraction) {
    return segments.length ? (
      <div className={styles.extraction}>
        <button className={styles.extract} disabled={busy} onClick={onExtract} type="button">
          Extract work items
        </button>
        <span className={styles.hint}>
          Runs locally. A summary and decisions are saved; the to-dos it finds wait here for you, and only the ones you add go on Tasks.
        </span>
      </div>
    ) : null;
  }

  return (
    <div className={styles.extraction}>
      {extraction.status === "running" && <p className={styles.waiting}>extracting — about a minute per half hour…</p>}
      {extraction.status === "failed" && (
        <p className={styles.problem}>Extraction failed: {extraction.note}. The transcript is unaffected.</p>
      )}

      {extraction.summary && <p className={styles.summary}>{extraction.summary}</p>}

      {extraction.topics.length > 0 && (
        <div className={styles.topics}>
          {extraction.topics.map((topic) => (
            <span className={styles.topic} key={topic}>
              {topic}
            </span>
          ))}
        </div>
      )}

      {extraction.decisions.length > 0 && (
        <>
          <h3 className={styles.extractHead}>Decisions</h3>
          <ul className={styles.list}>
            {extraction.decisions.map((d) => (
              <li className={styles.item} key={d.text}>
                {d.text}
                {d.quote && (
                  <span className={styles.quote}>
                    {clock(d.start_ms)} · “{d.quote}”
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {review.length > 0 && (
        <>
          <h3 className={styles.extractHead}>
            To-dos found <span className={styles.hint}>nothing goes on Tasks until you add it</span>
          </h3>
          <ul className={styles.list}>
            {review.map((w) => (
              <TodoReview item={w} key={w.id} onAnswered={onWorkItems} />
            ))}
          </ul>
        </>
      )}

      {queued.length > 0 && (
        <>
          <h3 className={styles.extractHead}>
            Work items awaiting your approval{" "}
            {status?.inbox ? (
              <a className={styles.queueLink} href={`/c/${status.inbox}`}>
                Answer in AgentSpine →
              </a>
            ) : null}
          </h3>
          <ul className={styles.list}>
            {queued.map((w) => (
              <li className={styles.item} key={w.id}>
                {w.task}
                {w.owner && <span className={styles.owner}>{w.owner}</span>}
                {w.quote && (
                  <span className={styles.quote}>
                    {clock(w.start_ms ?? 0)} · “{w.quote}”
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {filed.length > 0 && (
        <>
          <h3 className={styles.extractHead}>
            Added to your tasks <a className={styles.queueLink} href="/tasks">Tasks →</a>
          </h3>
          <ul className={styles.list}>
            {filed.map((w) => (
              <li className={styles.item} key={w.id}>
                {w.task}
                {w.owner && <span className={styles.owner}>{w.owner}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      {rejected.length > 0 && (
        <>
          <h3 className={styles.extractHead}>
            Proposed and rejected <span className={styles.hint}>kept so the error rate stays visible</span>
          </h3>
          <ul className={`${styles.list} ${styles.rejects}`}>
            {rejected.map((w) => (
              <li className={styles.item} key={w.id}>
                {w.task}
                <span className={styles.verdict}>{REJECTION[w.verdict] ?? w.verdict}</span>
                {w.verdict_note && <span className={styles.quote}>{w.verdict_note}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      {extraction.status === "done" && (
        <div className={styles.extractFoot}>
          <span className={styles.hint}>
            {extraction.note} · {(extraction.elapsed_ms / 1000).toFixed(0)}s · {extraction.model}
          </span>
          <button className={styles.extract} disabled={busy} onClick={onExtract} type="button">
            Re-run
          </button>
        </div>
      )}
    </div>
  );
};

/** The one-off question dialogs a meeting row can open (tags have their own state). */
type MeetingDialog =
  | { id: number; kind: "dropAudio" }
  | { id: number; kind: "reprocess" }
  | { kind: "deleteMeeting"; meeting: Meeting }
  | { kind: "rename"; meeting: Meeting }
  | { kind: "speaker"; meetingId: number; name: null | string; speaker: number }
  | { kind: "voices" };

interface MeetingsViewProps {
  /** Opened straight to one meeting, from its "To-dos found" card on Today (section 15, R12). */
  initialId?: null | number;
  projects: Project[];
}

export const MeetingsView = ({ initialId = null, projects }: MeetingsViewProps) => {
  const [meetings, reloadMeetings] = useResource(api.listMeetings, NO_MEETINGS);
  const [devices] = useResource(api.meetingDevices, NO_DEVICES);
  const [chosenDevice, setDevice] = useState<string>("");
  const [projectId, setProjectId] = useState<null | number>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<null | string>(null);
  const [open, setOpen] = useState<null | number>(initialId);
  const [filterTags, setFilterTags] = useState<string[]>([]);
  const [tagging, setTagging] = useState<Meeting | null>(null);
  const [dialog, setDialog] = useState<MeetingDialog | null>(null);
  const [detail, setDetail] = useState<MeetingDetail>(NO_DETAIL);
  // Fixed at mount: "has this recording expired" is judged against when you opened the page.
  const [openedAt] = useState(() => Date.now());

  const load = useCallback(async (id: number): Promise<void> => {
    setDetail(await fetchDetail(id));
  }, []);

  // Opened from Today's "To-dos found" card: load that meeting's detail once.
  useEffect(() => {
    if (initialId === null) return;
    let cancelled = false;
    void fetchDetail(initialId).then((next) => {
      if (!cancelled) setDetail(next);
    });
    return () => {
      cancelled = true;
    };
  }, [initialId]);

  // Extraction finishes minutes after the meeting does, so it arrives on the stream rather
  // than on a click. Reloading only the meeting that is open keeps a background extraction
  // of some other meeting from yanking the panel being read.
  const onStatus = useCallback(
    (event: MeetingEvent) => {
      reloadMeetings();
      if (event.kind === "extraction" && event.meetingId === open) void load(event.meetingId);
    },
    [load, open, reloadMeetings],
  );
  const live = useMeetingStream(onStatus);
  const tail = useRef<HTMLDivElement>(null);

  const recording = live.status === "recording";
  const allowed = devices.devices.filter((d) => d.allowed);

  // The selection defaults to the first allowlisted device, derived rather than stored. An
  // effect that setState'd a default would render once with an empty select and again with
  // the real one, and would fight the user's choice every time the device list refetched.
  const device = chosenDevice || allowed[0]?.name || "";

  // Follow the transcript as it grows, the way a terminal does.
  useEffect(() => {
    tail.current?.scrollIntoView({ block: "end" });
  }, [live.lines.length]);

  const start = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await api.startMeeting(device, projectId);
      reloadMeetings();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const stop = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.stopMeeting();
      reloadMeetings();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openMeeting = async (id: number): Promise<void> => {
    if (open === id) return setOpen(null);
    setOpen(id);
    setDetail(NO_DETAIL);
    await load(id);
  };

  const askNow = useCallback(
    async (question: string): Promise<void> => {
      if (live.meetingId === null) throw new Error("nothing is recording");
      try {
        await api.askMeetingChat(live.meetingId, question);
      } catch (err) {
        // A 429 means the model is mid-answer; say so in words rather than a status code.
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(
          /already working/i.test(message) ? "Still working on the last one — try again in a moment." : message,
          { cause: err },
        );
      }
    },
    [live.meetingId],
  );

  const coachNow = useCallback((): void => {
    if (live.meetingId === null || !recording || live.coaching) return;
    // Fire and forget: the answer arrives on the stream. A 429 means one is already running,
    // which the disabled button already says, so there is nothing to report here.
    void api.coachMeeting(live.meetingId).catch(() => {});
  }, [live.coaching, live.meetingId, recording]);

  /**
   * ⌘/ (Ctrl+/ elsewhere) asks for notes.
   *
   * Bound on the window rather than a focused element, because the whole point is that you
   * press it while looking at the room and not at the browser. Ignored while a field has
   * focus so that typing a project name or a meeting title never fires it.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "/" || !(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      const typing =
        target?.isContentEditable ||
        ["INPUT", "SELECT", "TEXTAREA"].includes(target?.tagName ?? "");
      if (typing) return;
      e.preventDefault();
      coachNow();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [coachNow]);

  const extract = async (id: number): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await api.extractMeeting(id);
      await load(id);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rename = async (id: number, title: string): Promise<void> => {
    await api.setMeetingTitle(id, title);
    reloadMeetings();
  };

  const renameSpeaker = async (meetingId: number, speaker: number, name: string): Promise<void> => {
    await api.setSpeakerName(meetingId, speaker, name);
    await load(meetingId);
  };

  const saveTags = async (id: number, tags: string[]): Promise<void> => {
    await api.setMeetingTags(id, tags);
    reloadMeetings();
  };

  const toggleFilter = (tag: string): void =>
    setFilterTags((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));

  const allTags = [...new Set(meetings.flatMap((m) => m.tags ?? []))].sort();
  // A meeting must carry every selected tag, matching what the assistant's meeting_list does.
  const shown = meetings.filter((m) => filterTags.every((t) => (m.tags ?? []).includes(t)));

  const reprocess = async (id: number, people: string): Promise<void> => {
    const n = Number(people);
    await api.reprocessMeeting(id, Number.isInteger(n) && n > 0 ? n : undefined);
    reloadMeetings();
  };

  const dropAudio = async (id: number): Promise<void> => {
    await api.deleteMeetingAudio(id);
    reloadMeetings();
  };

  const removeMeeting = async (id: number): Promise<void> => {
    try {
      await api.deleteMeeting(id);
      setProblem(null);
      if (open === id) setOpen(null);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
    reloadMeetings();
  };

  // Filing indexes the meeting into a project, so it asks what the project should keep. Taking a
  // meeting out of a project needs no question.
  const [filing, setFiling] = useState<{ id: number; projectId: number } | null>(null);
  // The PATCH waits for the transcript to be embedded, so it can take a while. Until the list
  // comes back the dropdown holds the choice: snapping to the old project read as "nothing happened".
  const [savingProject, setSavingProject] = useState<{ done: boolean; id: number; projectId: null | number } | null>(null);
  const [filingProblem, setFilingProblem] = useState<{ id: number; message: string } | null>(null);

  // Only a new list settles it; `done` flipping must not clear the choice before that list lands.
  const [seenMeetings, setSeenMeetings] = useState(meetings);
  if (meetings !== seenMeetings) {
    setSeenMeetings(meetings);
    if (savingProject?.done) setSavingProject(null);
  }

  const saveProject = async (id: number, target: null | number, keepTranscript?: boolean): Promise<void> => {
    setFiling(null);
    setFilingProblem(null);
    setSavingProject({ done: false, id, projectId: target });
    try {
      await api.setMeetingProject(id, target, keepTranscript);
      setSavingProject({ done: true, id, projectId: target });
    } catch (err) {
      // The server stores the project before it indexes, so a failure can still have moved it.
      // Reloading below shows whichever is true.
      setSavingProject(null);
      setFilingProblem({ id, message: err instanceof Error ? err.message : String(err) });
    }
    reloadMeetings();
    if (open === id) await load(id);
  };

  const assign = async (m: Meeting, value: string): Promise<void> => {
    const target = value === "" ? null : Number(value);
    if (target === m.project_id) {
      setFiling(null);
      return;
    }
    if (target === null) {
      await saveProject(m.id, null);
      return;
    }
    setFiling({ id: m.id, projectId: target });
  };

  const file = async (keepTranscript: boolean): Promise<void> => {
    if (!filing) return;
    await saveProject(filing.id, filing.projectId, keepTranscript);
  };

  const changeKeep = async (id: number, keepTranscript: boolean): Promise<void> => {
    await api.setMeetingKeep(id, keepTranscript);
    reloadMeetings();
  };

  const marksAt = marksBySegment(detail.segments, detail.marks);

  return (
    <div className={styles.page}>
      {tagging && (
        <TagDialog
          initial={tagging.tags ?? []}
          onClose={() => setTagging(null)}
          onSave={(tags) => saveTags(tagging.id, tags)}
          subject={tagging.title ?? `Meeting ${tagging.id}`}
        />
      )}
      {dialog?.kind === "rename" && (
        <PromptDialog
          initial={dialog.meeting.title ?? `Meeting ${dialog.meeting.id}`}
          label="Meeting title"
          onClose={() => setDialog(null)}
          onSubmit={(title) => rename(dialog.meeting.id, title)}
          title="Rename meeting"
        />
      )}
      {dialog?.kind === "voices" && <KnownVoicesDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "speaker" && (
        <PromptDialog
          allowEmpty
          description={"Renames every line by this speaker.\nRe-run extraction to use the name in work items."}
          initial={dialog.name ?? ""}
          label="Speaker name"
          onClose={() => setDialog(null)}
          onSubmit={(name) => renameSpeaker(dialog.meetingId, dialog.speaker, name)}
          placeholder="Who is this?"
          title="Name this speaker"
        />
      )}
      {dialog?.kind === "reprocess" && (
        <PromptDialog
          allowEmpty
          description={
            "Re-makes the transcript from the kept audio. How many people were in the meeting? Leave blank to detect.\n" +
            "Speaker names you gave are reset, and work items are not re-extracted."
          }
          inputMode="numeric"
          label="Number of people"
          onClose={() => setDialog(null)}
          onSubmit={(people) => reprocess(dialog.id, people)}
          placeholder="Detect automatically"
          submitLabel="Re-make transcript"
          title="Re-make transcript"
          validate={(v) => (v === "" || /^[1-9]\d*$/.test(v) ? null : "Enter a whole number, or leave blank.")}
        />
      )}
      {dialog?.kind === "deleteMeeting" && (
        <ConfirmDialog
          confirmLabel="Delete meeting"
          danger
          message={
            `Delete “${dialog.meeting.title ?? `Meeting ${dialog.meeting.id}`}” for good? ` +
            "Its transcript, summary, chat, kept audio and the copy filed in its project go, and work items still waiting in Approvals are rejected. Tasks already added to a project stay. This can't be undone."
          }
          onClose={() => setDialog(null)}
          onConfirm={() => removeMeeting(dialog.meeting.id)}
          title="Delete meeting"
        />
      )}
      {dialog?.kind === "dropAudio" && (
        <ConfirmDialog
          confirmLabel="Delete recording"
          danger
          message="Delete the kept recording now? Re-running the transcript will no longer be possible."
          onClose={() => setDialog(null)}
          onConfirm={() => dropAudio(dialog.id)}
          title="Delete recording"
        />
      )}
      <PageHeader
        subtitle="Captured on this machine, or imported from a recording, and transcribed locally. Audio isn't kept unless you turn that on; the words are."
        title="Meetings"
      >
        <button className={`${styles.linkButton} ${styles.headerLink}`} onClick={() => setDialog({ kind: "voices" })} type="button">
          Known voices
        </button>
      </PageHeader>

      {!devices.enabled && (
        <div className={styles.blocked}>
          <strong>Microphone capture is off.</strong> Set <code>audio.enabled</code> to true in{" "}
          <code>policy.json</code> and allowlist a device. <code>npm run listen devices</code> prints
          the exact snippet.
        </div>
      )}

      {devices.enabled && allowed.length === 0 && (
        <div className={styles.blocked}>
          <strong>No microphone is allowlisted.</strong> <code>policy.audio.devices</code> is empty,
          which means no device rather than any device. Run <code>npm run listen devices</code>.
        </div>
      )}

      <div className={`${styles.deck} ${recording ? styles.deckLive : ""}`}>
        <div className={styles.controls}>
          {recording ? (
            <button className={styles.stop} disabled={busy} onClick={() => void stop()} type="button">
              <span className={styles.dot} /> Stop recording
            </button>
          ) : (
            <button
              className={styles.record}
              disabled={busy || !allowed.length}
              onClick={() => void start()}
              type="button"
            >
              Start recording
            </button>
          )}

          <select
            aria-label="Input device"
            className={styles.select}
            disabled={recording || !allowed.length}
            onChange={(e) => setDevice(e.target.value)}
            value={device}
          >
            {allowed.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
            {!allowed.length && <option value="">no allowlisted device</option>}
          </select>

          <select
            aria-label="Project for the next recording"
            className={styles.select}
            onChange={(e) => setProjectId(e.target.value === "" ? null : Number(e.target.value))}
            title="Applies to the next recording. To file a finished meeting, use the dropdown on its row."
            value={projectId ?? ""}
          >
            <option value="">Next recording: no project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                Next recording: {p.name}
              </option>
            ))}
          </select>
        </div>

        {problem && <div className={styles.problem}>{problem}</div>}
        {live.note && !problem && <div className={styles.note}>{live.note}</div>}
        {live.error && <div className={styles.note}>transcription hiccup: {live.error}</div>}

        {(recording || live.lines.length > 0) && (
          <div className={styles.liveArea}>
            {recording && live.meetingId !== null && <LiveMoments meetingId={live.meetingId} />}
            <div className={styles.transcript}>
              {live.lines.map((line) => (
                <p className={styles.line} key={line.key}>
                  <span className={styles.stamp}>{clock(line.startMs)}</span>
                  {line.text}
                </p>
              ))}
              {recording && live.lines.length === 0 && (
                <p className={styles.waiting}>listening — the first words appear in a few seconds…</p>
              )}
              <div ref={tail} />
            </div>
            {recording && (
              <Sidecar
                answer={live.answer}
                cards={live.cards}
                chat={live.chat}
                chatBusy={live.chatBusy}
                coaching={live.coaching}
                onAsk={askNow}
                onCoach={coachNow}
                projectId={projectId}
                whisper={live.whisper}
              />
            )}
          </div>
        )}
      </div>

      <ImportRecording
        onImported={(id) => {
          reloadMeetings();
          setOpen(id);
          void load(id);
        }}
        projects={projects}
      />

      <h2 className={styles.subhead}>Recorded</h2>
      {meetings.length === 0 && <div className={styles.empty}>Nothing recorded yet.</div>}
      {meetings.length > 0 && shown.length === 0 && (
        <div className={styles.empty}>No meetings have all of: {filterTags.join(", ")}.</div>
      )}
      {allTags.length > 0 && (
        <div className={styles.tagBar}>
          {allTags.map((t) => (
            <button
              aria-pressed={filterTags.includes(t)}
              className={`${styles.tag} ${filterTags.includes(t) ? styles.tagOn : ""}`}
              key={t}
              onClick={() => toggleFilter(t)}
              type="button"
            >
              {t}
            </button>
          ))}
          {filterTags.length > 0 && (
            <button className={styles.linkButton} onClick={() => setFilterTags([])} type="button">
              Clear
            </button>
          )}
        </div>
      )}

      {shown.map((m) => (
        <div className={styles.row} key={m.id}>
          <div className={styles.rowHead}>
            <button className={styles.rowTitle} onClick={() => void openMeeting(m.id)} type="button">
              {m.title ?? `Meeting ${m.id}`}
            </button>
            <button
              aria-label="Rename meeting"
              className={styles.rename}
              onClick={() => setDialog({ kind: "rename", meeting: m })}
              title="Rename"
              type="button"
            >
              ✎
            </button>
            <span className={`${styles.badge} ${styles[m.status]}`}>{m.status}</span>
            <span className={styles.meta}>
              {when(m.started)} · {m.word_count} words
            </span>
            <select
              aria-label="File under project"
              className={styles.assign}
              disabled={savingProject?.id === m.id}
              onChange={(e) => void assign(m, e.target.value)}
              value={
                (filing?.id === m.id ? filing.projectId : savingProject?.id === m.id ? savingProject.projectId : m.project_id) ?? ""
              }
            >
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {savingProject?.id === m.id && !savingProject.done && (
            <p className={styles.hint} role="status">
              Saving the project…
            </p>
          )}
          {filingProblem?.id === m.id && (
            <p className={styles.problem} role="alert">
              Filing did not finish: {filingProblem.message}
            </p>
          )}
          {filing?.id === m.id && (
            <div aria-label="What the project keeps" className={styles.filing} role="group">
              <p>
                File under {projects.find((p) => p.id === filing.projectId)?.name ?? "this project"}. Keep the full
                transcript searchable there, or only the summary, topics and decisions? A kept transcript stays
                searchable after the 30 day transcript retention window, until you delete the meeting.
              </p>
              <div className={styles.filingActions}>
                <button className={styles.linkButton} onClick={() => void file(true)} type="button">
                  Keep full transcript
                </button>
                <button className={styles.linkButton} onClick={() => void file(false)} type="button">
                  Summary only
                </button>
                <button className={styles.linkButton} onClick={() => setFiling(null)} type="button">
                  Cancel
                </button>
              </div>
            </div>
          )}
          {m.project_id != null && filing?.id !== m.id && (
            <p className={styles.hint}>
              {m.keep_transcript === 0
                ? "The project keeps only this meeting's summary, topics and decisions."
                : m.keep_transcript === 1
                  ? "The full transcript stays searchable in the project, after the 30 day retention window, until you delete the meeting."
                  : "The full transcript is searchable in the project (filed before you were asked), and stays so after the 30 day retention window."}{" "}
              <button className={styles.linkButton} onClick={() => void changeKeep(m.id, m.keep_transcript === 0)} type="button">
                {m.keep_transcript === 0 ? "Keep the full transcript" : "Keep only the summary"}
              </button>
            </p>
          )}

          <div className={styles.tagBar}>
            {(m.tags ?? []).map((t) => (
              <span className={styles.tag} key={t}>
                {t}
              </span>
            ))}
            <button className={styles.linkButton} onClick={() => setTagging(m)} type="button">
              {(m.tags ?? []).length ? "Edit tags" : "Add tags"}
            </button>
            <button
              className={styles.linkButton}
              disabled={m.status === "recording" || m.status === "transcribing"}
              onClick={() => setDialog({ kind: "deleteMeeting", meeting: m })}
              type="button"
            >
              Delete meeting
            </button>
          </div>

          {m.note && <div className={styles.rowNote}>{m.note}</div>}
          {m.audio_expires && new Date(m.audio_expires).getTime() > openedAt && (
            <div className={styles.rowNote}>
              Audio kept until {when(m.audio_expires)} ·{" "}
              <button
                className={styles.linkButton}
                disabled={m.status === "recording" || m.status === "transcribing"}
                onClick={() => setDialog({ id: m.id, kind: "reprocess" })}
                type="button"
              >
                Re-run transcript
              </button>{" "}
              ·{" "}
              <button className={styles.linkButton} onClick={() => setDialog({ id: m.id, kind: "dropAudio" })} type="button">
                Delete audio
              </button>
            </div>
          )}

          {open === m.id && (
            <>
              <ExtractionPanel
                busy={busy}
                detail={detail}
                onExtract={() => void extract(m.id)}
                onWorkItems={(workItems) => setDetail((d) => ({ ...d, workItems }))}
              />
              <MeetingCloseout
                key={m.id}
                meeting={m}
                onSaved={() => {
                  reloadMeetings();
                  void load(m.id);
                }}
                projects={projects}
              />
              <WhisperCloseout key={`whispers-${m.id}`} meetingId={m.id} />
              <MeetingRunbook key={`runbook-${m.id}`} meeting={m} />
              <MeetingQuestions
                meetingId={m.id}
                onChange={() => void load(m.id)}
                projectId={m.project_id}
                questions={detail.questions}
              />
              {detail.chat.length > 0 && (
                <div className={styles.savedChat}>
                  <h4 className={styles.cardHead}>Asked during the meeting</h4>
                  <ChatThread messages={detail.chat} />
                </div>
              )}
              <VoiceSuggestions meetingId={m.id} onChange={() => void load(m.id)} speakers={detail.speakers} />
              <div className={styles.full}>
                {detail.segments.length === 0 && (
                  <p className={styles.waiting}>No transcript kept for this meeting.</p>
                )}
                {toTurns(detail.segments).map((turn, _i, all) => {
                  const speaker = turn.speaker;
                  return speaker === null ? (
                    turn.segments.map((s) => (
                      <p className={styles.line} key={s.id}>
                        <span className={styles.stamp}>{clock(s.start_ms)}</span>
                        <span>
                          <MarkedText marksAt={marksAt} segments={[s]} />
                        </span>
                      </p>
                    ))
                  ) : (
                    <div className={styles.turn} key={turn.segments[0].id}>
                      <div className={styles.turnHead}>
                        <button
                          className={`${styles.speaker} ${styles[`voice${voiceOf(all, turn)}`]}`}
                          onClick={() => setDialog({ kind: "speaker", meetingId: m.id, name: turn.speakerName ?? null, speaker })}
                          title="Rename this speaker"
                          type="button"
                        >
                          {turn.speakerName}
                        </button>
                        <span className={styles.stamp}>{clock(turn.segments[0].start_ms)}</span>
                      </div>
                      <p className={styles.turnText}>
                        <MarkedText marksAt={marksAt} segments={turn.segments} />
                      </p>
                    </div>
                  );
                })}
                {marksAt.has(TAIL) && (
                  <p className={styles.turnText}>
                    <MarkChips marks={marksAt.get(TAIL)} />
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
};

/**
 * While recording (section 15, R4): "Mark this moment", which stores the server's own clock reading and
 * nothing else, and what you still owe the people named in the room, from reviewed claims. Code, not the
 * coach; when nothing is open it says nothing.
 */
const LiveMoments = ({ meetingId }: { meetingId: number }) => {
  const [history] = useResource(() => api.meetingHistory(meetingId).catch(() => [] as HistoryLine[]), [] as HistoryLine[]);
  const [marks, setMarks] = useState<MeetingMark[]>([]);
  const [error, setError] = useState("");
  const mark = async (): Promise<void> => {
    setError("");
    try {
      const status = await api.meetingLive();
      const added = await api.addMeetingMark(meetingId, status.elapsedMs);
      setMarks((m) => [...m, added]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div className={styles.moments}>
      <button className={styles.markButton} onClick={() => void mark()} type="button">
        Mark this moment
      </button>
      {marks.length > 0 && <span className={styles.marked}>Marked at {marks.map((m) => clock(m.atMs)).join(", ")}</span>}
      {error && <span className={styles.problem}>{error}</span>}
      {history.map((h) => (
        <div className={styles.history} key={h.claimId}>
          <strong>From your history</strong> {h.line}
          {h.late && " (late)"}
          {h.moment && <MomentLink moment={h.moment} />}
        </div>
      ))}
    </div>
  );
};
