/**
 * A queued post as a calendar needs it, whichever queue it is in: what it is called, when it goes, and how it stands.
 *
 * Shared by the two calendars so they never disagree about a post: the Google one (calendar.ts, which writes) and the
 * Social Media screen's own (planned.ts, which only reads). It is apart from calendar.ts because that module holds the
 * Google write import, and a screen that reads has no business near it.
 */
import * as igQueue from "../instagram/queue.ts";
import { zonedText } from "../instagram/time.ts";
import * as socialQueue from "./queue.ts";
import { PLATFORM_LABEL } from "./rules.ts";

export type Mode = "dry" | "live" | "off";
export type RowStatus = "container" | "failed" | "pending" | "published" | "publishing" | "skipped";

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

/** Where a post stands, as a key a screen can style. `word` in `standing` is the same thing for a person. */
export type StandingState = "dry-run" | "failed" | "needs-approval" | "off" | "posted" | "scheduled" | "skipped";

export const fromInstagram = (r: igQueue.QueueRow, mode: Mode): Item => ({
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

export const fromSocial = (r: socialQueue.SocialRow, mode: Mode): Item => {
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
export const standing = (i: Item): { line: string; state: StandingState; word: string } => {
  if (i.status === "published") return { line: "Posted.", state: "posted", word: "Posted" };
  if (i.status === "skipped") return { line: "Skipped: its window passed, or it was pulled by hand. It was not posted.", state: "skipped", word: "Skipped" };
  if (i.status === "failed") return { line: "Failed: it gave up after errors and was not posted. The queue screen says why.", state: "failed", word: "Failed" };
  if (i.mode === "off") return { line: `${i.label.replace(/ (Story|Reel)$/, "")} publishing is switched off in policy.json, so this will not be posted.`, state: "off", word: "Switched off" };
  if (!i.approved) return { line: "Waiting for your approval on the queue screen. It will not be posted until then.", state: "needs-approval", word: "Needs approval" };
  if (i.mode === "dry") return { line: "Approved, but publishing is a dry run, so this will not be posted.", state: "dry-run", word: "Dry run" };
  return { line: "Approved and scheduled.", state: "scheduled", word: "" };
};

const START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * The wall-clock start in the row's zone, worked out from the instant the runner posts at. Not from the row's
 * own slot text: that is what a person typed, and the instant is what happens. Null when the zone is not one.
 */
export const startOf = (i: Item): null | string => {
  try {
    const start = zonedText(new Date(i.publishAt), i.tz).replace(" ", "T");
    return START.test(start) ? start : null;
  } catch {
    return null;
  }
};
