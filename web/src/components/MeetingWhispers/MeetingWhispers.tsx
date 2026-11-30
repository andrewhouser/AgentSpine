import { useCallback, useState } from "react";

import type { Whisper, WhisperList, WhisperMark } from "../../lib/whispers.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { because, emptyLine, minuteLabel, nextMark, pruned, showCloseout, statusLine, withMark, words } from "../../lib/whispers.ts";
import styles from "./MeetingWhispers.module.css";

/**
 * The whisper during a meeting: one line at the top of the sidecar (PLAN-open-work section 18, W6).
 *
 * One line and not a list, above everything else, because it is the only thing in the sidecar that was not asked
 * for and is about this minute. It stays until the next one or until it is dismissed: a line that timed out would
 * vanish in exactly the moment you looked away to talk. It is never spoken and makes no sound, because you are in
 * a call. The reason beside it is code's ("circling 9 min"), so a line that is wrong is at least wrong for a
 * reason you can see.
 */
export const WhisperLine = ({ onDismiss, whisper }: { onDismiss: () => void; whisper: null | Whisper }) => {
  if (!whisper || pruned(whisper)) return null;
  return (
    <div aria-live="polite" className={styles.live} role="status">
      <p className={styles.liveText}>{whisper.text}</p>
      <div className={styles.liveFoot}>
        <span className={styles.reason}>{because(whisper)}</span>
        <button aria-label="Dismiss this suggestion" className={styles.dismiss} onClick={onDismiss} type="button">
          Dismiss
        </button>
      </div>
    </div>
  );
};

const NOTHING: null | WhisperList = null;

/**
 * The whispers of a finished meeting, each to be marked useful or not (section 18, W5).
 *
 * While the dial is on Watch this is the only place a line is ever seen, and the marks made here are the count
 * that decides whether lines may be shown during meetings at all. So the header says which state it is in and how
 * far the count has got, and a line whose words were pruned with the transcript is still listed with its mark.
 * Renders nothing when the feature is off and this meeting has no lines.
 */
export const WhisperCloseout = ({ meetingId }: { meetingId: number }) => {
  const load = useCallback(() => api.meetingWhispers(meetingId).catch(() => NOTHING), [meetingId]);
  const [data, reload, setData] = useResource(load, NOTHING);
  const [problem, setProblem] = useState<null | string>(null);

  if (!data || !showCloseout(data.status, data.whispers)) return null;

  const press = (w: Whisper, pressed: WhisperMark): void => {
    const mark = nextMark(w.mark, pressed);
    setProblem(null);
    // Shown at once and put right from the server if it did not stick: a mark is one click among a dozen.
    setData({ ...data, whispers: withMark(data.whispers, w.id, mark) });
    void api
      .markWhisper(meetingId, w.id, mark)
      .then(reload)
      .catch((err: Error) => {
        setProblem(err.message);
        reload();
      });
  };

  return (
    <section className={styles.panel}>
      <h4 className={styles.heading}>Whispers</h4>
      <p className={styles.note}>{statusLine(data.status)}</p>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      {data.whispers.length === 0 ? (
        <p className={styles.note}>{emptyLine()}</p>
      ) : (
        <ul className={styles.list}>
          {data.whispers.map((w) => (
            <li className={styles.row} key={w.id}>
              <div className={styles.body}>
                <p className={pruned(w) ? styles.gone : styles.text}>{words(w)}</p>
                <p className={styles.reason}>
                  <span className={styles.when}>{minuteLabel(w.at_ms)}</span>
                  {because(w)}
                  {w.live && <span className={styles.shown}>shown live</span>}
                </p>
              </div>
              <div aria-label="Was this useful?" className={styles.marks} role="group">
                <button
                  aria-pressed={w.mark === "useful"}
                  className={`${styles.mark} ${w.mark === "useful" ? styles.markOn : ""}`}
                  onClick={() => press(w, "useful")}
                  title={w.mark === "useful" ? "Take this mark back" : "This was useful"}
                  type="button"
                >
                  Useful
                </button>
                <button
                  aria-pressed={w.mark === "not"}
                  className={`${styles.mark} ${w.mark === "not" ? styles.markOn : ""}`}
                  onClick={() => press(w, "not")}
                  title={w.mark === "not" ? "Take this mark back" : "This was not useful"}
                  type="button"
                >
                  Not
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
