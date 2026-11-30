/**
 * The whisper's screens, in words (PLAN-open-work section 18, W5 and W6).
 *
 * A whisper is one line the meeting sidecar offers without being asked. While its dial is on Watch the line is
 * never shown during the meeting; it is kept and read afterwards, where each one is marked useful or not. So the
 * closeout has to say, without being asked, why nothing appeared and how far the count is. Those sentences live
 * here, pure, so they are tested (`test/whisper-screen.test.mjs`) and not scattered through a component.
 *
 * Mirrors `WhisperRow` in src/meetings/store.ts and `WhisperStatus` in src/meetings/whisper.ts.
 */
export type WhisperMark = "not" | "useful";

export interface Whisper {
  /** Where in the meeting it was written, ms from the start. */
  at_ms: number;
  created: string;
  id: number;
  kind: "connection" | "move";
  /** Shown during the meeting, as opposed to only kept. */
  live: boolean;
  mark: null | WhisperMark;
  meeting_id: number;
  /** Why code raised it, in code's words: "circling 9 min". */
  reason: string;
  ref: null | string;
  signal: string;
  source: null | string;
  /** The model's sentence. Empty once the transcript was pruned, because it paraphrased it. */
  text: string;
}

export interface WhisperStatus {
  counts: { lines: number; marked: number; meetings: number; useful: number };
  live: boolean;
  mode: "off" | "on" | "watch";
  need: { lines: number; meetings: number };
}

export interface WhisperList {
  status: WhisperStatus;
  whispers: Whisper[];
}

/** "3 of 10 meetings and 12 of 50 lines so far." A count past its target reads as the target: it is a gate, not a score. */
const progress = (s: WhisperStatus): string =>
  `${Math.min(s.counts.meetings, s.need.meetings)} of ${s.need.meetings} meetings and ${Math.min(s.counts.lines, s.need.lines)} of ${s.need.lines} lines so far.`;

/** The line under the heading: what state the whisper is in, which is why you did or did not see these live. */
export const statusLine = (s: WhisperStatus): string => {
  if (s.live) return "Lines are shown during meetings. A mark here still counts.";
  if (s.mode === "off") return "Whispers are off. These lines were kept while they were on.";
  // On is not live on its own: the server also wants the count (W5), and a dial set early must not look broken.
  if (s.mode === "on") return `On, but not shown during meetings yet: that waits for the count. ${progress(s)}`;
  return `Watch: lines are kept here and not shown during meetings. ${progress(s)}`;
};

/** Nothing renders when the feature is off and this meeting has no lines; a meeting from before it existed stays clean. */
export const showCloseout = (s: null | WhisperStatus, whispers: Whisper[]): boolean => whispers.length > 0 || (s !== null && s.mode !== "off");

export const emptyLine = (): string => "Nothing was offered in this meeting.";

/** The minute of the meeting. Whole minutes: a line is about a stretch of talk, not a second of it. */
export const minuteLabel = (atMs: number): string => {
  const minutes = Number.isFinite(atMs) ? Math.floor(atMs / 60_000) : 0;
  return minutes < 1 ? "first minute" : `${minutes} min`;
};

/** Pressing the mark a line already has takes it back. */
export const nextMark = (current: null | WhisperMark, pressed: WhisperMark): null | WhisperMark => (current === pressed ? null : pressed);

export const withMark = (whispers: Whisper[], id: number, mark: null | WhisperMark): Whisper[] => whispers.map((w) => (w.id === id ? { ...w, mark } : w));

export const pruned = (w: Whisper): boolean => w.text.trim() === "";

/** A pruned line is still listed: its mark is the only record of whether it was any use. */
export const words = (w: Whisper): string => (pruned(w) ? "The words went with the transcript." : w.text);

/** Only a connection points at something. */
export const sourceLabel = (w: Whisper): null | string => (w.kind === "connection" && w.source ? w.source : null);

/** The reason, and the source when the reason does not already name it ("matches Login review" does). */
export const because = (w: Whisper): string => {
  const source = sourceLabel(w);
  return source && !w.reason.includes(source) ? `${w.reason} · ${source}` : w.reason;
};

/**
 * What the levels mean for this dial. The screen's general sentence ("Watch records what it would have done") is
 * right but does not say where to look, and this is the one dial whose Watch log is not under the dial.
 */
export const dialNote = (feature: string): null | string =>
  feature === "whisper"
    ? "Watch writes each line to the meeting's record, to read and mark after the meeting. On shows them during the meeting, once enough have been counted."
    : null;
