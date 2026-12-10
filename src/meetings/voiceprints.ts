/**
 * Voiceprints: recognise a person's voice in a later meeting (docs/PLAN-open-work.md section 20).
 *
 * The diarizer already turns every stretch of speech into a speaker embedding to group it into "Speaker 1, 2, 3"; it
 * now also hands back one vector per speaker (services/diarize/diarize.py, `--voices`). Three things use it:
 *
 * - **Learning is naming.** When you name a speaker, that meeting's vector for the speaker becomes a sample of the
 *   person's voice. Renaming moves the sample; clearing the name removes it. Nothing is learned that you did not say.
 * - **Suggesting, never applying.** For a speaker you have not named, the closest known voice is offered as
 *   "sounds like Priya" when it clears VOICEPRINT_MIN_SIMILARITY and beats the next voice by VOICEPRINT_MIN_MARGIN.
 *   You confirm (which names the speaker, and so adds a sample) or dismiss it. Each name is offered for at most one
 *   speaker per meeting. A meeting's own samples never count toward its own suggestions.
 * - **Recurring meetings first.** A sprint's standup has the same handful of people every time, so the voices
 *   already named in earlier meetings with the same title are tried first, and everyone else only if none of them
 *   matches. Fewer candidates is most of the accuracy a room mic can give.
 *
 * A voice is the mean of its samples, weighted by seconds of speech, computed when it is needed: there is no stored
 * "print" to drift away from its samples, and deleting a meeting or a person removes exactly what they contributed.
 *
 * Voice vectors are biometric data about other people. They are kept only while VOICEPRINTS_ENABLED is on, never
 * leave this database, never reach a prompt or a log, and every one belongs to a meeting (deleted with it) or to a
 * named voice (deleted from the Voices list).
 */
import { VOICEPRINT_MIN_MARGIN, VOICEPRINT_MIN_SIMILARITY, VOICEPRINTS_ENABLED } from "../config.ts";
import { logDataEvent, rawDb } from "../memory/store.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS meeting_voices (
    meeting_id INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    vector BLOB NOT NULL,
    seconds REAL NOT NULL,
    PRIMARY KEY (meeting_id, idx)
  );
  CREATE TABLE IF NOT EXISTS voiceprint_samples (
    meeting_id INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    vector BLOB NOT NULL,
    seconds REAL NOT NULL,
    created TEXT NOT NULL,
    PRIMARY KEY (meeting_id, idx)
  );
  CREATE INDEX IF NOT EXISTS idx_voiceprint_samples_name ON voiceprint_samples (name_key);
  CREATE TABLE IF NOT EXISTS voiceprint_dismissed (
    meeting_id INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    name_key TEXT NOT NULL,
    PRIMARY KEY (meeting_id, idx, name_key)
  );
