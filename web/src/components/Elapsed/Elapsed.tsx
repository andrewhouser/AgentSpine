import { useEffect, useState } from "react";

import { elapsedWords } from "../../lib/privacy.ts";
import styles from "./Elapsed.module.css";

/**
 * The running clock on a live turn (idea 6 of docs/CLAUDE_OpenJarvis_eval.md). The local model can take a minute
 * before its first word, and a clock that moves is the difference between slow and stuck. Counted from the start
 * time rather than ticked up, so a tab the browser put to sleep is right again as soon as it wakes.
 */
export const Elapsed = ({ since }: { since: string }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const start = Date.parse(since);
  if (Number.isNaN(start)) return null;
  // role="timer" is silent by default: a screen reader can find it, and is not read a number every second.
  return (
    <span aria-label="Time so far" className={styles.elapsed} role="timer">
      {elapsedWords((now - start) / 1000)}
    </span>
  );
};
