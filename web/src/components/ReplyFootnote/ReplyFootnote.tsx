import type { ReplyFacts } from "../../lib/privacy.ts";

import { replyDetails, replyLine } from "../../lib/privacy.ts";
import styles from "./ReplyFootnote.module.css";

interface ReplyFootnoteProps {
  facts: ReplyFacts;
  onTrace?: () => void;
}

/**
 * The one line under a finished reply: where it ran, folded over the details (section 15, R10). The words are
 * `lib/privacy.ts`, the same on the phone and the Mac. Approvals are never in here: a question must not be folded.
 */
export const ReplyFootnote = ({ facts, onTrace }: ReplyFootnoteProps) => (
  <details className={styles.foot}>
    <summary className={styles.line}>{replyLine(facts)} · Details</summary>
    <dl className={styles.rows}>
      {replyDetails(facts).map((r) => (
        <div className={styles.row} key={r.label}>
          <dt className={styles.label}>{r.label}</dt>
          <dd className={styles.value}>{r.value}</dd>
        </div>
      ))}
    </dl>
    {onTrace && facts.tools > 0 && (
      <button className={styles.link} onClick={onTrace} type="button">
        See each call and its verdict
      </button>
    )}
  </details>
);
