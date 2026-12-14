/**
 * A feature's settings: one JSON file per feature, `settings/<id>.json` (PLATFORM section 9, "Settings";
 * PLAN-open-work section 22, M3.9). The start of `settings.define` in the host API.
 *
 * `.env` keeps what belongs to the machine (ports, model addresses, paths, feature ceilings and guard floors).
 * What a feature needs to know about the person who runs it, such as the show's site and name for the social
 * posts, goes in that feature's file instead. Until a feature has moved, its old environment variable still
 * works: the file wins where both are set, then the variable, then the field's default.
 *
 * The folder is a control folder like `agents/`: `write_file` refuses it and `keepingProtected` puts it back
 * after a command, so a person changes a setting and no tool does. The one writer is `saveSettings` below, called
 * only by the dashboard route behind the form.
 *
 * Read once, when a feature first asks, and kept for the life of the process, so a setting changes at a
 * restart, as a `.env` line does. That matters for social: links are made from the approved text at post
 * time, so the approval card and the post must see the same host.
 *
 * A missing file is normal (most installs have none, and a scratch copy never does). A file that is not a JSON
 * object, or a field of the wrong type, throws, naming the file: a typo must not quietly drop a setting, since
 * for social that would strip the links from posts already approved.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { SETTINGS_DIR } from "./config.ts";

interface FieldBase {
  /** What it is for, for the form and the example file. */
  describe: string;
  /** The environment variable it moved from, still read when the file does not set it. */
  env?: string;
}

export interface StringField extends FieldBase {
  /**
   * The only values allowed. One in the file outside the list throws; one in the variable falls back to the
   * default, as those variables always did (`CHECKIN_PUSH_DETAIL=subject` meant "senders"), so a typo there
   * cannot switch on more than the default.
   */
  choices?: readonly string[];
  /** Used when neither the file nor the variable sets it. */
  default: string;
  /** Applied to whatever value wins, such as lower-casing a host. */
  normalize?: (value: string) => string;
  type: "string";
}

export interface NumberField extends FieldBase {
  default: number;
  /** Bounds a value from either place; outside them, the file throws and the variable falls back to the default. */
  max?: number;
  min?: number;
  type: "number";
}

/** In the variable, "true" and "false" count; anything else is the default, as the old `!== "false"` reads were. */
export interface BooleanField extends FieldBase {
  default: boolean;
  type: "boolean";
}

/** A JSON array of strings in the file; comma-separated in the variable. Blanks are dropped. */
export interface ListField extends FieldBase {
  default: readonly string[];
  /** Applied to each item, such as lower-casing a name. */
  normalize?: (value: string) => string;
  type: "list";
}

/** A JSON object of string to string in the file; `a=b,c=d` in the variable. Blank keys are dropped. */
export interface MapField extends FieldBase {
  default: Readonly<Record<string, string>>;
  type: "map";
}

export type Field = BooleanField | ListField | MapField | NumberField | StringField;
type ValueOf<F extends Field> = F extends BooleanField
  ? boolean
  : F extends NumberField
    ? number
    : F extends ListField
      ? string[]
      : F extends MapField
        ? Record<string, string>
        : string;
export type Values<S extends Record<string, Field>> = { [K in keyof S]: ValueOf<S[K]> };

/** Feature ids are file names: lower-case letters, digits and dashes. */
const ID = /^[a-z][a-z0-9-]*$/;

export class SettingsError extends Error {}

/** The file a feature's settings live in. */
export const settingsFile = (id: string): string => path.join(SETTINGS_DIR, `${id}.json`);

