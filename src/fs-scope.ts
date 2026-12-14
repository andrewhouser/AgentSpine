/**
 * Where the agent is allowed to read, in one place.
 *
 * Extracted from `tools/read-file.ts` when project indexing became a second reader of the
 * filesystem. Two independent implementations of a containment check is exactly the
 * situation where one of them quietly stops resolving symlinks and nobody notices — so
 * both the `read_file` tool and the project indexer call these.
 *
 * The rule: expand `~`, resolve the real path (following symlinks), and only then check it
 * is inside an allowlisted directory. Resolving first is what stops a symlink placed inside
 * an allowed directory from pointing anywhere else on the disk.
 */
import fs from "node:fs";
import path from "node:path";

import { CONFIG_DIR, homeDir, SECRETS_DIR } from "./config.ts";
import type { Policy } from "./types.ts";

export const expand = (p: string): string => path.resolve(String(p ?? "").replace(/^~(?=$|\/)/, homeDir));

/** Resolve symlinks where the path exists; fall back to the lexical resolve otherwise. */
export const real = (p: string): string => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

/** Is `target` inside one of `dirs`, after expansion and symlink resolution? */
export const insideAny = (dirs: string[] | undefined, target: string): boolean => {
  const t = real(expand(target));
  return (dirs ?? []).some((d) => {
    const dir = real(expand(d));
    return t === dir || t.startsWith(dir + path.sep);
  });
};

/*
 * Never read, whatever readableDirs says (security review of M3.9, 2026-12-13). readableDirs is the person's list
 * and on the author's machine it holds ~/Developer, which holds the checkout and so its `.env`: read_file could
 * return DASHBOARD_TOKEN, the key to every /api route, including the ones that change settings and approve the
 * queue, and the browser tool can open the dashboard. The secrets folder and the config folder that holds
 * the Google, Instagram, Bluesky and Threads tokens sit outside the checkout by default, but SECRETS_DIR and
 * AGENTSPINE_CONFIG_DIR can be pointed anywhere, including inside a readable folder.
 *
 * This only narrows: it is checked after readableDirs and can refuse, never allow. It is a deny list, so it must
 * not fail open where the allowlist fails closed: the comparison ignores case, because the Mac's disk does and
 * fs.realpathSync keeps the case it was given (".ENV" and "SECRETS/" were let through by an exact match).
 * `.env.example` is the committed starting copy and holds no value, so it stays readable.
 */
const ENV_FILE = /^\.env(\..+)?$/i;
const ENV_EXAMPLE = /^\.env\.example$/i;

/** Is `t` the folder `dir` or inside it, with case ignored (the Mac's disk ignores it)? */
export const insideFolded = (t: string, dir: string): boolean => {
  const a = t.toLowerCase();
  const d = dir.toLowerCase();
  return a === d || a.startsWith(d + path.sep);
};

type Denied = readonly (readonly [string, string])[];

const deniedFolders = (): Denied => [
  [realForWrite(SECRETS_DIR), "AgentSpine's secrets folder"],
  [realForWrite(CONFIG_DIR), "AgentSpine's config folder, which holds its tokens,"],
];

const denialOf = (given: string, t: string, folders: Denied): null | string => {
  for (const name of [path.basename(given), path.basename(t)])
    if (ENV_FILE.test(name) && !ENV_EXAMPLE.test(name)) return `${given} is an environment file, which holds keys and tokens: no tool reads one`;
  for (const [dir, what] of folders) if (insideFolded(t, dir) || insideFolded(given, dir)) return `${given} is in ${what}: no tool reads it`;
  return null;
};

/** Why this path is never read by a tool, or null. Judged on the path as given and on where it really is. */
export const readDenial = (target: string): null | string => {
  const given = expand(target);
  return denialOf(given, realForWrite(given), deniedFolders());
};

/**
 * The same test for a walk that starts from a real path and never follows a symlink (search_files): the folders are
 * resolved once, and each entry is judged by its name. Resolving every entry made a search of src/ half as slow again.
 */
export const readDenier = (): ((p: string) => null | string) => {
  const folders = deniedFolders();
  return (p) => denialOf(p, p, folders);
};

export const insideReadable = (policy: Policy, target: string): boolean =>
  insideAny(policy.fs?.readableDirs, target) && readDenial(target) === null;

export const readableGate = (policy: Policy, p: string) => {
  if (!insideAny(policy.fs?.readableDirs, p)) return { allowed: false, reason: `${expand(p)} is outside policy.fs.readableDirs (deny by default)` };
  const denied = readDenial(p);
  return denied ? { allowed: false, reason: denied } : { allowed: true, reason: "inside policy.fs.readableDirs" };
};

/**
 * Like `real`, for a path that may not exist yet: resolve the nearest EXISTING ancestor
 * through symlinks and re-attach the rest. A file about to be created inside a symlinked
 * directory is judged by where that directory really is.
 */
export const realForWrite = (p: string): string => {
  let head = expand(p);
  const tail: string[] = [];
  while (!fs.existsSync(head)) {
    const parent = path.dirname(head);
    if (parent === head) break;
    tail.unshift(path.basename(head));
    head = parent;
  }
  return path.join(real(head), ...tail);
};

/** Is `target` inside one of `policy.fs.writableDirs`? Absent or empty means no. */
export const insideWritable = (policy: Policy, target: string): boolean => {
  const t = realForWrite(target);
  return (policy.fs?.writableDirs ?? []).some((d) => {
    const dir = real(expand(d));
    return t === dir || t.startsWith(dir + path.sep);
  });
};
