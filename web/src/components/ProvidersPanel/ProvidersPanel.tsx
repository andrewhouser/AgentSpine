import { useState } from "react";

import type { ProviderRow, ProvidersView } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import styles from "./ProvidersPanel.module.css";

const NONE: ProvidersView = { order: {}, providers: [] };

const ROLE_LABEL: Record<string, string> = { deep: "Hard questions", fast: "Quick steps", standard: "Most work", vision: "Pictures" };

const stateLine = (p: ProviderRow): string => {
  if (p.state === "ready") return "Answering";
  const when = p.at ? new Date(p.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  if (p.state === "cooling") return `At its limit, tried again at ${when}`;
  return `Not working since ${when}: it will not be tried again until you say it is fixed`;
};

/**
 * Settings → Models (PLAN-open-work section 22, M1.11): which model providers this spine has, which stay on your
 * own hardware, whether each is answering, and the order each kind of work tries them in, for ordinary and for
 * private material. Read from GET /api/providers; the one action is saying a broken provider is fixed.
 * The providers themselves are still set in `.env`.
 */
export const ProvidersPanel = () => {
  const [view, reload] = useResource(api.providers, NONE);
  const [busy, setBusy] = useState<null | string>(null);
  const [error, setError] = useState<null | string>(null);
  const byId = new Map(view.providers.map((p) => [p.id, p]));
  const name = (id: string): string => {
    const p = byId.get(id);
    return p ? `${p.model} (${p.class === "local" ? "your machine" : p.host})` : id;
  };

  return (
    <section>
      <h2 className={styles.subhead}>Models</h2>
      <p className={styles.note}>
        Where the assistant&apos;s thinking happens. A model on <strong>your machine</strong> can see anything; a cloud
        model never gets private material (mail, meetings, files, your projects). When one is at its limit the next in
        line answers, and the reply says so. These come from <code>.env</code>.
      </p>
      {error && <p className={styles.error}>{error}</p>}
      <ul className={styles.list}>
        {view.providers.map((p) => (
          <li className={styles.row} key={p.id}>
            <div>
              <p className={styles.title}>
                {p.model} <span className={p.class === "local" ? styles.local : styles.cloud}>{p.class === "local" ? "Your machine" : "Cloud"}</span>
              </p>
              <p className={styles.about}>
                {p.host} · set by <code>{p.declaredBy}</code>
                {p.lease ? (p.lease.slots === 1 ? " · one run at a time" : ` · ${p.lease.slots} runs at a time`) : ""}
              </p>
              <p className={p.state === "ready" ? styles.ok : styles.warn}>{stateLine(p)}</p>
              {p.state !== "ready" && p.why && <p className={styles.about}>{p.why}</p>}
            </div>
            {p.state === "broken" && (
              <button
                className={styles.plain}
                disabled={busy !== null}
                onClick={() => {
                  setBusy(p.id);
                  setError(null);
                  void api
                    .clearProvider(p.id)
                    .then(reload)
                    .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
                    .finally(() => setBusy(null));
                }}
                type="button"
              >
                {busy === p.id ? "Clearing…" : "It is fixed"}
              </button>
            )}
          </li>
        ))}
      </ul>
      <h2 className={styles.subhead}>Order</h2>
      <table className={styles.order}>
        <thead>
          <tr>
            <th scope="col">Work</th>
            <th scope="col">Ordinary</th>
            <th scope="col">Private</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(view.order).map(([role, o]) => (
            <tr key={role}>
              <th scope="row">{ROLE_LABEL[role] ?? role}</th>
              <td>{o.normal.map(name).join(" → ") || "None"}</td>
              <td>{o.private.map(name).join(" → ") || "Nowhere: private work is refused"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};
