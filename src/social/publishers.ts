/**
 * The two platforms behind one shape, so the runner has one set of rules (docs/SOCIAL.md).
 *
 * Bluesky is "direct": one write makes the post, under a record key chosen first. Threads is
 * "container": make a container, wait, publish it. A video (2026-12-22) rides the same two shapes:
 * Threads' container holds it, and Bluesky's is sent to its video service first (`sendVideo`,
 * `videoJob`), which makes nothing public, and then embedded by the one write. Each adapter answers the reconcile question
 * for its own kind of write. Only the runner calls `post` and `releaseContainer`
 * (test/architecture.test.mjs).
 */
import { createBlueskyClient, isTid, makeTid, postPermalink } from "../bluesky/api.ts";
import type { Blob, BlueskyClient, VideoJob } from "../bluesky/api.ts";
import { withAuth } from "../bluesky/session.ts";
import { sessionState } from "../bluesky/token.ts";
import { createThreadsClient } from "../threads/api.ts";
import type { ContainerStatus, ThreadsClient } from "../threads/api.ts";
import { bearer } from "../threads/token.ts";
import type { FetchLike } from "./http.ts";
import type { SocialRow } from "./queue.ts";
import { jpegSize } from "./queue.ts";
import type { Platform } from "./rules.ts";
import { blueskyFacets } from "./text.ts";

export type Check<T> = ({ ok: true } & T) | { ok: false; reason: string };

const clean = (s: unknown): string => String(s ?? "").replace(/^@/, "").trim().toLowerCase();
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export interface Published {
  id: string;
  permalink: null | string;
}

interface Common {
  /** Do the stored credentials belong to the account the policy names? */
  account: (want: string) => Promise<Check<object>>;
  platform: Platform;
  /** The platform's own count against its limit, when it has one to ask. */
  quota: () => Promise<Check<object>>;
}
/** What a direct post carries: a picture's bytes, or a video the platform has already processed. */
export type DirectMedia = { image: Uint8Array } | { size: null | { height: number; width: number }; video: Blob };

export interface DirectPublisher extends Common {
  kind: "direct";
  /** Is there a post under this key? null when the platform says no; throws when it cannot tell. */
  find: (r: SocialRow) => Promise<null | Published>;
  newKey: (now: Date) => string;
  /** The write. `r.remote_key` is already on disk. */
  post: (r: SocialRow, media: DirectMedia, now: Date) => Promise<Published>;
  /** Hand a video's bytes to the platform to process. Not a post: nothing is public until `post` embeds the result. */
  sendVideo: (r: SocialRow, bytes: Uint8Array, now: Date) => Promise<VideoJob>;
  /** How that processing is going. Throws when it cannot tell. */
  videoJob: (jobId: string) => Promise<VideoJob>;
}
export interface ContainerPublisher extends Common {
  containerStatus: (containerId: string) => Promise<{ error: null | string; status: ContainerStatus }>;
  kind: "container";
  makeContainer: (r: SocialRow) => Promise<string>;
  permalink: (mediaId: string) => Promise<null | string>;
  releaseContainer: (r: SocialRow) => Promise<Published>;
}
export type Publisher = ContainerPublisher | DirectPublisher;

