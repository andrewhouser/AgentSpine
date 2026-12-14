/**
 * The Features form (Settings → Features, M3.9): each feature's per-person settings, from `GET /api/settings`.
 * The server owns the rules (src/settings.ts checks every value again); this file only turns a field into what
 * an input holds and back, so the form can say what is wrong before anything is sent. Pure, so
 * test/feature-settings-form.test.mjs runs it without a browser.
 */

export type FieldType = "boolean" | "list" | "map" | "number" | "string";
export type Source = "default" | "env" | "file";
export type FieldValue = boolean | number | Record<string, string> | string | string[];

export interface SettingField {
  choices?: string[];
  default: FieldValue;
  describe: string;
  env?: string;
  key: string;
  max?: number;
  min?: number;
  /** What a restart would use. */
  next: FieldValue | null;
  /** In force now; null when the file could not be read at start. */
  running: FieldValue | null;
  /** What the file holds for this key, or null. */
  saved: FieldValue | null;
  source: Source;
  type: FieldType;
}

export interface SecretField {
  describe: string;
  env?: string;
  key: string;
  next: boolean;
  running: boolean;
  source: "env" | "file" | "none";
}

export interface SecretsView {
  error?: string;
  fields: SecretField[];
  restartPending: boolean;
}

export interface FeatureForm {
  about: string;
  error?: string;
  fields: SettingField[];
  id: string;
  label: string;
  restartPending: boolean;
  secrets?: SecretsView;
  unknownKeys: string[];
}

/** What an input holds: a checkbox holds a boolean, everything else text. */
export type Draft = boolean | string;

/** The value the form starts from: what the file holds, else what a restart would use. */
export const startValue = (f: SettingField): FieldValue | null => f.saved ?? f.next;

export const toDraft = (f: SettingField, v: FieldValue | null = startValue(f)): Draft => {
  if (f.type === "boolean") return v === true;
  if (v === null) return "";
  if (f.type === "list") return (v as string[]).join("\n");
  if (f.type === "map")
    return Object.entries(v as Record<string, string>)
      .map(([k, x]) => `${k} = ${x}`)
      .join("\n");
  return String(v);
};

export type Parsed = { error: string } | { value: FieldValue };

/** The input's text as the value the server takes, or why it cannot be. */
export const fromDraft = (f: SettingField, d: Draft): Parsed => {
  if (f.type === "boolean") return { value: d === true };
  const text = String(d);
  if (f.type === "string") {
    const v = text.trim();
    if (f.choices && !f.choices.includes(v)) return { error: `choose one of ${f.choices.join(", ")}` };
    return { value: v };
  }
  if (f.type === "number") {
    const t = text.trim();
    const n = Number(t);
    if (t === "" || !Number.isFinite(n)) return { error: "a number" };
    if (f.min !== undefined && n < f.min) return { error: `at least ${f.min}` };
    if (f.max !== undefined && n > f.max) return { error: `at most ${f.max}` };
    return { value: n };
  }
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (f.type === "list") return { value: lines };
  const map: Record<string, string> = {};
  for (const [i, line] of lines.entries()) {
    const at = line.indexOf("=");
    const key = at < 0 ? "" : line.slice(0, at).trim();
    if (!key) return { error: `line ${i + 1} needs the form heard = meant` };
    map[key] = line.slice(at + 1).trim();
  }
  return { value: map };
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The keys to send: only those whose input no longer matches where the form started. A field left alone is not
 * sent, so a value still coming from `.env` or the default is not copied into the file by an unrelated save.
 */
export const changes = (form: FeatureForm, drafts: Record<string, Draft>): { errors: Record<string, string>; values: Record<string, FieldValue> } => {
  const errors: Record<string, string> = {};
  const values: Record<string, FieldValue> = {};
  for (const f of form.fields) {
    const d = drafts[f.key];
    if (d === undefined || d === toDraft(f)) continue;
    const p = fromDraft(f, d);
    if ("error" in p) errors[f.key] = p.error;
    else if (!same(p.value, startValue(f))) values[f.key] = p.value;
  }
  return { errors, values };
};

export const sourceLine = (f: { env?: string; source: string }): string =>
  f.source === "file" ? "Saved here" : f.source === "env" ? `From .env${f.env ? ` (${f.env})` : ""}` : "Default";

export const secretLine = (s: SecretField): string =>
  s.source === "file" ? "Set, saved here" : s.source === "env" ? `Set, from .env${s.env ? ` (${s.env})` : ""}` : "Not set";

/** A value as one short line, for "in force until restart". */
export const showValue = (v: FieldValue | null): string => {
  if (v === null) return "unreadable";
  if (typeof v === "boolean") return v ? "on" : "off";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "none";
  if (typeof v === "object")
    return (
      Object.entries(v)
        .map(([k, x]) => `${k} → ${x}`)
        .join(", ") || "none"
    );
  return String(v) || "empty";
};

/** The field's value in force differs from what a restart would use. */
export const pendingField = (f: SettingField): boolean => f.running !== null && !same(f.running, f.next);
