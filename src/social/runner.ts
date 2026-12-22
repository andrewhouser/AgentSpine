/**
 * The Bluesky and Threads runner: code only, on the scheduler's clock, no model in the loop.
 *
 * The same promises as the Instagram runner (src/instagram/runner.ts), for both platforms:
 *
 *   - DRY RUN IS THE DEFAULT. Unless `policy.<platform>.publish` is exactly true (and the global
 *     `autoExecute.dryRun` is off) a sweep changes nothing and calls nothing.
 *   - Only an approved row is published, and only after the account, the platform's quota, this
 *     install's daily cap and the hosted image's bytes have been checked.
 *   - A publish whose outcome is unknown is never sent again before it is reconciled. The claim
 *     (the move into `publishing`) and, for Bluesky, the record key are on disk before the request
 *     leaves. One post, maybe late; never two.
 *   - A post whose window has passed is skipped, not published late.
 *   - A video (2026-12-22) is started ahead of its slot so the platform has processed it by then:
 *     Threads' container is made early, and Bluesky's file is sent to its video service. Neither
 *     is a post. The publish itself still waits for the slot and is claimed first, as a picture's is.
 *   - A "live now" row waits until the show's status page says live AND not a replay; a "replay
 *     on now" row (kind "replay") waits for live AND a replay. Any doubt is a no.
 */
import { createHash } from "node:crypto";
import type { Blob } from "../bluesky/api.ts";
import { mp4Dimensions } from "../instagram/mp4.ts";
import type { NotifyOpts } from "../notify.ts";
import type { Policy } from "../types.ts";
import { realFetch, SocialApiError } from "./http.ts";
import type { FetchLike } from "./http.ts";
import { publisherFor } from "./publishers.ts";
import type { Check, ContainerPublisher, DirectMedia, DirectPublisher, Publisher } from "./publishers.ts";
import * as q from "./queue.ts";
import type { SocialRow } from "./queue.ts";
import {
  IMAGE_MAX_BYTES,
  MAX_ATTEMPTS,
  MAX_PUBLISHES_PER_DAY,
  PLATFORM_LABEL,
  RECONCILE_NOTIFY_AFTER,
  RECONCILE_WAIT_MS,
  THREADS_CONTAINER_WAIT_MS,
  VIDEO_FETCH_TIMEOUT_MS,
  VIDEO_LEAD_MS,
  VIDEO_MAX_BYTES,
  VIDEO_STUCK_NOTIFY_MS,
} from "./rules.ts";
import type { Platform } from "./rules.ts";

export type Mode = "dry" | "live" | "off";

export const sectionOf = (policy: Policy, platform: Platform) => policy[platform];

export const modeOf = (policy: Policy, platform: Platform): Mode => {
  const s = sectionOf(policy, platform);
  if (s?.enabled !== true) return "off";
  if (s.publish !== true || policy.autoExecute?.dryRun) return "dry";
  return "live";
};

export type Notify = (title: string, body: string, opts: NotifyOpts) => Promise<unknown>;