const readFile = (file: string): null | Record<string, unknown> => {
  let raw: string;
  try {
    // A symlink is not a file a person's click wrote, and it could point anywhere: refused, as modes.json's is.
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new SettingsError(`${file} is a symlink. Replace it with the file itself, then restart.`);
    // A folder or a FIFO at that name would otherwise throw a vaguer error or, for a FIFO, hang startup on the read.
    if (!stat.isFile()) throw new SettingsError(`${file} is not a file.`);
    raw = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e instanceof SettingsError) throw e;
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new SettingsError(`${file} could not be read: ${(e as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new SettingsError(`${file} is not valid JSON (${(e as Error).message}). Fix it or remove it, then restart.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new SettingsError(`${file} must hold one JSON object.`);
  return parsed as Record<string, unknown>;
};

const splitList = (v: string): string[] => v.split(",");

const cleanList = (items: string[], field: ListField): string[] =>
  items.map((x) => x.trim()).filter(Boolean).map((x) => (field.normalize ? field.normalize(x) : x));

const cleanMap = (entries: [string, string][]): Record<string, string> =>
  Object.fromEntries(entries.map(([k, v]) => [k.trim(), v.trim()] as [string, string]).filter(([k]) => k.length > 0));

/**
 * One field's value. The file's value is checked and a wrong one throws, naming the file; the variable's is
 * parsed the way that variable always was, and one that does not parse gives the default, as it did before.
 */
const resolve = (file: string, key: string, field: Field, inFile: unknown, fromEnv: string | undefined): unknown => {
  const bad = (what: string): SettingsError => new SettingsError(`${file}: "${key}" must be ${what} (${field.describe}).`);
  switch (field.type) {
    case "string": {
      if (inFile !== undefined && typeof inFile !== "string") throw bad("a string");
      const norm = (v: string): string => (field.normalize ? field.normalize(v.trim()) : v.trim());
      if (inFile !== undefined) {
        const v = norm(inFile as string);
        if (field.choices && !field.choices.includes(v)) throw bad(`one of ${field.choices.map((c) => JSON.stringify(c)).join(", ")}`);
        return v;
      }
      if (fromEnv !== undefined) {
        const v = norm(fromEnv);
        if (!field.choices || field.choices.includes(v)) return v;
      }
      return norm(field.default);
    }
    case "number": {
      const inRange = (n: number): boolean => Number.isFinite(n) && (field.min === undefined || n >= field.min) && (field.max === undefined || n <= field.max);
      const range = [field.min !== undefined ? `at least ${field.min}` : "", field.max !== undefined ? `at most ${field.max}` : ""].filter(Boolean).join(" and ");
      if (inFile !== undefined) {
        if (typeof inFile !== "number" || !inRange(inFile)) throw bad(`a number${range ? `, ${range}` : ""}`);
        return inFile;
      }
      if (fromEnv !== undefined && fromEnv.trim() !== "" && inRange(Number(fromEnv))) return Number(fromEnv);
      return field.default;
    }
    case "boolean": {
      if (inFile !== undefined) {
        if (typeof inFile !== "boolean") throw bad("true or false");
        return inFile;
      }
      if (fromEnv === "true") return true;
      if (fromEnv === "false") return false;
      return field.default;
    }
    case "list": {
      if (inFile !== undefined) {
        if (!Array.isArray(inFile) || inFile.some((x) => typeof x !== "string")) throw bad("a list of strings");
        return cleanList(inFile as string[], field);
      }
      if (fromEnv !== undefined) return cleanList(splitList(fromEnv), field);
      return cleanList([...field.default], field);
    }
    case "map": {
      if (inFile !== undefined) {
        if (!inFile || typeof inFile !== "object" || Array.isArray(inFile) || Object.values(inFile).some((x) => typeof x !== "string"))
          throw bad("an object whose values are strings");
        return cleanMap(Object.entries(inFile as Record<string, string>));
      }
      if (fromEnv !== undefined)
        return cleanMap(
          splitList(fromEnv)
            .map((pair) => pair.split("="))
            .filter((parts): parts is [string, string] => parts.length === 2),
        );
      return cleanMap(Object.entries(field.default));
    }
  }
};

/** What a client needs to draw a feature's form. */
export interface Meta {
  /** One line on what the feature is, above its fields. */
  about: string;
  /** The feature's name on the form, such as "Heads-up". */
  label: string;
}

export interface SettingsDef<S extends Record<string, Field> = Record<string, Field>> {
  /** The values in force, read from the file on the first call and kept after that. */
  get: () => Values<S>;
  id: string;
  meta: Meta;
  schema: S;
  /** Keys in the file that this version does not declare, for the form to show. */
  unknownKeys: () => string[];
}

/** Read a feature's file and work out every value from it, without touching what is cached. */
const load = (id: string, schema: Record<string, Field>): { fromFile: Record<string, unknown>; unknown: string[]; values: Record<string, unknown> } => {
  const file = settingsFile(id);
  const fromFile = readFile(file) ?? {};
  const values: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema)) {
    const fromEnv = field.env ? process.env[field.env] : undefined;
    values[key] = resolve(file, key, field, fromFile[key], fromEnv);
  }
  return { fromFile, unknown: Object.keys(fromFile).filter((k) => !Object.hasOwn(schema, k)), values };
};

