import { useState } from "react";

import type { ProviderAcceptance, ProviderRow, ProvidersView } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { ProviderTest } from "../ProviderTest/ProviderTest.tsx";
import styles from "./ProvidersPanel.module.css";

const NONE: ProvidersView = { order: {}, providers: [] };

const ROLE_LABEL: Record<string, string> = { deep: "Hard questions", fast: "Quick steps", standard: "Most work", vision: "Pictures" };

const stateLine = (p: ProviderRow): string => {
  // Not "Answering": this state only means nothing has refused it, and an address nobody listens at read as working.
  if (p.state === "ready") return "In use";
  const when = p.at ? new Date(p.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  if (p.state === "cooling") return `At its limit, tried again at ${when}`;
  return `Not working since ${when}: it will not be tried again until you say it is fixed`;
};

/**
 * Settings → Models (PLAN-open-work section 22, M1.11): which model providers this spine has, which stay on your
 * own hardware, whether each is answering, and the order each kind of work tries them in, for ordinary and for
 * private material. Read from GET /api/providers. Two actions: test one, and say a broken one is fixed.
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
        model gets no private material (mail, meetings, files, your projects) unless you accept it below, one kind at a
        time. When one is at its limit the next in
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
              <ProviderTest provider={p} />
              {p.class === "cloud" && <Acceptance id={p.id} />}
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

const dateOf = (iso: null | string): string => (iso ? new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * Accepting a cloud provider for kinds of private material (D3, M1.10). Off by default, one kind at a time, each
 * recorded with its date by the server (src/acceptance.ts), and only by this click: no tool can turn one on.
 */
const Acceptance = ({ id }: { id: string }) => {
  const load = (): Promise<ProviderAcceptance> => api.providerAcceptance(id);
  const [view, , setView] = useResource(load, { kinds: [], provider: id });
  const [busy, setBusy] = useState<null | string>(null);
  const [error, setError] = useState<null | string>(null);
  const anyOn = view.kinds.some((k) => k.on);

  return (
    <div className={styles.accept}>
      <p className={styles.acceptHead}>Private material it may see</p>
      <p className={styles.about}>
        Off, it never sees mail, meetings, files or anything else private: that work stays on your machine. Turning a kind on
        sends that kind to this company when the work calls for it. Projects marked &quot;never leaves this machine&quot;,
        meetings not yet filed under a project, and the assistant&apos;s own reflection and learning never go, whatever is on
        here.
      </p>
      {error && <p className={styles.error}>{error}</p>}
      <ul className={styles.kinds}>
        {view.kinds.map((k) => (
          <li key={k.kind}>
            <label className={styles.toggle}>
              <input
                checked={k.on}
                disabled={busy !== null}
                onChange={(e) => {
                  setBusy(k.kind);
                  setError(null);
                  void api
                    .setProviderAcceptance(id, k.kind, e.target.checked)
                    .then(setView)
                    .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                    .finally(() => setBusy(null));
                }}
                type="checkbox"
              />
              {k.label}
              {k.on && k.at && <span className={styles.since}>since {dateOf(k.at)}</span>}
            </label>
          </li>
        ))}
      </ul>
      {!anyOn && view.kinds.length > 0 && <p className={styles.ok}>Nothing private is sent here.</p>}
    </div>
  );
};