export interface RunnerDeps {
  /** Fetches the hosted image and the live-status page. Defaults to the global fetch. */
  fetch?: FetchLike;
  notify?: Notify;
  now?: Date;
  platform: Platform;
  policy: Policy;
  publisher?: Publisher;
}
export interface SweepReport {
  actions: { did: string; id: string }[];
  mode: Mode;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const iso = (d: Date): string => d.toISOString();
const ambiguous = (e: unknown): boolean => e instanceof SocialApiError && e.ambiguous;

export type Intent = "blocked" | "publish" | "reconcile" | "skip" | "start" | "unapproved" | "wait";

export const intentOf = (r: SocialRow, now: Date): Intent => {
  if (r.status === "publishing") return "reconcile";
  if (r.status !== "pending" && r.status !== "container") return "wait";
  const t = now.getTime();
  if (Date.parse(r.expires_at) <= t) return "skip";
  if (!q.isApproved(r)) return "unapproved";
  if (q.blockers(r).length) return "blocked";
  const due = r.expedite || t >= Date.parse(r.publish_at);
  // A container made ahead of the slot (a video's) is still not published before it.
  if (r.status === "container") return due && t - Date.parse(r.remote_created_at ?? r.updated) >= THREADS_CONTAINER_WAIT_MS ? "publish" : "wait";
  // A "live now" row gets no lead: whether there is a stream is only known at the slot.
  const lead = r.media_type === "video" && !r.require_live ? VIDEO_LEAD_MS : 0;
  return due || t >= Date.parse(r.publish_at) - lead ? "start" : "wait";
};

/** One line on what the runner would do with this row, for the dry run. */
export const explain = (r: SocialRow, policy: Policy, now: Date): string => {
  const mode = modeOf(policy, r.platform);
  if (r.status === "published") return `already published${r.permalink ? ` (${r.permalink})` : ""}`;
  if (r.status === "skipped" || r.status === "failed") return `${r.status}: ${r.last_error ?? "no reason recorded"}`;
  if (r.status === "publishing") return "a publish was attempted and its outcome is not confirmed; it is reconciled before anything else happens";
  if (Date.parse(r.expires_at) <= now.getTime()) return "would be SKIPPED: its window has passed";
  if (!q.isApproved(r)) return "would NOT publish: not approved";
  const stop = q.blockers(r);
  if (stop.length) return `would NOT publish: ${stop.join("; ")}`;
  const gate = r.require_live ? `, and only if the stream status is live and ${r.kind === "replay" ? "a replay" : "not a replay"}` : "";
  if (mode === "live") return `WILL publish at its slot${gate}, after checking the account and the hosted ${r.media_type === "video" ? "video" : "image"}`;
  return `would publish at its slot${gate}, but publishing is switched off (${mode === "off" ? `${r.platform} is not enabled in policy.json` : "dry run"})`;
};

// ---- per-sweep context -------------------------------------------------------------------

const makeContext = (deps: RunnerDeps) => {
  const publisher = deps.publisher ?? publisherFor(deps.platform, { fetch: deps.fetch });
  const doFetch = deps.fetch ?? realFetch;
  const section = sectionOf(deps.policy, deps.platform);
  let account: Promise<Check<object>> | undefined;
  let stream: Promise<Check<{ replay: boolean }>> | undefined;
  let quota: Promise<Check<object>> | undefined;
  return {
    account: () => (account ??= publisher.account(section?.account ?? "")),
    /** Whether the stream is up, and whether what is playing is a replay, from the show's own status page. */
    stream: (): Promise<Check<{ replay: boolean }>> =>
      (stream ??= (async () => {
        const url = section?.liveStatusUrl;
        if (!url) return { ok: false as const, reason: `no "${deps.platform}.liveStatusUrl" in policy.json, so the stream cannot be confirmed live` };
        try {
          const res = await doFetch(url, { signal: AbortSignal.timeout(10_000) });
          if (!res.ok) return { ok: false as const, reason: `the stream status page answered HTTP ${res.status}` };
          const status = JSON.parse(await res.text())?.status;
          if (status?.state !== "live") return { ok: false as const, reason: `the stream is not live (status: ${String(status?.state ?? "unknown").slice(0, 30)})` };
          return { ok: true as const, replay: status?.replay === true };
        } catch {
          return { ok: false as const, reason: "the stream status could not be read" };
        }
      })()),
    publisher,
    quota: () => (quota ??= publisher.quota()),
    /** The bytes at the public URL, if they are the file that was approved. A video is checked the same way. */
    image: async (r: SocialRow): Promise<Check<{ bytes: Uint8Array }>> => {
      const video = r.media_type === "video";
      const what = video ? "video" : "image";
      try {
        const res = await doFetch(r.image_url!, { signal: AbortSignal.timeout(video ? VIDEO_FETCH_TIMEOUT_MS : 30_000) });
        if (!res.ok) return { ok: false, reason: `the hosted ${what} answered HTTP ${res.status}` };
        const bytes = new Uint8Array(await res.arrayBuffer!());
        if (bytes.length > (video ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES)[r.platform]) return { ok: false, reason: `the hosted ${what} is over ${PLATFORM_LABEL[r.platform]}'s size limit` };
        const sha = createHash("sha256").update(bytes).digest("hex");
        return sha === r.image_sha256 ? { bytes, ok: true } : { ok: false, reason: `the hosted ${what} is not the file that was approved (sha256 differs)` };
      } catch {
        return { ok: false, reason: `the hosted ${what} could not be fetched` };
      }
    },
  };
};
type Context = ReturnType<typeof makeContext>;

// ---- holds and failures ------------------------------------------------------------------

const hold = async (deps: RunnerDeps, r: SocialRow, reason: string, now: Date, quiet = false): Promise<string> => {
  q.patch(r.id, { hold_reason: reason }, now);
  if (!quiet && r.hold_notified !== reason) {
    q.patch(r.id, { hold_notified: reason }, now);
    await deps.notify?.(`${PLATFORM_LABEL[r.platform]} post held`, `${r.id} (@${r.account}): ${reason}. Nothing was posted.`, {
      dedupeKey: `social:hold:${r.id}:${reason}`,
      kind: "social",
      priority: 3,
      source: "tool",
    })?.catch(() => undefined);
  }
  return `held: ${reason}`;
};

const fail = async (deps: RunnerDeps, r: SocialRow, from: q.Status, reason: string, now: Date): Promise<string> => {
  if (q.transition(r.id, from, "failed", { hold_reason: null, last_error: reason }, now)) {
    await deps.notify?.(`${PLATFORM_LABEL[r.platform]} post failed`, `${r.id} (@${r.account}) was not posted: ${reason}`, {
      dedupeKey: `social:fail:${r.id}`,
      kind: "social",
      priority: 3,
      source: "tool",
    })?.catch(() => undefined);
  }
  return `failed: ${reason}`;
};

/** A definite no from the platform: try again on a later sweep, or fail once the tries are spent. */
const retryLater = async (deps: RunnerDeps, r: SocialRow, from: q.Status, to: q.Status, why: string, now: Date, extra: q.Fields = {}): Promise<string> => {
  const attempts = r.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) return fail(deps, r, from, `${why} (after ${attempts} tries)`, now);
  q.transition(r.id, from, to, { attempts, last_error: why, publish_attempted_at: null, ...extra }, now);
  return `will try again: ${why}`;
};

