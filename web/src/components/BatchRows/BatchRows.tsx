import type { DecisionBatchRow } from "../../lib/decision.ts";

import { batchLine } from "../../lib/decision.ts";
import styles from "./BatchRows.module.css";

interface BatchRowsProps {
  dropped: ReadonlySet<string>;
  onToggle: (key: string) => void;
  rows: DecisionBatchRow[];
}

/**
 * One card for many (A3): every row the call holds, each with a way to take it off or put it back. Every row
 * is always listed, taken off or not, because the answer must name each one (src/confirmations.ts,
 * `narrowBatch`). A label is the sender's text, shown as text; the key is shown when there is none.
 */
export const BatchRows = ({ dropped, onToggle, rows }: BatchRowsProps) => {
  const kept = rows.filter((r) => !dropped.has(r.key)).length;
  return (
    <div className={styles.batch}>
      <ul aria-label="What this changes" className={styles.rows}>
        {rows.map((r) => {
          const off = dropped.has(r.key);
          return (
            <li className={`${styles.row} ${off ? styles.off : ""}`} key={r.key}>
              <span className={styles.label}>{r.label ?? r.key}</span>
              <button
                aria-label={off ? `Put back: ${r.label ?? r.key}` : `Take off: ${r.label ?? r.key}`}
                className={styles.toggle}
                onClick={() => onToggle(r.key)}
                type="button"
              >
                {off ? "Put back" : "Take off"}
              </button>
            </li>
          );
        })}
      </ul>
      <div className={kept === 0 ? styles.warn : styles.line}>{batchLine(kept, rows.length)}</div>
    </div>
  );
};
