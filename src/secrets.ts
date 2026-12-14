/**
 * A feature's secrets: one JSON file per feature, `secrets/<id>.json` in the config folder (PLATFORM section 9,
 * "Settings"; PLAN-open-work section 22, M3.9). Kept apart from `settings/<id>.json` so a settings file can be
 * shown, diffed and backed up, and kept where the Google, Instagram, Bluesky and Threads tokens already are:
 * outside the checkout, owner-only. A file anyone else can read is refused, as ssh refuses a key, rather than
 * used: it may already have been copied.
 *
 * Like settings, a value comes from the file, then the old environment variable, then nothing; it is read once
 * and kept until a restart; and a broken file throws, naming the file. Unlike settings, no value ever leaves this
 * module except to the feature that declared it: the form is told whether each one is set and where from, never
 * what it is.
 */
import fs from "node:fs";
import path from "node:path";

import { SECRETS_DIR } from "./config.ts";
import { SettingsError, writeWhole } from "./settings.ts";

export interface SecretField {
  /** What it is for, for the form. */
  describe: string;
  /** The environment variable it moved from, still read when the file does not set it. */
  env?: string;
}

export interface SecretsDef<S extends Record<string, SecretField> = Record<string, SecretField>> {
  /** The values in force; an empty string is "not set". */
  get: () => { [K in keyof S]: string };
  id: string;
  schema: S;
}

const ID = /^[a-z][a-z0-9-]*$/;

export const secretsFile = (id: string): string => path.join(SECRETS_DIR, `${id}.json`);

const readFile = (file: string): null | Record<string, unknown> => {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new SettingsError(`${file} could not be read: ${(e as Error).message}`);
  }
  if (stat.isSymbolicLink()) throw new SettingsError(`${file} is a symlink. Replace it with the file itself, then restart.`);
  if (!stat.isFile()) throw new SettingsError(`${file} is not a file.`);
  // Group or others may read it: refused rather than used (`chmod 600` fixes it).
  if ((stat.mode & 0o077) !== 0) throw new SettingsError(`${file} can be read by other users. Run chmod 600 on it, then restart.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new SettingsError(`${file} is not valid JSON (${(e as Error).message}). Fix it or remove it, then restart.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new SettingsError(`${file} must hold one JSON object.`);
  return parsed as Record<string, unknown>;
};

const load = (id: string, schema: Record<string, SecretField>): { fromFile: Record<string, unknown>; values: Record<string, string> } => {
  const file = secretsFile(id);
  const fromFile = readFile(file) ?? {};
  const values: Record<string, string> = {};
  for (const [key, field] of Object.entries(schema)) {
    const v = fromFile[key];
    if (v !== undefined && typeof v !== "string") throw new SettingsError(`${file}: "${key}" must be a string (${field.describe}).`);
    values[key] = ((v as string | undefined) ?? (field.env ? process.env[field.env] : undefined) ?? "").trim();
  }
  return { fromFile, values };
};

/** Declare a feature's secrets. Read from the file on the first call and kept after that. */
export const defineSecrets = <S extends Record<string, SecretField>>(id: string, schema: S): SecretsDef<S> => {
  if (!ID.test(id)) throw new SettingsError(`"${id}" is not a feature id`);
  let cached: null | Record<string, string> = null;
  return {
    get: () => {
      cached ??= load(id, schema).values;
      return cached as { [K in keyof S]: string };
    },
    id,
    schema,
  };
};

export interface SecretView {
  describe: string;
  env?: string;
  key: string;
  /** Set in the process now. */
  running: boolean;
  /** Set after a restart. */
  next: boolean;
  /** Where the value a restart would use comes from. */
  source: "env" | "file" | "none";
}

export interface SecretsView {
  error?: string;
  fields: SecretView[];
  restartPending: boolean;
}

/** Whether each secret is set, and where from. Never the value, nor its length, nor any part of it. */
export const describeSecrets = (def: SecretsDef): SecretsView => {
  let running: null | Record<string, string> = null;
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
  const fields = Object.entries(def.schema).map(([key, field]): SecretView => {
    const inFile = fresh ? fresh.fromFile[key] : undefined;
    const next = fresh ? fresh.values[key] !== "" : false;
    return {
      describe: field.describe,
      ...(field.env ? { env: field.env } : {}),
      key,
      next,
      running: running ? running[key] !== "" : false,
      source: inFile !== undefined && String(inFile).trim() !== "" ? "file" : next ? "env" : "none",
    };
  });
  // Pending when a value would change at restart, compared without returning either value.
  const restartPending = !!running && !!fresh && Object.keys(def.schema).some((k) => running[k] !== fresh.values[k]);
  return { ...(error ? { error } : {}), fields, restartPending };
};

export type SaveSecretsResult = { ok: true; secrets: SecretsView } | { error: string; ok: false };

/**
 * The one writer of `secrets/<id>.json`, called only by the dashboard route. A string sets a key (blank is refused:
 * null is how to remove one, so the variable applies again); a key the feature does not declare is refused. The
 * file is written owner-only, its folder too, and the cache is left alone: a change applies at the next restart.
 */
export const saveSecrets = (def: SecretsDef, values: unknown): SaveSecretsResult => {
  if (!values || typeof values !== "object" || Array.isArray(values)) return { error: "values must be an object of secrets", ok: false };
  const file = secretsFile(def.id);
  let current: Record<string, unknown>;
  try {
    current = readFile(file) ?? {};
  } catch (e) {
    return { error: (e as Error).message, ok: false };
  }
  const next = { ...current };
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    // Own keys only: `"constructor" in def.schema` is true, and it was written as a secret no feature declared.
    if (!Object.hasOwn(def.schema, key)) return { error: `there is no secret "${key}" here`, ok: false };
    if (value === null) {
      delete next[key];
      continue;
    }
    if (typeof value !== "string" || value.trim() === "") return { error: `"${key}" must be a non-empty string; send null to remove it`, ok: false };
    next[key] = value.trim();
  }
  const ordered = Object.fromEntries(Object.keys(next).sort().map((k) => [k, next[k]]));
  try {
    writeWhole(SECRETS_DIR, file, ordered);
  } catch (e) {
    return { error: (e as Error).message, ok: false };
  }
  return { ok: true, secrets: describeSecrets(def) };
};