/**
 * A video the platform has not finished with. Before the slot, and for a few minutes after, that is just waiting.
 * After that the row is held with the reason and you are told once, so a video that never finishes does not end as
 * a bare "window passed". `since` is when the platform was given the file.
 */
const stillProcessing = (deps: RunnerDeps, r: SocialRow, since: null | string, why: string, now: Date): Promise<string> | string => {
  const from = Math.max(r.expedite ? 0 : Date.parse(r.publish_at), Date.parse(since ?? r.updated) || 0);
  if (now.getTime() - from < VIDEO_STUCK_NOTIFY_MS) return why;
  // The reason is the same on every sweep, so it is sent once.
  return hold(deps, r, `${why}, more than ${VIDEO_STUCK_NOTIFY_MS / 60_000} minutes after it was due`, now);
};

const markPublished = (r: SocialRow, p: { id: string; permalink: null | string }, at: Date, now: Date): string => {
  q.transition(r.id, "publishing", "published", { expedite: 0, hold_reason: null, last_error: null, permalink: p.permalink, published_at: iso(at), published_id: p.id }, now);
  return `published (${p.permalink ?? p.id})`;
};

/**
 * The row as it is on disk now, if it is still what this step set out with: in the same state, approved, and the
 * same content. A step waits on the network (a video's fetch and upload take minutes), and a post edited and approved
 * again in that time must not go out from the older copy, nor one whose approval was pulled. This reads and compares
 * without waiting on anything, so nothing can change between it and the move that follows it.
 */
const unchanged = (r: SocialRow, status: q.Status): null | SocialRow => {
  const cur = q.getRow(r.id);
  return cur && cur.status === status && q.isApproved(cur) && q.contentHash(cur) === q.contentHash(r) ? cur : null;
};
const CHANGED = "changed while it was being prepared; left alone, and nothing was posted";

