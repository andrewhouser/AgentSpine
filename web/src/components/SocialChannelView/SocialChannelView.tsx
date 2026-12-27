import { useCallback, useState } from "react";

import type { SocialPlatform, SocialQueue, SocialQueueRow } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { cardId, useScrollToPost } from "../../hooks/useScrollToPost.ts";
import { api } from "../../lib/api.ts";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog.tsx";
// The same post cards as the Instagram queue, so the three channels read alike.
import dialog from "../Dialog/Dialog.module.css";
import { Dialog } from "../Dialog/Dialog.tsx";
import own from "../InstagramView/InstagramView.module.css";
import styles from "../ListPage/ListPage.module.css";
import { PageHeader } from "../PageHeader/PageHeader.tsx";

const EMPTY: SocialQueue = { account: "", credential: "", enabled: false, live: false, rows: [] };

const LABEL: Record<SocialPlatform, string> = { bluesky: "Bluesky", threads: "Threads" };

/** Each platform's limit, counted its own way (src/social/text.ts): Bluesky in graphemes, Threads with an emoji as its UTF-8 bytes. */
const MAX: Record<SocialPlatform, number> = { bluesky: 300, threads: 500 };
const ALT_MAX = 1000;
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const encoder = new TextEncoder();
const lengthOn = (platform: SocialPlatform, s: string): number => {
  if (platform === "bluesky") return [...segmenter.segment(s)].length;
  let n = 0;
  for (const ch of s) n += /\p{Extended_Pictographic}/u.test(ch) ? encoder.encode(ch).length : 1;
  return n;
};

/** What each platform takes, in words (src/social/rules.ts has the numbers). */
const FILE_HINT: Record<SocialPlatform, string> = {
  bluesky: "Bluesky takes a JPEG of at most 1 MB, or an MP4 of at most 10 minutes and 286 MB.",
  threads: "Threads takes a JPEG of at most 8 MB, or an MP4 or MOV of at most 5 minutes and 300 MB, saved with “fast start” so its header is at the front.",
};
/** Bluesky refuses a MOV, so its picker does not offer one. */
const FILE_TYPES: Record<SocialPlatform, string> = { bluesky: "image/jpeg,video/mp4", threads: "image/jpeg,video/mp4,video/quicktime" };

