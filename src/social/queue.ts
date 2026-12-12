/**
 * The Bluesky and Threads queue: one row per platform per dated occurrence of a post.
 *
 * The same design as the Instagram queue (src/instagram/queue.ts, docs/INSTAGRAM.md), in its own
 * table so neither can disturb the other:
 *
 *   1. Approval is of the exact content. `approved_hash` covers the platform, account, text, alt
 *      text, image URL and bytes, and timing as a person read them. Seeding changed content
 *      voids it.
 *   2. Status only moves by compare-and-set (`transition`). The move into `publishing` is the
 *      claim, written before the request leaves, so a crash leaves evidence for the reconcile.
 *   3. Seeding never touches a row that has left `pending`, nor one whose text was edited on the
 *      dashboard (`edited_at`), so an import cannot undo a person's change.
 *
 * `remote_key` is the handle a reconcile asks about. For Bluesky it is the record key, chosen
 * here before the write, so the write can be checked for and cannot happen twice under one key.
 * For Threads it is the media container id.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { rawDb } from "../memory/store.ts";
import { outgoingEnforce } from "../modes.ts";
import { describeFindings, scanOutgoing } from "../outgoing.ts";
import { zonedLabel, zonedToUtc } from "../instagram/time.ts";
import { ALT_MAX_CHARS, DEFAULT_WINDOW_MINUTES, IMAGE_MAX_BYTES, PLATFORM_LABEL, WINDOW_MINUTES_BY_KIND } from "./rules.ts";
import type { Platform } from "./rules.ts";
import { deriveAlt, deriveText, linksIn } from "./text.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS social_posts (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    post_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT '',
    account TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    alt_text TEXT NOT NULL DEFAULT '',
    image_path TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    image_sha256 TEXT,
    publish_at TEXT NOT NULL,
    publish_local TEXT NOT NULL,
    tz TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    require_live INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    problem TEXT,
    approved INTEGER NOT NULL DEFAULT 0,
    approved_hash TEXT,
    approved_at TEXT,
    approved_by TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    expedite INTEGER NOT NULL DEFAULT 0,
    remote_key TEXT,
    remote_created_at TEXT,
    publish_attempted_at TEXT,
    published_id TEXT,
    published_at TEXT,
    permalink TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    reconcile_checks INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    hold_reason TEXT,
    hold_notified TEXT,
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS social_posts_due ON social_posts (platform, status, publish_at);
`);

// Added after the table first shipped; bookkeeping, not part of `contentHash`, so adding it voids no approval.
{
  const have = new Set((rawDb.prepare("PRAGMA table_info(social_posts)").all() as { name: string }[]).map((c) => c.name));
  if (!have.has("edited_at")) rawDb.exec("ALTER TABLE social_posts ADD COLUMN edited_at TEXT");
}

/**
 * pending     waiting for its slot (approved or not)
 * container   Threads only: a media container exists and has not been published
 * publishing  a publish call was sent and its outcome is not yet recorded
 * published   on the account
 * skipped     its window passed, or it was pulled by hand
 * failed      gave up after errors; needs a person
 */
export type Status = "container" | "failed" | "pending" | "published" | "publishing" | "skipped";

export interface SocialRow {
  account: string;
  alt_text: string;
  approved: number;
  /** When the text or alt text was last changed on the dashboard; a seed leaves such a row alone. */
  edited_at?: null | string;
  approved_at: null | string;
  approved_by: null | string;
  approved_hash: null | string;
  attempts: number;
  created: string;
  expedite: number;
  expires_at: string;
  hold_notified: null | string;
  hold_reason: null | string;
  id: string;
  image_path: string;
  image_sha256: null | string;
  image_url: null | string;
  kind: string;
  last_error: null | string;
  note: null | string;
  permalink: null | string;
  platform: Platform;
  post_id: string;
  problem: null | string;
  publish_at: string;
  publish_attempted_at: null | string;
  publish_local: string;
  published_at: null | string;
  published_id: null | string;
  reconcile_checks: number;
  remote_created_at: null | string;
  remote_key: null | string;
  require_live: number;
  status: Status;
  text: string;
  tz: string;
  updated: string;
}

const iso = (d: Date): string => d.toISOString();

// ---- reading -----------------------------------------------------------------------------

export const getRow = (id: string): SocialRow | undefined =>
  rawDb.prepare("SELECT * FROM social_posts WHERE id = ?").get(String(id ?? "")) as SocialRow | undefined;

