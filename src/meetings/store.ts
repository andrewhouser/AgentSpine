/**
 * Meetings: a capture session and the words that came out of it.
 *
 * Four tables in the same SQLite file as everything else:
 *
 *   meetings            one capture session — when, which device, which project (if any)
 *   meeting_segments    the transcript, one row per Whisper segment
 *   meeting_extractions what was made of it — summary, topics, decisions
 *   meeting_work_items  candidate tasks, including the ones the verifier threw out
 *
 * ## Why segments and not one text blob
 *
 * A segment carries its own start and end offset, which is what makes the transcript
 * addressable later: "what was said around 14:02" and "show me the thirty seconds either
 * side of this work item" are both cheap, and neither is possible against a blob. It also
 * means the live pass can stream rows in as they arrive rather than rewriting a growing
 * string on every chunk.
 *
 * ## Why segments carry a `pass`
 *
 * Every meeting is transcribed twice — a fast rough pass while it happens, an accurate one
 * when it ends (see config.ts for the measurements that justify two). Both sets are kept,
 * distinguished by `pass`, and readers ask for one or the other explicitly. Overwriting the
 * live rows would be tidier and would also mean that if the final pass ever fails you are
 * left with no transcript at all rather than a rough one, which is much worse than a
 * duplicated row.
 *
 * ## Retention
 *
 * `meeting_segments` is the most sensitive table in this project and is pruned on its own
 * short window (TRANSCRIPT_RETENTION_DAYS, default 30). The `meetings` rows outlive their
 * segments deliberately: after the words are gone you can still see that a meeting happened
 * and what was extracted from it, which is the index you want and not the content you don't.
 *
 * Extractions follow the same rule, with one wrinkle that only shows up once you write it
 * down. A summary is a *description* of what was said and outlives the transcript happily; a
 * `quote` is a verbatim excerpt of it, which is the content the retention window exists to
 * remove. Keeping quotes past the prune would leave the sharpest sentences of a meeting on
 * disk precisely because the model found them notable. So `pruneTranscripts` blanks quotes
 * along with the segments they came from, and everything else in the extraction stays.
 */
