/**
 * Queued posts on a Google calendar: one timed event per queue row, kept in step with the row.
 * docs/SOCIAL.md ("The calendar of queued posts"); the decision is SPEC section 5, amendment of 2026-12-22.
 *
 * Code only, no model and no tool: nothing here is reachable from a run. The server calls `pass`
 * on a timer. It reads the Instagram queue and the Bluesky and Threads queue, works out the event
 * each row should have, and writes only where that differs from what it last wrote.
 *
 * What shapes it:
 *   - There is no calendar delete (src/google/write.ts), so a second copy of an event would stay
 *     for good. Each event is created under an id made from its row, which Google refuses to
 *     create twice: a create that timed out is simply sent again.
 *   - For the same reason an event is never removed. A post that is skipped, fails or goes out
 *     keeps its event, relabelled. An event you delete by hand stays deleted.
 *   - Switching this off stops the writing and leaves the events where they are. The calendar is
 *     a dedicated one so that deleting it in Google is the way to clear them.
 *   - The calendar is named in policy.json, must be one of `google.write.calendars`, and is never
 *     created here.
 *   - What was written is remembered in its own table, not in the queues' rows: the queues are
 *     what gets approved and published, and nothing about a calendar belongs in that.
 */
import { createHash } from "node:crypto";
import { listCalendars } from "../google/client.ts";
import type { CalendarInfo } from "../google/client.ts";
import * as write from "../google/write.ts";
import * as igQueue from "../instagram/queue.ts";
import { modeOf as instagramModeOf } from "../instagram/runner.ts";
import { zonedText } from "../instagram/time.ts";
import { rawDb } from "../memory/store.ts";
import type { Policy } from "../types.ts";
import * as socialQueue from "./queue.ts";
import { CALENDAR_SYNC, PLATFORM_LABEL, PLATFORMS } from "./rules.ts";
import { modeOf as socialModeOf } from "./runner.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS social_calendar_events (
    row_key TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    hash TEXT NOT NULL,
    slot TEXT NOT NULL,
    title TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open',
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
`);

/**
 * open     the row can still change, so it is looked at every pass
 * settled  the row is finished (published, skipped or failed) and its event says so
 * gone     Google no longer has the event (deleted by hand): it is left alone from then on
 */
type State = "gone" | "open" | "settled";

interface Tracked {
  calendar_id: string;
  event_id: string;
  hash: string;
  row_key: string;
  /** The start and time zone last written, so a move is sent only when there is one. */
  slot: string;
  state: State;
  /** The title last written, without its standing: what a row removed from its queue is still called. */
  title: string;
}

type Mode = "dry" | "live" | "off";
type RowStatus = "container" | "failed" | "pending" | "published" | "publishing" | "skipped";

/** What the two queues' rows have in common, as far as an event needs. */
export interface Item {
  account: string;
  approved: boolean;
  /** "Instagram", "Instagram Story", "Instagram Reel", "Bluesky", "Threads". */
  label: string;
  mode: Mode;
  permalink: null | string;
  publishAt: string;
  rowId: string;
  /** "instagram:<row id>" or "social:<row id>": the two queues number their rows independently. */
  rowKey: string;
  status: RowStatus;
  text: string;
  title: string;
  tz: string;
}

export interface EventSpec {
  /** The title without its standing ("Bluesky: One hour out"). */
  bare: string;
  description: string;
  /** Local wall time in `timeZone`, YYYY-MM-DDTHH:MM. */
  start: string;
  timeZone: string;
  title: string;
}

const FINAL: readonly RowStatus[] = ["failed", "published", "skipped"];
const iso = (d: Date): string => d.toISOString();

const fromInstagram = (r: igQueue.QueueRow, mode: Mode): Item => ({
  account: r.account,
  approved: igQueue.isApproved(r),
  label: r.surface === "story" ? "Instagram Story" : r.media_type === "video" ? "Instagram Reel" : "Instagram",
  mode,
  permalink: r.permalink,
  publishAt: r.publish_at,
  rowId: r.id,
  rowKey: `instagram:${r.id}`,
  status: r.status,
  text: r.caption,
  title: igQueue.rowTitle(r),
  tz: r.tz,
});

const fromSocial = (r: socialQueue.SocialRow, mode: Mode): Item => {
  // These rows have no title of their own. The picture's file name gives one, as on the queue screen; a post
  // with no picture is named by how it starts.
  const named = igQueue.rowTitle({ image_path: r.image_path, post_id: r.post_id, title: null });
  const opening = r.text.split("\n")[0].trim().slice(0, 60);
  return {
    account: r.account,
    approved: socialQueue.isApproved(r),
    label: PLATFORM_LABEL[r.platform],
    mode,
    permalink: r.permalink,
    publishAt: r.publish_at,
    rowId: r.id,
    rowKey: `social:${r.id}`,
    status: r.status,
    text: r.text,
    title: named === r.post_id && opening ? opening : named,
    tz: r.tz,
  };
};

/** The one or two words in front of the title, and the sentence that opens the description. */
const standing = (i: Item): { line: string; word: string } => {
  if (i.status === "published") return { line: "Posted.", word: "Posted" };
  if (i.status === "skipped") return { line: "Skipped: its window passed, or it was pulled by hand. It was not posted.", word: "Skipped" };
  if (i.status === "failed") return { line: "Failed: it gave up after errors and was not posted. The queue screen says why.", word: "Failed" };
  if (i.mode === "off") return { line: `${i.label.replace(/ (Story|Reel)$/, "")} publishing is switched off in policy.json, so this will not be posted.`, word: "Switched off" };
  if (!i.approved) return { line: "Waiting for your approval on the queue screen. It will not be posted until then.", word: "Needs approval" };
  if (i.mode === "dry") return { line: "Approved, but publishing is a dry run, so this will not be posted.", word: "Dry run" };
  return { line: "Approved and scheduled.", word: "" };
};

const START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const FOOTER = (rowId: string): string =>
  `Kept in step by AgentSpine from its queue (row ${rowId}). A change made here is overwritten, and an event is relabelled, never removed.`;
const titled = (word: string, bare: string): string => `${word ? `${word} · ` : ""}${bare}`.slice(0, 120);

/**
 * The wall-clock start in the row's zone, worked out from the instant the runner posts at. Not from the row's
 * own slot text: that is what a person typed, and the instant is what happens. Null when the zone is not one.
 */
const startOf = (i: Item): null | string => {
  try {
    const start = zonedText(new Date(i.publishAt), i.tz).replace(" ", "T");
    return START.test(start) ? start : null;
  } catch {
    return null;
  }
};

/** The event a row should have, or null when its slot cannot be placed on a calendar. */
export const eventFor = (i: Item): EventSpec | null => {
  const start = startOf(i);
  if (!start) return null;
  const s = standing(i);
  const text = i.text.length > CALENDAR_SYNC.textChars ? `${i.text.slice(0, CALENDAR_SYNC.textChars).trimEnd()}…` : i.text;
  const bare = `${i.label}: ${i.title}`;
  return {
    bare,
    description: [
      s.line,
      `${i.label}, @${i.account.replace(/^@/, "")}.`,
      ...(i.permalink ? [i.permalink] : []),
      ...(text ? ["", text] : []),
      "",
      FOOTER(i.rowId),
    ].join("\n"),
    start,
    timeZone: i.tz,
    title: titled(s.word, bare),
  };
};

const hashOf = (e: EventSpec): string => createHash("sha256").update(JSON.stringify([e.title, e.description, e.start, e.timeZone])).digest("hex");

/** Hex is inside the a to v and 0 to 9 that Calendar allows in an id. The same row always gets the same event. */
export const eventIdOf = (rowKey: string): string => createHash("sha256").update(`agentspine-social:${rowKey}`).digest("hex").slice(0, 40);

export interface CalendarConfig {
  calendar: string;
}

/**
 * The calendar to write to, or why not. Off unless `socialCalendar.enabled` is exactly true, Google writes
 * are on, and the calendar is one `google.write.calendars` names (a list left out names none here: the
 * default there is for bill events).
 */
export const configOf = (policy: Policy): { config: CalendarConfig } | { off: string } => {
  const s = policy.socialCalendar;
  if (s?.enabled !== true) return { off: "off" };
  const name = String(s.calendar ?? "").trim();
  if (!name) return { off: 'policy.json "socialCalendar" names no calendar' };
  if (policy.google?.enabled !== true || policy.google.write?.enabled !== true) return { off: "Google writes are off in policy.json (google.write.enabled)" };
  const allowed = (policy.google.write.calendars ?? []).map((c) => c.trim().toLowerCase());
  if (!allowed.includes(name.toLowerCase())) return { off: `"${name}" is not listed in policy.json google.write.calendars` };
  return { config: { calendar: name } };
};

export interface CalendarDeps {
  create: typeof write.createTimedEvent;
  listCalendars: () => Promise<CalendarInfo[]>;
  update: typeof write.updateEvent;
}

const realDeps: CalendarDeps = { create: write.createTimedEvent, listCalendars, update: write.updateEvent };

export interface PassReport {
  created: number;
  /** Events Google no longer had. */
  gone: number;
  /** Why nothing was done, when nothing was. */
  note?: string;
  state: "error" | "off" | "ok" | "waiting";
  /** Rows with no event because their time or zone could not be read. Said in the log, so a post missing from the calendar has a reason. */
  unreadable: number;
  updated: number;
  /** Rows whose event is still to be written: over this pass's cap. */
  waiting: number;
}

const tracked = (): Map<string, Tracked> =>
  new Map((rawDb.prepare("SELECT * FROM social_calendar_events").all() as unknown as Tracked[]).map((t) => [t.row_key, t]));

const saveWritten = (t: Tracked, now: Date): void => {
  rawDb
    .prepare(
      `INSERT INTO social_calendar_events (row_key, calendar_id, event_id, hash, slot, title, state, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(row_key) DO UPDATE SET calendar_id = excluded.calendar_id, event_id = excluded.event_id, hash = excluded.hash, slot = excluded.slot, title = excluded.title, state = excluded.state, updated = excluded.updated`,
    )
    .run(t.row_key, t.calendar_id, t.event_id, t.hash, t.slot, t.title, t.state, iso(now), iso(now));
};

/** One row's event as it should be now, and whether the row can still change. */
interface Wanted {
  event: EventSpec;
  hash: string;
  rowKey: string;
  state: State;
}

const rowIdOf = (rowKey: string): string => rowKey.slice(rowKey.indexOf(":") + 1);
const slotOf = (e: EventSpec): string => `${e.start} ${e.timeZone}`;
const wantedFor = (rowKey: string, event: EventSpec, state: State): Wanted => ({ event, hash: hashOf(event), rowKey, state });

/**
 * Every row that might need its event written: what is coming up, and what already has an event that is not
 * settled. A row that has an event is followed to its end, whatever has happened to it or to its platform's
 * switch since: this is how "Posted", "Skipped", "Switched off" and "Removed" reach the calendar.
 */
const gather = (policy: Policy, now: Date, known: Map<string, Tracked>): { unreadable: number; wanted: Wanted[] } => {
  const until = iso(new Date(now.getTime() + CALENDAR_SYNC.horizonDays * 86_400_000));
  const items = new Map<string, Item>();
  const igMode = instagramModeOf(policy);
  if (igMode !== "off") for (const r of igQueue.upcoming(now, 500)) if (r.publish_at <= until) items.set(`instagram:${r.id}`, fromInstagram(r, igMode));
  for (const p of PLATFORMS) {
    const mode = socialModeOf(policy, p);
    if (mode !== "off") for (const r of socialQueue.upcoming(p, now, 500)) if (r.publish_at <= until) items.set(`social:${r.id}`, fromSocial(r, mode));
  }
  const removed: Wanted[] = [];
  for (const t of known.values()) {
    if (t.state !== "open" || items.has(t.row_key)) continue;
    const ig = t.row_key.startsWith("instagram:") ? igQueue.getRow(rowIdOf(t.row_key)) : undefined;
    const social = t.row_key.startsWith("social:") ? socialQueue.getRow(rowIdOf(t.row_key)) : undefined;
    if (ig) items.set(t.row_key, fromInstagram(ig, igMode));
    else if (social) items.set(t.row_key, fromSocial(social, socialModeOf(policy, social.platform)));
    else {
      // The row was taken out of its queue by hand. Its event stays, as every event does, and says so.
      const [start, timeZone] = t.slot.split(" ");
      const event = { bare: t.title, description: ["Removed from the queue. It was not posted.", "", FOOTER(rowIdOf(t.row_key))].join("\n"), start, timeZone, title: titled("Removed", t.title) };
      removed.push(wantedFor(t.row_key, event, "settled"));
    }
  }
  let unreadable = 0;
  const wanted = [...items.values()]
    .sort((a, b) => (a.publishAt < b.publishAt ? -1 : a.publishAt > b.publishAt ? 1 : a.rowKey < b.rowKey ? -1 : 1))
    .flatMap((i) => {
      const event = eventFor(i);
      if (!event) unreadable++;
      return event ? [wantedFor(i.rowKey, event, FINAL.includes(i.status) ? "settled" : "open")] : [];
    });
  return { unreadable, wanted: [...removed, ...wanted] };
};

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);
const isGone = (e: unknown): boolean => e instanceof write.GoogleHttpError && (e.status === 404 || e.status === 410);

/**
 * The sync, holding what it must remember between passes: the calendar's id and when Google last refused.
 * One per process; tests make their own with fake deps.
 */
export const createCalendarSync = (deps: CalendarDeps = realDeps) => {
  let cached: { at: number; id: string; name: string } | null = null;
  let retryAfter = 0;

  const calendarId = async (name: string, now: Date): Promise<null | string> => {
    if (cached && cached.name === name.toLowerCase() && now.getTime() - cached.at < CALENDAR_SYNC.calendarCacheMs) return cached.id;
    const found = (await deps.listCalendars()).find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    cached = found ? { at: now.getTime(), id: found.id, name: name.toLowerCase() } : null;
    return found?.id ?? null;
  };

  const pass = async (policy: Policy, now: Date = new Date()): Promise<PassReport> => {
    const report: PassReport = { created: 0, gone: 0, state: "ok", unreadable: 0, updated: 0, waiting: 0 };
    const c = configOf(policy);
    if ("off" in c) return { ...report, note: c.off, state: "off" };
    if (now.getTime() < retryAfter) return { ...report, note: "waiting after an error", state: "waiting" };

    const known = tracked();
    const { unreadable, wanted } = gather(policy, now, known);
    report.unreadable = unreadable;
    // No rows, no call: an install with empty queues never asks Google for anything.
    if (!wanted.length) return report;

    try {
      // Remembered for an hour, so most passes get here and through the loop below without a request.
      const id = await calendarId(c.config.calendar, now);
      if (!id) {
        retryAfter = now.getTime() + CALENDAR_SYNC.errorBackoffMs;
        return { ...report, note: `there is no calendar called "${c.config.calendar}" (it is never created: make it in Google Calendar)`, state: "error" };
      }
      let writes = 0;
      for (const w of wanted) {
        // An event written to another calendar (the name in policy.json changed) is not this one's: start again here.
        const was = known.get(w.rowKey);
        const here = was && was.calendar_id === id ? was : undefined;
        if (here?.state === "gone") continue;
        const next: Tracked = { calendar_id: id, event_id: here?.event_id ?? eventIdOf(w.rowKey), hash: w.hash, row_key: w.rowKey, slot: slotOf(w.event), state: w.state, title: w.event.bare };
        if (here && here.hash === w.hash) {
          if (here.state !== w.state) saveWritten(next, now);
          continue;
        }
        if (writes >= CALENDAR_SYNC.maxWritesPerPass) {
          report.waiting++;
          continue;
        }
        writes++;
        const when = { minutes: CALENDAR_SYNC.eventMinutes, start: w.event.start, timeZone: w.event.timeZone };
        try {
          let exists = Boolean(here);
          if (!exists) {
            const made = await deps.create(id, { description: w.event.description, id: next.event_id, title: w.event.title, ...when });
            // Already there: an earlier create got through without our hearing of it. What it says is not
            // known, so it is written over.
            exists = made.existed === true;
            if (!exists) report.created++;
          }
          if (exists) {
            await deps.update(id, next.event_id, { description: w.event.description, title: w.event.title, ...(here?.slot === next.slot ? {} : { when }) });
            report.updated++;
          }
          saveWritten(next, now);
        } catch (err) {
          if (!isGone(err)) throw err;
          // Deleted by hand. That is a decision, and making the event again would undo it.
          saveWritten({ ...next, state: "gone" }, now);
          report.gone++;
        }
      }
      return report;
    } catch (err) {
      // One failure ends the pass: the rest would fail the same way, and what was written is already remembered.
      retryAfter = now.getTime() + CALENDAR_SYNC.errorBackoffMs;
      cached = null;
      return { ...report, note: errText(err), state: "error" };
    }
  };

  return { pass };
};

/** One line for the log, or "" when a pass did nothing worth a line. */
export const reportLine = (r: PassReport): string => {
  if (r.state === "off" || r.state === "waiting") return "";
  if (r.state === "error") return `social calendar: ${r.note}; trying again in ${Math.round(CALENDAR_SYNC.errorBackoffMs / 60_000)} minutes`;
  const parts = [
    r.created && `${r.created} created`,
    r.updated && `${r.updated} updated`,
    r.gone && `${r.gone} deleted by hand and left alone`,
    r.waiting && `${r.waiting} waiting for the next pass`,
    r.unreadable && `${r.unreadable} left out because their time or zone could not be read`,
  ].filter(Boolean);
  return parts.length ? `social calendar: ${parts.join(", ")}` : "";
};
