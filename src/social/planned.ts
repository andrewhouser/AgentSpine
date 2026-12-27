/**
 * What goes out when, on every channel: the calendar on the Social Media screen (docs/SOCIAL.md, "The calendar on the
 * screen"). Read-only, and no Google in it: the Google calendar of queued posts is calendar.ts.
 *
 * It has its own read, not the three queues' lists put together, because a list is cut to a number of rows and a
 * calendar with posts missing from it is worse than none. A range of days is asked for and every post in it comes back.
 *
 * A post sits on the day it has in its own row's zone, which is the day its queue card names. A browser or a phone in
 * another zone would otherwise put a late post on the wrong square.
 */
import * as igQueue from "../instagram/queue.ts";
import { modeOf as instagramModeOf } from "../instagram/runner.ts";
import { zonedLabel } from "../instagram/time.ts";
import type { Policy } from "../types.ts";
import { fromInstagram, fromSocial, standing, startOf } from "./items.ts";
import type { Item, StandingState } from "./items.ts";
import * as socialQueue from "./queue.ts";
import type { Platform } from "./rules.ts";
import { PLANNED_MAX_DAYS } from "./rules.ts";
import { modeOf as socialModeOf } from "./runner.ts";

export type PlannedChannel = "instagram" | Platform;

export interface PlannedPost {
  channel: PlannedChannel;
  /** The day it goes out, "YYYY-MM-DD", in the row's own zone. */
  day: string;
  /** That moment in full, as the queue card has it: "Mon Nov 23, 2026, 9:00 AM EST". */
  dueLabel: string;
  /** The row's id in its own queue. */
  id: string;
  /** "Instagram", "Instagram Story", "Instagram Reel", "Bluesky" or "Threads". */
  label: string;
  /** What else it waits for at its slot, or null. A post that waits may go out late, or not at all. */
  onlyIf: null | string;
  permalink: null | string;
  /** The sentence that says how it stands. */
  standing: string;
  state: StandingState;
  /** The start of what will be posted. The whole of it is on the queue card, which is where it is approved. */
  text: string;
  /** "9:00 AM", in the row's own zone. */
  time: string;
  title: string;
  /** The same as `state`, in a word or two for a person. */
  word: string;
}

export interface Planned {
  from: string;
  posts: PlannedPost[];
  to: string;
  /** Posts left out because their zone could not be read, so the screen can say that some are missing. */
  unplaced: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const TEXT_CHARS = 200;

/** Midnight UTC of a real calendar day, or null: "2026-02-31" is not one, and Date would quietly make it March. */
const dayMs = (day: string): null | number => {
  if (!DAY.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms;
};

const timeIn = (at: Date, tz: string): string => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(at);

const planned = (channel: PlannedChannel, i: Item, onlyIf: null | string): null | PlannedPost => {
  const start = startOf(i);
  if (!start) return null;
  const at = new Date(i.publishAt);
  const s = standing(i);
  return {
    channel,
    day: start.slice(0, 10),
    dueLabel: zonedLabel(at, i.tz),
    id: i.rowId,
    label: i.label,
    onlyIf,
    permalink: i.permalink,
    standing: s.line,
    state: s.state,
    text: i.text.length > TEXT_CHARS ? `${i.text.slice(0, TEXT_CHARS).trimEnd()}…` : i.text,
    time: timeIn(at, i.tz),
    title: i.title,
    word: s.word || "Scheduled",
  };
};

/** Every post from `from` to `to`, both days included, soonest first. Throws on a range that is not one. */
export const plannedPosts = (policy: Policy, from: string, to: string): Planned => {
  const a = dayMs(from);
  const b = dayMs(to);
  if (a == null || b == null) throw new Error("from and to must be days, as YYYY-MM-DD");
  if (b < a) throw new Error("to is before from");
  if (b - a > PLANNED_MAX_DAYS * DAY_MS) throw new Error(`a calendar shows at most ${PLANNED_MAX_DAYS} days`);
  // A day either side, because a day in some zone starts up to 14 hours from UTC's. The exact cut is on `day` below.
  const lo = new Date(a - DAY_MS).toISOString();
  const hi = new Date(b + 2 * DAY_MS).toISOString();

  const found: { at: string; post: null | PlannedPost }[] = [];
  const igMode = instagramModeOf(policy);
  for (const r of igQueue.rowsBetween(lo, hi)) {
    found.push({ at: r.publish_at, post: planned("instagram", fromInstagram(r, igMode), r.require_live === 1 ? "Waits for the stream" : null) });
  }
  for (const r of socialQueue.rowsBetween(lo, hi)) {
    const onlyIf = r.require_live !== 1 ? null : r.kind === "replay" ? "Waits for the replay to start" : "Waits for the live show, not a replay";
    found.push({ at: r.publish_at, post: planned(r.platform, fromSocial(r, socialModeOf(policy, r.platform)), onlyIf) });
  }
  found.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  return {
    from,
    posts: found.flatMap(({ post }) => (post && post.day >= from && post.day <= to ? [post] : [])),
    to,
    unplaced: found.filter((f) => !f.post).length,
  };
};
