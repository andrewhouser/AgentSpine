/**
 * The numbers the Instagram publisher runs on, in one place.
 *
 * Code owns these, never a prompt and never the queue's seed file. Where a number comes from
 * Meta's documentation the comment says which page and when it was read (2026-11-22), because
 * these are the values most likely to be wrong the next time someone opens this file.
 */

/**
 * Instagram API with Unified Login, which is served from the Facebook Graph host. It was
 * graph.instagram.com until 2026-12-11 (docs/INSTAGRAM.md, decisions). "The latest version is:
 * v27.0" (media insights reference).
 */
export const GRAPH_HOST = "https://graph.facebook.com";
export const GRAPH_VERSION = "v27.0";

/**
 * How long before the publish time the container is created.
 *
 * A container expires 24 hours after it is made (IG Container reference: EXPIRED means "not
 * published within 24 hours"), so building one when a week is staged would leave most of them
 * dead by their slot. Five minutes is long enough for Meta to fetch a JPEG and short enough
 * that an approval pulled an hour before the slot never produced a container at all.
 */
export const CONTAINER_LEAD_MS = 5 * 60_000;
/**
 * A Story video is transcoded by Meta before it can be published, and the container reads IN_PROGRESS until then.
 * Fifteen minutes gives that room so a video due at noon is not late. A "live now" row still waits for its slot.
 */
export const VIDEO_CONTAINER_LEAD_MS = 15 * 60_000;

/**
 * How long a post stays publishable after its slot, by kind, when the plan gives no window.
 *
 * Every row has a window, the evergreen ones included: a service that was down for two days
 * must not come back and fire the backlog in one burst. The time-bound kinds are short because
 * their wording is only true for a few hours ("one more sleep", "it's Friday").
 */
export const WINDOW_MINUTES_BY_KIND: Record<string, number> = {
  countdown: 4 * 60,
  dated: 24 * 60,
  showday: 3 * 60,
};
export const DEFAULT_WINDOW_MINUTES = 12 * 60;

/**
 * This install's own ceiling on posts in a rolling 24 hours, well under Meta's. The calendar
 * never plans more than three in a day; six leaves room for a manual extra and still stops a
 * bug from emptying the queue onto the grid.
 */
export const MAX_PUBLISHES_PER_DAY = 6;

/** Tries at creating a container, or at publishing one, before the row is failed and you are told. */
export const MAX_ATTEMPTS = 3;

/**
 * How long after a publish call with an unknown outcome a FINISHED container is believed.
 *
 * A timed-out `media_publish` may still be running on Meta's side, and for a moment the
 * container can still read FINISHED. Publishing again in that moment is the duplicate this whole
 * module exists to prevent, so the reconcile step waits this long before it trusts "not
 * published yet".
 */
export const RECONCILE_WAIT_MS = 2 * 60_000;

/** Failed reconcile checks before you are told that a post's fate is unknown. It stays held either way. */
export const RECONCILE_NOTIFY_AFTER = 3;

/** Content publishing guide: "Maximum 2200 characters, 30 hashtags, and 20 @ tags". */
export const CAPTION_MAX_CHARS = 2200;
export const CAPTION_MAX_HASHTAGS = 30;
export const CAPTION_MAX_MENTIONS = 20;

/** Content publishing guide, image specifications: JPEG only, 8 MB, feed aspect 4:5 to 1.91:1. */
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const FEED_ASPECT_MIN = 4 / 5;
export const FEED_ASPECT_MAX = 1.91;

/**
 * Content publishing guide, Story video specifications: MP4 or MOV, at most 100 MB, 3 to 60 seconds. Both are taken:
 * the kit makes MP4, and a video picked from an iPhone's library is a MOV (added 2026-12-22). Taken from Meta's
 * reference, not yet confirmed by a live publish.
 */
export const STORY_VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const STORY_VIDEO_MIN_SECONDS = 3;
export const STORY_VIDEO_MAX_SECONDS = 60;
/**
 * A video on the feed is a Reel (added 2026-12-22). IG User Media reference, "Reel Specifications", read that day:
 * "MOV or MP4 (MPEG-4 Part 14), no edit lists, moov atom at the front of the file", 3 seconds to 15 minutes, 300 MB.
 * Also unconfirmed by a live publish. Codecs, frame rate, width and aspect are left to Meta: a file it cannot use
 * shows up as a container in ERROR.
 */
