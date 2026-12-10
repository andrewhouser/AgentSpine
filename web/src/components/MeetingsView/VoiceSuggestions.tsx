import { useState } from "react";

import type { KnownVoice, MeetingSpeaker } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { Dialog } from "../Dialog/Dialog.tsx";
import styles from "./MeetingsView.module.css";

/**
 * "Speaker 2 sounds like Priya": a voice you named in an earlier meeting matches this unnamed speaker
 * (docs/PLAN-open-work.md section 20). Nothing is applied until you say yes; yes names the speaker, which also
 * teaches the voice one more sample. Shown only while voiceprints are on, because only then do suggestions exist.
 */
export const VoiceSuggestions = ({ meetingId, onChange, speakers }: { meetingId: number; onChange: () => void; speakers: MeetingSpeaker[] }) => {
  const [busy, setBusy] = useState(false);
  const open = speakers.filter((s) => s.suggestion);
  if (!open.length) return null;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onChange();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.voiceHints}>
      {open.map((s) => (
        <p className={styles.voiceHint} key={s.index}>
          <span>
            <strong>{s.name}</strong> sounds like <strong>{s.suggestion?.name}</strong>
            <span className={styles.voiceScore}> ({Math.round((s.suggestion?.score ?? 0) * 100)}% match)</span>
          </span>
          <button
            className={styles.linkButton}
            disabled={busy}
            onClick={() => void act(() => api.setSpeakerName(meetingId, s.index, s.suggestion?.name ?? ""))}
            type="button"
          >
            Yes, that's them
          </button>
          <button
            className={styles.linkButton}
            disabled={busy}
            onClick={() => void act(() => api.dismissVoiceSuggestion(meetingId, s.index, s.suggestion?.name ?? ""))}
            type="button"
          >
            Not them
          </button>
        </p>
      ))}
    </div>
  );
};

/** The voices learned so far, each forgettable. A voice is the person's samples, so forgetting deletes every one. */
export const KnownVoicesDialog = ({ onClose }: { onClose: () => void }) => {
  const [error, setError] = useState<null | string>(null);
  const [state, reload] = useResource<{ enabled: boolean; voices: KnownVoice[] } | null>(
    () => api.voices().catch((e: unknown) => (setError(e instanceof Error ? e.message : String(e)), null)),
    null,
  );
  const [confirming, setConfirming] = useState<null | string>(null);
  const forget = async (name: string) => {
    try {
      await api.deleteVoice(name);
      setConfirming(null);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Dialog onClose={onClose} title="Known voices">
      <p className={styles.hint}>
        Learned when you name a speaker, and used only to suggest that name in later meetings. Kept on this machine.
      </p>
      {error && <p className={styles.hint}>{error}</p>}
      {state && !state.enabled && (
        <p className={styles.hint}>
          Voiceprints are off. Set <code>VOICEPRINTS_ENABLED=true</code> in <code>.env</code> and restart to learn voices.
        </p>
      )}
      {state && state.voices.length === 0 && <p className={styles.hint}>No voices yet. Name a speaker in a meeting to add one.</p>}
      {state && state.voices.length > 0 && (
        <ul className={styles.voiceList}>
          {state.voices.map((v) => (
            <li key={v.name}>
              <span>
                <strong>{v.name}</strong>{" "}
                <span className={styles.voiceScore}>
                  {v.meetings} meeting{v.meetings === 1 ? "" : "s"}, {Math.round(v.seconds / 60) || "<1"} min of speech
                </span>
              </span>
              {confirming === v.name ? (
                <span>
                  <button className={styles.linkButton} onClick={() => void forget(v.name)} type="button">
                    Forget {v.name}'s voice
                  </button>{" "}
                  <button className={styles.linkButton} onClick={() => setConfirming(null)} type="button">
                    Keep
                  </button>
                </span>
              ) : (
                <button className={styles.linkButton} onClick={() => setConfirming(v.name)} type="button">
                  Forget
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
};
