import { useCallback, useEffect, useRef, useState } from "react";

import type { Attachment } from "../../lib/types.ts";

import { useAttachments } from "../../hooks/useAttachments.ts";
import { useDictation } from "../../hooks/useDictation.ts";
import { TierPicker } from "../TierPicker/TierPicker.tsx";
import styles from "./Composer.module.css";

interface ComposerProps {
  busy: boolean;
  /** The thread being written to. Uploads are staged against it before the run exists. */
  conversationId: number;
  /**
   * Text to put in the box, from "Edit and resend" on an earlier message. A new object each
   * time, so editing the same message twice still lands. If you have typed something, you are
   * asked before it is replaced.
   */
  draft?: { text: string } | null;
  onSend: (task: string, attachments: Attachment[]) => void;
  /**
   * Stop the running turn. Given while `busy`, it turns the send button into stop (Escape
   * presses it too), the same as the stop button on the Mac and the phone.
   */
  onStop?: () => Promise<void> | void;
  onTierChange?: (tier: null | string) => void;
  placeholder?: string;
  /**
   * Voice for this thread, given where it can be used. Off and with an empty box, the send button's place holds a
   * large Talk button, so voice is the obvious thing to do when there is nothing typed; on, it holds End. This is
   * the Voice switch (V4); `VoiceBar` above the box now only says what voice is doing. `blocked` is why it cannot
   * be turned on, shown on the disabled button rather than hiding it.
   */
  talk?: { blocked: null | string; on: boolean; toggle: () => void };
  /** Pinned tier for this thread, or null for automatic sizing. */
  tier?: null | string;
}

const MAX_HEIGHT = 220;