`);

export interface Voice {
  seconds: number;
  vector: number[];
}

export interface VoiceSuggestion {
  index: number;
  name: string;
  /** Cosine similarity, 0 to 1 in practice. */
  score: number;
}

export interface KnownVoice {
  meetings: number;
  name: string;
  seconds: number;
}

/** Thresholds for one decision; the defaults are the configured ones, and the eval tries others. */
export interface MatchRules {
  minMargin: number;
  minSimilarity: number;
}

const RULES: MatchRules = { minMargin: VOICEPRINT_MIN_MARGIN, minSimilarity: VOICEPRINT_MIN_SIMILARITY };

/** Case and spacing do not make two people: "priya " and "Priya" are one voice. */
export const nameKey = (name: string): string => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
/** Earlier instances of a recurring meeting share a title; numbering and dates in it do not make it a new meeting. */
const titleKey = (title: null | string): string =>
  (title ?? "").toLowerCase().replace(/\d+/g, " ").replace(/[^\p{L} ]+/gu, " ").replace(/\s+/g, " ").trim();

const fromBlob = (b: Buffer): Float32Array => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

const unit = (v: ArrayLike<number>): Float32Array | null => {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  if (!n || !Number.isFinite(n)) return null;
  const out = new Float32Array(v.length);
  const s = 1 / Math.sqrt(n);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * s;
  return out;
};

const dot = (a: Float32Array, b: Float32Array): number => {
  if (a.length !== b.length) return -1;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Store one detection run's vectors. A new run may number people differently, so its samples and dismissals go. */
export const saveMeetingVoices = (meetingId: number, voices: Record<string, Voice> | undefined, enabled = VOICEPRINTS_ENABLED): number => {
  rawDb.prepare("DELETE FROM meeting_voices WHERE meeting_id = ?").run(meetingId);
  rawDb.prepare("DELETE FROM voiceprint_samples WHERE meeting_id = ?").run(meetingId);
  rawDb.prepare("DELETE FROM voiceprint_dismissed WHERE meeting_id = ?").run(meetingId);
  if (!enabled || !voices) return 0;
  const insert = rawDb.prepare("INSERT INTO meeting_voices (meeting_id, idx, vector, seconds) VALUES (?,?,?,?)");
  let saved = 0;
  for (const [key, voice] of Object.entries(voices)) {
    const idx = Number(key);
    const vec = Array.isArray(voice?.vector) ? unit(voice.vector) : null;
    if (!Number.isInteger(idx) || idx < 0 || !vec || !(Number(voice.seconds) > 0)) continue;
    insert.run(meetingId, idx, Buffer.from(vec.buffer), Number(voice.seconds));
    saved++;
  }
  return saved;
};

/** Called whenever a speaker is named, renamed or cleared: the sample follows the name. */
export const learnFromName = (meetingId: number, idx: number, name: string, enabled = VOICEPRINTS_ENABLED): boolean => {
  rawDb.prepare("DELETE FROM voiceprint_samples WHERE meeting_id = ? AND idx = ?").run(meetingId, idx);
  const clean = name.trim();
  // "Speaker 2" typed back in is a label, not a person.
  if (!enabled || !clean || /^speaker \d+$/i.test(clean)) return false;
  const row = rawDb.prepare("SELECT vector, seconds FROM meeting_voices WHERE meeting_id = ? AND idx = ?").get(meetingId, idx) as
    | undefined
    | { seconds: number; vector: Buffer };
  if (!row) return false;
  rawDb
    .prepare("INSERT INTO voiceprint_samples (meeting_id, idx, name, name_key, vector, seconds, created) VALUES (?,?,?,?,?,?,?)")
    .run(meetingId, idx, clean.slice(0, 80), nameKey(clean), row.vector, row.seconds, new Date().toISOString());
  return true;
};

interface Candidate {
  key: string;
  name: string;
  vector: Float32Array;
}

/** Every known voice, as the weighted mean of its samples, leaving out the given meeting's own. */
const knownVoices = (excludeMeeting: number): { all: Candidate[]; peers: Set<string> } => {
  const rows = rawDb
    .prepare(
      "SELECT s.name, s.name_key AS key, s.vector, s.seconds, s.created, m.title FROM voiceprint_samples s " +
        "LEFT JOIN meetings m ON m.id = s.meeting_id WHERE s.meeting_id != ? ORDER BY s.created",
    )
    .all(excludeMeeting) as { created: string; key: string; name: string; seconds: number; title: null | string; vector: Buffer }[];
  const thisTitle = titleKey(
    (rawDb.prepare("SELECT title FROM meetings WHERE id = ?").get(excludeMeeting) as undefined | { title: null | string })?.title ?? null,
  );
  const sums = new Map<string, { name: string; sum: Float32Array }>();
  const peers = new Set<string>();
  for (const r of rows) {
    const v = fromBlob(r.vector);
    const entry = sums.get(r.key);
    // The newest spelling of a name is the one shown.
    if (!entry) sums.set(r.key, { name: r.name, sum: v.map((x) => x * r.seconds) });
    else if (entry.sum.length === v.length) {
      entry.name = r.name;
      for (let i = 0; i < v.length; i++) entry.sum[i] += v[i] * r.seconds;
    }
    if (thisTitle && titleKey(r.title) === thisTitle) peers.add(r.key);
  }
  const all: Candidate[] = [];
  for (const [key, { name, sum }] of sums) {
    const vector = unit(sum);
    if (vector) all.push({ key, name, vector });
  }
  return { all, peers };
};

/** The best candidate for one voice within a pool, if it clears both the similarity floor and the margin. */
const bestIn = (voice: Float32Array, pool: Candidate[], rules: MatchRules, refused: Set<string>): null | { key: string; name: string; score: number } => {
  const scored = pool
    .filter((c) => !refused.has(c.key))
    .map((c) => ({ key: c.key, name: c.name, score: dot(voice, c.vector) }))
    .sort((a, b) => b.score - a.score);
  const [first, second] = scored;
  if (!first || first.score < rules.minSimilarity) return null;
  if (second && first.score - second.score < rules.minMargin) return null;
  return first;
};

/**
 * Suggestions for this meeting's unnamed speakers. Empty when voiceprints are off. `named` is the meeting's
 * speakers that already have a name, which are never re-suggested.
 */
export const suggestVoices = (meetingId: number, named: Set<number>, enabled = VOICEPRINTS_ENABLED, rules: MatchRules = RULES): VoiceSuggestion[] => {
  if (!enabled) return [];
  const voices = (rawDb.prepare("SELECT idx, vector FROM meeting_voices WHERE meeting_id = ?").all(meetingId) as { idx: number; vector: Buffer }[])
    .filter((v) => !named.has(v.idx))
    .map((v) => ({ idx: v.idx, vector: fromBlob(v.vector) }));
  if (!voices.length) return [];
  const { all, peers } = knownVoices(meetingId);
  if (!all.length) return [];
  const peerPool = all.filter((c) => peers.has(c.key));
  // A name already given to someone in this meeting is not offered for a second speaker.
  const taken = new Set(
    (rawDb.prepare("SELECT name FROM meeting_speakers WHERE meeting_id = ?").all(meetingId) as { name: string }[]).map((r) => nameKey(r.name)),
  );
  const dismissed = rawDb.prepare("SELECT name_key FROM voiceprint_dismissed WHERE meeting_id = ? AND idx = ?");
  const picks: { idx: number; key: string; name: string; score: number }[] = [];
  for (const v of voices) {
    const refused = new Set([...taken, ...(dismissed.all(meetingId, v.idx) as { name_key: string }[]).map((r) => r.name_key)]);
    const hit = (peerPool.length ? bestIn(v.vector, peerPool, rules, refused) : null) ?? bestIn(v.vector, all, rules, refused);
    if (hit) picks.push({ idx: v.idx, ...hit });
  }
  // One speaker per name: the closer match keeps it.
  const used = new Set<string>();
  const out: VoiceSuggestion[] = [];
  for (const p of picks.sort((a, b) => b.score - a.score)) {
    if (used.has(p.key)) continue;
    used.add(p.key);
    out.push({ index: p.idx, name: p.name, score: Math.round(p.score * 100) / 100 });
  }
  return out.sort((a, b) => a.index - b.index);
};

/** "Not them": this name is not offered for this speaker again. */
export const dismissSuggestion = (meetingId: number, idx: number, name: string): void => {
  rawDb.prepare("INSERT OR IGNORE INTO voiceprint_dismissed (meeting_id, idx, name_key) VALUES (?,?,?)").run(meetingId, idx, nameKey(name));
};

export const listVoices = (): KnownVoice[] =>
  (
    rawDb
      .prepare(
        "SELECT (SELECT name FROM voiceprint_samples t WHERE t.name_key = s.name_key ORDER BY t.created DESC LIMIT 1) AS name, " +
          "COUNT(DISTINCT meeting_id) AS meetings, SUM(seconds) AS seconds FROM voiceprint_samples s GROUP BY name_key ORDER BY name COLLATE NOCASE",
      )
      .all() as unknown as KnownVoice[]
  ).map((v) => ({ ...v, seconds: Math.round(v.seconds) }));

/** Forget a person's voice: every sample of it. The names in transcripts stay, because you wrote them. */
export const deleteVoice = (name: string): number => {
  const key = nameKey(name);
  const n = Number(rawDb.prepare("DELETE FROM voiceprint_samples WHERE name_key = ?").run(key).changes);
  rawDb.prepare("DELETE FROM voiceprint_dismissed WHERE name_key = ?").run(key);
  // Counted, never named: the data log is for what happened to data, not whose it was.
  if (n) logDataEvent("delete", "voiceprint", `${n} sample(s)`);
  return n;
};

/** Everything a meeting contributed, for deleting the meeting. */
export const forgetMeetingVoices = (meetingId: number): void => {
  for (const table of ["meeting_voices", "voiceprint_samples", "voiceprint_dismissed"]) {
    rawDb.prepare(`DELETE FROM ${table} WHERE meeting_id = ?`).run(meetingId);
  }
};

export interface EvalRow {
  minSimilarity: number;
  none: number;
  right: number;
  wrong: number;
}

/**
 * How often the suggestion would have been right, from meetings where you named the speakers yourself: each named
 * speaker is matched against every other meeting's voices, its own meeting left out, at several thresholds. Counts
 * only, so the output can be pasted anywhere.
 */
export const evaluateVoices = (thresholds: number[] = [0.4, 0.5, 0.6, 0.7, 0.8], minMargin = VOICEPRINT_MIN_MARGIN): { rows: EvalRow[]; samples: number } => {
  const samples = rawDb.prepare("SELECT meeting_id AS meetingId, name_key AS key, vector FROM voiceprint_samples").all() as {
    key: string;
    meetingId: number;
    vector: Buffer;
  }[];
  const rows = thresholds.map((minSimilarity) => {
    const row: EvalRow = { minSimilarity, none: 0, right: 0, wrong: 0 };
    for (const s of samples) {
      const { all, peers } = knownVoices(s.meetingId);
      const rules = { minMargin, minSimilarity };
      const voice = fromBlob(s.vector);
      const peerPool = all.filter((c) => peers.has(c.key));
      const hit = (peerPool.length ? bestIn(voice, peerPool, rules, new Set()) : null) ?? bestIn(voice, all, rules, new Set());
      if (!hit) row.none++;
      else if (hit.key === s.key) row.right++;
      else row.wrong++;
    }
    return row;
  });
  return { rows, samples: samples.length };
};
