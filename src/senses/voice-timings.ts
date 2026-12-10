/**
 * Time to the first sound of a spoken reply, as each client measured it (docs/VOICE.md, "Time to the first sound").
 *
 * The web logged this to its console from 2026-11-29 and nobody read it; the iPhone and Mac did not time it at all.
 * Every client now sends its number here, so the three can be compared from one place (`npm run voice:timings`)
 * and a change meant to make voice faster can be checked against the weeks before it.
 *
 * The clock starts when the client decides you have stopped talking (0.8 s of quiet on the web, 1.0 s on the iPhone
 * and Mac) and stops when the first piece of the reply starts playing. So it covers the upload, Whisper, the model
 * and the first piece of speech, and not the quiet that ended your sentence.
 */
import { rawDb } from "../memory/store.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS voice_timings (
    id INTEGER PRIMARY KEY,
    created TEXT NOT NULL DEFAULT (datetime('now')),
    client TEXT NOT NULL,
    ms INTEGER NOT NULL,
    streamed INTEGER NOT NULL,
    typed INTEGER NOT NULL DEFAULT 0
  );
`);

export const VOICE_CLIENTS = ["web", "iphone", "mac"] as const;
export type VoiceClient = (typeof VOICE_CLIENTS)[number];

/** Above this the number is a client that slept or a clock that jumped, not a slow reply. */
export const MAX_TIMING_MS = 10 * 60_000;
/** Kept long enough to compare a month before a change with a month after it. */
const KEEP_DAYS = 120;

export interface TimingInput {
  client: VoiceClient;
  ms: number;
  /** The first piece was spoken while the reply was still being written. */
  streamed: boolean;
  /** The message was typed with voice on, so the clock started at Send and there was no Whisper pass. */
  typed?: boolean;
}

/** Whether a request body is a timing worth keeping. Anything else is refused rather than stored as a guess. */
export const parseTiming = (body: unknown): null | TimingInput => {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!VOICE_CLIENTS.includes(b.client as VoiceClient)) return null;
  if (typeof b.ms !== "number" || !Number.isFinite(b.ms) || b.ms < 0 || b.ms > MAX_TIMING_MS) return null;
  return { client: b.client as VoiceClient, ms: Math.round(b.ms), streamed: b.streamed === true, typed: b.typed === true };
};

export const recordTiming = (t: TimingInput): void => {
  rawDb
    .prepare("INSERT INTO voice_timings (client, ms, streamed, typed) VALUES (?, ?, ?, ?)")
    .run(t.client, Math.round(t.ms), t.streamed ? 1 : 0, t.typed ? 1 : 0);
  rawDb.prepare(`DELETE FROM voice_timings WHERE created < datetime('now', '-${KEEP_DAYS} days')`).run();
};

export interface TimingSummary {
  client: VoiceClient;
  count: number;
  median: number;
  p90: number;
  /** How many were spoken while the reply was still being written. */
  streamed: number;
  typed: boolean;
}

const quantile = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** Per client, spoken and typed apart (a typed message skips Whisper, so mixing them flatters the number). */
export const summarizeTimings = (days = 14): TimingSummary[] => {
  const rows = rawDb
    .prepare(`SELECT client, ms, streamed, typed FROM voice_timings WHERE created >= datetime('now', ?) ORDER BY ms`)
    .all(`-${Math.max(1, Math.floor(days))} days`) as { client: VoiceClient; ms: number; streamed: number; typed: number }[];
  const out: TimingSummary[] = [];
  for (const client of VOICE_CLIENTS) {
    for (const typed of [false, true]) {
      const mine = rows.filter((r) => r.client === client && !!r.typed === typed);
      if (!mine.length) continue;
      const ms = mine.map((r) => r.ms);
      out.push({ client, count: mine.length, median: quantile(ms, 0.5), p90: quantile(ms, 0.9), streamed: mine.filter((r) => r.streamed).length, typed });
    }
  }
  return out;
};