export const Composer = ({
  busy,
  conversationId,
  draft = null,
  onSend,
  onStop,
  onTierChange,
  placeholder,
  talk,
  tier = null,
}: ComposerProps) => {
  const [value, setValue] = useState("");
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const images = useAttachments(conversationId);
  // A stop was asked for and the turn has not ended yet. Cleared during render once `busy`
  // goes false (the ChatView adopts runs the same way), which settles after one extra render.
  const [stopping, setStopping] = useState(false);
  if (!busy && stopping) setStopping(false);
  const showsStop = busy && !!onStop;
  const stop = useCallback((): void => {
    if (!onStop || stopping) return;
    setStopping(true);
    void Promise.resolve(onStop()).catch(() => setStopping(false));
  }, [onStop, stopping]);
  useEffect(() => {
    if (!showsStop) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !e.defaultPrevented) stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showsStop, stop]);

  // Depends only on `draft`, so it runs when a NEW draft arrives and not on every keystroke
  // (which would ask the replace question each time). What is typed is read from the box itself
  // for the same reason: it is the controlled value, without making the effect depend on it.
  useEffect(() => {
    if (!draft) return;
    if (ref.current?.value.trim() && !window.confirm("Replace what you've typed with this message?")) return;
    setValue(draft.text);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(draft.text.length, draft.text.length);
    });
  }, [draft]);

  /**
   * Grow with the content, up to a point, then scroll. A one-line box for a task that wants
   * a paragraph is the fastest way to make people write worse prompts.
   *
   * The empty case deliberately leaves `height: auto` and lets `rows={1}` size the box,
   * rather than measuring. On mount the surrounding flex column hasn't resolved its height
   * yet, so `scrollHeight` reports the whole available pane and the composer opens at its
   * maximum height — measuring only when there is content to measure avoids that entirely.
   */
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    if (value) el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);

  /**
   * An image with no words is a real message — "what is this?" is very often the photograph
   * itself — so an attachment alone is enough to send. What is NOT allowed is sending while
   * an upload is still in flight: the id does not exist yet, and the image would be silently
   * left behind by a turn that then answered as though nothing had been attached.
   */
  const canSend = (!!value.trim() || images.ready.length > 0) && !images.uploading;
  // Talk takes the send button's place only when there is nothing to send and no turn to stop.
  const showsTalk = !!talk && !talk.on && !showsStop && !value.trim() && images.ready.length === 0 && !images.uploading;

  /**
   * A message sent while a reply is still running waits here and goes out by itself when that
   * turn ends (Andrew's choice, 2026-11-27, over "stop and send"). One slot: a second send
   * while waiting joins the first, so two thoughts typed during a long answer arrive as one
   * message rather than racing as two turns. Held with its thread, so switching threads drops
   * it instead of sending it into the wrong conversation.
   */
  const [queued, setQueued] = useState<{ attachments: Attachment[]; conversationId: number; text: string } | null>(
    null,
  );
  if (queued && queued.conversationId !== conversationId) setQueued(null);
  // A tick after the turn ends, so the finished answer is drawn before the next one starts.
  // The cleanup cancels it if anything changes first (a cancel, a new turn, a re-render).
  useEffect(() => {
    if (busy || !queued) return;
    const timer = setTimeout(() => {
      setQueued(null);
      onSend(queued.text, queued.attachments);
    }, 0);
    return () => clearTimeout(timer);
  }, [busy, queued, onSend]);

  const send = (): void => {
    if (!canSend) return;
    const text = value.trim();
    if (busy) {
      setQueued((q) => ({
        attachments: [...(q?.attachments ?? []), ...images.ready],
        conversationId,
        text: q?.text ? (text ? `${q.text}\n\n${text}` : q.text) : text,
      }));
    } else {
      onSend(text, images.ready);
    }
    setValue("");
    images.clear();
  };

  // Back into the box to change it. Only the words: a staged image cannot be un-uploaded into
  // the picker, so a queued message with images offers Cancel alone.
  const editQueued = (): void => {
    if (!queued) return;
    setValue((v) => (v.trim() ? `${queued.text}\n\n${v}` : queued.text));
    setQueued(null);
    ref.current?.focus();
  };

  /**
   * Drop dictated words in at the caret, never over what is already there.
   *
   * Replacing the box would throw away typing you had done before deciding to speak the rest;
   * appending blindly would put a sentence after the cursor you had deliberately moved. This
   * is also why nothing is auto-sent — the text is about to become an instruction to an agent
   * that can call tools, and Whisper mishears names.
   */
  const insert = useCallback((text: string): void => {
    const el = ref.current;
    setValue((current) => {
      const at = el?.selectionStart ?? current.length;
      const before = current.slice(0, at);
      const after = current.slice(at);
      const spacer = before && !/\s$/.test(before) ? " " : "";
      return `${before}${spacer}${text}${after}`;
    });
    // Focus after React has written the new value, so the caret lands past what was inserted
    // rather than wherever it was in the old string.
    requestAnimationFrame(() => el?.focus());
  }, []);

  const voice = useDictation(insert);
  const micTitle = voice.source === "browser" ? voice.browserReason : voice.status?.serverMicReason || null;
  const micBlocked = voice.source === "browser" ? voice.browserReason !== null : voice.status?.serverMic === false;

  /**
   * Pasting a screenshot is the fastest path there is, and it costs one handler.
   *
   * Only intercepted when the clipboard actually carries a file: copying an image out of a
   * web page puts both the image and its HTML on the clipboard, and swallowing the paste
   * unconditionally would stop people pasting ordinary text that happens to travel alongside
   * a picture.
   */
  const onPaste = (e: React.ClipboardEvent): void => {
    if (!images.available) return;
    const files = [...e.clipboardData.files];
    if (!files.length) return;
    e.preventDefault();
    images.add(files);
  };

  const onDrop = (e: React.DragEvent): void => {
    setDragging(false);
    if (!images.available) return;
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    e.preventDefault();
    images.add(files);
  };

  return (
    <div className={styles.wrap}>
      <div
        className={`${styles.box} ${dragging ? styles.dropping : ""}`}
        onDragLeave={() => setDragging(false)}
        onDragOver={(e) => {
          if (!images.available) return;
          // Without preventDefault the browser navigates to the dropped file and the page is
          // gone. The flag only drives the outline.
          e.preventDefault();
          setDragging(true);
        }}
        onDrop={onDrop}
      >
        {queued && (
          <div className={styles.queued}>
            <span className={styles.queuedLabel}>Sends when this reply ends</span>
            <span className={styles.queuedText}>
              {queued.text || "(image)"}
              {queued.attachments.length > 0 && queued.text
                ? ` + ${queued.attachments.length} image${queued.attachments.length === 1 ? "" : "s"}`
                : ""}
            </span>
            {queued.attachments.length === 0 && (
              <button className={styles.queuedAction} onClick={editQueued} type="button">
                Edit
              </button>
            )}
            <button className={styles.queuedAction} onClick={() => setQueued(null)} type="button">
              Cancel
            </button>
          </div>
        )}
        {images.items.length > 0 && (
          <div className={styles.thumbs}>
            {images.items.map((image) => (
              <div
                className={`${styles.thumb} ${image.status === "error" ? styles.thumbFailed : ""}`}
                key={image.key}
                title={image.error ?? image.name}
              >
                <img alt={image.name} className={styles.thumbImage} src={image.previewUrl} />
                {image.status === "uploading" && <span className={styles.thumbBusy} />}
                {image.status === "error" && <span className={styles.thumbError}>!</span>}
                <button
                  aria-label={`Remove ${image.name}`}
                  className={styles.thumbRemove}
                  onClick={() => images.remove(image.key)}
                  type="button"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={styles.inputRow}>
          {voice.listening && voice.levels.length > 0 && (
            <div aria-label="Recording" className={styles.wave} role="img">
              {voice.levels.map((level, i) => (
                // Index keys are right here: the bars are positions, not items that move.
                <span className={styles.bar} key={i} style={{ height: `${Math.max(8, level * 100)}%` }} />
              ))}
            </div>
          )}
          <textarea
            className={styles.input}
            // Never disabled while a turn runs: you can type the next message as the answer
            // streams in, and Enter queues it (see `queued`).
            hidden={voice.listening && voice.levels.length > 0}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a newline. Standard, and worth matching exactly.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            onPaste={onPaste}
            placeholder={placeholder ?? "Ask anything, or give it a task…"}
            ref={ref}
            rows={1}
            value={value}
          />

          {/* Offered only when something can actually read an image — see useAttachments. */}
          {images.available && (
            <>
              <input
                accept="image/*,.heic,.heif"
                className={styles.picker}
                multiple
                onChange={(e) => {
                  images.add([...(e.target.files ?? [])]);
                  // Cleared so choosing the same file twice in a row still fires a change.
                  e.target.value = "";
                }}
                ref={filePicker}
                type="file"
              />
              <button
                aria-label="Attach an image"
                className={styles.attach}
                disabled={busy || images.remaining === 0}
                onClick={() => filePicker.current?.click()}
                title={
                  images.remaining === 0
                    ? `Up to ${images.status?.maxImages ?? 4} images per message`
                    : "Attach an image — or paste or drop one"
                }
                type="button"
              >
                ⊕
              </button>
            </>
          )}

          {/* Dictation and voice both want the microphone; with voice on, voice has it. */}
          {voice.status && !talk?.on && (
            <button
              aria-label={voice.listening ? "Stop dictating" : "Dictate"}
              aria-pressed={voice.listening}
              className={`${styles.mic} ${voice.listening ? styles.micLive : ""}`}
              disabled={busy || voice.busy || micBlocked}
              onClick={() => (voice.listening ? voice.stop() : voice.start())}
              title={micTitle ?? (voice.listening ? "Stop and transcribe" : "Dictate")}
              type="button"
            >
              {voice.busy ? "…" : "●"}
            </button>
          )}

          {showsStop && (
            <button
              aria-label="Stop this turn"
              className={styles.stop}
              disabled={stopping}
              onClick={stop}
              title="Stop this turn (Esc)"
              type="button"
            >
              ■
            </button>
          )}
          {talk?.on && (
            <button
              aria-label="End voice"
              className={styles.end}
              onClick={talk.toggle}
              title="End voice: the microphone closes and replies are not read aloud"
              type="button"
            >
              End
            </button>
          )}
          {showsTalk && talk && (
            <button
              aria-label="Talk"
              className={styles.talk}
              disabled={talk.blocked !== null}
              onClick={talk.toggle}
              title={talk.blocked ?? "Talk: it listens, answers aloud, and writes everything here too"}
              type="button"
            >
              <svg aria-hidden="true" className={styles.talkIcon} viewBox="0 0 16 16">
                <rect height="4" rx="1" width="2" x="1" y="6" />
                <rect height="10" rx="1" width="2" x="5" y="3" />
                <rect height="14" rx="1" width="2" x="9" y="1" />
                <rect height="6" rx="1" width="2" x="13" y="5" />
              </svg>
              Talk
            </button>
          )}
          {/* While a turn runs, send appears beside stop once there is something to queue. With voice on and nothing
              typed, End stands alone: a dead send button beside it only says the box is empty. */}
          {!showsTalk && (!showsStop || canSend) && !(talk?.on && !canSend) && (
            <button
              aria-label={busy ? "Queue: sends when this reply ends" : "Send"}
              className={styles.send}
              disabled={!canSend}
              onClick={send}
              title={busy ? "Queue: sends when this reply ends" : undefined}
              type="button"
            >
              ↑
            </button>
          )}
        </div>
      </div>

      <div className={styles.hintRow}>
        <span className={styles.hint}>
          {images.uploading
            ? "Adding the image…"
            : voice.listening
              ? "Listening — press the dot again to transcribe into the box."
              : voice.busy
                ? "Transcribing…"
                : voice.error}
        </span>
        {/* Only offered when there is a real choice: one microphone needs no picker. */}
        {voice.status && voice.browserReason === null && voice.status.serverMic && (
          <select
            aria-label="Microphone"
            className={styles.micSource}
            disabled={voice.listening || voice.busy}
            onChange={(e) => voice.setSource(e.target.value as "browser" | "server")}
            value={voice.source}
          >
            <option value="browser">This browser (your machine)</option>
            <option value="server">Server mic (machine running AgentSpine)</option>
          </select>
        )}
        {onTierChange && <TierPicker onChange={onTierChange} value={tier} />}
      </div>
    </div>
  );
};