export const listRows = (platform: Platform, o: { limit?: number; status?: Status[] } = {}): SocialRow[] => {
  const statuses = o.status ?? [];
  const where = statuses.length ? `AND status IN (${statuses.map(() => "?").join(",")})` : "";
  return rawDb
    .prepare(`SELECT * FROM social_posts WHERE platform = ? ${where} ORDER BY publish_at, id LIMIT ?`)
    .all(platform, ...statuses, o.limit ?? 500) as unknown as SocialRow[];
};

export const upcoming = (platform: Platform, now: Date, limit = 10): SocialRow[] =>
  rawDb
    .prepare(
      "SELECT * FROM social_posts WHERE platform = ? AND status IN ('pending','container','publishing') AND expires_at > ? ORDER BY publish_at, id LIMIT ?",
    )
    .all(platform, iso(now), limit) as unknown as SocialRow[];

export const publishedInLastDay = (platform: Platform, now: Date): number =>
  (
    rawDb
      .prepare("SELECT COUNT(*) AS n FROM social_posts WHERE platform = ? AND status = 'published' AND published_at > ?")
      .get(platform, iso(new Date(now.getTime() - 86_400_000))) as { n: number }
  ).n;

// ---- approval ----------------------------------------------------------------------------

type Hashed = Pick<SocialRow, "account" | "alt_text" | "expires_at" | "image_sha256" | "image_url" | "platform" | "publish_at" | "require_live" | "text">;

/** The digest an approval is bound to: anything a reader would see, plus where and when. */
export const contentHash = (r: Hashed): string =>
  createHash("sha256")
    .update(JSON.stringify([r.platform, r.account, r.text, r.alt_text, r.image_url, r.image_sha256, r.publish_at, r.expires_at, Number(r.require_live)]))
    .digest("hex");

export const isApproved = (r: SocialRow): boolean => r.approved === 1 && r.approved_hash != null && r.approved_hash === contentHash(r);

/** Why a row cannot be approved or published as it stands, or [] when nothing is in the way. */
export const blockers = (r: SocialRow): string[] => {
  const out: string[] = [];
  if (r.problem) out.push(r.problem);
  if (!r.image_sha256) out.push(r.image_path ? "the image file was not found when the queue was seeded" : "the row has no image");
  if (!r.image_url) out.push("the image has no public URL yet (seed again with --base-url)");
  return out;
};

export type Outcome = { ok: false; reason: string } | { ok: true; row: SocialRow };

export const approve = (id: string, by: string, now: Date = new Date()): Outcome => {
  const r = getRow(id);
  if (!r) return { ok: false, reason: `no queue row "${id}"` };
  if (r.status !== "pending") return { ok: false, reason: `"${id}" is ${r.status}, not pending` };
  const stop = blockers(r);
  if (stop.length) return { ok: false, reason: `"${id}" cannot be approved: ${stop.join("; ")}` };
  if (Date.parse(r.expires_at) <= now.getTime()) return { ok: false, reason: `"${id}" is past its window (${r.publish_local} ${r.tz})` };
  rawDb
    .prepare("UPDATE social_posts SET approved = 1, approved_hash = ?, approved_at = ?, approved_by = ?, updated = ? WHERE id = ? AND status = 'pending'")
    .run(contentHash(r), iso(now), by.slice(0, 80), iso(now), r.id);
  return { ok: true, row: getRow(r.id)! };
};

/** Take an approval back, while nothing has been sent that could already be public. */
export const revoke = (id: string, now: Date = new Date()): Outcome => {
  const r = getRow(id);
  if (!r) return { ok: false, reason: `no queue row "${id}"` };
  if (r.status !== "pending" && r.status !== "container") return { ok: false, reason: `"${id}" is ${r.status}; it is too late to pull it here` };
  rawDb
    .prepare("UPDATE social_posts SET approved = 0, approved_hash = NULL, approved_at = NULL, approved_by = NULL, updated = ? WHERE id = ?")
    .run(iso(now), r.id);
  return { ok: true, row: getRow(r.id)! };
};

/**
 * Approve from the dashboard only if the row is still what the page showed: `hash` is the content
 * hash the page loaded. A row reseeded or changed since then is refused, not approved unread.
 */
export const approveIfUnchanged = (id: string, hash: string, by: string, now: Date = new Date()): Outcome => {
  const r = getRow(id);
  if (!r) return { ok: false, reason: `no queue row "${id}"` };
  if (!hash || contentHash(r) !== hash) return { ok: false, reason: "the post changed since this page loaded; reload and read it again" };
  return approve(id, by, now);
};

