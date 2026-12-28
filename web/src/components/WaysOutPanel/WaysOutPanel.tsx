import type { WayRow, WaysOut } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import styles from "./WaysOutPanel.module.css";

type Answer = { failed: string } | WaysOut;

/** A failed load is said out loud: an empty page here would read as "nothing can leave". */
const load = (): Promise<Answer | null> => api.waysOut().catch((e: unknown) => ({ failed: e instanceof Error ? e.message : String(e) }));

const dateOf = (iso: null | string): string =>
  iso ? `, since ${new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}` : "";

const Way = ({ row }: { row: WayRow }) => (
  <li className={row.on ? styles.row : `${styles.row} ${styles.shut}`}>
    <p className={styles.title}>
      {row.name}
      <span className={row.on && row.place === "outside" ? styles.open : styles.tag}>
        {row.on ? (row.place === "outside" ? "Can leave" : "Stays on your hardware") : "Off"}
      </span>
    </p>
    <dl className={styles.facts}>
      <dt>Goes to</dt>
      <dd>{row.to}</dd>
      <dt>What is sent</dt>
      <dd>{row.sends}</dd>
      <dt>What limits it</dt>
      <dd>{row.stops}</dd>
      {row.why && (
        <>
          <dt>Why</dt>
          <dd>{row.why}</dd>
        </>
      )}
      {row.accepted && (
        <>
          <dt>Private kinds you accepted</dt>
          <dd>{row.accepted.length ? row.accepted.map((k) => `${k.label}${dateOf(k.at)}`).join("; ") : "None"}</dd>
        </>
      )}
      {row.credential && (
        <>
          <dt>Key or sign-in</dt>
          <dd>{row.credential === "set" ? "Set" : "Not set"}</dd>
        </>
      )}
      <dt>Change it in</dt>
      <dd>{row.change}</dd>
    </dl>
  </li>
);

/**
 * Settings, What can leave: every way something can leave this machine, on one page (idea 3 of
 * docs/CLAUDE_OpenJarvis_eval.md). Read only, from GET /api/ways-out, which asks the code that enforces each switch;
 * every row says where its own switch is. The iPhone and the Mac draw the same rows (`WaysOutView`).
 */
export const WaysOutPanel = () => {
  const [answer, reload] = useResource(load, null);
  const view = answer && !("failed" in answer) ? answer : null;
  return (
    <section>
      <h2 className={styles.subhead}>What can leave</h2>
      {answer && "failed" in answer && (
        <p className={styles.error}>
          This list could not be loaded, so it says nothing about what can leave: {answer.failed}{" "}
          <button className={styles.link} onClick={reload} type="button">
            Try again
          </button>
        </p>
      )}
      {view && (
        <>
          <p className={styles.note}>
            <strong>{view.open === 1 ? "1 way out is open" : `${view.open} ways out are open`}</strong> with your settings as they
            are now.{" "}
            <button className={styles.link} onClick={reload} type="button">
              Check again
            </button>
          </p>
          <ul className={styles.limits}>
            {view.limits.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {view.groups.map((g) => (
            <div key={g.label}>
              <h3 className={styles.subhead}>{g.label}</h3>
              <ul className={styles.list}>
                {g.rows.map((r) => (
                  <Way key={r.id} row={r} />
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
};
