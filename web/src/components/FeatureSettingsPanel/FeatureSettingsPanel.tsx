import { useId, useState } from "react";

import type { Draft, FeatureForm, FieldValue, SecretField, SecretsView, SettingField } from "../../lib/featureSettings.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { changes, pendingField, secretLine, showValue, sourceLine, toDraft } from "../../lib/featureSettings.ts";
import styles from "./FeatureSettingsPanel.module.css";

const NONE: FeatureForm[] = [];

/**
 * Settings → Features (PLAN-open-work section 22, M3.9): what each feature knows about you, from its file in
 * `settings/`, and its secrets as set or not. The server checks every value again and is the one writer
 * (src/settings.ts, src/secrets.ts); this only draws the form. A save applies when the dashboard restarts,
 * so a value in force and a saved one can differ, and the form says so rather than looking as if it took.
 */
export const FeatureSettingsPanel = () => {
  const [forms, reload, setForms] = useResource(api.featureSettings, NONE);
  const replace = (next: FeatureForm): void => setForms((cur) => cur.map((f) => (f.id === next.id ? next : f)));

  return (
    <section>
      <h2 className={styles.subhead}>Features</h2>
      <p className={styles.note}>
        What each feature needs to know about you. These used to be lines in <code>.env</code>; a value saved here wins
        over that line, and Reset hands it back. Each file is read once, so a change applies when the dashboard restarts.
        No tool can change these.
      </p>
      {forms.map((form) => (
        // A new key after each save, so the inputs start again from what the file now holds.
        <FeatureCard form={form} key={`${form.id}:${JSON.stringify(form.fields.map((f) => f.saved))}`} onSaved={replace} onSecrets={reload} />
      ))}
    </section>
  );
};

