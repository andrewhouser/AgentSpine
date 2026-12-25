/**
 * Changing a waiting Bluesky or Threads post by hand, its picture or video included (decision of 2026-12-25,
 * docs/SOCIAL.md).
 *
 * Until then a post's file came from the marketing kit alone, and the editor changed only the words. This is the
 * Instagram editor's way of taking a file (src/instagram/edit.ts), held to each platform's own limits:
 *
 *   - **Only a person at the dashboard calls this.** `server.ts` is the one importer; no tool takes content
 *     (test/architecture.test.mjs).
 *   - **The file is a public https address**, fetched once through the guarded fetch and recorded by the digest of
 *     what came back. The runner compares that digest again before anything is posted.
 *   - **A file with a problem is refused, not stored.** The post keeps the file it had, so a video that is too long
 *     for Bluesky never leaves a good post blocked.
 *   - **A slow fetch cannot overwrite a newer post.** The page's hash is checked before the fetch, to fail early, and
 *     again by `editText` in the same step as the write.
 */
import { safeGet } from "../headsup/research/net.ts";
import type { GetOpts, GetResult } from "../headsup/research/net.ts";
import { contentHash, editText, getRow, mediaFactsOf } from "./queue.ts";
import type { NewMedia, Outcome } from "./queue.ts";
import { IMAGE_MAX_BYTES, VIDEO_FETCH_TIMEOUT_MS, VIDEO_MAX_BYTES } from "./rules.ts";
import type { Platform } from "./rules.ts";

export interface SocialChanges {
  altText: string;
  /** The content hash the page showed. */
  hash: string;
  /** An https address of a JPEG or a video. Left out, or the address the post already has, leaves its file alone. */
  imageUrl?: string;
  text: string;
}
export interface SocialEditDeps {
  /** Test seam for the fetch. */
  get?: (url: string, opts: GetOpts) => Promise<GetResult>;
  now?: Date;
}

/** The most a post's file can be on a platform, which is what a fetch or an upload may read. */
export const maxFileBytes = (platform: Platform): number => Math.max(IMAGE_MAX_BYTES[platform], VIDEO_MAX_BYTES[platform]);

const loadMedia = async (rawUrl: string, platform: Platform, deps: SocialEditDeps): Promise<{ media: NewMedia; ok: true } | { ok: false; reason: string }> => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "the picture or video address is not a URL" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "the picture or video address must start with https://" };
  const got = await (deps.get ?? safeGet)(url.toString(), { maxBytes: maxFileBytes(platform), onOverflow: "fail", timeoutMs: VIDEO_FETCH_TIMEOUT_MS });
  if (!got.ok) return { ok: false, reason: `the picture or video could not be fetched (${got.reason.slice(0, 120)})` };
  if (got.status < 200 || got.status >= 300) return { ok: false, reason: `the picture or video address answered HTTP ${got.status}` };
  const facts = mediaFactsOf(got.body, platform);
  if (facts.problems.length) return { ok: false, reason: facts.problems.join("; ") };
  // The address as typed, not the one a redirect ended at: it is what Threads will be given.
  return { media: { kind: facts.kind, sha256: facts.sha256, url: url.toString() }, ok: true };
};

export const editPost = async (id: string, c: SocialChanges, deps: SocialEditDeps = {}): Promise<Outcome> => {
  const r = getRow(id);
  const wanted = String(c.imageUrl ?? "").trim();
  let media: NewMedia | null = null;
  // A row that is gone, moved on or changed goes straight to `editText`, which says which.
  if (r && r.status === "pending" && contentHash(r) === c.hash && c.imageUrl !== undefined && wanted !== (r.image_url ?? "")) {
    if (!wanted) return { ok: false, reason: "a post needs a picture or a video" };
    const got = await loadMedia(wanted, r.platform, deps);
    if (!got.ok) return got;
    media = got.media;
  }
  return editText(id, c, deps.now ?? new Date(), media);
};
