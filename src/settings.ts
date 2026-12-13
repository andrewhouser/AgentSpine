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
 * after a command, so a person changes a setting and no tool does. Nothing in `src/` writes it yet; the form
 * that will is the rest of M3.9.
 *
 * Read once, when a feature first asks, and kept for the life of the process, so a setting changes at a
 * restart, as a `.env` line does. That matters for social: links are made from the approved text at post
 * time, so the approval card and the post must see the same host.
 *
 * A missing file is normal (most installs have none, and a scratch copy never does). A file that is not a JSON
 * object, or a field of the wrong type, throws, naming the file: a typo must not quietly drop a setting, since
 * for social that would strip the links from posts already approved.
 */
import fs from "node:fs";
import path from "node:path";

import { SETTINGS_DIR } from "./config.ts";

export interface StringField {
  /** Used when neither the file nor the variable sets it. */
  default: string;
  /** What it is for, for the form and the example file. */
  describe: string;
  /** The environment variable it moved from, still read when the file does not set it. */
  env?: string;
  /** Applied to whatever value wins, such as lower-casing a host. */
  normalize?: (value: string) => string;
  type: "string";
}

export type Field = StringField;
export type Values<S extends Record<string, Field>> = { [K in keyof S]: string };

/** Feature ids are file names: lower-case letters, digits and dashes. */
const ID = /^[a-z][a-z0-9-]*$/;

export class SettingsError extends Error {}

/** The file a feature's settings live in. */
export const settingsFile = (id: string): string => path.join(SETTINGS_DIR, `${id}.json`);

const readFile = (file: string): null | Record<string, unknown> => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (e) {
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

/**
 * Declare a feature's settings. Returns a function that gives their values, read from the file on the first
 * call and kept after that. Keys in the file that the feature does not declare are ignored (a newer file read
 * by an older version must still start); `unknownKeys` lists them for the form to show.
 */
export const defineSettings = <S extends Record<string, Field>>(id: string, schema: S): { get: () => Values<S>; unknownKeys: () => string[] } => {
  if (!ID.test(id)) throw new SettingsError(`"${id}" is not a feature id`);
  let cached: null | { unknown: string[]; values: Values<S> } = null;
  const load = (): { unknown: string[]; values: Values<S> } => {
    if (cached) return cached;
    const file = settingsFile(id);
    const fromFile = readFile(file) ?? {};
    const values = {} as Record<string, string>;
    for (const [key, field] of Object.entries(schema)) {
      const inFile = fromFile[key];
      if (inFile !== undefined && typeof inFile !== "string") throw new SettingsError(`${file}: "${key}" must be a string (${field.describe}).`);
      const fromEnv = field.env ? process.env[field.env] : undefined;
      const value = (inFile ?? fromEnv ?? field.default).trim();
      values[key] = field.normalize ? field.normalize(value) : value;
    }
    cached = { unknown: Object.keys(fromFile).filter((k) => !(k in schema)), values: values as Values<S> };
    return cached;
  };
  return { get: () => load().values, unknownKeys: () => load().unknown };
};