import { logDataEvent, rawDb } from "../memory/store.ts";
import { INDEXED_TRANSCRIPT_RETENTION_DAYS } from "../config.ts";
import { expireSources } from "../knowledge/store.ts";
import { learnFromName, suggestVoices } from "./voiceprints.ts";
import type { VoiceSuggestion } from "./voiceprints.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    title TEXT,
    device TEXT NOT NULL,
    started TEXT NOT NULL,
    ended TEXT,
    status TEXT NOT NULL DEFAULT 'recording',
    note TEXT,
    word_count INTEGER NOT NULL DEFAULT 0,
    transcribed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS meeting_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    pass TEXT NOT NULL,
    ord INTEGER NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    text TEXT NOT NULL,
    speaker INTEGER
  );
  CREATE TABLE IF NOT EXISTS meeting_speakers (
    meeting_id INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (meeting_id, idx)
  );
  CREATE INDEX IF NOT EXISTS idx_segments_meeting ON meeting_segments (meeting_id, pass, ord);
  CREATE INDEX IF NOT EXISTS idx_meetings_project ON meetings (project_id);
  CREATE TABLE IF NOT EXISTS meeting_extractions (
    meeting_id INTEGER PRIMARY KEY,
    created TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    model TEXT,
    note TEXT,
    summary TEXT,
    topics TEXT,
    decisions TEXT,
    windows INTEGER NOT NULL DEFAULT 0,
    elapsed_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS meeting_work_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    task TEXT NOT NULL,
    owner TEXT,
    quote TEXT,
    start_ms INTEGER,
    verdict TEXT NOT NULL,
    verdict_note TEXT,
    confirmation_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_work_items_meeting ON meeting_work_items (meeting_id);
  CREATE TABLE IF NOT EXISTS meeting_tags (
    meeting_id INTEGER NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (meeting_id, tag)
  );
  CREATE INDEX IF NOT EXISTS idx_meeting_tags_tag ON meeting_tags (tag);
  CREATE TABLE IF NOT EXISTS meeting_chat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    created TEXT NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL,
    elapsed_ms INTEGER,
    failed INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_meeting_chat_meeting ON meeting_chat (meeting_id);
  CREATE TABLE IF NOT EXISTS meeting_whispers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    created TEXT NOT NULL,
    at_ms INTEGER NOT NULL,
    kind TEXT NOT NULL,
    signal TEXT NOT NULL,
    reason TEXT NOT NULL,
    text TEXT NOT NULL,
    source TEXT,
    ref TEXT,
    live INTEGER NOT NULL DEFAULT 0,
    mark TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_meeting_whispers_meeting ON meeting_whispers (meeting_id);
`);

// Databases created before speaker detection have no `speaker` column.
try {
  rawDb.exec("ALTER TABLE meeting_segments ADD COLUMN speaker INTEGER");
} catch {
  // already there
}

try {
  rawDb.exec("ALTER TABLE meetings ADD COLUMN audio_expires TEXT");
} catch {
  // already there
}

// 1 = the full transcript stays searchable in the project it was filed under; 0 = only the summary,
// topics and decisions are indexed there; null = never chosen (filed before the choice existed, or
// by a caller that did not say), which behaves as 1 and is shown as such. See indexIntoProject.
try {
  rawDb.exec("ALTER TABLE meetings ADD COLUMN keep_transcript INTEGER");
} catch {
  // already there
}

const now = (): string => new Date().toISOString();

/** `recording` while capture runs, `transcribing` during the final pass, then a terminal state. */
export type MeetingStatus = "recording" | "transcribing" | "done" | "failed" | "abandoned";
export type Pass = "live" | "final";

export interface MeetingRow {
  /** When the kept recording is deleted, ISO; null when none is kept. */
  audio_expires: null | string;
  device: string;
  ended: null | string;
  id: number;
  /** 1 keep the full transcript searchable in the project, 0 summary only, null never chosen (acts as 1). */
  keep_transcript: null | number;
  note: null | string;
  project_id: null | number;
  started: string;
  status: MeetingStatus;
  /** Lowercase labels, sorted. Filled in by the list/get readers below. */
  tags?: string[];
  title: null | string;
  transcribed_at: null | string;
  word_count: number;
}

export interface SegmentRow {
  end_ms: number;
  id: number;
  ord: number;
  /** 0-based speaker index from diarization; null on the live pass or when it did not run. */
  speaker?: null | number;
  /** The name to show for `speaker`: a name you gave it, else "Speaker N". Null with no speaker. */
  speaker_name?: null | string;
  start_ms: number;
  text: string;
}

export const startMeeting = (device: string, projectId: null | number, title?: string): number =>
  Number(
    rawDb
      .prepare("INSERT INTO meetings (project_id, title, device, started, status) VALUES (?,?,?,?,'recording')")
      .run(projectId, title ?? null, device, now()).lastInsertRowid,
  );

/** An imported recording's real start and end, so it sorts with the day it happened, not the upload. */
export const setTimes = (id: number, started: string, ended: string): void => {
  rawDb.prepare("UPDATE meetings SET started = ?, ended = ? WHERE id = ?").run(started, ended, id);
};

/** Tags are case-insensitive labels: trimmed, lowercased, inner whitespace collapsed to "-". */
export const normalizeTag = (raw: string): string =>
  raw.trim().toLowerCase().replace(/^#/, "").replace(/\s+/g, "-").slice(0, 40);

const tagMap = (ids: number[]): Map<number, string[]> => {
  const map = new Map<number, string[]>();
  if (!ids.length) return map;
  const rows = rawDb
    .prepare(`SELECT meeting_id, tag FROM meeting_tags WHERE meeting_id IN (${ids.map(() => "?").join(",")}) ORDER BY tag`)
    .all(...ids) as { meeting_id: number; tag: string }[];
  for (const r of rows) map.set(r.meeting_id, [...(map.get(r.meeting_id) ?? []), r.tag]);
  return map;
};

const withTags = (rows: MeetingRow[]): MeetingRow[] => {
  const tags = tagMap(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, tags: tags.get(r.id) ?? [] }));
};

export const getMeeting = (id: number): MeetingRow | undefined => {
  const row = rawDb.prepare("SELECT * FROM meetings WHERE id = ?").get(id) as MeetingRow | undefined;
  return row ? withTags([row])[0] : undefined;
};

export interface MeetingFilter {
  /** Only meetings started at or after this ISO time. */
  since?: string;
  /** Only meetings started before this ISO time. */
  until?: string;
  limit?: number;
  projectId?: number;
  /** Meetings must carry every one of these tags. */
  tags?: string[];
}

export const listMeetings = (limit = 50, projectId?: number, tags: string[] = []): MeetingRow[] =>
  findMeetings({ limit, projectId, tags });

export const findMeetings = (f: MeetingFilter = {}): MeetingRow[] => {
  const where: string[] = [];
  const args: (number | string)[] = [];
  if (f.projectId !== undefined) (where.push("project_id = ?"), args.push(f.projectId));
  if (f.since) (where.push("started >= ?"), args.push(f.since));
  if (f.until) (where.push("started < ?"), args.push(f.until));
  const tags = [...new Set((f.tags ?? []).map(normalizeTag).filter(Boolean))];
  if (tags.length) {
    where.push(
      `id IN (SELECT meeting_id FROM meeting_tags WHERE tag IN (${tags.map(() => "?").join(",")}) GROUP BY meeting_id HAVING COUNT(*) = ?)`,
    );
    args.push(...tags, tags.length);
  }
  const sql = `SELECT * FROM meetings${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
  return withTags(rawDb.prepare(sql).all(...args, f.limit ?? 50) as unknown as MeetingRow[]);
};

/** Replace a meeting's tags wholesale. Returns the normalized set stored. */
export const setTags = (meetingId: number, tags: string[]): string[] => {
  const clean = [...new Set(tags.map(normalizeTag).filter(Boolean))].sort().slice(0, 20);
  rawDb.exec("BEGIN");
  try {
    rawDb.prepare("DELETE FROM meeting_tags WHERE meeting_id = ?").run(meetingId);
    const ins = rawDb.prepare("INSERT INTO meeting_tags (meeting_id, tag) VALUES (?,?)");
    for (const t of clean) ins.run(meetingId, t);
    rawDb.exec("COMMIT");
  } catch (err) {
    rawDb.exec("ROLLBACK");
    throw err;
  }
  return clean;
};

/**
 * The questions typed to the in-meeting assistant, and what it answered.
 *
 * Kept with the meeting because a question asked mid-meeting is often the most useful thing
 * to find afterwards. An answer that failed is stored too, flagged, so the thread reads the
 * way it happened — but it is never fed back into a later prompt.
 */
export interface ChatRow {
  created: string;
  elapsed_ms: null | number;
  failed: boolean;
  id: number;
  meeting_id: number;
  role: "assistant" | "user";
  text: string;
}
export const addChat = (
  meetingId: number,
  role: ChatRow["role"],
  text: string,
  opts: { elapsedMs?: number; failed?: boolean } = {},
): ChatRow => {
  const created = now();
  const res = rawDb
    .prepare("INSERT INTO meeting_chat (meeting_id, created, role, text, elapsed_ms, failed) VALUES (?,?,?,?,?,?)")
    .run(meetingId, created, role, text, opts.elapsedMs ?? null, opts.failed ? 1 : 0);
  return {
    created,
    elapsed_ms: opts.elapsedMs ?? null,
    failed: !!opts.failed,
    id: Number(res.lastInsertRowid),
    meeting_id: meetingId,
    role,
    text,
  };
};
/**
 * A line the sidecar offered without being asked (src/meetings/whisper.ts; PLAN-open-work section 18).
 *
 * `live` records whether it was shown during the meeting or only kept (Watch). `mark` is your verdict from the
 * closeout and the only feedback there is: nothing here is learned from automatically.
 */
export type WhisperKind = "connection" | "move";
export type WhisperMark = "not" | "useful";
export interface WhisperRow {
  /** Where in the meeting it was written, ms from the start. */
  at_ms: number;
  created: string;
  id: number;
  kind: WhisperKind;
  live: boolean;
  mark: null | WhisperMark;
  meeting_id: number;
  /** Why code raised it, in code's words: "circling 9 min", "matches Tuesday's meeting". */
  reason: string;
  /** `meeting:12` or a document path, for a connection. */
  ref: null | string;
  /** "circling", "running-out" or "connection". */
  signal: string;
  /** What the connection points at, as a person would name it. */
  source: null | string;
  /** The model's one sentence. Emptied when the transcript is pruned, because it paraphrases it. */
  text: string;
}

const whisperRow = (r: Omit<WhisperRow, "live"> & { live: number }): WhisperRow => ({ ...r, live: r.live === 1 });

export const addWhisper = (
  meetingId: number,
  w: Pick<WhisperRow, "at_ms" | "kind" | "live" | "reason" | "ref" | "signal" | "source" | "text">,
): WhisperRow => {
  const created = now();
  const res = rawDb
    .prepare("INSERT INTO meeting_whispers (meeting_id, created, at_ms, kind, signal, reason, text, source, ref, live) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(meetingId, created, w.at_ms, w.kind, w.signal, w.reason, w.text, w.source, w.ref, w.live ? 1 : 0);
  return { ...w, created, id: Number(res.lastInsertRowid), mark: null, meeting_id: meetingId };
};

export const listWhispers = (meetingId: number): WhisperRow[] =>
  (rawDb.prepare("SELECT * FROM meeting_whispers WHERE meeting_id = ? ORDER BY id").all(meetingId) as unknown as (Omit<WhisperRow, "live"> & { live: number })[]).map(whisperRow);

/** False when the line is not this meeting's. A mark can be taken back with null. */
export const markWhisper = (meetingId: number, id: number, mark: null | WhisperMark): boolean =>
  rawDb.prepare("UPDATE meeting_whispers SET mark = ? WHERE id = ? AND meeting_id = ?").run(mark, id, meetingId).changes > 0;

/** How much has been recorded so far, which is what decides whether lines may be shown live. */
export const whisperCounts = (): { lines: number; marked: number; meetings: number; useful: number } => {
  const r = rawDb
    .prepare(
      "SELECT COUNT(*) AS lines, COUNT(DISTINCT meeting_id) AS meetings, COUNT(mark) AS marked, COALESCE(SUM(mark = 'useful'), 0) AS useful FROM meeting_whispers",
    )
    .get() as { lines: number; marked: number; meetings: number; useful: number };
  return { lines: Number(r.lines), marked: Number(r.marked), meetings: Number(r.meetings), useful: Number(r.useful) };
};

export const listChat = (meetingId: number): ChatRow[] =>
  (
    rawDb.prepare("SELECT * FROM meeting_chat WHERE meeting_id = ? ORDER BY id").all(meetingId) as unknown as (Omit<
      ChatRow,
      "failed"
    > & { failed: number })[]
  ).map((r) => ({ ...r, failed: r.failed === 1 }));

/** Every tag in use with how many meetings carry it, most used first. */
export const allTags = (): { count: number; tag: string }[] =>
  rawDb
    .prepare("SELECT tag, COUNT(*) AS count FROM meeting_tags GROUP BY tag ORDER BY count DESC, tag")
    .all() as unknown as { count: number; tag: string }[];

/**
 * The one meeting that may be capturing right now. There is one microphone, so this is a
 * property of the machine rather than of any project — which is also why the dashboard
 * gives meetings their own section instead of a button inside each project.
 */
export const activeMeeting = (): MeetingRow | undefined =>
  rawDb.prepare("SELECT * FROM meetings WHERE status = 'recording' ORDER BY id DESC LIMIT 1").get() as
    | MeetingRow
    | undefined;

export const setStatus = (id: number, status: MeetingStatus, note?: string): void => {
  const ending = status !== "recording" && status !== "transcribing";
  rawDb
    .prepare(
      `UPDATE meetings SET status = ?, note = COALESCE(?, note), ended = COALESCE(ended, CASE WHEN ? THEN ? END) WHERE id = ?`,
    )
    .run(status, note ?? null, ending ? 1 : 0, now(), id);
};

export const setProject = (id: number, projectId: null | number): void => {
  rawDb.prepare("UPDATE meetings SET project_id = ? WHERE id = ?").run(projectId, id);
};

/** A meeting's copies in any project's index. By kind as well as ref: a folder source can be named `meeting:12`. */
export const meetingCopies = (id: number): MeetingCopy[] =>
  rawDb
    .prepare(
      "SELECT s.id, s.project_id, s.ref, (SELECT COUNT(*) FROM chunks c WHERE c.source_id = s.id) AS chunks " +
        "FROM project_sources s WHERE s.kind = 'meeting' AND s.ref IN (?, ?) ORDER BY s.id",
    )
    .all(`meeting:${id}`, `meeting-summary:${id}`) as unknown as MeetingCopy[];

export interface MeetingCopy {
  chunks: number;
  id: number;
  project_id: number;
  ref: string;
}

/**
 * Which copies stay, and where, once a meeting belongs to `projectId`. Pure, so the orphan report
 * and the real move cannot disagree.
 *
 * A copy is moved rather than deleted and re-indexed because past the retention window the index
 * holds the only words left of a kept transcript: re-indexing would find nothing to index.
 */
const planCopies = (copies: MeetingCopy[], projectId: null | number, keep: null | number, transcriptRef: string) => {
  if (projectId == null) return { move: [] as number[], remove: copies.map((c) => c.id) };
  const transcripts = copies.filter((c) => c.ref === transcriptRef);
  const summaries = copies.filter((c) => c.ref !== transcriptRef);
  // One copy of a form survives: the target's own if it has text, otherwise the fullest.
  const best = (rows: MeetingCopy[]) =>
    [...rows].sort((a, b) => Number(b.project_id === projectId && b.chunks > 0) - Number(a.project_id === projectId && a.chunks > 0) || b.chunks - a.chunks)[0];
  const wanted =
    keep === 0
      ? [best(summaries)] // a summary-only meeting never carries its words into a project
      : transcripts.some((c) => c.chunks > 0)
        ? [best(transcripts)]
        : [best(transcripts), best(summaries)];
  const kept = wanted.filter((c): c is MeetingCopy => c !== undefined);
  const keptIds = new Set(kept.map((c) => c.id));
  return {
    move: kept.filter((c) => c.project_id !== projectId).map((c) => c.id),
    remove: copies.filter((c) => !keptIds.has(c.id)).map((c) => c.id),
  };
};

const applyCopyPlan = (meetingId: number, projectId: null | number, plan: { move: number[]; remove: number[] }): void => {
  for (const sourceId of plan.remove) {
    rawDb.prepare("DELETE FROM chunks WHERE source_id = ?").run(sourceId);
    rawDb.prepare("DELETE FROM project_sources WHERE id = ?").run(sourceId);
  }
  for (const sourceId of plan.move) {
    rawDb.prepare("UPDATE project_sources SET project_id = ? WHERE id = ?").run(projectId, sourceId);
    rawDb.prepare("UPDATE chunks SET project_id = ? WHERE source_id = ?").run(projectId, sourceId);
  }
  if (plan.remove.length || plan.move.length)
    logDataEvent("meeting_copies_refiled", `meeting #${meetingId}`, `${plan.move.length} index copy(ies) moved to ${projectId == null ? "no project" : `project #${projectId}`}, ${plan.remove.length} removed`);
};

/**
 * File a meeting under a project (or none) and bring its index copies with it. Every route that
 * changes `project_id` goes through here: a copy left in the old project stayed searchable there,
 * outside the choice the person had just made. A savepoint because close-out calls this inside
 * its own transaction and the PATCH route does not.
 */
export const fileMeeting = (id: number, projectId: null | number): void => {
  rawDb.exec("SAVEPOINT file_meeting");
  try {
    setProject(id, projectId);
    const keep = getMeeting(id)?.keep_transcript ?? null;
    applyCopyPlan(id, projectId, planCopies(meetingCopies(id), projectId, keep, `meeting:${id}`));
    rawDb.exec("RELEASE file_meeting");
  } catch (err) {
    rawDb.exec("ROLLBACK TO file_meeting");
    rawDb.exec("RELEASE file_meeting");
    throw err;
  }
};

export interface OrphanReport {
  /** Copies whose meeting no longer exists. */
  meetingGone: number;
  /** Copies that would move to the project the meeting is filed under now, which has none. */
  moved: number;
  /** Copies replaced by one the current project already holds, or of a form no longer wanted. */
  superseded: number;
  /** Meetings a person has to decide about: un-filed with the last copy of a pruned transcript, or filed under a deleted project. Never touched here. */
  lastCopyHeld: number[];
}

/**
 * Copies left behind by moves made before `fileMeeting` existed. Reports by default and changes
 * nothing; only `apply` writes, and only a person runs that (`npm run meetings:orphans`). It is
 * deliberately not on startup or the prune: these rows are private data and a wrong guess is
 * unrecoverable. An un-filed meeting's last copy of a pruned transcript is listed and left alone,
 * because removing it erases words the person once chose to keep.
 */
export const staleMeetingCopies = (apply = false): OrphanReport => {
  const report: OrphanReport = { lastCopyHeld: [], meetingGone: 0, moved: 0, superseded: 0 };
  const rows = rawDb.prepare("SELECT id, ref FROM project_sources WHERE kind = 'meeting'").all() as unknown as { id: number; ref: string }[];
  const meetingIds = new Set<number>();
  const goneIds: number[] = [];
  for (const row of rows) {
    const match = /^meeting(?:-summary)?:(\d+)$/.exec(row.ref);
    if (!match) continue;
    const meetingId = Number(match[1]);
    if (getMeeting(meetingId)) meetingIds.add(meetingId);
    else goneIds.push(row.id);
  }
  report.meetingGone = goneIds.length;

  rawDb.exec("SAVEPOINT stale_copies");
  try {
    if (apply && goneIds.length) {
      for (const sourceId of goneIds) {
        rawDb.prepare("DELETE FROM chunks WHERE source_id = ?").run(sourceId);
        rawDb.prepare("DELETE FROM project_sources WHERE id = ?").run(sourceId);
      }
      logDataEvent("meeting_copies_refiled", "deleted meetings", `${goneIds.length} index copy(ies) of meetings that no longer exist removed`);
    }
    for (const meetingId of meetingIds) {
      const meeting = getMeeting(meetingId);
      if (!meeting) continue;
      const copies = meetingCopies(meetingId);
      if (copies.every((c) => c.project_id === meeting.project_id)) continue;
      const transcriptRef = `meeting:${meetingId}`;
      // Filed under a project since deleted: moving the copy there would put it out of reach.
      if (meeting.project_id != null && !rawDb.prepare("SELECT 1 FROM projects WHERE id = ?").get(meeting.project_id)) {
        report.lastCopyHeld.push(meetingId);
        continue;
      }
      if (meeting.project_id == null && meeting.keep_transcript !== 0 && !transcriptText(meetingId, "final") && copies.some((c) => c.ref === transcriptRef && c.chunks > 0)) {
        report.lastCopyHeld.push(meetingId);
        continue;
      }
      const plan = planCopies(copies, meeting.project_id, meeting.keep_transcript, transcriptRef);
      report.moved += plan.move.length;
      report.superseded += plan.remove.length;
      if (apply) applyCopyPlan(meetingId, meeting.project_id, plan);
    }
    rawDb.exec("RELEASE stale_copies");
  } catch (err) {
    rawDb.exec("ROLLBACK TO stale_copies");
    rawDb.exec("RELEASE stale_copies");
    throw err;
  }
  return report;
};

export const setKeepTranscript = (id: number, keep: boolean): void => {
  rawDb.prepare("UPDATE meetings SET keep_transcript = ? WHERE id = ?").run(keep ? 1 : 0, id);
};

export const setAudioExpires = (id: number, iso: null | string): void => {
  rawDb.prepare("UPDATE meetings SET audio_expires = ? WHERE id = ?").run(iso, id);
};

/** Meetings whose kept audio is past its time (or all that have any, with no cutoff). */
export const meetingsWithAudio = (expiredBefore?: string): number[] =>
  (
    rawDb
      .prepare(
        expiredBefore
          ? "SELECT id FROM meetings WHERE audio_expires IS NOT NULL AND audio_expires <= ?"
          : "SELECT id FROM meetings WHERE audio_expires IS NOT NULL",
      )
      .all(...(expiredBefore ? [expiredBefore] : [])) as { id: number }[]
  ).map((r) => r.id);

/** Speaker names belong to one detection run; a new run may number people differently. */
export const clearSpeakerNames = (meetingId: number): void => {
  rawDb.prepare("DELETE FROM meeting_speakers WHERE meeting_id = ?").run(meetingId);
};

export const setTitle = (id: number, title: string): void => {
  rawDb.prepare("UPDATE meetings SET title = ? WHERE id = ?").run(title, id);
};

export const addSegment = (
  meetingId: number,
  pass: Pass,
  ord: number,
  startMs: number,
  endMs: number,
  text: string,
): void => {
  rawDb
    .prepare("INSERT INTO meeting_segments (meeting_id, pass, ord, start_ms, end_ms, text) VALUES (?,?,?,?,?,?)")
    .run(meetingId, pass, ord, Math.round(startMs), Math.round(endMs), text);
};

/** Replace a whole pass in one transaction, so a failed final pass can't half-land. */
export const replacePass = (
  meetingId: number,
  pass: Pass,
  segments: { end_ms: number; speaker?: null | number; start_ms: number; text: string }[],
): void => {
  rawDb.exec("BEGIN");
  try {
    rawDb.prepare("DELETE FROM meeting_segments WHERE meeting_id = ? AND pass = ?").run(meetingId, pass);
    const insert = rawDb.prepare(
      "INSERT INTO meeting_segments (meeting_id, pass, ord, start_ms, end_ms, text, speaker) VALUES (?,?,?,?,?,?,?)",
    );
    segments.forEach((s, i) =>
      insert.run(meetingId, pass, i, Math.round(s.start_ms), Math.round(s.end_ms), s.text, s.speaker ?? null),
    );
    const words = segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
    rawDb
      .prepare("UPDATE meetings SET word_count = ?, transcribed_at = ? WHERE id = ?")
      .run(words, now(), meetingId);
    rawDb.exec("COMMIT");
  } catch (err) {
    rawDb.exec("ROLLBACK");
    throw err;
  }
};

/**
 * Segments for one pass, falling back to the live pass when no final one exists. A caller
 * asking for "the transcript" wants the best available words, and during the window between
 * a meeting ending and its final pass finishing, the rough ones are the best available.
 */
export const segments = (meetingId: number, pass: Pass = "final"): SegmentRow[] => {
  const read = (p: Pass): SegmentRow[] => {
    const rows = rawDb
      .prepare(
        "SELECT s.id, s.ord, s.start_ms, s.end_ms, s.text, s.speaker, n.name AS custom " +
          "FROM meeting_segments s LEFT JOIN meeting_speakers n ON n.meeting_id = s.meeting_id AND n.idx = s.speaker " +
          "WHERE s.meeting_id = ? AND s.pass = ? ORDER BY s.ord",
      )
      .all(meetingId, p) as unknown as (SegmentRow & { custom: null | string })[];
    return rows.map(({ custom, ...row }) => ({
      ...row,
      speaker_name: row.speaker == null ? null : (custom ?? defaultSpeakerName(row.speaker)),
    }));
  };
  const rows = read(pass);
  if (rows.length || pass === "live") return rows;
  return read("live");
};

export const defaultSpeakerName = (index: number): string => `Speaker ${index + 1}`;

/** Every speaker in a meeting with the name currently shown for each. */
export const speakers = (meetingId: number): { index: number; name: string; suggestion?: Omit<VoiceSuggestion, "index"> }[] => {
  const used = rawDb
    .prepare("SELECT DISTINCT speaker FROM meeting_segments WHERE meeting_id = ? AND pass = 'final' AND speaker IS NOT NULL ORDER BY speaker")
    .all(meetingId) as { speaker: number }[];
  const names = new Map(
    (rawDb.prepare("SELECT idx, name FROM meeting_speakers WHERE meeting_id = ?").all(meetingId) as { idx: number; name: string }[]).map(
      (r) => [r.idx, r.name],
    ),
  );
  // "Sounds like Priya" for an unnamed speaker whose voice matches one you named before; empty unless voiceprints are on.
  const hints = new Map(suggestVoices(meetingId, new Set(names.keys())).map((s) => [s.index, { name: s.name, score: s.score }]));
  return used.map(({ speaker }) => {
    const hint = hints.get(speaker);
    return { index: speaker, name: names.get(speaker) ?? defaultSpeakerName(speaker), ...(hint ? { suggestion: hint } : {}) };
  });
};

/**
 * The speaker detection put at a moment of the final pass, or null (K5, 2026-11-28): the segment that holds it, else
 * one starting exactly there. Only a suggestion for a person to confirm, because speaker detection can be wrong; a
 * meeting with no labels, or a moment in no labelled segment, suggests nobody.
 */
export const speakerAt = (meetingId: number, atMs: null | number): null | number => {
  if (atMs == null || !Number.isFinite(atMs)) return null;
  const r = rawDb
    .prepare(
      "SELECT speaker FROM meeting_segments WHERE meeting_id = ? AND pass = 'final' AND speaker IS NOT NULL " +
        "AND start_ms <= ? AND (end_ms > ? OR start_ms = ?) ORDER BY start_ms DESC LIMIT 1",
    )
    .get(meetingId, atMs, atMs, atMs) as undefined | { speaker: number };
  return r ? r.speaker : null;
};

/** Name a speaker. An empty name clears it back to "Speaker N". */
export const setSpeakerName = (meetingId: number, index: number, name: string): void => {
  const clean = name.trim().slice(0, 80);
  if (!clean) rawDb.prepare("DELETE FROM meeting_speakers WHERE meeting_id = ? AND idx = ?").run(meetingId, index);
  else
    rawDb
      .prepare("INSERT INTO meeting_speakers (meeting_id, idx, name) VALUES (?,?,?) ON CONFLICT(meeting_id, idx) DO UPDATE SET name = excluded.name")
      .run(meetingId, index, clean);
  // The voice sample follows the name: named, renamed or cleared (src/meetings/voiceprints.ts).
  learnFromName(meetingId, index, clean);
};

/**
 * Whether a pass actually ran, as opposed to `segments()` quietly falling back to the other
 * one. Callers that only want the best available words do not care; a caller about to record
 * *which* transcript it worked from does.
 */
export const hasPass = (meetingId: number, pass: Pass): boolean =>
  (rawDb
    .prepare("SELECT COUNT(*) AS n FROM meeting_segments WHERE meeting_id = ? AND pass = ?")
    .get(meetingId, pass) as { n: number }).n > 0;

export const transcriptText = (meetingId: number, pass: Pass = "final"): string =>
  segments(meetingId, pass)
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(" ");

// --- what was made of the transcript ---

export type ExtractionStatus = "running" | "done" | "failed";

/**
 * What became of one candidate work item. Only `queued` ever reached a human.
 *
 * The three refusals are separate on purpose, because they fail for different reasons and
 * you want to be able to tell them apart when tuning:
 *
 *   `unanchored`   its quote is not in the transcript — the model wrote the evidence itself
 *   `already-done` the strict pass read the surrounding passage and found a past achievement
 *   `not-a-task`   neither a commitment nor an accomplishment; usually a topic restated
 *   `unverified`   the strict pass could not run (call failed, or the per-meeting cap hit)
 *
 * `unverified` is deliberately not queued. A first-pass extraction measured 5 false
 * positives out of 5 on real audio, so an item nobody checked is not a proposal — it is
 * noise with a timestamp, and pushing it at a human would spend the one thing the
 * confirmation queue runs on, which is their willingness to read it.
 */
/**
 * `review` (2026-11-27, section 15, R12): passed every check and waits on the meeting's "To-dos found"
 * list for a person to add it to Tasks (`filed`) or say it is not one (`dismissed`). `queued` is the
 * older route, an approval in the queue; rows already queued keep it.
 */
export type Verdict = "already-done" | "dismissed" | "filed" | "not-a-task" | "queued" | "review" | "unanchored" | "unverified";

export interface Decision {
  quote: null | string;
  start_ms: number;
  text: string;
}

export interface ExtractionRow {
  created: string;
  decisions: Decision[];
  elapsed_ms: number;
  meeting_id: number;
  model: null | string;
  note: null | string;
  status: ExtractionStatus;
  summary: null | string;
  topics: string[];
  windows: number;
}

export interface WorkItemRow {
  confirmation_id: null | number;
  id: number;
  meeting_id: number;
  owner: null | string;
  quote: null | string;
  start_ms: null | number;
  task: string;
  verdict: Verdict;
  verdict_note: null | string;
}

/**
 * Begin (or restart) an extraction, clearing whatever a previous run left behind.
 *
 * Re-running is destructive by design: a second extraction of the same meeting supersedes
 * the first rather than accumulating alongside it, the same way `replacePass` treats a
 * second transcription. Confirmations already raised are *not* touched — those left this
 * table the moment they were queued and belong to the human now.
 */
export const startExtraction = (meetingId: number, model: string): void => {
  rawDb.exec("BEGIN");
  try {
    rawDb.prepare("DELETE FROM meeting_work_items WHERE meeting_id = ?").run(meetingId);
    rawDb
      .prepare(
        `INSERT INTO meeting_extractions (meeting_id, created, status, model)
         VALUES (?,?,'running',?)
         ON CONFLICT(meeting_id) DO UPDATE SET
           created = excluded.created, status = 'running', model = excluded.model,
           note = NULL, summary = NULL, topics = NULL, decisions = NULL,
           windows = 0, elapsed_ms = 0`,
      )
      .run(meetingId, now(), model);
    rawDb.exec("COMMIT");
  } catch (err) {
    rawDb.exec("ROLLBACK");
    throw err;
  }
};

export const saveExtraction = (
  meetingId: number,
  result: { decisions: Decision[]; elapsedMs: number; note?: string; summary: string; topics: string[]; windows: number },
): void => {
  rawDb
    .prepare(
      `UPDATE meeting_extractions
       SET status = 'done', summary = ?, topics = ?, decisions = ?, windows = ?, elapsed_ms = ?, note = ?
       WHERE meeting_id = ?`,
    )
    .run(
      result.summary,
      JSON.stringify(result.topics),
      JSON.stringify(result.decisions),
      result.windows,
      Math.round(result.elapsedMs),
      result.note ?? null,
      meetingId,
    );
};

export const failExtraction = (meetingId: number, note: string): void => {
  rawDb.prepare("UPDATE meeting_extractions SET status = 'failed', note = ? WHERE meeting_id = ?").run(note, meetingId);
};

/** Tolerant of the retention pass having blanked things: absent JSON reads as empty. */
const parseList = <T>(json: null | string): T[] => {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

export const getExtraction = (meetingId: number): ExtractionRow | undefined => {
  const row = rawDb.prepare("SELECT * FROM meeting_extractions WHERE meeting_id = ?").get(meetingId) as
    | undefined
    | { decisions: null | string; topics: null | string };
  if (!row) return undefined;
  return {
    ...(row as unknown as ExtractionRow),
    decisions: parseList<Decision>(row.decisions),
    topics: parseList<string>(row.topics),
  };
};

export const addWorkItem = (
  meetingId: number,
  item: { owner: null | string; quote: null | string; startMs: null | number; task: string; verdict: Verdict; verdictNote: null | string },
): number =>
  Number(
    rawDb
      .prepare(
        "INSERT INTO meeting_work_items (meeting_id, task, owner, quote, start_ms, verdict, verdict_note) VALUES (?,?,?,?,?,?,?)",
      )
      .run(meetingId, item.task, item.owner, item.quote, item.startMs, item.verdict, item.verdictNote).lastInsertRowid,
  );

/** Re-rule a work item after the fact — used when a meeting is filed under a project late. */
export const setWorkItemVerdict = (id: number, verdict: Verdict, note: null | string): void => {
  rawDb.prepare("UPDATE meeting_work_items SET verdict = ?, verdict_note = ? WHERE id = ?").run(verdict, note, id);
};

export const getWorkItem = (id: number): undefined | WorkItemRow =>
  rawDb.prepare("SELECT * FROM meeting_work_items WHERE id = ?").get(id) as undefined | WorkItemRow;

/** Edit a to-do before it is added: the words as the meeting said them are rarely the task's best title. */
export const editWorkItem = (id: number, edits: { owner?: null | string; task?: string }): void => {
  if (edits.task !== undefined) rawDb.prepare("UPDATE meeting_work_items SET task = ? WHERE id = ?").run(edits.task, id);
  if (edits.owner !== undefined) rawDb.prepare("UPDATE meeting_work_items SET owner = ? WHERE id = ?").run(edits.owner, id);
};

/** Meetings with to-dos waiting for review, newest first: one card each on Today. */
export const meetingsWithTodos = (): { count: number; meetingId: number; started: string; title: null | string }[] =>
  rawDb
    .prepare(
      `SELECT m.id AS meetingId, m.title AS title, m.started AS started, COUNT(*) AS count
         FROM meeting_work_items w JOIN meetings m ON m.id = w.meeting_id
        WHERE w.verdict = 'review'
        GROUP BY m.id ORDER BY m.started DESC`,
    )
    .all() as unknown as { count: number; meetingId: number; started: string; title: null | string }[];

export const setWorkItemConfirmation = (id: number, confirmationId: number): void => {
  rawDb.prepare("UPDATE meeting_work_items SET confirmation_id = ? WHERE id = ?").run(confirmationId, id);
};

/**
 * Every candidate, kept ones first — the refusals are what make the false-positive rate
 * visible. Within each group, transcript order; unanchored items have no place in the
 * transcript to be ordered by, so they go last rather than wherever NULL happens to sort.
 */
export const workItems = (meetingId: number): WorkItemRow[] =>
  rawDb
    .prepare(
      "SELECT * FROM meeting_work_items WHERE meeting_id = ? ORDER BY (verdict IN ('review', 'queued')) DESC, start_ms IS NULL, start_ms, id",
    )
    .all(meetingId) as unknown as WorkItemRow[];

/**
 * The meetings whose raw transcript is past its window. The window is `days` (the global setting) unless the
 * meeting's project has its own (K7): a project may shorten it, or set 0 to keep its transcripts until the
 * meeting is deleted. A meeting outside any project always follows the global one. 0 days globally keeps
 * forever, as before, so a project override is the only thing that can expire anything then.
 */
export const expiredMeetingIds = (days: number): number[] => {
  const now = Date.now();
  const rows = rawDb
    .prepare("SELECT m.id AS id, m.started AS started, p.transcript_retention_days AS own FROM meetings m LEFT JOIN projects p ON p.id = m.project_id")
    .all() as unknown as { id: number; own: null | number; started: string }[];
  return rows
    .filter((r) => {
      const d = r.own ?? days;
      return d > 0 && r.started < new Date(now - d * 86_400_000).toISOString();
    })
    .map((r) => r.id);
};

/**
 * Drop transcripts older than `days`, leaving the meeting rows behind. Returns how many
 * segment rows went. 0 days means keep forever, matching every other retention knob.
 *
 * Verbatim quotes go with the segments (see the retention note at the top of this file);
 * summaries, topics and the work items themselves stay, because those are descriptions of
 * the meeting rather than a copy of it.
 */
export const pruneTranscripts = (days: number, dryRun = false): number => {
  const ids = expiredMeetingIds(days);
  if (!ids.length) return 0;
  // Integer ids read from our own table, so interpolating them is not an injection path.
  const inList = ids.join(",");
  const { n } = rawDb.prepare(`SELECT COUNT(*) AS n FROM meeting_segments WHERE meeting_id IN (${inList})`).get() as { n: number };
  if (dryRun || n === 0) return n;
  rawDb.prepare(`DELETE FROM meeting_segments WHERE meeting_id IN (${inList})`).run();
  // A meeting filed "summary only" never has transcript chunks in a project, by construction. This
  // is the backstop for one that somehow does (a copy made before the choice was switched): the
  // transcript source is dropped at the same window as the transcript. A meeting filed "keep" (or
  // never asked) stays searchable on purpose, and says so where it is filed.
  const transcriptSources = rawDb
    .prepare(
      "SELECT s.id FROM project_sources s JOIN meetings m ON s.ref = 'meeting:' || m.id " +
        `WHERE s.kind = 'meeting' AND m.keep_transcript = 0 AND m.id IN (${inList})`,
    )
    .all() as unknown as { id: number }[];
  for (const src of transcriptSources) {
    rawDb.prepare("DELETE FROM chunks WHERE source_id = ?").run(src.id);
    rawDb.prepare("DELETE FROM project_sources WHERE id = ?").run(src.id);
  }
  // Reviewed claims cited to these transcripts are kept and marked expired; unreviewed ones go with their evidence.
  const aged = ids.map((id) => `meeting:${id}`);
  const claims = expireSources("meeting", aged);
  // A kept transcript can also be given a lifetime of its own (INDEXED_TRANSCRIPT_RETENTION_DAYS; 0 = until deleted).
  let indexed = 0;
  if (INDEXED_TRANSCRIPT_RETENTION_DAYS > 0) {
    const indexedCutoff = new Date(Date.now() - INDEXED_TRANSCRIPT_RETENTION_DAYS * 86_400_000).toISOString();
    const old = rawDb
      .prepare("SELECT s.id FROM project_sources s JOIN meetings m ON s.ref = 'meeting:' || m.id WHERE s.kind = 'meeting' AND m.started < ?")
      .all(indexedCutoff) as { id: number }[];
    for (const src of old) {
      rawDb.prepare("DELETE FROM chunks WHERE source_id = ?").run(src.id);
      rawDb.prepare("DELETE FROM project_sources WHERE id = ?").run(src.id);
    }
    indexed = old.length;
  }
  logDataEvent(
    "transcript_expired",
    `transcripts older than ${days} days`,
    `${n} segment(s) removed by the retention window` +
      (claims.kept || claims.removed ? `; ${claims.kept} reviewed claim(s) kept with their evidence marked expired, ${claims.removed} unreviewed removed` : "") +
      (indexed ? `; ${indexed} indexed transcript(s) removed from projects` : ""),
  );
  // Speaker names go with the words they labelled.
  rawDb
    .prepare(`DELETE FROM meeting_speakers WHERE meeting_id IN (${inList})`)
    .run();
  // In-meeting chat answers quote the transcript, so they follow it out.
  rawDb
    .prepare(`DELETE FROM meeting_chat WHERE meeting_id IN (${inList})`)
    .run();
  // A whisper paraphrases the transcript, so its words go too. The row stays: it is one of the lines counted
  // before whispers may be shown live, and its mark is the only record of whether it was any use.
  rawDb
    .prepare(`UPDATE meeting_whispers SET text = '' WHERE meeting_id IN (${inList})`)
    .run();
  rawDb
    .prepare(`UPDATE meeting_work_items SET quote = NULL WHERE meeting_id IN (${inList})`)
    .run();
  // Decisions carry their quotes inside a JSON blob, so this one is a read-modify-write
  // rather than an UPDATE. Only rows that actually hold a quote are touched.
  const stale = rawDb
    .prepare(`SELECT meeting_id, decisions FROM meeting_extractions WHERE decisions IS NOT NULL AND meeting_id IN (${inList})`)
    .all() as unknown as { decisions: string; meeting_id: number }[];
  const blank = rawDb.prepare("UPDATE meeting_extractions SET decisions = ? WHERE meeting_id = ?");
  for (const row of stale) {
    const decisions = parseList<Decision>(row.decisions).map((d) => ({ ...d, quote: null }));
    blank.run(JSON.stringify(decisions), row.meeting_id);
  }
  return n;
};

/**
 * Remove a meeting and every row that hangs off it. Returns false if there was no such meeting.
 *
 * One transaction, so a crash halfway cannot leave a meeting with no transcript or a transcript
 * with no meeting. `study_meeting_questions` is a table of the study module, which may not have
 * been loaded in this process, hence the guarded delete. Tasks the meeting already filed into a
 * project are deliberately left alone: they are the user's now, not part of the recording.
 * Callers (session.deleteMeeting) own the guards and the side effects outside the database.
 */
export const deleteMeeting = (id: number): boolean => {
  if (!getMeeting(id)) return false;
  rawDb.exec("BEGIN");
  try {
    for (const table of [
      "meeting_segments",
      "meeting_speakers",
      "meeting_extractions",
      "meeting_work_items",
      "meeting_tags",
      "meeting_chat",
      "meeting_whispers",
      // Voice vectors and the voice samples this meeting gave (src/meetings/voiceprints.ts).
      "meeting_voices",
      "voiceprint_samples",
      "voiceprint_dismissed",
    ]) {
      rawDb.prepare(`DELETE FROM ${table} WHERE meeting_id = ?`).run(id);
    }
    try {
      // Marks (src/meetings/moments.ts) go with their meeting.
      rawDb.prepare("DELETE FROM meeting_marks WHERE meeting_id = ?").run(id);
    } catch {
      /* no marks table yet */
    }
    try {
      rawDb.prepare("DELETE FROM study_meeting_questions WHERE meeting_id = ?").run(id);
    } catch {
      /* the study module's table does not exist yet: nothing to delete */
    }
    rawDb.prepare("DELETE FROM meetings WHERE id = ?").run(id);
    rawDb.exec("COMMIT");
  } catch (err) {
    rawDb.exec("ROLLBACK");
    throw err;
  }
  return true;
};

/**
 * Capture that outlived the process holding it. A `recording` row with no live process is a
 * meeting whose server was killed mid-session; without this the next boot would refuse to
 * start a new capture forever, because one already claims to be running.
 */
export const reapOrphans = (): number => {
  const res = rawDb
    .prepare("UPDATE meetings SET status = 'abandoned', ended = COALESCE(ended, ?) WHERE status IN ('recording','transcribing')")
    .run(now());
  return Number(res.changes ?? 0);
};