/**
 * Declare a feature's settings. Returns a function that gives their values, read from the file on the first
 * call and kept after that. Keys in the file that the feature does not declare are ignored (a newer file read
 * by an older version must still start); `unknownKeys` lists them for the form to show.
 */
export const defineSettings = <S extends Record<string, Field>>(id: string, schema: S, meta: Meta): SettingsDef<S> => {
  if (!ID.test(id)) throw new SettingsError(`"${id}" is not a feature id`);
  let cached: null | { unknown: string[]; values: Values<S> } = null;
  const once = (): { unknown: string[]; values: Values<S> } => {
    if (cached) return cached;
    const { unknown, values } = load(id, schema);
    cached = { unknown, values: values as Values<S> };
    return cached;
  };
  return { get: () => once().values, id, meta, schema, unknownKeys: () => once().unknown };
};

// --- The form: what it shows, and the one writer -------------------------------------------------------------

/** Where the value a restart would use comes from. */
export type Source = "default" | "env" | "file";

export interface FieldView {
  choices?: readonly string[];
  default: unknown;
  describe: string;
  /** The old variable's name, if it has one, so the form can say what a saved value replaces. */
  env?: string;
  key: string;
  max?: number;
  min?: number;
  /** In force now; null when the file could not be read at start. */
  running: unknown;
  /** What a restart would use: the file, else the variable, else the default. */
  next: unknown;
  /** Exactly what the file holds for this key, or null when it does not set it. */
  saved: unknown;
  source: Source;
  type: Field["type"];
}

