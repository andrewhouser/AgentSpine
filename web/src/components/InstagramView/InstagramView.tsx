import { useCallback, useState } from "react";

import type { InstagramPostFields, InstagramQueue, InstagramQueueRow } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { cardId, useScrollToPost } from "../../hooks/useScrollToPost.ts";
import { api } from "../../lib/api.ts";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog.tsx";
import dialog from "../Dialog/Dialog.module.css";
import { Dialog } from "../Dialog/Dialog.tsx";
import styles from "../ListPage/ListPage.module.css";
import { PageHeader } from "../PageHeader/PageHeader.tsx";
import own from "./InstagramView.module.css";

const EMPTY: InstagramQueue = { enabled: false, live: false, rows: [] };

/** A row that is finished one way or the other. Kept out of the way unless asked for. */
const isClosed = (r: InstagramQueueRow): boolean => r.status === "published" || r.status === "skipped";

/**
 * The card's picture, asked for by fingerprint. A kit image is replaced in place at the same address, and a browser
 * keeps the old copy for hours, so the card showed a picture the queue no longer held. The query changes when the
 * fingerprint does. It is for this page only: what is posted is still `imageUrl` exactly.
 */
const thumbSrc = (r: InstagramQueueRow): string =>
  r.imageUrl && r.imageSha256 ? `${r.imageUrl}${r.imageUrl.includes("?") ? "&" : "?"}v=${r.imageSha256.slice(0, 12)}` : (r.imageUrl ?? "");

/** A Reel's cover, asked for by fingerprint for the same reason. */
const coverSrc = (r: InstagramQueueRow): string | undefined =>
  r.coverUrl ? (r.coverSha256 ? `${r.coverUrl}${r.coverUrl.includes("?") ? "&" : "?"}v=${r.coverSha256.slice(0, 12)}` : r.coverUrl) : undefined;

