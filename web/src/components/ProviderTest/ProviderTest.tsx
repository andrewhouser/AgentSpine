import { useEffect, useState } from "react";

import type { ProviderRow, ProviderTestResult } from "../../lib/types.ts";

import { api } from "../../lib/api.ts";
import { stepMark, stepWord, testLabel, testNote } from "../../lib/provider-test.ts";
import styles from "./ProviderTest.module.css";

/** How often a running test is read again. Each read is a lookup on the server; no model is asked. */
const POLL_MS = 1000;

const live = (t: null | ProviderTestResult): boolean => t?.state === "running" || t?.state === "waiting";

interface ProviderTestProps {
  provider: ProviderRow;
}

/**
 * "Test local answer": is the host there, does the model take chat, did an answer come back, each shown apart, with
 * what to change under the one that failed. The server runs the test and writes the words (src/provider-test.ts);
 * this starts it, reads it until it ends, and picks up one already going when the screen is opened again.
 */
export const ProviderTest = ({ provider }: ProviderTestProps) => {
  const [mine, setMine] = useState<null | ProviderTestResult>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<null | string>(null);
  const test = mine ?? provider.test ?? null;
  const going = live(test);
  const { id } = provider;

  useEffect(() => {
    if (!going) return;
    let done = false;
    const timer = setInterval(() => {
      void api
        .providerTest(id)
        .then((r) => {
          if (done) return;
          setError(null);
          // Null after a restart of the server: the test went with it, so say so rather than wait for ever.
          if (r.test) setMine(r.test);
          else {
            setMine({ at: "", provider: id, state: "cancelled", steps: [] });
            setError("The server restarted, so the test was lost. Run it again.");
          }
        })
        .catch((e: unknown) => {
          if (!done) setError(e instanceof Error ? e.message : String(e));
        });
    }, POLL_MS);
    return () => {
      done = true;
      clearInterval(timer);
    };
  }, [going, id]);

  const act = (call: () => Promise<{ test: null | ProviderTestResult }>): void => {
    setBusy(true);
    setError(null);
    void call()
      .then((r) => setMine(r.test))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div className={styles.test}>
      <div className={styles.head}>
        <button className={styles.button} disabled={busy || going} onClick={() => act(() => api.startProviderTest(id))} type="button">
          {going ? "Testing…" : test?.state === "failed" ? "Try again" : testLabel(provider.class)}
        </button>
        {test?.state === "waiting" && (
          <button className={styles.button} disabled={busy} onClick={() => act(() => api.cancelProviderTest(id))} type="button">
            Cancel
          </button>
        )}
        <span className={styles.note}>{testNote(provider.class)}</span>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {test && test.steps.length > 0 && (
        <div aria-live="polite">
          <ol className={styles.steps}>
            {test.steps.map((s) => (
              <li className={styles.step} key={s.key}>
                <span aria-hidden="true" className={`${styles.mark} ${s.state === "ok" ? styles.ok : s.state === "failed" ? styles.bad : ""}`}>
                  {stepMark(s.state)}
                </span>
                <div>
                  <p className={styles.label}>
                    <span className={styles.spoken}>{stepWord(s.state)}: </span>
                    {s.label}
                  </p>
                  {s.says && <p className={styles.says}>{s.says}</p>}
                  {s.key === "answer" && test.reply && <p className={styles.says}>It said: “{test.reply}”</p>}
                  {s.remedy && <p className={styles.remedy}>{s.remedy}</p>}
                </div>
              </li>
            ))}
          </ol>
          {test.state === "cancelled" && <p className={styles.says}>Called off before anything was asked.</p>}
          {test.note && <p className={styles.remedy}>{test.note}</p>}
        </div>
      )}
    </div>
  );
};
