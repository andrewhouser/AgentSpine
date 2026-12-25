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
 * - A Bluesky or Threads post's file (2026-12-25) is hosted the same way, after that platform's own checks.
 * - A Reel's cover (2026-12-22) is hosted the same way, after the cover's own check: a JPEG of at most 8 MB.
 * - Removing a post still leaves its picture in the bucket. What takes a file out is the cleanup below, and only
 *   that.
 *
 * The cleanup (decision of 2026-12-23, docs/INSTAGRAM.md). Until then this module could only add files, so every
 * upload was paid for for good. It can now list the bucket's `uploads/` names and delete one, which is a third kind
 * of request on this key and the first that destroys something. What keeps it from taking a file a post needs:
 * - Off without a `mediaCleanup` section in policy.json, a dry run that only lists when the section is enabled, and
 *   a delete only when `delete` is exactly true. No tool reaches it and no model decides anything in it.
 * - Only names this module made (`uploads/<sha256>.jpg|mp4|mov`) are ever touched.
 * - A file is held by any row, in the Instagram queue or the Bluesky and Threads one, that names its address or its
 *   digest, as a post's file or as a Reel's cover, until that row has been finished for `MEDIA_KEEP_DAYS`. A row
 *   that could still publish holds it for good.
 * - A file no row names goes only if this database recorded uploading it, and has been in the bucket that long: an
 *   upload comes before the save. The record is what stops a dashboard on another database (a development run on a
 *   temporary one, a restored backup) from reading its own empty queue as "nothing needs these" and emptying a
 *   bucket the real queue still posts from: it reads the same policy.json and the same storage key. So a file that
 *   this database neither names nor uploaded is never removed, which includes anything uploaded before 2026-12-23.
 * - Anything unreadable means keep: a queue that will not read, a listing that fails, a date that will not parse.
 * - The rows are read again right before each delete, so a post saved since the listing wins.
 * A deleted file has no undo here. A finished post's screens then show no picture; the post itself is untouched.
 *
 * An uploaded picture is public from the moment it lands, before anyone approves a post. That is
 * the person at the dashboard choosing a file to publish, which is why no tool reaches this.
 *
 * Signing is AWS Signature Version 4 by hand with node:crypto, so there is no SDK to add.
 */
import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import { MEDIA_STORE_PATH } from "../config.ts";
import { rawDb } from "../memory/store.ts";
import { mediaFactsOf as socialFactsOf, uploadRefs as socialUploadRefs } from "../social/queue.ts";
import { PLATFORMS } from "../social/rules.ts";
import type { Platform } from "../social/rules.ts";
import type { Policy } from "../types.ts";
import type { Surface, UploadRef } from "./queue.ts";
import { isQuickTime, videoContentType } from "./mp4.ts";
import { coverFactsOf, imageFactsOf, uploadRefs } from "./queue.ts";
import { API_TIMEOUT_MS, MEDIA_KEEP_DAYS, MEDIA_LIST_MAX_PAGES, MEDIA_SWEEP_MAX_DELETES } from "./rules.ts";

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

// What this database uploaded: the cleanup's proof that a file no post names is its own to remove. A row is written
// after the host accepts a file and is never removed by a post being deleted; the cleanup drops it with the file.
rawDb.exec(`
  CREATE TABLE IF NOT EXISTS hosted_uploads (
    key TEXT PRIMARY KEY,
    uploaded_at TEXT NOT NULL
  )
`);
const recordUpload = (key: string, now: Date): void => {
  rawDb.prepare("INSERT INTO hosted_uploads (key, uploaded_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET uploaded_at = excluded.uploaded_at").run(key, now.toISOString());
};
const recordedUploads = (): Set<string> => new Set((rawDb.prepare("SELECT key FROM hosted_uploads").all() as { key: string }[]).map((r) => r.key));
const forgetUpload = (key: string): void => {
  rawDb.prepare("DELETE FROM hosted_uploads WHERE key = ?").run(key);
};