/** Problems that came from a row's text rather than its picture, so an edit can clear them. */
const isTextProblem = (p: string): boolean => p.startsWith("the post has no text") || p.startsWith("the text is ") || p.startsWith("the text contains ");

/**
 * Change a waiting post's text and alt text from the dashboard. The page's `hash` must still match,
 * the new text gets the same checks a seed gives it (length, the outgoing scan), any approval is
 * taken back because the content is new, and `edited_at` keeps a later seed from overwriting it.
 */
export const editText = (id: string, fields: { altText: string; hash: string; text: string }, now: Date = new Date()): Outcome => {
  const r = getRow(id);
  if (!r) return { ok: false, reason: `no queue row "${id}"` };
  if (r.status !== "pending") return { ok: false, reason: `"${id}" is ${r.status}; only a waiting post can be edited` };
  if (!fields.hash || contentHash(r) !== fields.hash) return { ok: false, reason: "the post changed since this page loaded; reload and read it again" };
  const text = fields.text.replace(/\r\n/g, "\n").trim();
  const alt = fields.altText.replace(/\s+/g, " ").trim();
  const checked = deriveText(r.platform, "", text);
  const problems = checked.problems.map((m) => m.replace(/; give the kit post its own "\w+" text$/, ""));
  if (!alt) problems.push("the alt text is empty");
  if (alt.length > ALT_MAX_CHARS) problems.push(`the alt text is ${alt.length} characters, over ${ALT_MAX_CHARS}`);
  const outgoing = outgoingCheck([text, alt]);
  if (outgoing.problem) problems.push(outgoing.problem);
  if (problems.length) return { ok: false, reason: problems.join("; ") };
  // The length message carries "; give the kit post its own ... text", so that tail goes before splitting on "; ".
  const kept = (r.problem ?? "").replace(/; give the kit post its own "\w+" text/g, "").split("; ").filter((p) => p && !isTextProblem(p));
  const note = [(r.note ?? "").split(" · ").filter((n) => n && !n.startsWith("outgoing check")).join(" · "), outgoing.note].filter(Boolean).join(" · ") || null;
  rawDb
    .prepare(
      "UPDATE social_posts SET text = ?, alt_text = ?, problem = ?, note = ?, approved = 0, approved_hash = NULL, approved_at = NULL, approved_by = NULL, edited_at = ?, updated = ? WHERE id = ? AND status = 'pending'",
    )
    .run(text, alt, kept.length ? kept.join("; ") : null, note, iso(now), iso(now), r.id);
  return { ok: true, row: getRow(r.id)! };
};

/** A row in the shape the dashboard's Social Media screen reads. */
export const rowForClient = (r: SocialRow) => ({
  account: r.account,
  altText: r.alt_text,
  approved: isApproved(r),
  blockers: blockers(r),
  dueLabel: zonedLabel(new Date(r.publish_at), r.tz),
  edited: r.edited_at != null,
  expiresLabel: zonedLabel(new Date(r.expires_at), r.tz),
  hash: contentHash(r),
  holdReason: r.hold_reason,
  id: r.id,
  imageSha256: r.image_sha256,
  imageUrl: r.image_url,
  lastError: r.last_error,
  links: linksIn(r.text, r.platform),
  note: r.note,
  permalink: r.permalink,
  platform: r.platform,
  postId: r.post_id,
  publishAt: r.publish_at,
  /** "live" or "replay": what the stream must be playing for a live-now row to go out. */
  requireLive: r.require_live === 1 ? (r.kind === "replay" ? "replay" : "live") : null,
  staleApproval: r.approved === 1 && !isApproved(r),
  status: r.status,
  text: r.text,
});

// ---- moving a row ------------------------------------------------------------------------

const SETTABLE = [
  "attempts",
  "expedite",
  "hold_notified",
  "hold_reason",
  "last_error",
  "permalink",
  "publish_attempted_at",
  "published_at",
  "published_id",
  "reconcile_checks",
  "remote_created_at",
  "remote_key",
] as const;
export type Fields = Partial<Record<(typeof SETTABLE)[number], null | number | string>>;