const FeatureCard = ({ form, onSaved, onSecrets }: { form: FeatureForm; onSaved: (f: FeatureForm) => void; onSecrets: () => void }) => {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState<null | string>(null);
  const [busy, setBusy] = useState(false);
  const { errors, values } = changes(form, drafts);
  const dirty = Object.keys(values).length > 0;

  const send = (vals: Record<string, FieldValue | null>): void => {
    setBusy(true);
    setError(null);
    void api
      .saveFeatureSettings(form.id, vals)
      .then(onSaved)
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className={styles.card}>
      <h3 className={styles.title}>{form.label}</h3>
      <p className={styles.about}>{form.about}</p>
      {form.error && (
        <p className={styles.error} role="alert">
          {form.error} Saving is off until the file is fixed by hand.
        </p>
      )}
      {form.restartPending && <p className={styles.pending}>Saved. Applies when the dashboard restarts.</p>}
      {form.fields.map((f) => (
        <FieldRow
          draft={drafts[f.key] ?? toDraft(f)}
          error={errors[f.key]}
          field={f}
          key={f.key}
          onChange={(d) => setDrafts((cur) => ({ ...cur, [f.key]: d }))}
          onReset={busy || form.error ? undefined : () => send({ [f.key]: null })}
        />
      ))}
      {form.unknownKeys.length > 0 && <p className={styles.hint}>Kept from a newer version: {form.unknownKeys.join(", ")}</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <button
          className={styles.primary}
          disabled={!dirty || busy || !!form.error || Object.keys(errors).length > 0}
          onClick={() => send(values)}
          type="button"
        >
          {busy ? "Saving…" : `Save ${form.label}`}
        </button>
        {dirty && (
          <button className={styles.plain} disabled={busy} onClick={() => setDrafts({})} type="button">
            Undo changes
          </button>
        )}
      </div>
      {form.secrets && <SecretsBlock featureId={form.id} onSaved={onSecrets} secrets={form.secrets} />}
    </div>
  );
};

const FieldRow = ({
  draft,
  error,
  field: f,
  onChange,
  onReset,
}: {
  draft: Draft;
  error?: string;
  field: SettingField;
  onChange: (d: Draft) => void;
  onReset?: () => void;
}) => {
  const id = useId();
  return (
    <div className={styles.field}>
      <label className={styles.key} htmlFor={id} id={`${id}-label`}>
        {f.key}
      </label>
      <div className={styles.control}>
        <Control draft={draft} field={f} id={id} onChange={onChange} />
        <div className={styles.hint}>{f.describe}</div>
        <div className={styles.source}>
          {sourceLine(f)}
          {f.source === "file" && onReset && (
            <button className={styles.link} onClick={onReset} title={f.env ? `Use ${f.env} from .env, or the default` : "Use the default"} type="button">
              Reset
            </button>
          )}
        </div>
        {pendingField(f) && <div className={styles.pendingLine}>In force until restart: {showValue(f.running)}</div>}
        {error && <div className={styles.fieldError}>Needs {error}.</div>}
      </div>
    </div>
  );
};

const Control = ({ draft, field: f, id, onChange }: { draft: Draft; field: SettingField; id: string; onChange: (d: Draft) => void }) => {
  if (f.type === "boolean")
    return (
      <label className={styles.toggle}>
        <input checked={draft === true} id={id} onChange={(e) => onChange(e.target.checked)} type="checkbox" /> {draft === true ? "On" : "Off"}
      </label>
    );
  if (f.type === "string" && f.choices)
    // The same pill control as the trust dials, so a fixed set of choices reads the same everywhere in Settings.
    return (
      <div aria-labelledby={`${id}-label`} className={styles.choices} id={id} role="radiogroup">
        {f.choices.map((c) => (
          <button
            aria-checked={draft === c}
            className={`${styles.choice} ${draft === c ? styles.choiceOn : ""}`}
            key={c}
            onClick={() => onChange(c)}
            role="radio"
            type="button"
          >
            {c}
          </button>
        ))}
      </div>
    );
  if (f.type === "list" || f.type === "map")
    return (
      <textarea
        className={styles.input}
        id={id}
        onChange={(e) => onChange(e.target.value)}
        placeholder={f.type === "list" ? "One per line" : "heard = meant, one per line"}
        rows={Math.min(8, Math.max(2, String(draft).split("\n").length + 1))}
        value={String(draft)}
      />
    );
  return (
    <input
      className={styles.input}
      id={id}
      inputMode={f.type === "number" ? "decimal" : undefined}
      max={f.max}
      min={f.min}
      onChange={(e) => onChange(e.target.value)}
      type={f.type === "number" ? "number" : "text"}
      value={String(draft)}
    />
  );
};

const SecretsBlock = ({ featureId, onSaved, secrets }: { featureId: string; onSaved: () => void; secrets: SecretsView }) => (
  <div className={styles.secrets}>
    <h4 className={styles.secretsHead}>Keys</h4>
    <p className={styles.hint}>
      Kept owner-only in the config folder, outside the checkout. This page can tell whether a key is set, never what
      it is, and does not keep what you type once it is saved.
    </p>
    {secrets.error && (
      <p className={styles.error} role="alert">
        {secrets.error}
      </p>
    )}
    {secrets.restartPending && <p className={styles.pending}>Saved. Applies when the dashboard restarts.</p>}
    {secrets.fields.map((s) => (
      <SecretRow featureId={featureId} key={s.key} onSaved={onSaved} secret={s} />
    ))}
  </div>
);

const SecretRow = ({ featureId, onSaved, secret: s }: { featureId: string; onSaved: () => void; secret: SecretField }) => {
  const id = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<null | string>(null);
  const [busy, setBusy] = useState(false);

  const send = (value: null | string): void => {
    setBusy(true);
    setError(null);
    void api
      .saveFeatureSecrets(featureId, { [s.key]: value })
      .then(() => {
        setText("");
        onSaved();
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className={styles.field}>
      <label className={styles.key} htmlFor={id}>
        {s.key}
      </label>
      <div className={styles.control}>
        <div className={styles.secretInput}>
          <input
            autoComplete="off"
            className={styles.input}
            id={id}
            onChange={(e) => setText(e.target.value)}
            placeholder={s.next ? "Replace the key" : "Paste the key"}
            spellCheck={false}
            type="password"
            value={text}
          />
          <button className={styles.plain} disabled={busy || text.trim() === ""} onClick={() => send(text)} type="button">
            Save
          </button>
          {s.source === "file" && (
            <button className={styles.plain} disabled={busy} onClick={() => send(null)} type="button">
              Remove
            </button>
          )}
        </div>
        <div className={styles.hint}>{s.describe}</div>
        <div className={styles.source}>{secretLine(s)}</div>
        {s.running !== s.next && <div className={styles.pendingLine}>{s.running ? "Set" : "Not set"} until restart.</div>}
        {error && <div className={styles.fieldError}>{error}</div>}
      </div>
    </div>
  );
};