export interface MediaDeps {
  fetch?: typeof fetch;
  /** Where the cleanup's lines go. The server's console by default. */
  log?: (line: string) => void;
  now?: Date;
  /** Test seam for the names this database uploaded. Its own table by default. */
  recorded?: () => Set<string>;
  /** Test seam for the rows that may hold a file. Both queues by default. */
  refs?: () => UploadRef[];
  store?: MediaStore | null;
}

export type UploadResult = { ok: false; reason: string } | { ok: true; sha256: string; url: string };

/** Everything this module hosts is under here, and the cleanup looks nowhere else. */
const UPLOAD_PREFIX = "uploads/";
/** The names `uploadImage` makes: the file's sha256 and one of three endings. The cleanup touches no other name. */
export const UPLOAD_KEY = /^uploads\/([0-9a-f]{64})\.(jpg|mp4|mov)$/;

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

/** RFC 3986 encoding, which the scheme wants and `encodeURIComponent` stops short of. */
const enc = (v: string): string => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

interface Signing {
  body: Uint8Array;
  /** Headers to sign and send besides the scheme's own. */
  headers?: Record<string, string>;
  method: "DELETE" | "GET" | "PUT";
  now: Date;
  /** The bucket, or the bucket and an object's name, each part already encoded. */
  pathName: string;
  query?: Record<string, string>;
}

