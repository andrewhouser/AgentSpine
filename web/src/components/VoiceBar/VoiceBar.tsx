import type { VoiceSession } from "../../hooks/useVoiceSession.ts";
import type { VoiceStatus } from "../../lib/types.ts";
import type { VoiceSettings } from "../../lib/voiceSettings.ts";

import styles from "./VoiceBar.module.css";

interface VoiceBarProps {
  session: VoiceSession;
  settings: VoiceSettings;
  status: VoiceStatus;
  /**
   * False where the composer has its own Talk and End buttons (a thread): the bar is then only the state line, and
   * says nothing while voice is off. The Ask boxes keep the switch here.
   */
  toggle?: boolean;
}

/**
 * The Voice switch for this thread, and its state at a glance and from across a room.
 *
 * One switch (V4, decided 2026-11-29): on means the microphone is open and replies are read aloud, off means
 * neither. It used to be called Hands-free and only answered aloud what had been said aloud.
 *
 * The one thing this must never do is be ambiguous about whether the microphone is live, so
 * the dot is lit in every state except off, and `off` names the reason when there is one
 * rather than showing a button that does nothing.
 */
export const VoiceBar = ({ session, settings, status, toggle = true }: VoiceBarProps) => {
  const { state } = session;
  const blocked = session.unavailable ?? (status.listenReady ? null : status.listenReason);
  if (!toggle && state === "off" && !session.error) return null;

  const line = ((): string => {
    switch (state) {
      case "idle":
        return `Waiting for “${settings.wakeWord}”`;
      case "listening":
        if (session.userSpeaking) return "Hearing you…";
        // Whisper works on whole utterances, so the words are not known until you stop. Say that something is
        // happening in the gap, or a slow transcription looks like not having been heard.
        if (session.transcribing) return "Working out what you said…";
        return session.remaining === null ? "Listening…" : `Listening… closes in ${session.remaining}s`;
      case "speaking":
        return "Speaking…";
      case "thinking":
        return "Thinking…";
      default:
        return blocked ?? "Voice is off";
    }
  })();

  return (
    <div className={styles.bar}>
      {!toggle && <span className={`${styles.dot} ${styles[state]}`} />}
      {toggle && <button
        aria-pressed={state !== "off"}
        className={`${styles.toggle} ${state !== "off" ? styles.toggleOn : ""}`}
        disabled={blocked !== null && state === "off"}
        onClick={() => (state === "off" ? void session.enable() : session.disable())}
        title={blocked ?? (state === "off" ? "Turn voice on: talk to it and hear the replies" : "Turn voice off: the microphone closes and replies are not read aloud")}
        type="button"
      >
        <span className={`${styles.dot} ${styles[state]}`} />
        Voice
      </button>}

      <span aria-live="polite" className={styles.line}>
        {line}
      </span>

      {state === "speaking" && (
        <button className={styles.stop} onClick={session.stopSpeaking} type="button">
          Stop
        </button>
      )}

      {state === "idle" && session.heard && <span className={styles.heard}>heard “{session.heard}”</span>}

      {/* What you said, until the thread has it as a message: it is never out of sight in between. */}
      {session.sending && <span className={styles.heard}>“{session.sending}”</span>}

      {state !== "off" && !status.speakReady && (
        <span className={styles.warn} title={status.speakReason}>
          replies won’t be spoken — {status.speakReason}
        </span>
      )}

      {session.error && <span className={styles.error}>{session.error}</span>}
    </div>
  );
};