const assignments = (fields: Fields): { sql: string; values: (null | number | string)[] } => {
  const keys = Object.keys(fields).filter((k): k is (typeof SETTABLE)[number] => (SETTABLE as readonly string[]).includes(k));
  return { sql: keys.map((k) => `${k} = ?`).join(", "), values: keys.map((k) => fields[k] ?? null) };
};

/** Move a row from one status to another only if it is still in the first. Two sweeps cannot both win. */
export const transition = (id: string, from: Status, to: Status, fields: Fields = {}, now: Date = new Date()): boolean => {
  const a = assignments(fields);
  const res = rawDb
    .prepare(`UPDATE social_posts SET status = ?, updated = ?${a.sql ? `, ${a.sql}` : ""} WHERE id = ? AND status = ?`)
    .run(to, iso(now), ...a.values, id, from);
  return Number(res.changes) === 1;
};

/** Record something about a row without changing where it is in its life. */
export const patch = (id: string, fields: Fields, now: Date = new Date()): void => {
  const a = assignments(fields);
  if (!a.sql) return;
  rawDb.prepare(`UPDATE social_posts SET updated = ?, ${a.sql} WHERE id = ?`).run(iso(now), ...a.values, id);
};

/** Pull a row by hand. It is marked skipped and never considered again. */
export const skipRow = (id: string, reason: string, now: Date = new Date()): Outcome => {
  const r = getRow(id);
  if (!r) return { ok: false, reason: `no queue row "${id}"` };
  if (r.status !== "pending" && r.status !== "container") return { ok: false, reason: `"${id}" is ${r.status}; it cannot be skipped from here` };
  transition(id, r.status, "skipped", { hold_reason: null, last_error: reason.slice(0, 300) }, now);
  return { ok: true, row: getRow(id)! };
};

// ---- describing a row to a person --------------------------------------------------------

/** A row in full, verbatim, the way it is shown before anyone approves it. */
export const describeRow = (r: SocialRow): string => {
  const stop = blockers(r);
  const links = linksIn(r.text, r.platform);
  const lines = [
    `${r.id}  [${r.status}]`,
    `  Platform:  ${PLATFORM_LABEL[r.platform] ?? r.platform}`,
    `  Account:   @${r.account}`,
    `  Due:       ${zonedLabel(new Date(r.publish_at), r.tz)}`,
    `  Window:    not published after ${zonedLabel(new Date(r.expires_at), r.tz)}${r.require_live ? `; held until the stream status is live (${r.kind === "replay" ? "and a replay" : "not a replay"})` : ""}`,
    `  Image:     ${r.image_url ?? "(no public URL yet)"}`,
    `             ${r.image_path ? `file ${r.image_path}` : "no kit file"}, sha256 ${r.image_sha256 ?? "(not hashed)"}`,
    `  Alt text:  ${r.alt_text}`,
    `  Approved:  ${isApproved(r) ? `yes, ${r.approved_at} by ${r.approved_by}` : r.approved ? "NO: the content changed after it was approved" : "no"}`,
  ];
  if (r.platform === "bluesky" && links.length) lines.push(`  Links:     ${links.join(", ")}`);
  if (r.platform === "threads" && links.length) lines.push("  Links:     Threads links the site name as written (no ?src tag)");
  if (r.note) lines.push(`  Note:      ${r.note}`);
  if (stop.length) lines.push(`  Blocked:   ${stop.join("; ")}`);
  if (r.hold_reason) lines.push(`  Held:      ${r.hold_reason}`);
  if (r.published_id) lines.push(`  Posted:    ${r.permalink ?? r.published_id}`);
  lines.push(`  Text (${[...r.text].length} characters), exactly as it will be posted:`, ...r.text.split("\n").map((l) => `    ${l}`));
  return lines.join("\n");
};

// ---- seeding -----------------------------------------------------------------------------

/** A post in the kit's instagram-posts.json. `bluesky`, `threads` and `alt` are optional extras for these platforms. */
export interface SeedPost {
  alt?: null | string;
  bluesky?: null | string;
  caption?: string;
  id: string;
  image?: null | string;
  kind?: string;
  story_image?: null | string;
  threads?: null | string;
}
export interface SeedFile {
  posts: SeedPost[];
  timezone: string;
}
export interface PlanOccurrence {
  at: string;
  expires?: string;
  note?: string;
  post: string;
  require_live?: boolean;
  surface?: "feed" | "story";
  window_minutes?: number;
}
export interface PlanFile {
  occurrences: PlanOccurrence[];
}
export interface SeedReport {
  /** Rows whose text was changed on the dashboard, which a seed leaves as they are. */
  edited: string[];
  inserted: string[];
  locked: string[];
  past: string[];
  problems: string[];
  unchanged: string[];
  updated: string[];
  voided: string[];
}