/** The address and headers of one signed request. PUT, GET and DELETE differ only in what is passed. */
const sign = (store: MediaStore, o: Signing): { headers: Record<string, string>; url: string } => {
  const base = new URL(store.endpoint);
  const amzDate = o.now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(o.body);
  // Signed headers, in the sorted order the scheme requires.
  const signed: Record<string, string> = { ...o.headers, host: base.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  const names = Object.keys(signed).sort();
  const query = Object.keys(o.query ?? {})
    .sort()
    .map((k) => `${enc(k)}=${enc(o.query![k])}`)
    .join("&");
  const canonical = [o.method, o.pathName, query, ...names.map((n) => `${n}:${signed[n]}`), "", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${REGION}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${store.secret_access_key}`, day), REGION), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
  const { host: _host, ...sent } = signed;
  return {
    headers: { ...sent, Authorization: `AWS4-HMAC-SHA256 Credential=${store.access_key_id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` },
    url: `${base.origin}${o.pathName}${query ? `?${query}` : ""}`,
  };
};

const objectPath = (store: MediaStore, key: string): string => `/${store.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
const NOTHING = new Uint8Array(0);

/**
 * The address and headers of a signed PUT. Exported so the test can check the signature against
 * a known answer without a network.
 */
export const signPut = (store: MediaStore, key: string, body: Uint8Array, now: Date, contentType = "image/jpeg"): { headers: Record<string, string>; url: string } =>
  sign(store, { body, headers: { "cache-control": "public, max-age=31536000, immutable", "content-type": contentType }, method: "PUT", now, pathName: objectPath(store, key) });

/** A signed listing of the bucket's uploads, one page. Exported for the same reason as `signPut`. */
export const signList = (store: MediaStore, now: Date, continuation?: string): { headers: Record<string, string>; url: string } =>
  sign(store, {
    body: NOTHING,
    method: "GET",
    now,
    pathName: `/${encodeURIComponent(store.bucket)}`,
    query: { "list-type": "2", prefix: UPLOAD_PREFIX, ...(continuation ? { "continuation-token": continuation } : {}) },
  });

/** A signed delete of one object. Exported for the same reason. */
export const signDelete = (store: MediaStore, key: string, now: Date): { headers: Record<string, string>; url: string } =>
  sign(store, { body: NOTHING, method: "DELETE", now, pathName: objectPath(store, key) });

const isPlatform = (s: string): s is Platform => (PLATFORMS as readonly string[]).includes(s);

/**
 * Check a picture as the queue would, then host it and return its public address.
 *
 * The checks run first so a file the platform would refuse is never made public. The caller still
 * passes the returned address through the editor's ordinary path, which fetches and hashes the
 * hosted copy, so what is approved is what is actually being served.
 */
export const uploadImage = async (buf: Uint8Array, surface: "cover" | Platform | Surface, deps: MediaDeps = {}): Promise<UploadResult> => {
  const store = "store" in deps ? deps.store : readStore();
  if (!store) return { ok: false, reason: "no image hosting is set up on this machine: paste a public https address instead" };
  if (!buf.length) return { ok: false, reason: "no image was received" };
  // A cover is not a post: it may be 9:16, which the feed's check refuses, and it may not be a video, which a Story's
  // check allows. So it has a check of its own.
  // A Bluesky or Threads post is held to that platform's limits, not Instagram's.
  const facts = surface === "cover" ? { kind: "image" as const, ...coverFactsOf(buf) } : isPlatform(surface) ? socialFactsOf(buf, surface) : imageFactsOf(buf, surface);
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
  // The file is hosted either way. Without its record the cleanup will simply never remove it, which is the safe side.
  try {
    recordUpload(key, deps.now ?? new Date());
  } catch {
    /* kept for good is the cost of a record that did not write */
  }
  return { ok: true, sha256: facts.sha256, url: new URL(key, base).toString() };
};

// ---- cleanup -----------------------------------------------------------------------------

export interface HostedFile {
  key: string;
  /** When the host last took this file, as it reports it, or null when it did not say. */
  lastModified: null | string;
  size: number;
}

export type Listing = { ok: false; reason: string } | { files: HostedFile[]; ok: true; truncated: boolean };

const unxml = (v: string): string => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (xml: string, name: string): null | string => {
  const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return m ? unxml(m[1]) : null;
};

/** What a refusal most likely means. The key was made to upload, and may never have been given more. */
const refusal = (what: "delete" | "listing", status: number): string =>
  `the image host refused the ${what} (HTTP ${status})${status === 401 || status === 403 ? `: the storage key may not be allowed to ${what === "listing" ? "list" : "delete in"} this bucket` : ""}`;

/**
 * Every file under `uploads/`, a page at a time. The answer is the store's XML, read by hand so there is still no
 * SDK: the names here are hex and a dot, and anything else in the bucket is listed and then left alone. A page that
 * fails makes the whole listing fail, since half a list is not a thing to act on.
 */
export const listUploads = async (deps: MediaDeps = {}): Promise<Listing> => {
  const store = "store" in deps ? deps.store : readStore();
  if (!store) return { ok: false, reason: "no image hosting is set up on this machine" };
  const files: HostedFile[] = [];
  let token: string | undefined;
  for (let page = 0; page < MEDIA_LIST_MAX_PAGES; page++) {
    const req = signList(store, deps.now ?? new Date(), token);
    let xml: string;
    try {
      const res = await (deps.fetch ?? fetch)(req.url, { headers: req.headers, method: "GET", signal: AbortSignal.timeout(API_TIMEOUT_MS) });
      if (!res.ok) return { ok: false, reason: refusal("listing", res.status) };
      xml = await res.text();
    } catch (err) {
      return { ok: false, reason: `the image host could not be reached: ${err instanceof Error ? err.name : "error"}` };
    }
    if (!xml.includes("<ListBucketResult")) return { ok: false, reason: "the image host's answer was not a listing" };
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = tag(m[1], "Key");
      if (key) files.push({ key, lastModified: tag(m[1], "LastModified"), size: Number(tag(m[1], "Size")) || 0 });
    }
    token = tag(xml, "IsTruncated") === "true" ? (tag(xml, "NextContinuationToken") ?? undefined) : undefined;
    if (!token) return { files, ok: true, truncated: false };
  }
  return { files, ok: true, truncated: true };
};

/** Delete one hosted file. Refuses any name this module did not make, whoever asks. */
export const deleteUpload = async (key: string, deps: MediaDeps = {}): Promise<{ ok: false; reason: string } | { ok: true }> => {
  if (!UPLOAD_KEY.test(key)) return { ok: false, reason: "not a file this host uploaded" };
  const store = "store" in deps ? deps.store : readStore();
  if (!store) return { ok: false, reason: "no image hosting is set up on this machine" };
  const req = signDelete(store, key, deps.now ?? new Date());
  try {
    const res = await (deps.fetch ?? fetch)(req.url, { headers: req.headers, method: "DELETE", signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    // Already gone is the outcome that was wanted.
    return res.ok || res.status === 404 ? { ok: true } : { ok: false, reason: refusal("delete", res.status) };
  } catch (err) {
    return { ok: false, reason: `the image host could not be reached: ${err instanceof Error ? err.name : "error"}` };
  }
};

export type Verdict = { action: "delete" | "keep"; why: string };
/** A row in one of these states is finished: it will never fetch its file again. Any other state holds the file. */
const FINISHED = new Set(["failed", "published", "skipped"]);
const keep = (why: string): Verdict => ({ action: "keep", why });

/**
 * Whether one hosted file may go. Pure, so every rule in the header is a check in test/instagram-cleanup.test.mjs.
 * The order matters only for the reason given: any single hold keeps the file.
 */
export const judge = (file: HostedFile, refs: UploadRef[], recorded: Set<string>, publicBase: string, now: Date): Verdict => {
  const name = UPLOAD_KEY.exec(file.key);
  if (!name) return keep("not a file this host uploaded");
  const base = publicBase.endsWith("/") ? publicBase : `${publicBase}/`;
  const url = new URL(file.key, base).toString();
  const users = refs.filter((r) => r.sha256s.includes(name[1]) || r.urls.includes(url));
  // Neither named nor uploaded here: this database knows nothing about it, and another one may be posting from it.
  if (!users.length && !recorded.has(file.key)) return keep("no post here names it and it was not uploaded from this database");
  const keepMs = MEDIA_KEEP_DAYS * 86_400_000;
  for (const r of users) {
    if (!FINISHED.has(r.status)) return keep(`${r.label} is ${r.status} and still needs it`);
    // A posted row is done when it was posted. A skipped or failed one is done when its window has closed too.
    const end = Date.parse((r.status === "published" ? r.publishedAt : r.expiresAt) ?? "");
    if (!Number.isFinite(end)) return keep(`${r.label} has no date that could be read`);
    if (now.getTime() - end < keepMs) return keep(`${r.label} finished less than ${MEDIA_KEEP_DAYS} days ago`);
  }
  const uploaded = Date.parse(file.lastModified ?? "");
  if (!Number.isFinite(uploaded)) return keep("its upload date could not be read");
  if (now.getTime() - uploaded < keepMs) return keep(`uploaded less than ${MEDIA_KEEP_DAYS} days ago`);
  return { action: "delete", why: users.length ? `${users.map((r) => r.label).join(", ")} finished more than ${MEDIA_KEEP_DAYS} days ago` : "no post names it" };
};

export type CleanupMode = "dry" | "live" | "off";
/** Off without the section, a dry run when enabled, and live only when `delete` is exactly true as well. */
export const cleanupMode = (policy: Pick<Policy, "mediaCleanup">): CleanupMode =>
  policy.mediaCleanup?.enabled !== true ? "off" : policy.mediaCleanup.delete === true ? "live" : "dry";

export interface CleanupItem extends Verdict {
  key: string;
  size: number;
}
export interface CleanupReport {
  at: string;
  /** Files the host would not delete, and why the first one was refused. */
  failed: string[];
  failedWhy: null | string;
  /** Every file listed, with what was decided about it. In a dry run "delete" means "would be deleted". */
  items: CleanupItem[];
  mode: "dry" | "live";
  /** Why the pass did nothing at all, or null. */
  problem: null | string;
  removed: string[];
  /** The listing stopped at the page cap, so there are more files than these. */
  truncated: boolean;
}

const bothQueues = (): UploadRef[] => [...uploadRefs(), ...socialUploadRefs()];
let last: CleanupReport | null = null;
let lastListed = "";

/** The last pass's report, for the queue screens. Null before the first pass and while the cleanup is off. */
export const lastCleanup = (): CleanupReport | null => last;

/**
 * One pass: list the bucket, decide about each file, and in live mode delete the ones nothing needs.
 * Returns null when the cleanup is off. It never throws: a pass that cannot finish says why in `problem`.
 */
export const sweepUploads = async (policy: Pick<Policy, "mediaCleanup">, deps: MediaDeps = {}): Promise<CleanupReport | null> => {
  const mode = cleanupMode(policy);
  if (mode === "off") return (last = null);
  const now = deps.now ?? new Date();
  const log = deps.log ?? ((line: string) => console.log(line));
  const report: CleanupReport = { at: now.toISOString(), failed: [], failedWhy: null, items: [], mode, problem: null, removed: [], truncated: false };
  const stop = (problem: string): CleanupReport => {
    report.problem = problem;
    return (last = report);
  };
  const store = "store" in deps ? deps.store : readStore();
  if (!store) return stop("no image hosting is set up on this machine");
  const readRefs = deps.refs ?? bothQueues;
  let refs: UploadRef[];
  let recorded: Set<string>;
  try {
    refs = readRefs();
    recorded = (deps.recorded ?? recordedUploads)();
  } catch {
    return stop("the queues could not be read, so nothing was removed");
  }
  const listed = await listUploads({ ...deps, store });
  if (!listed.ok) return stop(listed.reason);
  report.truncated = listed.truncated;
  report.items = listed.files.map((file) => ({ key: file.key, size: file.size, ...judge(file, refs, recorded, store.public_base, now) }));

  if (mode === "dry") {
    // Said when the list changes, not every day: the same three names each morning would be noise.
    const would = report.items.filter((i) => i.action === "delete");
    const listing = would.map((i) => i.key).join("\n");
    if (listing !== lastListed) for (const i of would) log(`[media] dry run: would remove ${i.key} (${i.why})`);
    lastListed = listing;
    return (last = report);
  }

  let tried = 0;
  for (let n = 0; n < report.items.length; n++) {
    const item = report.items[n];
    if (item.action !== "delete") continue;
    if (tried >= MEDIA_SWEEP_MAX_DELETES) break;
    // A post saved since the listing wins: the rows are read again for each file, right before it would go.
    let again: Verdict;
    try {
      again = judge(listed.files[n], readRefs(), recorded, store.public_base, now);
    } catch {
      report.problem = "the queues could not be read part way through, so the rest was left";
      break;
    }
    if (again.action !== "delete") {
      item.action = "keep";
      item.why = again.why;
      continue;
    }
    tried++;
    const gone = await deleteUpload(item.key, { ...deps, store });
    if (gone.ok) {
      report.removed.push(item.key);
      // Only the real table: a stand-in's names are not in it.
      if (!deps.recorded) {
        try {
          forgetUpload(item.key);
        } catch {
          /* a record of a file that is gone is harmless: the file is not listed again */
        }
      }
      log(`[media] removed ${item.key} (${item.why})`);
    } else {
      report.failed.push(item.key);
      report.failedWhy ??= gone.reason;
    }
  }
  return (last = report);
};

const megabytes = (bytes: number): string => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const files = (n: number): string => `${n} hosted ${n === 1 ? "file" : "files"}`;

/**
 * The pass in one sentence, for the queue screens and the server's log. Written here so web, iPhone and Mac show the
 * same words without each composing them.
 */
export const cleanupLine = (r: CleanupReport | null): null | string => {
  if (!r) return null;
  if (r.problem && !r.removed.length) return `Cleanup of hosted files did not run: ${r.problem}.`;
  const day = r.at.slice(0, 10);
  const size = (keys: CleanupItem[]): string => megabytes(keys.reduce((sum, i) => sum + i.size, 0));
  const would = r.items.filter((i) => i.action === "delete");
  if (r.mode === "dry") {
    return would.length
      ? `Cleanup dry run: ${files(would.length)} (${size(would)}) of ${r.items.length} would be removed. Nothing is deleted until policy.json sets mediaCleanup.delete to true.`
      : `Cleanup dry run: nothing to remove among ${files(r.items.length)}.`;
  }
  const removed = r.items.filter((i) => r.removed.includes(i.key));
  const parts = [removed.length ? `Cleanup: removed ${files(removed.length)} (${size(removed)}) on ${day}.` : `Cleanup: nothing to remove among ${files(r.items.length)} on ${day}.`];
  if (r.failed.length) parts.push(`${r.failed.length} could not be removed: ${r.failedWhy}.`);
  const waiting = would.length - removed.length - r.failed.length;
  if (waiting > 0) parts.push(`${waiting} more will go on a later pass.`);
  return parts.join(" ");
};