export interface FeatureView {
  about: string;
  /** Why the file cannot be used, if it cannot. The form shows it and saves nothing until it is fixed by hand. */
  error?: string;
  fields: FieldView[];
  id: string;
  label: string;
  /** A saved value differs from the one in force: it applies when the dashboard restarts. */
  restartPending: boolean;
  unknownKeys: string[];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * A feature's form: each field's value in force, what the file holds, and what a restart would use. The file is
 * read fresh here, not from the cache, so a save shows at once as "applies at restart" while the running value
 * stays what it was (social builds links at post time from the approved text, so the card and the post must see
 * one host for the life of the process).
 */
export const describeSettings = (def: SettingsDef): FeatureView => {
  let running: null | Record<string, unknown> = null;
  let error: string | undefined;
  try {
    running = def.get();
  } catch (e) {
    error = (e as Error).message;
  }
  let fresh: null | ReturnType<typeof load> = null;
  try {
    fresh = load(def.id, def.schema);
  } catch (e) {
    error = (e as Error).message;
  }
  const fields = Object.entries(def.schema).map(([key, field]): FieldView => {
    const inFile = fresh ? fresh.fromFile[key] : undefined;
    const envSet = field.env !== undefined && process.env[field.env] !== undefined;
    return {
      ...(field.type === "string" && field.choices ? { choices: field.choices } : {}),
      ...(field.type === "number" && field.max !== undefined ? { max: field.max } : {}),
      ...(field.type === "number" && field.min !== undefined ? { min: field.min } : {}),
      default: field.default,
      describe: field.describe,
      ...(field.env ? { env: field.env } : {}),
      key,
      next: fresh ? fresh.values[key] : null,
      running: running ? running[key] : null,
      saved: inFile ?? null,
      source: inFile !== undefined ? "file" : envSet ? "env" : "default",
      type: field.type,
    };
  });
  return {
    about: def.meta.about,
    ...(error ? { error } : {}),
    fields,
    id: def.id,
    label: def.meta.label,
    restartPending: !!running && !!fresh && fields.some((f) => !same(f.running, f.next)),
    unknownKeys: fresh ? fresh.unknown : [],
  };
};

/** Trim what is kept, so the file reads the way the form showed it. Normalizing (lower-casing) stays at read time. */
const tidy = (field: Field, value: unknown): unknown => {
  if (field.type === "string") return (value as string).trim();
  if (field.type === "list") return (value as string[]).map((x) => x.trim()).filter(Boolean);
  if (field.type === "map")
    return Object.fromEntries(
      Object.entries(value as Record<string, string>)
        .map(([k, v]) => [k.trim(), v.trim()])
        .filter(([k]) => k.length > 0),
    );
  return value;
};

/**
 * Write a file whole, owner-only, through a fresh name renamed into place: a reader never sees half a file, and a
 * file or symlink planted at a known name cannot redirect the write (the same as setMode, src/modes.ts). The
 * rename replaces the link itself, never a target.
 */
export const writeWhole = (dir: string, file: string, body: unknown): void => {
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  // The folder itself swapped for a symlink would carry the fresh name and the rename wherever it points (security
  // review, 2026-12-13): refused, as a symlinked file is. A person who wants the folder elsewhere sets the variable.
  if (fs.lstatSync(dir).isSymbolicLink()) throw new SettingsError(`${dir} is a symlink. Replace it with the folder itself, or point the variable at the real folder.`);
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    // For a secrets file the half-done copy holds the values: never left behind under a name nothing reads or cleans.
    fs.rmSync(tmp, { force: true });
    throw new SettingsError(`${file} could not be written: ${(e as Error).message}`);
  }
};

export type SaveResult = { feature: FeatureView; ok: true } | { error: string; ok: false };

/**
 * The one writer of `settings/<id>.json`, called only by the dashboard route (a person's click; no tool reaches
 * it, pinned in test/architecture.test.mjs). `values` sets keys: a value is checked as strictly as one read from
 * the file, and null removes the key, so the variable or the default applies again. A key the feature does not
 * declare is refused; one already in the file that this version does not know is kept. A broken file is not
 * written over: it may hold something the person wants, so it is fixed by hand.
 *
 * The cache is left alone on purpose: a save applies at the next restart, like a `.env` line.
 */
export const saveSettings = (def: SettingsDef, values: unknown): SaveResult => {
  if (!values || typeof values !== "object" || Array.isArray(values)) return { error: "values must be an object of settings", ok: false };
  const file = settingsFile(def.id);
  let current: Record<string, unknown>;
  try {
    current = readFile(file) ?? {};
  } catch (e) {
    return { error: (e as Error).message, ok: false };
  }
  const next = { ...current };
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    // Own keys only: `def.schema["constructor"]` is Object itself, which matched no case in resolve and was written
    // to the file as a setting no feature declared (security review, 2026-12-13).
    const field = Object.hasOwn(def.schema, key) ? def.schema[key] : undefined;
    if (!field) return { error: `${def.meta.label} has no setting "${key}"`, ok: false };
    if (value === null) {
      delete next[key];
      continue;
    }
    try {
      resolve(file, key, field, value, undefined);
    } catch (e) {
      return { error: (e as Error).message, ok: false };
    }
    next[key] = tidy(field, value);
  }
  // Keys in a stable order, so the file diffs cleanly from one save to the next.
  const ordered = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]));
  try {
    writeWhole(SETTINGS_DIR, file, ordered);
  } catch (e) {
    return { error: (e as Error).message, ok: false };
  }
  return { feature: describeSettings(def), ok: true };
};