/** The row id: slot, post and platform. Stable across imports. */
export const occurrenceId = (platform: Platform, o: Pick<PlanOccurrence, "at" | "post">): string => `${o.at.trim().replace(" ", "T")}/${o.post}/${platform}`;

/**
 * Which of the Instagram plan's occurrences become a post here. Every feed post does. A Story
 * does only when it is a "live now" moment (`require_live`): the rest of the Stories repeat that
 * day's feed post for Instagram's other surface, and here they would just post the same thing
 * twice. A live-now Story goes out as an ordinary post with the feed version of its image.
 */
export const takesOccurrence = (o: PlanOccurrence): boolean => (o.surface ?? "feed") === "feed" || o.require_live === true;

/**
 * Width and height from a JPEG's frame header, or null when the bytes are not a JPEG. A copy of
 * the Instagram queue's parser: importing that module would create its tables as a side effect.
 */
export const jpegSize = (buf: Uint8Array): null | { height: number; width: number } => {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    const len = (buf[i + 2] << 8) | buf[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (buf[i + 5] << 8) | buf[i + 6], width: (buf[i + 7] << 8) | buf[i + 8] };
    }
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
};

const imageFacts = (file: string, platform: Platform): { problems: string[]; sha256: null | string } => {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(file);
  } catch {
    return { problems: [], sha256: null };
  }
  const problems: string[] = [];
  if (!jpegSize(buf)) problems.push("the image is not a JPEG");
  const max = IMAGE_MAX_BYTES[platform];
  if (buf.length > max) problems.push(`the image is ${buf.length} bytes, over ${PLATFORM_LABEL[platform]}'s ${max}`);
  return { problems, sha256: createHash("sha256").update(buf).digest("hex") };
};

const publicUrl = (baseUrl: null | string | undefined, imagePath: string): null | string => {
  if (!baseUrl) return null;
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(imagePath.split("/").map(encodeURIComponent).join("/"), base).toString();
};

/** The outgoing-text check (D3) on text that will be public: a note until OUTGOING_ENFORCE is on, then a block. */
const outgoingCheck = (texts: string[]): { note: string; problem: string } => {
  const found = scanOutgoing(texts.filter(Boolean));
  const msg = found.length ? `the text contains a ${describeFindings(found)}` : "";
  if (!msg) return { note: "", problem: "" };
  return outgoingEnforce() ? { note: "", problem: msg } : { note: `outgoing check, log only: ${msg}`, problem: "" };
};

/**
 * Load the kit and its dated plan into the queue for one platform. Every row arrives unapproved:
 * approval is something a person does to a row they have read here, never a flag on an import.
 */