/** Everything that must hold before a row is sent anywhere. Returns a hold reason, or null to go ahead. */
const gates = async (deps: RunnerDeps, ctx: Context, r: SocialRow, now: Date): Promise<null | { quiet: boolean; reason: string }> => {
  if (r.require_live) {
    const s = await ctx.stream();
    if (!s.ok) return { quiet: true, reason: s.reason };
    // "Replay on now" (djlive kit, kind "replay") is true only during a replay; every other live-now post only during a live show.
    if (r.kind === "replay" && !s.replay) return { quiet: true, reason: "the stream is a live show, not a replay" };
    if (r.kind !== "replay" && s.replay) return { quiet: true, reason: "the stream is a replay, not a live show" };
  }
  const acct = await ctx.account();
  if (!acct.ok) return { quiet: false, reason: acct.reason };
  if (q.publishedInLastDay(r.platform, now) >= MAX_PUBLISHES_PER_DAY) return { quiet: false, reason: `this install's own limit of ${MAX_PUBLISHES_PER_DAY} posts a day is reached` };
  const quota = await ctx.quota();
  if (!quota.ok) return { quiet: false, reason: quota.reason };
  return null;
};

// ---- the steps ---------------------------------------------------------------------------

/** A due row: Bluesky claims and posts; Threads makes the container. */
const start = async (deps: RunnerDeps, ctx: Context, r: SocialRow, now: Date): Promise<string> => {
  const stop = await gates(deps, ctx, r, now);
  if (stop) return hold(deps, r, stop.reason, now, stop.quiet);
  const p = ctx.publisher;
  if (p.kind === "direct" && r.media_type === "video") return startVideo(deps, ctx, p, r, now);
  const img = await ctx.image(r);
  if (!img.ok) return hold(deps, r, img.reason, now);

  if (p.kind === "container") {
    if (!unchanged(r, "pending")) return CHANGED;
    try {
      const containerId = await p.makeContainer(r);
      // A container made from a copy the row has since moved on from is not recorded: nothing publishes it, and it expires.
      if (!unchanged(r, "pending")) return CHANGED;
      q.transition(r.id, "pending", "container", { hold_reason: null, remote_created_at: iso(now), remote_key: containerId }, now);
      return `container ${containerId} made; it is published at its slot, on a sweep at least 30 seconds from now`;
    } catch (e) {
      // A container that was made but never recorded is harmless: nothing publishes it, and it expires.
      return retryLater(deps, r, "pending", "pending", `could not make the container (${errText(e)})`, now);
    }
  }
  return postDirect(deps, p, r, { image: img.bytes }, now);
};

/**
 * Bluesky with a video: get it processed, then post at the slot.
 *
 * The file goes to the video service once. Its job is written on the row with the file's digest, and later sweeps
 * ask about that job until it gives the processed video, which is written down too. So the file is not sent again,
 * and a job is never used for a file the row no longer holds. None of this is a post and none of it is claimed: the row stays `pending`, and only `postDirect`
 * below, at the slot, writes anything public. A failure here cannot have posted, so it is always tried again.
 */
const startVideo = async (deps: RunnerDeps, ctx: Context, p: DirectPublisher, r: SocialRow, now: Date): Promise<string> => {
  const refused = (why: string): Promise<string> => retryLater(deps, r, "pending", "pending", why, now, { media_job: null });
  const label = PLATFORM_LABEL[r.platform];
  const keep = (job: q.VideoJobRecord): void => q.patch(r.id, { media_job: JSON.stringify({ ...job, sha256: r.image_sha256 }) }, now);
  let job = q.videoJobOf(r);
  if (!job) {
    const file = await ctx.image(r);
    if (!file.ok) return hold(deps, r, file.reason, now);
    const size = mp4Dimensions(file.bytes);
    let sent;
    try {
      sent = await p.sendVideo(r, file.bytes, now);
    } catch (e) {
      return refused(`the video could not be sent to ${label} (${errText(e)})`);
    }
    if (sent.failed) return refused(`${label} could not process the video (${sent.failed})`);
    // A file the service has seen before comes back with its video at once; any other is asked about next sweep.
    job = { at: iso(now), blob: sent.blob as null | Record<string, unknown>, height: size?.height ?? null, jobId: sent.jobId, width: size?.width ?? null };
    keep(job);
    q.patch(r.id, { hold_reason: null }, now);
  } else if (!job.blob) {
    let st;
    try {
      st = await p.videoJob(job.jobId);
    } catch (e) {
      // Not knowing is not a failure of the video: nothing is spent, and the next sweep asks again.
      return stillProcessing(deps, r, job.at, `could not read the video's processing (${errText(e)})`, now);
    }
    if (st.failed) return refused(`${label} could not process the video (${st.failed})`);
    if (st.blob) {
      job = { ...job, blob: st.blob as unknown as Record<string, unknown> };
      keep(job);
    }
  }
  if (!job.blob) return stillProcessing(deps, r, job.at, `${label} is still processing the video`, now);
  if (!r.expedite && now.getTime() < Date.parse(r.publish_at)) return "the video is processed; it is posted at its slot";
  return postDirect(deps, p, r, { size: job.width && job.height ? { height: job.height, width: job.width } : null, video: job.blob as unknown as Blob }, now);
};

