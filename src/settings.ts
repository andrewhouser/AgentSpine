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
    const values = {} as Record<string, unknown>;
    for (const [key, field] of Object.entries(schema)) {
      const fromEnv = field.env ? process.env[field.env] : undefined;
      values[key] = resolve(file, key, field, fromFile[key], fromEnv);
    }
    cached = { unknown: Object.keys(fromFile).filter((k) => !(k in schema)), values: values as Values<S> };
    return cached;
  };
  return { get: () => load().values, unknownKeys: () => load().unknown };
};