/** An address that names an MP4 or MOV: what an upload or the kit gives a Story's video. Only for the editor's preview. */
const looksLikeVideo = (url: string): boolean => /\.(mp4|mov)($|[?#])/i.test(url.trim());

const STATUS_WORDS: Record<string, string> = {
  container: "being prepared",
  failed: "failed",
  pending: "waiting",
  published: "posted",
  publishing: "posting",
  skipped: "skipped",
};

interface EditorProps {
  /** The server can host a picture, so offer a file picker beside the address. */
  canUpload: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** The post being changed, or null for a new one. */
  row: InstagramQueueRow | null;
}

/**
 * The form for a new post or a change to a waiting one. Only what changed is sent, and the server decides the rest
 * (account, zone, window). Saving a change to the caption, image, cover, time or live gate ends the post's approval, so the
 * card has to be read and approved again: what is approved is always the exact content.
 */
const Editor = ({ canUpload, onClose, onSaved, row }: EditorProps) => {
  const [surface, setSurface] = useState<"feed" | "story">(row?.surface === "story" ? "story" : "feed");
  const [title, setTitle] = useState(row?.titleSet ? row.title : "");
  const [when, setWhen] = useState(row ? row.publishLocal.replace(" ", "T") : "");
  const [caption, setCaption] = useState(row?.caption ?? "");
  const [imageUrl, setImageUrl] = useState(row?.imageUrl ?? "");
  const [coverUrl, setCoverUrl] = useState(row?.coverUrl ?? "");
  const [requireLive, setRequireLive] = useState(row?.requireLive ?? false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  const story = surface === "story";
  // The server reads what a file is off its bytes. Here it is only a guess from the address, to choose the preview and
  // whether to offer a cover; the server refuses a cover on anything that turns out not to be a Reel.
  const video = looksLikeVideo(imageUrl) || (row?.mediaType === "video" && imageUrl.trim() === row.imageUrl);
  const reel = !story && video;

  // The picture is hosted first and the post is saved second, so a failed save leaves the address in the field.
  const upload = async (file: File | undefined, cover = false): Promise<void> => {
    if (!file) return;
    setUploading(true);
    setProblem("");
    try {
      const { url } = await api.uploadInstagramImage(file, cover ? "cover" : surface);
      if (cover) setCoverUrl(url);
      else setImageUrl(url);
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
      if (row) {
        const fields: InstagramPostFields = {};
        if (title !== (row.titleSet ? row.title : "")) fields.title = title;
        if (when !== row.publishLocal.replace(" ", "T")) fields.publishLocal = when;
        if (!story && caption !== row.caption) fields.caption = caption;
        if (imageUrl.trim() !== (row.imageUrl ?? "")) fields.imageUrl = imageUrl.trim();
        // Only a Reel has a cover. When the post stops being one, the server drops the cover with the video.
        if (reel && coverUrl.trim() !== (row.coverUrl ?? "")) fields.coverUrl = coverUrl.trim();
        if (requireLive !== row.requireLive) fields.requireLive = requireLive;
        if (Object.keys(fields).length) await api.editInstagram(row.id, fields);
      } else {
        await api.createInstagram({ caption: story ? "" : caption, ...(reel && coverUrl.trim() ? { coverUrl: coverUrl.trim() } : {}), imageUrl: imageUrl.trim(), publishLocal: when, requireLive, surface, title });
      }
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
          <button className={dialog.primary} disabled={busy || uploading || !when || !imageUrl.trim()} onClick={() => void save()} type="button">
            {row ? "Save changes" : "Add to the queue"}
          </button>
        </>
      }
      onClose={onClose}
      title={row ? "Change this post" : "New post"}
    >
      {!row && (
        <label className={own.field}>
          <span className={own.label}>Where it goes</span>
          <select className={`${styles.input} ${styles.fullWidth}`} onChange={(e) => setSurface(e.target.value === "story" ? "story" : "feed")} value={surface}>
            <option value="feed">Feed post</option>
            <option value="story">Story</option>
          </select>
        </label>
      )}
      <label className={own.field}>
        <span className={own.label}>Title (for this page only, never posted)</span>
        <input className={`${styles.input} ${styles.fullWidth}`} maxLength={80} onChange={(e) => setTitle(e.target.value)} value={title} />
      </label>
      <label className={own.field}>
        <span className={own.label}>Date and time{row ? ` (${row.tz})` : " (the queue's time zone)"}</span>
        <input className={`${styles.input} ${styles.fullWidth}`} onChange={(e) => setWhen(e.target.value)} type="datetime-local" value={when} />
      </label>
      {story ? (
        <p className={own.hint}>A Story is the image alone. Instagram's API takes no caption, link or sticker for one.</p>
      ) : (
        <label className={own.field}>
          <span className={own.label}>Caption, exactly as it will be posted ({caption.length} of 2200)</span>
          <textarea className={`${styles.input} ${styles.fullWidth} ${own.textarea}`} onChange={(e) => setCaption(e.target.value)} value={caption} />
        </label>
      )}
      <label className={own.field}>
        <span className={own.label}>{"Image or video address (a public https link to a JPEG, or an MP4 or MOV)"}</span>
        <input
          className={`${styles.input} ${styles.fullWidth}`}
          onChange={(e) => setImageUrl(e.target.value)}
          placeholder="https://cdn.example.com/posts/my-post.jpg"
          type="url"
          value={imageUrl}
        />
        <span className={own.hint}>
          Instagram fetches the picture from this address itself, so it has to be hosted somewhere public first. Feed pictures must be between 4:5 and
          1.91:1.{" "}
          {story
            ? "A Story's video must be an MP4 or MOV of 3 to 60 seconds, at most 100 MB."
            : "A video on the feed goes out as a Reel: 3 seconds to 15 minutes, at most 300 MB, saved with “fast start” so its header is at the front."}
        </span>
        {/^https:\/\//.test(imageUrl.trim()) &&
          (video ? (
            <video className={own.preview} controls muted playsInline preload="metadata" src={imageUrl.trim()} />
          ) : (
            <img alt="" className={own.preview} src={imageUrl.trim()} />
          ))}
      </label>
      {canUpload && (
        <label className={own.field}>
          <span className={own.label}>Or choose a JPEG or a video from this computer</span>
          <input accept="image/jpeg,video/mp4,video/quicktime" className={styles.fullWidth} disabled={busy || uploading} onChange={(e) => void upload(e.target.files?.[0])} type="file" />
          <span className={own.hint}>
            {uploading ? "Uploading…" : "It is uploaded to your image host and its address is filled in above. The file is public as soon as it uploads."}
          </span>
        </label>
      )}
      {reel && (
        <label className={own.field}>
          <span className={own.label}>{"Cover (optional: a public https link to a JPEG)"}</span>
          <input
            className={`${styles.input} ${styles.fullWidth}`}
            onChange={(e) => setCoverUrl(e.target.value)}
            placeholder="https://cdn.example.com/posts/my-reel-cover.jpg"
            type="url"
            value={coverUrl}
          />
          <span className={own.hint}>
            {"Without a cover, Instagram shows the video’s first frame. A 9:16 picture fits best; any other shape is cut to its middle. Leave this empty for the first frame."}
          </span>
          {/^https:\/\//.test(coverUrl.trim()) && <img alt="" className={own.preview} src={coverUrl.trim()} />}
        </label>
      )}
      {reel && canUpload && (
        <label className={own.field}>
          <span className={own.label}>{"Or choose a JPEG for the cover from this computer"}</span>
          <input accept="image/jpeg" className={styles.fullWidth} disabled={busy || uploading} onChange={(e) => void upload(e.target.files?.[0], true)} type="file" />
        </label>
      )}
      <label className={own.checkRow}>
        <input checked={requireLive} onChange={(e) => setRequireLive(e.target.checked)} type="checkbox" />
        Hold it until the stream is live
      </label>
      {row?.approved && <p className={own.hint}>This post is approved. Changing anything but the title takes the approval away until you approve it again.</p>}
      {problem && <p className={styles.error}>{problem}</p>}
    </Dialog>
  );
};

interface PostCardProps {
  busy: boolean;
  onApprove: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onRevoke: () => void;
  row: InstagramQueueRow;
  /** The calendar sent someone here. */
  target: boolean;
}

/**
 * One post as a person would recognise it: the picture, where and when it goes, and the caption word for word. The
 * caption is never shortened, because Approve means "exactly this". The fingerprints and ids a person rarely needs
 * are under Details.
 */
const PostCard = ({ busy, onApprove, onEdit, onRemove, onRevoke, row: r, target }: PostCardProps) => {
  const story = r.surface === "story";
  const video = r.mediaType === "video";
  const waiting = r.status === "pending";
  // A finished post's picture may have been cleaned up from the host (src/instagram/media.ts). Say so in words, as
  // the iPhone and Mac do, in place of a broken picture. Pictures only: a video also reports an error when the browser
  // cannot play its format, and its card must keep the link and the cover.
  // Remembered by address, so a post given a new file is tried again.
  const [failed, setFailed] = useState("");
  const missing = failed !== "" && failed === thumbSrc(r);
  return (
    <article className={`${own.post} ${isClosed(r) ? own.closed : ""} ${target ? own.target : ""}`} id={cardId(r.id)}>
      {missing ? (
        <div className={`${own.thumb} ${own.noImage} ${story || video ? own.story : ""}`}>The picture did not load</div>
      ) : r.imageUrl ? (
        <a className={`${own.thumb} ${story || video ? own.story : ""}`} href={r.imageUrl} rel="noreferrer" target="_blank" title={r.mediaType === "video" ? "Open the video" : "Open the full picture"}>
          {r.mediaType === "video" ? (
            <video aria-label={`The video for ${r.title}`} muted playsInline poster={coverSrc(r)} preload="metadata" src={thumbSrc(r)} />
          ) : (
            <img alt={`The picture for ${r.title}`} loading="lazy" onError={() => setFailed(thumbSrc(r))} src={thumbSrc(r)} />
          )}
        </a>
      ) : (
        <div className={`${own.thumb} ${own.noImage} ${story ? own.story : ""}`}>No picture yet</div>
      )}
      <div className={own.main}>
        <div className={own.chips}>
          <span className={own.chip}>{story ? "Story" : video ? "Reel" : "Feed post"}</span>
          {story && video && <span className={own.chip}>Video</span>}
          {r.coverUrl && <span className={own.chip}>Cover chosen</span>}
          <span className={own.chip}>{STATUS_WORDS[r.status] ?? r.status}</span>
          {waiting && (
            <span className={`${own.chip} ${r.approved ? own.ok : own.warn}`}>
              {r.approved ? "approved" : r.approvedChanged ? "approval no longer matches: the post changed" : "not approved"}
            </span>
          )}
          {r.requireLive && <span className={own.chip}>waits for the stream</span>}
        </div>
        <h3 className={own.title}>{r.title}</h3>
        <p className={own.when}>{r.dueLabel}</p>
        {story ? <p className={own.quiet}>No caption: a Story is the picture alone.</p> : <p className={own.caption}>{r.caption || "(no caption)"}</p>}
        {r.condition && <p className={own.quiet}>Only if: {r.condition}</p>}
        {r.blockers.length > 0 && <p className={own.problem}>Cannot be approved: {r.blockers.join("; ")}</p>}
        {r.held && <p className={own.problem}>Held: {r.held}</p>}
        <div className={own.actions}>
          {waiting && !r.approved && (
            <button
              className={`${styles.button} ${styles.primary}`}
              disabled={busy || r.blockers.length > 0}
              onClick={onApprove}
              title={r.blockers.length ? r.blockers.join("; ") : "Approve exactly this picture, caption and time"}
              type="button"
            >
              Approve this post
            </button>
          )}
          {waiting && r.approved && (
            <button className={styles.button} disabled={busy} onClick={onRevoke} type="button">
              Take the approval back
            </button>
          )}
          {waiting && (
            <button className={styles.button} disabled={busy} onClick={onEdit} type="button">
              Edit
            </button>
          )}
          {(waiting || r.status === "skipped" || r.status === "failed") && (
            <button className={styles.button} disabled={busy} onClick={onRemove} type="button">
              Delete
            </button>
          )}
          {r.permalink && (
            <a className={styles.button} href={r.permalink} rel="noreferrer" target="_blank">
              View on Instagram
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
          <dd>{r.untilLabel}</dd>
          {r.approved && (
            <>
              <dt>Approved</dt>
              <dd>
                {r.approvedAt} by {r.approvedBy}
              </dd>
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
          <dt>Picture address</dt>
          <dd>{r.imageUrl ?? "(none yet)"}</dd>
          <dt>Kit file</dt>
          <dd>{r.imageFile ?? "(set by address, not from the kit)"}</dd>
          <dt>Picture fingerprint</dt>
          <dd>{r.imageSha256 ?? "(none)"}</dd>
          {(r.coverUrl || r.coverFile) && (
            <>
              <dt>Cover address</dt>
              <dd>
                {r.coverUrl ? (
                  <a href={r.coverUrl} rel="noreferrer" target="_blank">
                    {r.coverUrl}
                  </a>
                ) : (
                  "(none yet)"
                )}
              </dd>
              <dt>Cover kit file</dt>
              <dd>{r.coverFile ?? "(set by address, not from the kit)"}</dd>
              <dt>Cover fingerprint</dt>
              <dd>{r.coverSha256 ?? "(none)"}</dd>
            </>
          )}
          <dt>Source</dt>
          <dd>{r.edited ? "changed or written here, so an import leaves it alone" : "the marketing kit"}</dd>
        </dl>
      </details>
    </article>
  );
};

/**
 * The Instagram posting queue (docs/INSTAGRAM.md; section 1, item 6). Each card shows the picture and the caption
 * exactly as they will go out, and Approve sends the content hash that was on screen, so a post that changed after
 * the page loaded is refused rather than approved unread. A waiting post can be changed here and a new one written
 * (decision of 2026-12-11); either leaves it unapproved. Publishing is still the runner's alone, at the row's slot,
 * and only when policy says `publish: true`.
 */
export const InstagramView = ({ embedded = false, targetId }: { embedded?: boolean; targetId?: string }) => {
  const load = useCallback(() => api.instagramQueue().catch(() => EMPTY), []);
  const [queue, reload] = useResource<InstagramQueue>(load, EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [editing, setEditing] = useState<"new" | InstagramQueueRow | null>(null);
  const [removing, setRemoving] = useState<InstagramQueueRow | null>(null);

  const act = async (row: InstagramQueueRow, action: "approve" | "revoke"): Promise<void> => {
    setBusy(row.id);
    setError("");
    try {
      await (action === "approve" ? api.approveInstagram(row.id, row.hash) : api.revokeInstagram(row.id));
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
      <PageHeader compact={embedded} subtitle="Posts waiting for their slot. What you approve is exactly the picture, caption and time on the card." title="Instagram" />
      <div className={own.toolbar}>
        <p className={`${own.status} ${queue.live ? own.live : ""}`}>
          {!queue.enabled
            ? "Instagram is off in policy.json, so nothing is published. You can still read and approve the queue."
            : queue.live
              ? "Live: approved posts are published at their slot."
              : "Dry run: nothing is published until policy.json sets instagram.publish to true."}
        </p>
        <button className={`${styles.button} ${styles.primary}`} onClick={() => setEditing("new")} type="button">
          New post
        </button>
      </div>
      {queue.cleanup && <p className={`${own.status} ${own.cleanup}`}>{queue.cleanup}</p>}
      {error && <p className={styles.error}>{error}</p>}
      {shown.length === 0 && <p className={styles.empty}>Nothing is waiting. Add a post here, or seed the queue with npm run instagram -- seed.</p>}
      {shown.map((r) => (
        <PostCard
          busy={busy !== ""}
          key={r.id}
          onApprove={() => void act(r, "approve")}
          onEdit={() => setEditing(r)}
          onRemove={() => setRemoving(r)}
          onRevoke={() => void act(r, "revoke")}
          row={r}
          target={r.id === targetId}
        />
      ))}
      {closed.length > 0 && (
        <button className={styles.button} onClick={() => setShowClosed(!showClosed)} type="button">
          {showClosed ? "Hide posted and skipped" : `Show posted and skipped (${closed.length})`}
        </button>
      )}
      {editing && <Editor canUpload={queue.canUpload === true} onClose={() => setEditing(null)} onSaved={reload} row={editing === "new" ? null : editing} />}
      {removing && (
        <ConfirmDialog
          confirmLabel="Delete"
          danger
          message={`Delete "${removing.title}" (${removing.dueLabel}) from the queue? This deletes the queue entry only. Nothing on Instagram is touched.`}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await api.removeInstagram(removing.id);
            setRemoving(null);
            reload();
          }}
          title="Delete from the queue"
        />
      )}
    </div>
  );
};
