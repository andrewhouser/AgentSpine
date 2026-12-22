/**
 * The Threads API, the handful of calls this app needs (docs/SOCIAL.md).
 *
 * Written 2026-12-12 from Meta's Threads API documentation (publishing, troubleshooting,
 * long-lived tokens). Not yet run against the live API; `npm run threads -- verify` is the first
 * call that is. Permissions: threads_basic for the reads, threads_content_publish for the writes.
 *
 * Publishing is two steps, like Instagram: make a media container, wait (Meta: "on average 30
 * seconds"), then publish it. The container holds a picture or, since 2026-12-22, a video
 * (`media_type` VIDEO with `video_url`); a video's reads IN_PROGRESS until Threads has processed it. There are exactly two writes, `createThreadsContainer` and
 * `publishThreadsContainer`, and no delete, reply, quote or profile edit (test/architecture.test.mjs).
 *
 * A container's status answers the reconcile question: PUBLISHED means a lost publish answer
 * went through; FINISHED means it did not and the same container may be published again;
 * ERROR or EXPIRED means it never will. A second container is never made while the first could
 * still be published, so the worst case is one post, late.
 */
import { formBody, realFetch, requestJson, SocialApiError } from "../social/http.ts";
import type { FetchLike } from "../social/http.ts";
import { THREADS_HOST, THREADS_VERSION } from "../social/rules.ts";

const api = (p: string): string => `${THREADS_HOST}/${THREADS_VERSION}/${p}`;

export type ContainerStatus = "ERROR" | "EXPIRED" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";
const CONTAINER_STATUSES: readonly string[] = ["ERROR", "EXPIRED", "FINISHED", "IN_PROGRESS", "PUBLISHED"];

export const createThreadsClient = (o: { fetch?: FetchLike; token: () => null | string }) => {
  const doFetch = o.fetch ?? realFetch;
  const auth = (): Record<string, string> => {
    const t = o.token();
    if (!t) throw new SocialApiError("no Threads token is stored, or it has run out (npm run threads -- token)", { ambiguous: false });
    return { authorization: `Bearer ${t}` };
  };
  const get = (p: string, fields: Record<string, string>, what: string): Promise<any> =>
    requestJson(doFetch, `${api(p)}?${new URLSearchParams(fields).toString()}`, { headers: auth(), method: "GET" }, what);
  const post = (p: string, fields: Record<string, null | string | undefined>, what: string): Promise<any> =>
    requestJson(doFetch, api(p), { body: formBody(fields), headers: { ...auth(), "content-type": "application/x-www-form-urlencoded" }, method: "POST" }, what);

  return {
    /** Whose token this is. */
    me: async (): Promise<{ userId: string; username: string }> => {
      const b = await get("me", { fields: "id,username" }, "read the account");
      if (!b?.id) throw new SocialApiError("read the account: the answer had no id", { ambiguous: false });
      return { userId: String(b.id), username: String(b.username ?? "").toLowerCase() };
    },

    /** Posts used and allowed in the last 24 hours (Meta: 250). */
    publishingLimit: async (userId: string): Promise<{ total: null | number; used: number }> => {
      const b = await get(`${userId}/threads_publishing_limit`, { fields: "quota_usage,config" }, "read the publishing limit");
      const d = b?.data?.[0] ?? {};
      return { total: Number.isFinite(d?.config?.quota_total) ? Number(d.config.quota_total) : null, used: Number(d?.quota_usage ?? 0) };
    },

    /** Write 1 of 2: a post's container, for a picture or a video. Meta fetches the file from the public URL. */
    createThreadsContainer: async (userId: string, p: { alt: string; imageUrl?: string; text: string; videoUrl?: string }): Promise<string> => {
      if (Boolean(p.imageUrl) === Boolean(p.videoUrl)) throw new SocialApiError("create the container: give an image or a video, not both or neither", { ambiguous: false });
      const media = p.videoUrl ? { media_type: "VIDEO", video_url: p.videoUrl } : { image_url: p.imageUrl, media_type: "IMAGE" };
      const b = await post(`${userId}/threads`, { alt_text: p.alt, ...media, text: p.text }, "create the container");
      if (!b?.id) throw new SocialApiError("create the container: the answer had no id", { ambiguous: true });
      return String(b.id);
    },

    containerStatus: async (containerId: string): Promise<{ error: null | string; status: ContainerStatus }> => {
      const b = await get(containerId, { fields: "status,error_message" }, "read the container");
      const s = String(b?.status ?? "");
      if (!CONTAINER_STATUSES.includes(s)) throw new SocialApiError(`read the container: unknown status "${s.slice(0, 30)}"`, { ambiguous: true });
      return { error: b?.error_message ? String(b.error_message).slice(0, 200) : null, status: s as ContainerStatus };
    },

    /** Write 2 of 2: publish a FINISHED container. The answer is the post's media id. */
    publishThreadsContainer: async (userId: string, containerId: string): Promise<string> => {
      const b = await post(`${userId}/threads_publish`, { creation_id: containerId }, "publish");
      if (!b?.id) throw new SocialApiError("publish: the answer had no id", { ambiguous: true });
      return String(b.id);
    },

    permalink: async (mediaId: string): Promise<null | string> => {
      const b = await get(mediaId, { fields: "permalink" }, "read the post");
      return b?.permalink ? String(b.permalink) : null;
    },

    /**
     * Swap a long-lived token (at least a day old, not expired) for a fresh 60 days. Not a write
     * to the account: it changes only the token, which the caller then stores.
     */
    refreshToken: async (): Promise<{ accessToken: string; expiresInSeconds: null | number }> => {
      // This endpoint, unlike the Graph calls above, reads the token only from the query string:
      // sent as a Bearer header it answered HTTP 400 "The parameter access_token is required"
      // on every tick from 2026-12-12, while posting with the same header worked.
      const { authorization } = auth();
      const token = authorization.slice("Bearer ".length);
      const query = new URLSearchParams({ access_token: token, grant_type: "th_refresh_token" });
      const b = await requestJson(doFetch, `${THREADS_HOST}/refresh_access_token?${query.toString()}`, { method: "GET" }, "refresh the token");
      if (!b?.access_token) throw new SocialApiError("refresh the token: the answer had no token", { ambiguous: false });
      return { accessToken: String(b.access_token), expiresInSeconds: Number.isFinite(b.expires_in) ? Number(b.expires_in) : null };
    },
  };
};
export type ThreadsClient = ReturnType<typeof createThreadsClient>;