export const blueskyPublisher = (o: { client?: BlueskyClient; fetch?: FetchLike } = {}): DirectPublisher => {
  const client = o.client ?? createBlueskyClient({ fetch: o.fetch });
  return {
    account: async (want) => {
      const w = clean(want);
      if (!w) return { ok: false, reason: 'policy.json names no "bluesky.account"' };
      const s = sessionState();
      if (!s.present) return { ok: false, reason: "no Bluesky app password is stored (npm run bluesky -- token)" };
      if (clean(s.handle) !== w) return { ok: false, reason: `the stored app password is for @${s.handle}, not @${w}` };
      return { ok: true };
    },
    find: async (r) => {
      const rkey = r.remote_key ?? "";
      if (!isTid(rkey)) throw new Error("the row has no record key to look up");
      const got = await withAuth((a) => client.getPost(a.accessJwt, a.did, rkey), { client });
      return got ? { id: got.uri, permalink: postPermalink(r.account, rkey) } : null;
    },
    kind: "direct",
    newKey: (now) => makeTid(now),
    platform: "bluesky",
    post: async (r, media, now) => {
      const rkey = r.remote_key ?? "";
      if (!isTid(rkey)) throw new Error("the row has no record key; refusing to post without one");
      return withAuth(
        async (a) => {
          const embed = "video" in media ? { aspectRatio: media.size, video: media.video } : { aspectRatio: jpegSize(media.image), image: await client.uploadBlob(a.accessJwt, media.image, "image/jpeg") };
          const res = await client.createPost(a.accessJwt, a.did, rkey, { alt: r.alt_text, createdAt: now.toISOString(), facets: blueskyFacets(r.text), text: r.text, ...embed });
          return { id: res.uri, permalink: postPermalink(a.handle, rkey) };
        },
        { client, now },
      );
    },
    // The file is named by its digest: the service wants a name, and the kit's own file name is nobody's business.
    sendVideo: (r, bytes, now) => withAuth(async (a) => client.uploadVideo(a.accessJwt, a.did, await client.pdsDid(a.accessJwt), bytes, `${r.image_sha256 ?? "video"}.mp4`, now), { client, now }),
    videoJob: (jobId) => client.videoJob(jobId),
    // Bluesky publishes no per-account post quota to ask; this install's own daily cap applies.
    quota: async () => ({ ok: true }),
  };
};

export const threadsPublisher = (o: { client?: ThreadsClient; fetch?: FetchLike } = {}): ContainerPublisher => {
  const client = o.client ?? createThreadsClient({ fetch: o.fetch, token: () => bearer() });
  let me: Promise<Check<{ userId: string }>> | undefined;
  const user = (want: string): Promise<Check<{ userId: string }>> =>
    (me ??= (async () => {
      const w = clean(want);
      if (!w) return { ok: false as const, reason: 'policy.json names no "threads.account"' };
      try {
        const m = await client.me();
        return clean(m.username) === w ? { ok: true as const, userId: m.userId } : { ok: false as const, reason: `the stored token is for @${m.username}, not @${w}` };
      } catch (e) {
        return { ok: false as const, reason: `could not verify the account (${errText(e)})` };
      }
    })());
  let wantAccount = "";
  const userId = async (): Promise<string> => {
    const u = await user(wantAccount);
    if (!u.ok) throw new Error(u.reason);
    return u.userId;
  };
  return {
    account: async (want) => {
      wantAccount = want;
      const u = await user(want);
      return u.ok ? { ok: true } : u;
    },
    containerStatus: (id) => client.containerStatus(id),
    kind: "container",
    makeContainer: async (r) =>
      client.createThreadsContainer(await userId(), { alt: r.alt_text, text: r.text, ...(r.media_type === "video" ? { videoUrl: r.image_url! } : { imageUrl: r.image_url! }) }),
    permalink: (id) => client.permalink(id),
    platform: "threads",
    releaseContainer: async (r) => {
      const id = await client.publishThreadsContainer(await userId(), r.remote_key!);
      return { id, permalink: null };
    },
    quota: async () => {
      try {
        const l = await client.publishingLimit(await userId());
        return l.total != null && l.used >= l.total ? { ok: false, reason: `Threads' publishing limit is used up (${l.used} of ${l.total})` } : { ok: true };
      } catch (e) {
        return { ok: false, reason: `could not read the publishing limit (${errText(e)})` };
      }
    },
  };
};

export const publisherFor = (platform: Platform, o: { fetch?: FetchLike } = {}): Publisher =>
  platform === "bluesky" ? blueskyPublisher(o) : threadsPublisher(o);
