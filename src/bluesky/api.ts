/**
 * Bluesky (AT Protocol XRPC), the handful of calls this app needs (docs/SOCIAL.md).
 *
 * Written 2026-12-12 against the published lexicons: com.atproto.server.createSession and
 * refreshSession, com.atproto.repo.uploadBlob, createRecord and getRecord, app.bsky.feed.post and
 * app.bsky.embed.images. Not yet run against the live service; `npm run bluesky -- verify` is the
 * first call that is.
 *
 * There are two writes, `uploadBlob` (an image that nothing points at is discarded by the server)
 * and `createPost`, and no delete, reply, like, follow or profile edit. Adding one is a visible
 * change: test/architecture.test.mjs pins the endpoints.
 *
 * Video (decision of 2026-12-22, docs/SOCIAL.md) adds a second way to upload media and nothing
 * else: `uploadVideo` sends the file to Bluesky's video service, which processes it and stores
 * the result in the account's repo as a blob, exactly what `uploadBlob` does for a picture. Like
 * a picture's blob it is not public and nothing shows it until `createPost` embeds it. Written
 * from docs.bsky.app "Uploading Video" (the recommended method) and the app.bsky.video and
 * app.bsky.embed.video lexicons as they stood that day; not yet run against the live service.
 *
 * `createPost` takes a record key chosen by the caller. That is what makes a lost answer safe:
 * the runner stores the key before the request, asks `getPost` for it afterwards, and a second
 * write under the same key is refused by the server instead of making a second post.
 */
import { BSKY_HOST, BSKY_SERVICE_TOKEN_SECONDS, BSKY_VIDEO_HOST, VIDEO_UPLOAD_TIMEOUT_MS } from "../social/rules.ts";
import { SocialApiError, realFetch, refusalText, requestAny, requestJson } from "../social/http.ts";
import type { FetchLike } from "../social/http.ts";
import type { Facet } from "../social/text.ts";

const POST_COLLECTION = "app.bsky.feed.post";
const xrpc = (method: string): string => `${BSKY_HOST}/xrpc/${method}`;
const videoXrpc = (method: string): string => `${BSKY_VIDEO_HOST}/xrpc/${method}`;

export interface Session {
  accessJwt: string;
  did: string;
  handle: string;
  refreshJwt: string;
}
export interface Blob {
  $type: "blob";
  mimeType: string;
  ref: { $link: string };
  size: number;
}
/** Exactly one of `image` and `video`. */
export interface PostInput {
  alt: string;
  aspectRatio: null | { height: number; width: number };
  createdAt: string;
  facets: Facet[];
  image?: Blob;
  text: string;
  video?: Blob;
}

/**
 * Where a video is in the video service. `blob` is what a post embeds, and it is taken whenever
 * it is there, whatever else the answer says: a file the service has seen before is answered
 * with an error that still carries the earlier job's blob.
 */
export interface VideoJob {
  blob: Blob | null;
  /** Why it will never be ready, in the service's words. Null while it may still be. */
  failed: null | string;
  jobId: string;
}

/** What an answer from the video service says about a job, whatever its HTTP status was. */
const readJob = (b: any): { blob: Blob | null; failed: null | string; jobId: string; said: string } => {
  const j = b?.jobStatus ?? b ?? {};
  const blob = j?.blob?.ref?.$link ? (j.blob as Blob) : null;
  const said = ([j?.failureCode, j?.error, j?.message].filter((x) => typeof x === "string" && x).join(": ") || refusalText(b)).slice(0, 200);
  const failed = !blob && j?.state === "JOB_STATE_FAILED" ? said || "the video service could not process it" : null;
  return { blob, failed, jobId: typeof j?.jobId === "string" ? j.jobId : "", said };
};

/** An access token that ran out or was refused: open or refresh the session and ask again. */
export const isAuthError = (e: unknown): boolean =>
  e instanceof SocialApiError && (e.code === "ExpiredToken" || e.code === "InvalidToken" || e.code === "AuthenticationRequired" || e.httpStatus === 401);

const TID_CHARS = "234567abcdefghijklmnopqrstuvwxyz";

/**
 * A record key in the TID format the post collection expects: 53 bits of microseconds since the
 * epoch and 10 bits of clock id, base32-sortable, 13 characters.
 */
