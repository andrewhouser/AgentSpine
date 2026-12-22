/**
 * Changing the queue by hand: edit a waiting post, write a new one, remove one.
 *
 * Until 2026-12-11 the only way content entered the queue was a file import (`seed`). The
 * dashboard's queue screen now calls these, so a person can fix a caption or add a post without
 * editing the kit's JSON (docs/INSTAGRAM.md records the decision). What keeps that safe:
 *
 *   - **Only a person at the dashboard calls this.** `server.ts` is the one importer. No tool
 *     imports it and the tools still take a row id and no content, so the model can no more
 *     write a caption than it could before (test/architecture.test.mjs pins the importers).
 *   - **An edit ends the approval.** Any change to what a follower would see, or when, clears
 *     the approval fields outright. Leaving it to the hash mismatch would let "edit, then
 *     change it back" quietly revive an approval of something nobody re-read.
 *   - **Only a waiting row changes.** The UPDATE is conditional on `status = 'pending'`, as the
 *     seed's is. A row with a container or a publish in flight is history.
 *   - **Code owns the rest.** The account comes from policy.json, the zone and the window from
 *     the queue and rules.ts, never from the request. A hand-typed caption and a pasted image go
 *     through the same checks an imported one does.
 *   - **The image is still a public URL.** Meta fetches the image itself, so there is nothing to
 *     upload here: the editor takes an https URL, fetches it once through the guarded fetch
 *     (public addresses only, capped at Instagram's 8 MB), and records the digest of what came
 *     back. The runner compares that digest again just before publishing, as it always has.
 *     A Story's address may name an MP4 or MOV instead (2026-12-22). Whether it is one is read off the
 *     bytes, so a feed post gets the 100 MB cap only on a Story; any video on the feed is refused.
 */
import { safeGet } from "../headsup/research/net.ts";
import type { GetOpts, GetResult } from "../headsup/research/net.ts";
import { rawDb } from "../memory/store.ts";
import { captionCheck, contentHash, getRow, imageFactsOf, isApproved } from "./queue.ts";
import type { MediaType, Outcome, QueueRow, Surface } from "./queue.ts";
import { DEFAULT_WINDOW_MINUTES, IMAGE_MAX_BYTES, TITLE_MAX_CHARS, VIDEO_FETCH_TIMEOUT_MS, VIDEO_MAX_BYTES } from "./rules.ts";
import { zonedToUtc } from "./time.ts";

export interface Changes {
  caption?: string;
  /** An https URL to a JPEG, or for a Story an MP4 or MOV. Fetched and checked before anything is stored. */
  imageUrl?: string;
  /** Local time in the row's zone, "YYYY-MM-DD HH:mm". The window keeps its length and moves with it. */
  publishLocal?: string;
  requireLive?: boolean;
  title?: string;
}
export interface NewPost extends Changes {
  surface: Surface;
}
export interface EditDeps {
  /** Test seam for the image fetch. */
  get?: (url: string, opts: GetOpts) => Promise<GetResult>;
  now?: Date;
}

const iso = (d: Date): string => d.toISOString();
const no = (reason: string): Outcome => ({ ok: false, reason });
const LOCAL = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/** "2026-12-11T18:00" from a datetime field, or the plan's own "2026-12-11 18:00". */
const localTime = (v: string): null | string => {
  const s = v.trim().replace("T", " ").slice(0, 16);
  return LOCAL.test(s) ? s : null;
};

type Image = { ok: false; reason: string } | { kind: MediaType; ok: true; problems: string[]; sha256: string; url: string };

const loadImage = async (rawUrl: string, surface: Surface, deps: EditDeps): Promise<Image> => {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "the image address is not a URL" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "the image address must start with https://" };
  // Only a Story can be a video, so only a Story is allowed the video's size and time.
  const story = surface === "story";
  const got = await (deps.get ?? safeGet)(url.toString(), {
    maxBytes: story ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES,
    onOverflow: "fail",
    timeoutMs: story ? VIDEO_FETCH_TIMEOUT_MS : 30_000,
  });
  if (!got.ok) return { ok: false, reason: `the image could not be fetched (${got.reason.slice(0, 120)})` };
  if (got.status < 200 || got.status >= 300) return { ok: false, reason: `the image address answered HTTP ${got.status}` };
  const facts = imageFactsOf(got.body, surface);
  // The address as typed is stored, not the one a redirect ended at: it is what Meta will be given.
  return { kind: facts.kind, ok: true, problems: facts.problems, sha256: facts.sha256, url: url.toString() };
};