export const seed = (
  platform: Platform,
  account: string,
  file: SeedFile,
  plan: PlanFile,
  o: { baseUrl?: null | string; kitDir: string; now?: Date },
): SeedReport => {
  const now = o.now ?? new Date();
  const report: SeedReport = { edited: [], inserted: [], locked: [], past: [], problems: [], unchanged: [], updated: [], voided: [] };
  const acct = String(account ?? "").replace(/^@/, "").trim().toLowerCase();
  const tz = String(file?.timezone ?? "").trim();
  if (!acct) report.problems.push(`policy.json names no "${platform}.account"`);
  if (!tz || !zonedToUtc("2026-01-01 12:00", tz)) report.problems.push(`the posts file's timezone "${tz}" is not a zone this machine knows`);
  if (o.baseUrl && !/^https:\/\//i.test(o.baseUrl)) report.problems.push("the image base URL must be https");
  if (report.problems.length) return report;

  const posts = new Map((file.posts ?? []).map((p) => [p.id, p]));
  const seen = new Set<string>();
  const insert = rawDb.prepare(
    `INSERT INTO social_posts (id, platform, post_id, kind, account, text, alt_text, image_path, image_url, image_sha256, publish_at, publish_local, tz, expires_at, require_live, note, problem, created, updated)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const update = rawDb.prepare(
    `UPDATE social_posts SET kind = ?, text = ?, alt_text = ?, image_path = ?, image_url = ?, image_sha256 = ?, publish_at = ?, publish_local = ?, tz = ?, expires_at = ?, require_live = ?, note = ?, problem = ?, approved = ?, approved_hash = ?, approved_at = ?, approved_by = ?, updated = ?
     WHERE id = ? AND status = 'pending'`,
  );

  for (const occ of plan?.occurrences ?? []) {
    if (!takesOccurrence(occ)) continue;
    const id = occurrenceId(platform, occ);
    const post = posts.get(occ.post);
    if (!post) {
      report.problems.push(`${id}: the plan names post "${occ.post}", which is not in the posts file`);
      continue;
    }
    if (seen.has(id)) continue; // the same post at the same minute on feed and Story is one post here
    seen.add(id);
    const at = zonedToUtc(occ.at, tz);
    if (!at) {
      report.problems.push(`${id}: "${occ.at}" is not a real local time in ${tz}`);
      continue;
    }
    const kind = String(post.kind ?? "");
    let expires: Date | null;
    if (occ.expires) expires = zonedToUtc(occ.expires, tz);
    else {
      const minutes = Number(occ.window_minutes) > 0 ? Number(occ.window_minutes) : (WINDOW_MINUTES_BY_KIND[kind] ?? DEFAULT_WINDOW_MINUTES);
      expires = new Date(at.getTime() + minutes * 60_000);
    }
    if (!expires || expires.getTime() <= at.getTime()) {
      report.problems.push(`${id}: its window ends at or before its slot`);
      continue;
    }

    const imagePath = String(post.image ?? post.story_image ?? "");
    const rowProblems: string[] = [];
    if (!imagePath) rowProblems.push("the post has no image");
    const facts = imagePath ? imageFacts(path.join(o.kitDir, imagePath), platform) : { problems: [], sha256: null };
    rowProblems.push(...facts.problems);
    const derived = deriveText(platform, String(post.caption ?? ""), post[platform]);
    rowProblems.push(...derived.problems);
    const alt = deriveAlt(String(post.caption ?? ""), post.alt).slice(0, ALT_MAX_CHARS);
    const outgoing = outgoingCheck([derived.text, alt]);
    if (outgoing.problem) rowProblems.push(outgoing.problem);

    const next = {
      account: acct,
      alt_text: alt,
      expires_at: iso(expires),
      image_path: imagePath,
      image_sha256: facts.sha256,
      image_url: imagePath ? publicUrl(o.baseUrl, imagePath) : null,
      kind,
      note: [occ.note && (occ.surface ?? "feed") === "feed" ? String(occ.note) : "", outgoing.note].filter(Boolean).join(" · ") || null,
      platform,
      problem: rowProblems.length ? rowProblems.join("; ") : null,
      publish_at: iso(at),
      publish_local: occ.at.trim(),
      require_live: occ.require_live === true ? 1 : 0,
      text: derived.text,
    };

    const existing = getRow(id);
    if (!existing) {
      if (expires.getTime() <= now.getTime()) {
        report.past.push(id);
        continue;
      }
      insert.run(id, platform, occ.post, kind, acct, next.text, next.alt_text, next.image_path, next.image_url, next.image_sha256, next.publish_at, next.publish_local, tz, next.expires_at, next.require_live, next.note, next.problem, iso(now), iso(now));
      report.inserted.push(id);
      continue;
    }
    if (existing.status !== "pending") {
      report.locked.push(id);
      continue;
    }
    if (existing.edited_at) {
      report.edited.push(id);
      continue;
    }
    if (existing.account !== acct) {
      report.problems.push(`${id}: already queued for @${existing.account}; an import cannot move a row to another account`);
      continue;
    }
    const sameContent = contentHash(existing) === contentHash(next);
    const same =
      sameContent &&
      existing.kind === next.kind &&
      existing.image_path === next.image_path &&
      (existing.note ?? null) === next.note &&
      (existing.problem ?? null) === next.problem &&
      existing.publish_local === next.publish_local;
    if (same) {
      report.unchanged.push(id);
      continue;
    }
    const keep = isApproved(existing) && sameContent && !next.problem;
    if (isApproved(existing) && !keep) report.voided.push(id);
    update.run(
      next.kind, next.text, next.alt_text, next.image_path, next.image_url, next.image_sha256, next.publish_at, next.publish_local, tz, next.expires_at, next.require_live, next.note, next.problem,
      keep ? 1 : 0, keep ? existing.approved_hash : null, keep ? existing.approved_at : null, keep ? existing.approved_by : null,
      iso(now), id,
    );
    report.updated.push(id);
  }
  return report;
};