export const REEL_VIDEO_MAX_BYTES = 300 * 1024 * 1024;
export const REEL_VIDEO_MIN_SECONDS = 3;
export const REEL_VIDEO_MAX_SECONDS = 15 * 60;
/**
 * A Reel's chosen cover (added 2026-12-22). Same reference, "specifications for a Reels cover photo", read that day:
 * JPEG, "8MB maximum", and "We recommend 9:16 to avoid cropping or blank space". Another shape is not refused: Meta
 * uses its middle 9:16 for the Reels tab, so a cover more than `COVER_ASPECT_SLACK` off 9:16 gets a note saying so and
 * is still sent. Unconfirmed by a live publish, like the rest of a Reel.
 */
export const COVER_MAX_BYTES = 8 * 1024 * 1024;
export const COVER_ASPECT = 9 / 16;
export const COVER_ASPECT_SLACK = 0.01;
/** A cover is at most 8 MB, so its fetch gets what an image's does, not a video's five minutes. */
export const COVER_FETCH_TIMEOUT_MS = 30_000;
/** The most a hosted file can be on each surface, which is what a fetch or an upload may read. */
export const MAX_BYTES_BY_SURFACE = { feed: REEL_VIDEO_MAX_BYTES, story: STORY_VIDEO_MAX_BYTES } as const;
/** Fetching up to 300 MB to hash it: about 4 minutes at 10 Mbit/s, so 5. */
export const VIDEO_FETCH_TIMEOUT_MS = 300_000;

/**
 * Cleaning up hosted uploads (src/instagram/media.ts, decision of 2026-12-23). A file is removed only when nothing
 * that could still publish names it and everything that did finished at least this many days ago. The same number is
 * the floor on a file no post names: the editor uploads first and saves second, so a new file has no row yet, and a
 * draft left open over a weekend must find its file still there. Seven days is a guess at "long enough to notice a
 * post went out wrong and want its file back"; storage for a week costs next to nothing.
 */
export const MEDIA_KEEP_DAYS = 7;
/** Once a day: listing a bucket is a billed request and nothing here is urgent. The first pass waits out a restart. */
export const MEDIA_SWEEP_EVERY_MS = 24 * 3600_000;
export const MEDIA_SWEEP_FIRST_MS = 2 * 60_000;
/** The most one pass removes. A backlog clears over a few days, and a wrong rule is noticed before it empties a bucket. */
export const MEDIA_SWEEP_MAX_DELETES = 100;
/** A listing page holds 1000 names. Past this many pages the rest waits for the next pass. */
export const MEDIA_LIST_MAX_PAGES = 10;

/** A row's title is a private label on the queue screen, so its length is only about the layout. */
export const TITLE_MAX_CHARS = 80;

/** Request timeout. A slow answer from Meta is treated as an unknown outcome, not as a failure. */
export const API_TIMEOUT_MS = 30_000;

/**
 * The digest starts warning this many days before the token dies. That only applies to a token
 * stored with an expiry: the Unified Login configuration this was set up with issues one that
 * never expires, and nothing refreshes a token any more (there is no refresh call on this host).
 */
export const TOKEN_WARN_DAYS = 10;

/**
 * Insights. Feed posts are sampled at about a day and about a week. Stories are sampled once,
 * early: "Story metrics are only available for 24 hours", so a 24 hour pull would find nothing.
 * Each slot has a give-up age; past it a null snapshot is stored with the reason, so the digest
 * says "no data" and the pull stops being retried.
 */
export const INSIGHT_SLOTS = {
  feed: [
    { giveUpHours: 72, slot: "24h", afterHours: 24 },
    { giveUpHours: 9 * 24, slot: "7d", afterHours: 7 * 24 },
  ],
  story: [{ giveUpHours: 23.5, slot: "24h", afterHours: 20 }],
} as const;

/** Media insights reference: `comments` and `saved` are not valid for stories. */
export const FEED_METRICS = ["reach", "views", "saved", "shares", "comments"] as const;
export const STORY_METRICS = ["reach", "views", "shares"] as const;

/** The weekly digest goes out on Sunday at 5pm local time, the hour the calendar says to look. */
export const DIGEST_WEEKDAY = 0;
export const DIGEST_HOUR = 17;
