import { useState } from "react";

import type { AnswerCoverage } from "../../lib/types.ts";

import { api } from "../../lib/api.ts";
import styles from "./CoverageNote.module.css";

interface CoverageNoteProps {
  coverage: AnswerCoverage;
  /** Send the question again. Absent where that cannot work (a run is going, or the message had images). */
  onAskAgain?: () => void;
  onReviewSources?: (projectId: number) => void;
}

/**
 * Under an answer: the files it rests on that changed or went missing before it was given, and what was searched
 * when nothing answered. The words are the server's (src/projects/coverage.ts), so all three clients say the same.
 *
 * Reindexing does not clear the warning here, on purpose: this answer was still given from the old copy. The new
 * one is a new turn. It asks again only when something was actually read, or the same warning would come back.
 */
export const CoverageNote = ({ coverage, onAskAgain, onReviewSources }: CoverageNoteProps) => {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const { projectId, refresh, searched, warnings } = coverage;

  const reindex = async (): Promise<void> => {
    setBusy(true);
    setNote("");
    let read = 0;
    let problem = "";
    for (const s of refresh) {
      try {
        const { result } = await api.reindexSource(s.projectId, s.sourceId);
        if (result.error) problem = result.error;
        else read++;
      } catch (e) {
        problem = e instanceof Error ? e.message : String(e);
      }
    }
    setBusy(false);
    if (!read) setNote(`Still can't be read: ${problem}`);
    else if (onAskAgain) onAskAgain();
    else setNote("Reindexed. Ask again to use the current files.");
  };

  return (
    <div aria-label="What this answer rests on" className={styles.note} role="note">
      {warnings.length > 0 && (
        <div className={styles.warning}>
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <div className={styles.actions}>
            {refresh.length > 0 && (
              <button className={styles.link} disabled={busy} onClick={() => void reindex()} type="button">
                {busy ? "Reindexing…" : onAskAgain ? "Reindex and ask again" : "Reindex"}
              </button>
            )}
            {projectId !== null && onReviewSources && (
              <button className={styles.link} onClick={() => onReviewSources(projectId)} type="button">
                Review sources
              </button>
            )}
          </div>
          {note && <p role="status">{note}</p>}
        </div>
      )}
      {searched.map((s) => (
        <p className={styles.searched} key={s}>
          {s}
        </p>
      ))}
    </div>
  );
};