/** An address that names an MP4 or MOV. Only for the editor's preview: the server reads what a file is off its bytes. */
const looksLikeVideo = (url: string): boolean => /\.(mp4|mov)($|[?#])/i.test(url);

interface EditorProps {
  /** The server can host a file, so offer a picker beside the address. */
  canUpload: boolean;
  onClose: () => void;
  onSaved: () => void;
  platform: SocialPlatform;
  row: SocialQueueRow;
}

/** Change a waiting post's text, alt text, and picture or video. Saving takes any approval back, and a later seed from the kit leaves it alone. */
const Editor = ({ canUpload, onClose, onSaved, platform, row }: EditorProps) => {
  const [text, setText] = useState(row.text);
  const [alt, setAlt] = useState(row.altText);
  const [file, setFile] = useState(row.imageUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  const address = file.trim();
  const newFile = address !== (row.imageUrl ?? "");
  const video = looksLikeVideo(address) || (row.mediaType === "video" && !newFile);
  const used = lengthOn(platform, text.trim());
  const over = used > MAX[platform];
  const unchanged = text === row.text && alt === row.altText && !newFile;

  // The file is hosted first and the post is saved second, so a failed save leaves the address in the field.
  const upload = async (chosen: File | undefined): Promise<void> => {
    if (!chosen) return;
    setUploading(true);
    setProblem("");
    try {
      setFile((await api.uploadSocialMedia(platform, chosen)).url);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setProblem("");
    try {
      await api.editSocial(platform, row.id, { altText: alt, hash: row.hash, ...(newFile ? { imageUrl: address } : {}), text });
      onSaved();
      onClose();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      footer={
        <>
          <button className={dialog.secondary} disabled={busy} onClick={onClose} type="button">
            Cancel
          </button>
          <button className={dialog.primary} disabled={busy || uploading || unchanged || over || (newFile && !address) || !text.trim() || !alt.trim()} onClick={() => void save()} type="button">
            Save changes
          </button>
        </>
      }
      onClose={onClose}
      title={`Change this ${LABEL[platform]} post`}
    >
      <label className={own.field}>
        <span className={own.label}>
          Text, exactly as it will be posted ({used} of {MAX[platform]})
        </span>
        <textarea className={`${styles.input} ${styles.fullWidth} ${own.textarea}`} onChange={(e) => setText(e.target.value)} value={text} />
      </label>
      {over && <p className={own.problem}>That is over {LABEL[platform]}'s {MAX[platform]}.</p>}
      <label className={own.field}>
        <span className={own.label}>{"Picture or video address (a public https link)"}</span>
        <input
          className={`${styles.input} ${styles.fullWidth}`}
          onChange={(e) => setFile(e.target.value)}
          placeholder="https://cdn.example.com/posts/my-post.mp4"
          type="url"
          value={file}
        />
        <span className={own.hint}>{FILE_HINT[platform]}</span>
        {/^https:\/\//.test(address) &&
          (video ? <video className={own.preview} controls muted playsInline preload="metadata" src={address} /> : <img alt="" className={own.preview} src={address} />)}
      </label>
      {canUpload && (
        <label className={own.field}>
          <span className={own.label}>Or choose a file from this computer</span>
          <input accept={FILE_TYPES[platform]} className={styles.fullWidth} disabled={busy || uploading} onChange={(e) => void upload(e.target.files?.[0])} type="file" />
          <span className={own.hint}>
            {uploading ? "Uploading…" : "It is uploaded to your image host and its address is filled in above. The file is public as soon as it uploads."}
          </span>
        </label>
      )}
      <label className={own.field}>
        <span className={own.label}>Alt text, read aloud to people who cannot see the picture or video</span>
        <textarea className={`${styles.input} ${styles.fullWidth}`} maxLength={ALT_MAX} onChange={(e) => setAlt(e.target.value)} rows={3} value={alt} />
        {newFile && <span className={own.hint}>{"The file is new, so check that this still describes it."}</span>}
      </label>
      <p className={own.hint}>
        {row.approved ? "Saving takes the approval back, so you approve the post as it now stands. " : ""}After this, seeding from the marketing kit leaves this post as you wrote it.
      </p>
      {problem && <p className={own.problem}>{problem}</p>}
    </Dialog>
  );
};

const STATUS_WORDS: Record<string, string> = {
  container: "being prepared",
  failed: "failed",
  pending: "waiting for its slot",
  published: "posted",
  publishing: "posting, outcome being checked",
  skipped: "skipped",
};

const isClosed = (r: SocialQueueRow): boolean => r.status === "published" || r.status === "skipped";

/** The card's picture, asked for by fingerprint, so a kit image replaced at the same address is not shown stale. */
const thumbSrc = (r: SocialQueueRow): string =>
  r.imageUrl && r.imageSha256 ? `${r.imageUrl}${r.imageUrl.includes("?") ? "&" : "?"}v=${r.imageSha256.slice(0, 12)}` : (r.imageUrl ?? "");

interface PostCardProps {
  busy: boolean;
  label: string;
  onApprove: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onRevoke: () => void;
  row: SocialQueueRow;
  /** The calendar sent someone here. */
  target: boolean;
}

/** One post: the picture or video, when it goes, and the text word for word, because Approve means "exactly this". */
const PostCard = ({ busy, label, onApprove, onEdit, onRemove, onRevoke, row: r, target }: PostCardProps) => {
  const waiting = r.status === "pending";
  const video = r.mediaType === "video";
  return (
    <article className={`${own.post} ${isClosed(r) ? own.closed : ""} ${target ? own.target : ""}`} id={cardId(r.id)}>
      {r.imageUrl ? (
        <a className={`${own.thumb} ${video ? own.story : ""}`} href={r.imageUrl} rel="noreferrer" target="_blank" title={video ? "Open the video" : "Open the full picture"}>
          {video ? <video aria-label={r.altText} muted playsInline preload="metadata" src={thumbSrc(r)} /> : <img alt={r.altText} loading="lazy" src={thumbSrc(r)} />}
        </a>
      ) : (
        <div className={`${own.thumb} ${own.noImage}`}>No picture yet</div>
      )}
      <div className={own.main}>
        <div className={own.chips}>
          <span className={own.chip}>{STATUS_WORDS[r.status] ?? r.status}</span>
          {waiting && (
            <span className={`${own.chip} ${r.approved ? own.ok : own.warn}`}>
              {r.approved ? "approved" : r.staleApproval ? "approval no longer matches: the post changed" : "not approved"}
            </span>
          )}
          {video && <span className={own.chip}>Video</span>}
          {r.edited && <span className={own.chip}>edited here</span>}
          {r.requireLive === "live" && <span className={own.chip}>waits for the live show, not a replay</span>}
          {r.requireLive === "replay" && <span className={own.chip}>waits for the replay to start</span>}
        </div>
        <h3 className={own.title}>{r.postId}</h3>
        <p className={own.when}>{r.dueLabel}</p>
        <p className={own.caption}>{r.text || "(no text)"}</p>
        {r.blockers.length > 0 && <p className={own.problem}>Cannot be approved: {r.blockers.join("; ")}</p>}
        {r.holdReason && <p className={own.problem}>Held: {r.holdReason}</p>}
        <div className={own.actions}>
          {waiting && !r.approved && (
            <button
              className={`${styles.button} ${styles.primary}`}
              disabled={busy || r.blockers.length > 0}
              onClick={onApprove}
              title={r.blockers.length ? r.blockers.join("; ") : "Approve exactly this picture, text and time"}
              type="button"
            >
              Approve this post
            </button>
          )}
          {/* Also while it is being prepared: a video waits there ten minutes, and taking it back returns it to waiting. */}
          {(waiting || r.status === "container") && r.approved && (
            <button className={styles.button} disabled={busy} onClick={onRevoke} type="button">
              Take the approval back
            </button>
          )}
          {waiting && (
            <button className={styles.button} disabled={busy} onClick={onEdit} type="button">
              Edit
            </button>
          )}
          {(waiting || r.status === "container") && (
            <button className={styles.button} disabled={busy} onClick={onRemove} type="button">
              Delete
            </button>
          )}
          {r.permalink && (
            <a className={styles.button} href={r.permalink} rel="noreferrer" target="_blank">
              View on {label}
            </a>
          )}
        </div>
      </div>
      <details className={own.details}>
        <summary>Details</summary>
        <dl className={own.facts}>
          <dt>Queue id</dt>
          <dd>{r.id}</dd>
          <dt>Account</dt>
          <dd>@{r.account}</dd>
          <dt>Not posted after</dt>
          <dd>{r.expiresLabel}</dd>
          <dt>Alt text</dt>
          <dd>{r.altText}</dd>
          {r.links.length > 0 && (
            <>
              <dt>Links</dt>
              <dd>{r.links.join(", ")}</dd>
            </>
          )}
          {r.note && (
            <>
              <dt>Note</dt>
              <dd>{r.note}</dd>
            </>
          )}
          {r.lastError && (
            <>
              <dt>Last result</dt>
              <dd>{r.lastError}</dd>
            </>
          )}
          <dt>{video ? "Video address" : "Picture address"}</dt>
          <dd>{r.imageUrl ?? "(none yet)"}</dd>
          <dt>{video ? "Video fingerprint" : "Picture fingerprint"}</dt>
          <dd>{r.imageSha256 ?? "(none)"}</dd>
        </dl>
      </details>
    </article>
  );
};

/**
 * A Bluesky or Threads posting queue (docs/SOCIAL.md), one tab of Social Media. Approve sends the content hash that
 * was on screen, so a post that changed after the page loaded is refused rather than approved unread. Posts come
 * from the marketing kit (`npm run bluesky -- seed`); a waiting post's text and file can be changed here (Edit).
 */
export const SocialChannelView = ({ embedded = false, platform, targetId }: { embedded?: boolean; platform: SocialPlatform; targetId?: string }) => {
  const label = LABEL[platform];
  const load = useCallback(() => api.socialQueue(platform).catch(() => EMPTY), [platform]);
  const [queue, reload] = useResource<SocialQueue>(load, EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [editing, setEditing] = useState<null | SocialQueueRow>(null);
  const [removing, setRemoving] = useState<null | SocialQueueRow>(null);

  const act = async (row: SocialQueueRow, action: "approve" | "revoke"): Promise<void> => {
    setBusy(row.id);
    setError("");
    try {
      await (action === "approve" ? api.approveSocial(platform, row.id, row.hash) : api.revokeSocial(platform, row.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
      reload();
    }
  };

  const closed = queue.rows.filter(isClosed);
  // The post the calendar opened is listed even when it is finished.
  const shown = showClosed ? queue.rows : queue.rows.filter((r) => !isClosed(r) || r.id === targetId);
  useScrollToPost(targetId, queue.rows.some((r) => r.id === targetId));

  return (
    <div className={embedded ? undefined : styles.page}>
      <PageHeader compact={embedded} subtitle="Posts waiting for their slot. What you approve is exactly the picture, text and time on the card." title={label} />
      <div className={own.toolbar}>
        <p className={`${own.status} ${queue.live ? own.live : ""}`}>
          {!queue.enabled
            ? `${label} is off in policy.json, so nothing is posted. You can still read and approve the queue.`
            : queue.live
              ? `Live: approved posts go out at their slot as @${queue.account}.`
              : `Dry run: nothing is posted until policy.json sets ${platform}.publish to true.`}{" "}
          Sign-in: {queue.credential || "unknown"}.
        </p>
      </div>
      {error && <p className={styles.error}>{error}</p>}
      {shown.length === 0 && <p className={styles.empty}>Nothing is waiting. Seed the queue from the marketing kit with npm run {platform} -- seed.</p>}
      {shown.map((r) => (
        <PostCard busy={busy !== ""} key={r.id} label={label} onApprove={() => void act(r, "approve")} onEdit={() => setEditing(r)} onRemove={() => setRemoving(r)} onRevoke={() => void act(r, "revoke")} row={r} target={r.id === targetId} />
      ))}
      {closed.length > 0 && (
        <button className={styles.button} onClick={() => setShowClosed(!showClosed)} type="button">
          {showClosed ? "Hide posted and skipped" : `Show posted and skipped (${closed.length})`}
        </button>
      )}
      {removing && (
        <ConfirmDialog
          confirmLabel="Delete"
          danger
          message={`Take ${removing.postId} (${removing.dueLabel}) off the ${label} queue? It is marked skipped, so seeding from the kit will not bring it back. Nothing on ${label} is touched.`}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await api.skipSocial(platform, removing.id);
            setRemoving(null);
            reload();
          }}
          title="Delete from the queue"
        />
      )}
      {editing && <Editor canUpload={queue.canUpload === true} onClose={() => setEditing(null)} onSaved={reload} platform={platform} row={editing} />}
    </div>
  );
};