/** The zone a new post is timed in: the newest row's, since the kit set it, else this machine's. */
const queueZone = (): string => {
  const r = rawDb.prepare("SELECT tz FROM instagram_posts ORDER BY created DESC, id DESC LIMIT 1").get() as undefined | { tz: string };
  return r?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
};

const cleanTitle = (v: string): null | string => v.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX_CHARS) || null;

/** A note with the outgoing check's line replaced by the current one, and anything a person or the plan wrote kept. */
const withOutgoingNote = (old: null | string, note: string): null | string =>
  [...(old ?? "").split(" · ").filter((p) => p && !p.startsWith("outgoing check, log only:")), note].filter(Boolean).join(" · ") || null;

/**
 * Change a waiting post. Returns the row as it now stands. Whatever was approved before, a
 * change to the caption, image, time or live gate leaves it unapproved; a title alone does not,
 * because the title is never posted.
 */
export const editRow = async (id: string, c: Changes, deps: EditDeps = {}): Promise<Outcome> => {
  const now = deps.now ?? new Date();
  const r = getRow(id);
  if (!r) return no(`no queue row "${id}"`);
  if (r.status !== "pending") return no(`"${id}" is ${r.status}; only a post that is still waiting can be changed`);

  const next: QueueRow = { ...r };
  if (c.title !== undefined) next.title = cleanTitle(String(c.title));
  if (c.requireLive !== undefined) next.require_live = c.requireLive === true ? 1 : 0;
  if (c.caption !== undefined) {
    // A Story carries no caption through the API, so none is stored: the row holds what will be sent.
    if (r.surface === "story" && String(c.caption).trim()) return no("a Story takes no caption through the API");
    next.caption = r.surface === "story" ? "" : String(c.caption).replace(/\r\n/g, "\n");
  }
  if (c.publishLocal !== undefined) {
    const local = localTime(String(c.publishLocal));
    const at = local ? zonedToUtc(local, r.tz) : null;
    if (!local || !at) return no(`"${String(c.publishLocal).slice(0, 40)}" is not a real local time in ${r.tz}`);
    const window = Date.parse(r.expires_at) - Date.parse(r.publish_at);
    next.publish_local = local;
    next.publish_at = iso(at);
    next.expires_at = iso(new Date(at.getTime() + window));
    if (Date.parse(next.expires_at) <= now.getTime()) return no("that time's window has already passed, so the post could never go out");
  }
  let imageProblems: null | string[] = null;
  if (c.imageUrl !== undefined && String(c.imageUrl).trim() !== (r.image_url ?? "")) {
    const img = await loadImage(String(c.imageUrl), r.surface, deps);
    if (!img.ok) return no(img.reason);
    next.image_url = img.url;
    next.image_sha256 = img.sha256;
    next.media_type = img.kind;
    // The kit file is no longer what this row posts, so it is not named any more.
    next.image_path = "";
    imageProblems = img.problems;
  }

  const contentChanged = contentHash(next) !== contentHash(r);
  if (!contentChanged && next.title === r.title && next.media_type === r.media_type) return { ok: true, row: r };

  const checked = captionCheck(next.caption);
  // Image problems found at seed time stand unless the image was replaced; caption problems are always re-read.
  const kept = imageProblems ?? (r.problem ?? "").split("; ").filter((p) => p && /image|video/.test(p) && !/caption/.test(p));
  next.problem = [...kept, ...checked.problems].join("; ") || null;
  next.note = withOutgoingNote(r.note, checked.note);

  const keepApproval = !contentChanged && isApproved(r);
  const res = rawDb
    .prepare(
      `UPDATE instagram_posts SET title = ?, caption = ?, image_path = ?, image_url = ?, image_sha256 = ?, media_type = ?, publish_at = ?, publish_local = ?, expires_at = ?, require_live = ?, note = ?, problem = ?,
         approved = ?, approved_hash = ?, approved_at = ?, approved_by = ?, hold_reason = ?, hold_notified = ?, edited_at = ?, updated = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(
      next.title, next.caption, next.image_path, next.image_url, next.image_sha256, next.media_type, next.publish_at, next.publish_local, next.expires_at, next.require_live, next.note, next.problem,
      keepApproval ? 1 : 0, keepApproval ? r.approved_hash : null, keepApproval ? r.approved_at : null, keepApproval ? r.approved_by : null,
      contentChanged ? null : r.hold_reason, contentChanged ? null : r.hold_notified, iso(now), iso(now), id,
    );
  // The runner moved it between the read and the write: it is no longer ours to change.
  if (Number(res.changes) !== 1) return no(`"${id}" left the waiting state while it was being edited; nothing was changed`);
  return { ok: true, row: getRow(id)! };
};

/**
 * Add a post that is in no kit. It arrives unapproved, like every other row, for the account
 * the policy names.
 */
export const createRow = async (p: NewPost, account: string, deps: EditDeps = {}): Promise<Outcome> => {
  const now = deps.now ?? new Date();
  const acct = account.replace(/^@/, "").trim();
  if (!acct) return no('policy.json names no "instagram.account" to post as');
  const surface: Surface = p.surface === "story" ? "story" : "feed";
  const tz = queueZone();
  const local = localTime(String(p.publishLocal ?? ""));
  const at = local ? zonedToUtc(local, tz) : null;
  if (!local || !at) return no(`a new post needs a date and time (a real local time in ${tz})`);
  const expires = new Date(at.getTime() + DEFAULT_WINDOW_MINUTES * 60_000);
  if (expires.getTime() <= now.getTime()) return no("that time's window has already passed, so the post could never go out");
  if (!String(p.imageUrl ?? "").trim()) return no("a new post needs an image address");
  const caption = surface === "story" ? "" : String(p.caption ?? "").replace(/\r\n/g, "\n");
  if (surface === "story" && String(p.caption ?? "").trim()) return no("a Story takes no caption through the API");
  const img = await loadImage(String(p.imageUrl), surface, deps);
  if (!img.ok) return no(img.reason);
  const checked = captionCheck(caption);

  // "M" for made by hand, then the minute it was made: unique with the slot and surface, and readable in a notice.
  const postId = `M${now.toISOString().replace(/\D/g, "").slice(2, 14)}`;
  const id = `${local.replace(" ", "T")}/${postId}/${surface}`;
  if (getRow(id)) return no("a post was just made for that slot; try again in a second");
  rawDb
    .prepare(
      `INSERT INTO instagram_posts (id, post_id, surface, kind, account, title, caption, image_path, image_url, image_sha256, media_type, publish_at, publish_local, tz, expires_at, require_live, note, problem, edited_at, created, updated)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      id, postId, surface, "manual", acct, cleanTitle(String(p.title ?? "")), caption, "", img.url, img.sha256, img.kind, iso(at), local, tz, iso(expires), p.requireLive === true ? 1 : 0,
      checked.note || null, [...img.problems, ...checked.problems].join("; ") || null, iso(now), iso(now), iso(now),
    );
  return { ok: true, row: getRow(id)! };
};

