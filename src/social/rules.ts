/**
 * The numbers the Bluesky and Threads publishers run on, in one place (docs/SOCIAL.md).
 *
 * Code owns these, never a prompt and never the kit. Where a number comes from a platform's
 * documentation the comment says which, read on 2026-12-12. Both hosts are named here and
 * nowhere else (test/architecture.test.mjs pins that).
 */

export type Platform = "bluesky" | "threads";
export const PLATFORMS: readonly Platform[] = ["bluesky", "threads"];
export const PLATFORM_LABEL: Record<Platform, string> = { bluesky: "Bluesky", threads: "Threads" };

/**
 * Bluesky. Accounts hosted by Bluesky can send every call to the entryway, which forwards repo
 * writes to the account's own PDS. A self-hosted PDS would need its own host here.
 */
export const BSKY_HOST = "https://bsky.social";

/** Threads Graph API host and version ("Get started with the Threads API"). */
export const THREADS_HOST = "https://graph.threads.net";
export const THREADS_VERSION = "v1.0";

/**
 * Text limits. Bluesky: app.bsky.feed.post `text` is maxGraphemes 300. Threads: "Text posts are
 * limited to 500 characters"; it counts an emoji by its UTF-8 bytes, so the check here counts
 * bytes for anything outside ASCII, which can only be stricter than Threads.
 */
export const TEXT_MAX: Record<Platform, number> = { bluesky: 300, threads: 500 };

/**
 * Hashtags. Bluesky turns each `#tag` into a tag facet, so a couple are kept when they fit.
 * Threads gives a post one topic tag and shows the rest as plain text, which reads as noise, so
 * the derived Threads text carries none (docs/SOCIAL.md, decisions).
 */
export const MAX_TAGS: Record<Platform, number> = { bluesky: 3, threads: 0 };

/**
 * Images. Bluesky's app.bsky.embed.images has carried maxSize 1,000,000 bytes; a newer copy of the
 * lexicon is reported at 2,000,000. The smaller is used: the kit's posters are about 350 KB.
 * Threads takes JPEG or PNG up to 8 MB from a public URL.
 */
export const IMAGE_MAX_BYTES: Record<Platform, number> = { bluesky: 1_000_000, threads: 8 * 1024 * 1024 };

/** Alt text: app.bsky.embed.images `alt` has no grapheme cap that matters here; Threads caps alt_text at 1,000 characters. */
export const ALT_MAX_CHARS = 1000;


/** Same windows as Instagram, by kind, when the plan gives none: a service down for two days must not fire a backlog. */
export const WINDOW_MINUTES_BY_KIND: Record<string, number> = {
  countdown: 4 * 60,
  dated: 24 * 60,
  showday: 3 * 60,
};
export const DEFAULT_WINDOW_MINUTES = 12 * 60;

/** This install's own ceiling per platform per rolling 24 hours, far under either platform's. */
export const MAX_PUBLISHES_PER_DAY = 6;

/** Tries at a step before the row is failed and you are told. */
export const MAX_ATTEMPTS = 3;

/**
 * Threads: "wait on average 30 seconds before publishing a media container". The container is
 * made at the slot and published on the first sweep at least this long after.
 */
export const THREADS_CONTAINER_WAIT_MS = 30_000;

/** How long after a publish with an unknown outcome before "not there" is believed. Same reasoning as Instagram. */
export const RECONCILE_WAIT_MS = 2 * 60_000;
export const RECONCILE_NOTIFY_AFTER = 3;

/** Request timeout. A slow answer to a write is an unknown outcome, not a failure. */
export const API_TIMEOUT_MS = 30_000;

/**
 * Threads long-lived tokens last 60 days and can be refreshed once they are a day old. The tick
 * refreshes one that is older than this, so a token in use never runs out, and warns when one is
 * within TOKEN_WARN_DAYS of its end (a refresh that keeps failing).
 */
export const THREADS_LIFETIME_MS = 60 * 86_400_000;
export const THREADS_REFRESH_AFTER_DAYS = 7;
export const TOKEN_WARN_DAYS = 10;

/**
 * The calendar of queued posts (src/social/calendar.ts; SPEC section 5, amendment of 2026-12-22).
 *
 * eventMinutes        how long each event is drawn. A post is an instant; fifteen minutes is the
 *                     shortest block that is still readable in a week view.
 * horizonDays         how far ahead a row gets an event. The plan is seeded a season at a time, and
 *                     an event that far out would be rewritten many times before it mattered.
 * intervalMs          how often the server looks. A pass with nothing changed reads two tables and
 *                     calls nobody, so this is about how soon an approval shows, not about cost.
 * maxWritesPerPass    the most events one pass creates or changes, so the first run after a seed is
 *                     a few passes, not one burst of hundreds of calls.
 * errorBackoffMs      after Google refuses or cannot be reached, wait this long before trying again.
 * calendarCacheMs     how long the calendar's id is remembered before its name is looked up again.
 * textChars           how much of the post's text goes in the event's description.
 */
export const CALENDAR_SYNC = {
  calendarCacheMs: 60 * 60_000,
  errorBackoffMs: 30 * 60_000,
  eventMinutes: 15,
  horizonDays: 60,
  intervalMs: 5 * 60_000,
  maxWritesPerPass: 30,
  textChars: 600,
};
