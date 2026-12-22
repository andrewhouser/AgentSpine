/**
 * Hosting a picture for a post written on the dashboard (decision of 2026-12-11, docs/INSTAGRAM.md).
 *
 * Meta fetches a post's image from a public address, so a picture chosen in the editor has to be
 * put somewhere public before it can be queued. This module puts it in one object store bucket,
 * through the store's S3-compatible API, and returns the public address. It is the only file that
 * names the credential file, and only `src/server.ts` imports it: no tool, no runner
 * (test/architecture.test.mjs pins both).
 *
 * What keeps a second public write small:
 * - The key is for one bucket that holds nothing else. It is not the bucket the kit's images or
 *   anything else is served from, so the worst this key can do is spoil pictures it uploaded.
 * - An object is named by its content, `uploads/<sha256>.jpg` (or `.mp4`/`.mov` for a video, 2026-12-22). The same bytes always land on the
 *   same name and nothing is ever replaced by different bytes, so a cached copy cannot be stale
 *   and an approved post's picture cannot change underneath it.
 * - Only a JPEG, or an MP4 or MOV (a Story's video or a Reel), that passes the queue's own checks is uploaded.
 * - A Reel's cover (2026-12-22) is hosted the same way, after the cover's own check: a JPEG of at most 8 MB.
 * - There is no delete here. Removing a post leaves its picture in the bucket.
 *
 * An uploaded picture is public from the moment it lands, before anyone approves a post. That is
 * the person at the dashboard choosing a file to publish, which is why no tool reaches this.
 *
 * Signing is AWS Signature Version 4 by hand with node:crypto, so there is no SDK to add.
 */
import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import { MEDIA_STORE_PATH } from "../config.ts";
import type { Surface } from "./queue.ts";
import { isQuickTime, videoContentType } from "./mp4.ts";
import { coverFactsOf, imageFactsOf } from "./queue.ts";

export interface MediaStore {
  access_key_id: string;
  /** The bucket uploads go to. */
  bucket: string;
  /** The store's S3 endpoint, e.g. https://<account>.r2.cloudflarestorage.com. */
  endpoint: string;
  /** The public address the bucket is served at, e.g. https://media.example.com/. */
  public_base: string;
  secret_access_key: string;
}

export interface MediaDeps {
  fetch?: typeof fetch;
  now?: Date;
  store?: MediaStore | null;
}

export type UploadResult = { ok: false; reason: string } | { ok: true; sha256: string; url: string };

/** R2 takes any region name and documents "auto"; S3 proper would need the bucket's own. */
const REGION = "auto";
const UPLOAD_TIMEOUT_MS = 60_000;
/** A Reel can be 300 MB: at 10 Mbit/s that is about 4 minutes, so 10. */
const VIDEO_UPLOAD_TIMEOUT_MS = 600_000;

const FIELDS = ["access_key_id", "bucket", "endpoint", "public_base", "secret_access_key"] as const;

export const readStore = (): MediaStore | null => {
  try {
    const s = JSON.parse(fs.readFileSync(MEDIA_STORE_PATH, "utf8")) as MediaStore;
    if (!FIELDS.every((f) => typeof s?.[f] === "string" && s[f])) return null;
    return /^https:\/\//.test(s.endpoint) && /^https:\/\//.test(s.public_base) ? s : null;
  } catch {
    return null;
  }
};

/** Whether the dashboard can offer a file picker at all. */
export const mediaReady = (): boolean => readStore() !== null;

const sha256Hex = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Uint8Array, data: string): Buffer => createHmac("sha256", key).update(data).digest();

/**
 * The address and headers of a signed PUT. Exported so the test can check the signature against
 * a known answer without a network.
 */
export const signPut = (store: MediaStore, key: string, body: Uint8Array, now: Date, contentType = "image/jpeg"): { headers: Record<string, string>; url: string } => {
  const base = new URL(store.endpoint);
  const pathName = `/${store.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  // Signed headers, in the sorted order the scheme requires.
  const signed: Record<string, string> = {
    "cache-control": "public, max-age=31536000, immutable",
    "content-type": contentType,
    host: base.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const names = Object.keys(signed).sort();
  const canonical = ["PUT", pathName, "", ...names.map((n) => `${n}:${signed[n]}`), "", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${REGION}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${store.secret_access_key}`, day), REGION), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
  const { host: _host, ...sent } = signed;
  return {
    headers: { ...sent, Authorization: `AWS4-HMAC-SHA256 Credential=${store.access_key_id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` },
    url: `${base.origin}${pathName}`,
  };
};

/**
 * Check a picture as the queue would, then host it and return its public address.
 *
 * The checks run first so a file Instagram would refuse is never made public. The caller still
 * passes the returned address through the editor's ordinary path, which fetches and hashes the
 * hosted copy, so what is approved is what is actually being served.
 */
export const uploadImage = async (buf: Uint8Array, surface: "cover" | Surface, deps: MediaDeps = {}): Promise<UploadResult> => {
  const store = "store" in deps ? deps.store : readStore();
  if (!store) return { ok: false, reason: "no image hosting is set up on this machine: paste a public https address instead" };
  if (!buf.length) return { ok: false, reason: "no image was received" };
  // A cover is not a post: it may be 9:16, which the feed's check refuses, and it may not be a video, which a Story's
  // check allows. So it has a check of its own.
  const facts = surface === "cover" ? { kind: "image" as const, ...coverFactsOf(buf) } : imageFactsOf(buf, surface);
  if (facts.problems.length) return { ok: false, reason: facts.problems.join("; ") };

  const video = facts.kind === "video";
  const key = `uploads/${facts.sha256}.${video ? (isQuickTime(buf) ? "mov" : "mp4") : "jpg"}`;
  // The runner refuses a hosted file served as anything else, so the type is set here, where it is known.
  const put = signPut(store, key, buf, deps.now ?? new Date(), video ? videoContentType(buf) : "image/jpeg");
  try {
    const res = await (deps.fetch ?? fetch)(put.url, { body: buf as unknown as BodyInit, headers: put.headers, method: "PUT", signal: AbortSignal.timeout(video ? VIDEO_UPLOAD_TIMEOUT_MS : UPLOAD_TIMEOUT_MS) });
    // The store's error body can echo the request, so only the status is passed on.
    if (!res.ok) return { ok: false, reason: `the image host refused the upload (HTTP ${res.status})` };
  } catch (err) {
    return { ok: false, reason: `the image host could not be reached: ${err instanceof Error ? err.name : "error"}` };
  }
  const base = store.public_base.endsWith("/") ? store.public_base : `${store.public_base}/`;
  return { ok: true, sha256: facts.sha256, url: new URL(key, base).toString() };
};
