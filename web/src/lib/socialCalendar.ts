import type { PlannedPost, PlannedState } from "./types.ts";

/**
 * The days of the Social Media calendar, as text ("2027-01-04", and "2027-01" for a month) and never as local Dates:
 * the server has already put each post on its day (src/social/planned.ts), and reading that day back through this
 * machine's zone is how a post ends up one square off. The iPhone and Mac count the same way (`SocialMonth` in Models.swift).
 */
const utc = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const text = (d: Date): string => d.toISOString().slice(0, 10);

export const monthOf = (day: string): string => day.slice(0, 7);

/** The day on this machine's clock, which is what "today" means to the person looking at it. */
export const todayText = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export const shiftMonth = (month: string, by: number): string => {
  const d = utc(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return monthOf(text(d));
};

/** Whole weeks, Sunday first, that cover the month: four to six of them. */
export const monthDays = (month: string): string[] => {
  const d = utc(`${month}-01`);
  d.setUTCDate(1 - d.getUTCDay());
  const out: string[] = [];
  do {
    for (let i = 0; i < 7; i++) {
      out.push(text(d));
      d.setUTCDate(d.getUTCDate() + 1);
    }
  } while (monthOf(text(d)) === month);
  return out;
};

export const monthLabel = (month: string): string => utc(`${month}-01`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC", year: "numeric" });

export const dayLabel = (day: string): string => utc(day).toLocaleDateString("en-US", { day: "numeric", month: "long", timeZone: "UTC", weekday: "long" });

/** "9:00 AM" is "9a" and "12:30 PM" is "12:30p": a square is about a hundred pixels wide. */
export const shortTime = (time: string): string => time.replace(":00", "").replace(/\s*([AP])M$/, (_, half: string) => half.toLowerCase());

export const byDay = (posts: readonly PlannedPost[]): Map<string, PlannedPost[]> => {
  const out = new Map<string, PlannedPost[]>();
  for (const p of posts) out.set(p.day, [...(out.get(p.day) ?? []), p]);
  return out;
};

/** The day whose posts are listed: the one picked, else today when it is in the month, else the month's first day with a post. */
export const shownDay = (picked: null | string, month: string, today: string, posts: readonly PlannedPost[]): null | string =>
  picked ?? (monthOf(today) === month ? today : (posts.find((p) => monthOf(p.day) === month)?.day ?? null));

const plural = (n: number): string => `${n} ${n === 1 ? "post" : "posts"}`;

/** The month in a sentence, with what still needs a person said first after the count. */
export const monthSummary = (posts: readonly PlannedPost[], month: string): string => {
  const mine = posts.filter((p) => monthOf(p.day) === month);
  const count = (s: PlannedState): number => mine.filter((p) => p.state === s).length;
  const parts = [
    [count("needs-approval"), "to approve"],
    [count("scheduled"), "scheduled"],
    [count("dry-run"), "dry run"],
    [count("off"), "switched off"],
    [count("failed"), "failed"],
    [count("posted"), "posted"],
  ] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
  return mine.length ? `${plural(mine.length)}: ${said.join(", ")}` : "No posts this month";
};

/** Where the calendar is: kept by the screen above it, so coming back from a post finds the same month and day. */
export interface CalendarPlace {
  month: string;
  picked: null | string;
  /** Skipped posts are left out unless asked for: they never went out and never will. */
  skipped: boolean;
}

export const calendarStart = (): CalendarPlace => ({ month: monthOf(todayText()), picked: null, skipped: false });