export const makeTid = (now: Date, clockId: number = Math.floor(Math.random() * 1024)): string => {
  let v = ((BigInt(now.getTime()) * 1000n + BigInt(Math.floor(Math.random() * 1000))) << 10n) | BigInt(clockId & 1023);
  let out = "";
  for (let i = 0; i < 13; i++) {
    out = TID_CHARS[Number(v & 31n)] + out;
    v >>= 5n;
  }
  return out;
};

export const isTid = (s: string): boolean => /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(s);

export const postPermalink = (handle: string, rkey: string): string => `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${rkey}`;

const sessionOf = (b: any, what: string): Session => {
  if (!b?.accessJwt || !b?.refreshJwt || !b?.did || !b?.handle) throw new SocialApiError(`${what}: the answer had no session`, { ambiguous: false });
  return { accessJwt: String(b.accessJwt), did: String(b.did), handle: String(b.handle).toLowerCase(), refreshJwt: String(b.refreshJwt) };
};

export const createBlueskyClient = (o: { fetch?: FetchLike } = {}) => {
  const doFetch = o.fetch ?? realFetch;
  const json = (jwt: null | string): Record<string, string> => ({ "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) });
  return {
    /** Open a session with the handle and an app password. Rate limited: 30 per 5 minutes, 300 a day. */
    createSession: async (identifier: string, password: string): Promise<Session> =>
      sessionOf(
        await requestJson(doFetch, xrpc("com.atproto.server.createSession"), { body: JSON.stringify({ identifier, password }), headers: json(null), method: "POST" }, "open session"),
        "open session",
      ),

    /** Trade the refresh token for a fresh pair. */
    refreshSession: async (refreshJwt: string): Promise<Session> =>
      sessionOf(await requestJson(doFetch, xrpc("com.atproto.server.refreshSession"), { headers: { authorization: `Bearer ${refreshJwt}` }, method: "POST" }, "refresh session"), "refresh session"),

    /** Upload the image bytes. The answer is the blob reference a post embeds. */
    uploadBlob: async (accessJwt: string, bytes: Uint8Array, mimeType: string): Promise<Blob> => {
      const b = await requestJson(doFetch, xrpc("com.atproto.repo.uploadBlob"), { body: bytes, headers: { authorization: `Bearer ${accessJwt}`, "content-type": mimeType }, method: "POST" }, "upload image");
      if (!b?.blob?.ref?.$link) throw new SocialApiError("upload image: the answer had no blob", { ambiguous: false });
      return b.blob as Blob;
    },

    /**
     * The DID of the account's own data server, which a video's service token must be made out to
     * ("a service token with an audience of your PDS"). The entryway forwards calls there but is
     * not it, so the address is read from the account's DID document.
     */
    pdsDid: async (accessJwt: string): Promise<string> => {
      const b = await requestJson(doFetch, xrpc("com.atproto.server.getSession"), { headers: { authorization: `Bearer ${accessJwt}` }, method: "GET" }, "read the session");
      const services: any[] = Array.isArray(b?.didDoc?.service) ? b.didDoc.service : [];
      const endpoint = services.find((s) => String(s?.id ?? "").endsWith("#atproto_pds"))?.serviceEndpoint;
      try {
        // The host name without a port, as Bluesky's own app builds it (`getServiceAuthAudFromUrl`).
        return `did:web:${new URL(String(endpoint)).hostname}`;
      } catch {
        throw new SocialApiError("read the session: the answer did not say where the account's data server is", { ambiguous: false });
      }
    },

    /**
     * Send a video to the video service. Not a post: the service processes the file and stores it
     * as a blob that nothing points at until `createPost` embeds it. The service token is asked
     * for here, used once and never stored; it allows `uploadBlob` on the account's repo and
     * nothing else, for half an hour.
     */
    uploadVideo: async (accessJwt: string, did: string, pdsDid: string, bytes: Uint8Array, name: string, now: Date): Promise<VideoJob> => {
      const qs = new URLSearchParams({ aud: pdsDid, exp: String(Math.floor(now.getTime() / 1000) + BSKY_SERVICE_TOKEN_SECONDS), lxm: "com.atproto.repo.uploadBlob" }).toString();
      const auth = await requestJson(doFetch, `${xrpc("com.atproto.server.getServiceAuth")}?${qs}`, { headers: { authorization: `Bearer ${accessJwt}` }, method: "GET" }, "ask for the upload token");
      if (!auth?.token) throw new SocialApiError("ask for the upload token: the answer had no token", { ambiguous: false });
      const where = `${videoXrpc("app.bsky.video.uploadVideo")}?${new URLSearchParams({ did, name }).toString()}`;
      const res = await requestAny(doFetch, where, { body: bytes, headers: { authorization: `Bearer ${String(auth.token)}`, "content-type": "video/mp4" }, method: "POST" }, "upload video", VIDEO_UPLOAD_TIMEOUT_MS);
      const job = readJob(res.body);
      // No blob and no job: a refusal (a daily limit, an unverified email, a file it will not take) or an answer
      // that makes no sense. Either way nothing was posted, so it is a definite no however the status reads.
      if (!job.blob && !job.jobId) throw new SocialApiError(`upload video: HTTP ${res.status}${job.said ? `, ${job.said}` : ", the answer named no job"}`, { ambiguous: false, httpStatus: res.status });
      return { blob: job.blob, failed: job.failed, jobId: job.jobId };
    },

    /** Ask the video service how a job is going. It takes no credential: the job id is the handle. */
    videoJob: async (jobId: string): Promise<VideoJob> => {
      const res = await requestAny(doFetch, `${videoXrpc("app.bsky.video.getJobStatus")}?${new URLSearchParams({ jobId }).toString()}`, { method: "GET" }, "read the video job");
      const job = readJob(res.body);
      // An error with neither a blob nor a failed job says nothing about this video: ask again later.
      if (!res.ok && !job.blob && !job.failed) throw new SocialApiError(`read the video job: HTTP ${res.status}${job.said ? `, ${job.said}` : ""}`, { ambiguous: true, httpStatus: res.status });
      return { blob: job.blob, failed: job.failed, jobId };
    },

    /** The post itself, under a record key the caller chose and stored first. */
    createPost: async (accessJwt: string, did: string, rkey: string, p: PostInput): Promise<{ cid: string; uri: string }> => {
      if (Boolean(p.image) === Boolean(p.video)) throw new SocialApiError("create post: give an image or a video, not both or neither", { ambiguous: false });
      const ratio = p.aspectRatio ? { aspectRatio: p.aspectRatio } : {};
      const record = {
        $type: POST_COLLECTION,
        createdAt: p.createdAt,
        embed: p.video
          ? { $type: "app.bsky.embed.video", alt: p.alt, video: p.video, ...ratio }
          : { $type: "app.bsky.embed.images", images: [{ alt: p.alt, image: p.image, ...ratio }] },
        ...(p.facets.length ? { facets: p.facets } : {}),
        langs: ["en"],
        text: p.text,
      };
      const b = await requestJson(
        doFetch,
        xrpc("com.atproto.repo.createRecord"),
        { body: JSON.stringify({ collection: POST_COLLECTION, record, repo: did, rkey }), headers: json(accessJwt), method: "POST" },
        "create post",
      );
      if (!b?.uri) throw new SocialApiError("create post: the answer had no uri", { ambiguous: true });
      return { cid: String(b.cid ?? ""), uri: String(b.uri) };
    },

    /** Whether a post exists under this key: its uri, or null when the server says there is none. Throws when it cannot tell. */
    getPost: async (accessJwt: string, did: string, rkey: string): Promise<null | { uri: string }> => {
      const qs = new URLSearchParams({ collection: POST_COLLECTION, repo: did, rkey }).toString();
      try {
        const b = await requestJson(doFetch, `${xrpc("com.atproto.repo.getRecord")}?${qs}`, { headers: { authorization: `Bearer ${accessJwt}` }, method: "GET" }, "look up post");
        return b?.uri ? { uri: String(b.uri) } : null;
      } catch (e) {
        if (e instanceof SocialApiError && e.code === "RecordNotFound") return null;
        throw e;
      }
    },
  };
};
export type BlueskyClient = ReturnType<typeof createBlueskyClient>;