const postDirect = async (deps: RunnerDeps, p: DirectPublisher, r: SocialRow, media: DirectMedia, now: Date): Promise<string> => {
  // The key survives a definite failure and a reconcile that found nothing, so every try of this
  // row uses the one key and the platform itself refuses a second post under it.
  const key = r.remote_key || p.newKey(now);
  if (!unchanged(r, "pending")) return CHANGED;
  if (!q.transition(r.id, "pending", "publishing", { hold_reason: null, publish_attempted_at: iso(now), reconcile_checks: 0, remote_key: key }, now)) return "another sweep claimed it";
  const claimed = q.getRow(r.id)!;
  try {
    return markPublished(claimed, await p.post(claimed, media, now), now, now);
  } catch (e) {
    if (ambiguous(e)) return `publish outcome unknown (${errText(e)}); it is reconciled before anything else`;
    // The video job goes with a refused post: if the refusal was about the video, the next try sends the file again
    // (a file the service already has is answered with the job it made, so that costs one request).
    return retryLater(deps, claimed, "publishing", "pending", `the post was refused (${errText(e)})`, now, { media_job: null });
  }
};

/** Threads: publish a container that has had its wait. */
const publishContainer = async (deps: RunnerDeps, ctx: Context, p: ContainerPublisher, r: SocialRow, now: Date): Promise<string> => {
  const stop = await gates(deps, ctx, r, now);
  if (stop) return hold(deps, r, stop.reason, now, stop.quiet);
  let st: { error: null | string; status: string };
  try {
    st = await p.containerStatus(r.remote_key!);
  } catch (e) {
    return hold(deps, r, `could not read the container (${errText(e)})`, now, true);
  }
  if (st.status === "IN_PROGRESS") {
    return r.media_type === "video" ? stillProcessing(deps, r, r.remote_created_at, `${PLATFORM_LABEL[r.platform]} is still processing the video`, now) : "container still processing";
  }
  if (st.status === "ERROR" || st.status === "EXPIRED") {
    return retryLater(deps, r, "container", "pending", `the container is ${st.status}${st.error ? ` (${st.error})` : ""}`, now, { remote_created_at: null, remote_key: null });
  }
  // An approval pulled while the checks above waited returns the row to pending, and this refuses it.
  if (!unchanged(r, "container")) return CHANGED;
  if (!q.transition(r.id, "container", "publishing", { hold_reason: null, publish_attempted_at: iso(now), reconcile_checks: 0 }, now)) return "another sweep claimed it";
  const claimed = q.getRow(r.id)!;
  if (st.status === "PUBLISHED") return markPublished(claimed, { id: r.remote_key!, permalink: null }, now, now);
  try {
    const out = await p.releaseContainer(claimed);
    const permalink = await p.permalink(out.id).catch(() => null);
    return markPublished(claimed, { id: out.id, permalink }, now, now);
  } catch (e) {
    if (ambiguous(e)) return `publish outcome unknown (${errText(e)}); it is reconciled before anything else`;
    return retryLater(deps, claimed, "publishing", "container", `the publish was refused (${errText(e)})`, now);
  }
};

