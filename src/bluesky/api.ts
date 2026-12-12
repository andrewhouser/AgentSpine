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
 * `createPost` takes a record key chosen by the caller. That is what makes a lost answer safe:
 * the runner stores the key before the request, asks `getPost` for it afterwards, and a second
 * write under the same key is refused by the server instead of making a second post.
 */
import { BSKY_HOST } from "../social/rules.ts";
import { SocialApiError, realFetch, requestJson } from "../social/http.ts";
import type { FetchLike } from "../social/http.ts";
import type { Facet } from "../social/text.ts";

const POST_COLLECTION = "app.bsky.feed.post";
const xrpc = (method: string): string => `${BSKY_HOST}/xrpc/${method}`;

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
export interface PostInput {
  alt: string;
  aspectRatio: null | { height: number; width: number };
  createdAt: string;
  facets: Facet[];
  image: Blob;
  text: string;
}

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

    /** The post itself, under a record key the caller chose and stored first. */
    createPost: async (accessJwt: string, did: string, rkey: string, p: PostInput): Promise<{ cid: string; uri: string }> => {
      const record = {
        $type: POST_COLLECTION,
        createdAt: p.createdAt,
        embed: {
          $type: "app.bsky.embed.images",
          images: [{ alt: p.alt, image: p.image, ...(p.aspectRatio ? { aspectRatio: p.aspectRatio } : {}) }],
        },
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