/**
 * Take a row out of the queue for good. Only one that never reached Instagram: a waiting,
 * skipped or failed row. A published one is the record of a public post, and one with a
 * container or a publish in flight may be on the grid already, so neither can be removed here.
 * This deletes a local queue row and nothing on Instagram: the client still has no delete call.
 */
export const removeRow = (id: string): { ok: false; reason: string } | { ok: true } => {
  const res = rawDb.prepare("DELETE FROM instagram_posts WHERE id = ? AND status IN ('pending', 'skipped', 'failed')").run(id);
  if (Number(res.changes) === 1) return { ok: true };
  const r = getRow(id);
  return { ok: false, reason: r ? `"${id}" is ${r.status}; it cannot be removed` : `no queue row "${id}"` };
};

/**
 * Remove every row dated before `day` ("YYYY-MM-DD", read in each row's own zone) that never
 * reached Instagram and whose window has closed. A row from an earlier day that could still go
 * out is kept: it is not history yet.
 */
export const removeBefore = (day: string, now: Date = new Date()): string[] => {
  const rows = rawDb
    .prepare("SELECT id FROM instagram_posts WHERE substr(publish_local, 1, 10) < ? AND expires_at <= ? AND status IN ('pending', 'skipped', 'failed') ORDER BY publish_at")
    .all(day, iso(now)) as { id: string }[];
  return rows.map((r) => r.id).filter((id) => removeRow(id).ok);
};