/** A row whose publish outcome is unknown. Find out; never send again before knowing. */
const reconcile = async (deps: RunnerDeps, ctx: Context, r: SocialRow, now: Date): Promise<string> => {
  const p = ctx.publisher;
  const waited = now.getTime() - Date.parse(r.publish_attempted_at ?? r.updated) >= RECONCILE_WAIT_MS;
  const unknown = async (e: unknown): Promise<string> => {
    const checks = r.reconcile_checks + 1;
    q.patch(r.id, { reconcile_checks: checks }, now);
    const reason = `could not confirm whether it was posted (${errText(e)}); it stays held and nothing is sent`;
    if (checks >= RECONCILE_NOTIFY_AFTER) return hold(deps, r, reason, now);
    return `reconcile: ${reason}`;
  };
  try {
    if (p.kind === "direct") {
      const found = await p.find(r);
      if (found) return markPublished(r, found, new Date(r.publish_attempted_at ?? now), now);
      if (!waited) return "reconcile: not there yet; checking again before deciding";
      q.transition(r.id, "publishing", "pending", { last_error: "an earlier try did not go through; trying again under the same record key", publish_attempted_at: null }, now);
      return "reconcile: it did not go through; it will be tried again under the same record key";
    }
    const st = await p.containerStatus(r.remote_key!);
    if (st.status === "PUBLISHED") return markPublished(r, { id: r.remote_key!, permalink: null }, new Date(r.publish_attempted_at ?? now), now);
    if (st.status === "ERROR" || st.status === "EXPIRED") {
      return retryLater(deps, r, "publishing", "pending", `the container is ${st.status}`, now, { remote_created_at: null, remote_key: null });
    }
    if (st.status === "FINISHED" && waited) {
      q.transition(r.id, "publishing", "container", { publish_attempted_at: null }, now);
      return "reconcile: the container was not published; the same container will be published again";
    }
    return "reconcile: not settled yet";
  } catch (e) {
    return unknown(e);
  }
};

const skip = (r: SocialRow, now: Date): string => {
  q.transition(r.id, r.status, "skipped", { hold_reason: null, last_error: r.hold_reason ? `window passed while held: ${r.hold_reason}` : "window passed" }, now);
  return "skipped: window passed";
};

const step = async (deps: RunnerDeps, ctx: Context, r: SocialRow, now: Date): Promise<null | string> => {
  switch (intentOf(r, now)) {
    case "reconcile":
      return reconcile(deps, ctx, r, now);
    case "skip":
      return skip(r, now);
    case "start":
      return start(deps, ctx, r, now);
    case "publish":
      return ctx.publisher.kind === "container" ? publishContainer(deps, ctx, ctx.publisher, r, now) : null;
    default:
      return null;
  }
};

// ---- entry points ------------------------------------------------------------------------

const sweeping = new Set<Platform>();

/** One pass over one platform's queue. In dry mode it reads the queue and touches nothing. */
export const sweep = async (deps: RunnerDeps): Promise<SweepReport> => {
  const mode = modeOf(deps.policy, deps.platform);
  const now = deps.now ?? new Date();
  const report: SweepReport = { actions: [], mode };
  if (mode === "off") return report;
  const rows = q.listRows(deps.platform, { status: ["publishing", "container", "pending"] });

  if (mode === "dry") {
    for (const r of rows) {
      const intent = intentOf(r, now);
      // A video is started ahead of its slot to be processed; that is not a publish.
      const early = intent === "start" && !r.expedite && now.getTime() < Date.parse(r.publish_at);
      if (early) report.actions.push({ did: `dry run: would send the video to ${PLATFORM_LABEL[r.platform]} to be processed now, and publish it at its slot`, id: r.id });
      else if (intent === "start" || intent === "publish") report.actions.push({ did: "dry run: would publish this now", id: r.id });
      else if (intent === "skip") report.actions.push({ did: "dry run: would mark this skipped (window passed)", id: r.id });
      else if (intent === "reconcile") report.actions.push({ did: "dry run: a publish outcome is unconfirmed; it is reconciled once publishing is on", id: r.id });
    }
    return report;
  }

  if (sweeping.has(deps.platform)) return report;
  sweeping.add(deps.platform);
  try {
    const ctx = makeContext(deps);
    for (const listed of rows) {
      // Read again: an earlier row in this pass may have taken minutes (a video), and this one may have changed.
      const r = q.getRow(listed.id);
      if (!r) continue;
      try {
        const did = await step(deps, ctx, r, now);
        if (did) report.actions.push({ did, id: r.id });
      } catch (e) {
        report.actions.push({ did: `error, row left as it was: ${errText(e)}`, id: r.id });
      }
    }
  } finally {
    sweeping.delete(deps.platform);
  }
  return report;
};
