/**
 * Every git command AgentSpine runs goes through here, and none of them runs the repository's hooks
 * (PLAN-open-work M0.10, built 2026-12-14).
 *
 * Why: a hook is code in the repository's `.git/hooks` (or wherever `core.hooksPath` points, or a `hook.<name>.command`
 * in git config), and the agent can write it. `.git` is outside what `git_write` may name, but a declared test is
 * code the agent edits, and it can write anywhere. So without this a `git_write commit` ran a `pre-commit` the agent
 * had planted, and a push ran a `pre-push` with the owner's SSH agent and the network: a way out of every gate that
 * never passed the broker. It is not only commit and push: `reference-transaction` fires on any ref update (a
 * branch, a stash), `post-checkout` on a switch, `post-index-change` on an add.
 *
 * Two switches, because git has two kinds of hook and one does not turn off the other. Measured with git 2.54 on a
 * throwaway repo:
 *   - `-c core.hooksPath=/dev/null` stops the hook files. It does NOT stop config hooks: `hook.<name>.command` with a
 *     `hook.<name>.event` still ran.
 *   - Config hooks are turned off one by one, by name, with `hook.<name>.enabled=false` and an empty
 *     `hook.<name>.event` (which resets the event list). The names are read first with `git config -z --get-regexp`.
 *     They go in through GIT_CONFIG_COUNT/KEY_n/VALUE_n, not `-c`: `-c` splits at the first "=", so a hook named
 *     `we=ird` slipped past `-c 'hook.we=ird.enabled=false'` and ran. The environment form takes any name.
 *   - If the names cannot be read, the command does not run. Not knowing is never the same as "no hooks".
 *
 * A repo can opt in to running its hooks on a push, and only a push (`policy.build.repos[r].hooks: "approved"`): the
 * card carries `hooksFingerprint`, and the push recomputes it and refuses on any difference (src/tools/git-write.ts).
 * `runHooks` below is that one door. `test/git-hooks.test.mjs` fails if a git command in src/ is spawned anywhere
 * but this file.
 *
 * Not covered, and not hooks: other config that runs a program (`core.fsmonitor`, `filter.<x>.clean`, `core.sshCommand`,
 * a credential helper). Recorded in PLAN-open-work.
 */
import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

/** git's own reading of "no hooks directory": a path that is not a directory, so no hook file is ever found there. */
const NO_HOOKS = "core.hooksPath=/dev/null";

/** `git config --get-regexp` exits 1 when nothing matched, which here is the known answer "no config hooks". */
const NO_MATCH = 1;

/**
 * How much of a hooks folder is read before the answer is "unknown" (and the push refused). `classify` fingerprints
 * whatever repo a push names, synchronously, before any gate, so a `core.hooksPath` pointed at a big tree or a link
 * loop must not stall the dashboard. A real hooks folder is a dozen small scripts; Husky's is one level deep.
 */
const MAX_HOOK_DEPTH = 6;
const MAX_HOOK_FILES = 500;
const MAX_HOOK_BYTES = 16 * 1024 * 1024;

export interface GitOptions {
  /** Added to the environment, e.g. a throwaway GIT_INDEX_FILE. */
  env?: NodeJS.ProcessEnv;
  maxBuffer?: number;
  /**
   * Let the repository's hooks run. Only `git_write push` in a repo whose policy says `hooks: "approved"` passes this,
   * and only after the hooks have been fingerprinted and found equal to the approved card.
   */
  runHooks?: true;
  timeout?: number;
}

/**
 * The environment a git child gets: ours, the caller's additions, and none of the inherited command-line config.
 * GIT_CONFIG_PARAMETERS and GIT_CONFIG_COUNT are where `-c` and its environment form live; one inherited from whatever
 * started the dashboard could switch a hook back on after ours, since the last value read wins.
 */
const baseEnv = (extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const k of Object.keys(env)) {
    if (k === "GIT_CONFIG_PARAMETERS" || k === "GIT_CONFIG_COUNT" || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete env[k];
  }
  return env;
};

/** The arguments that read every `hook.*` entry git would honour here (all scopes, includes followed). */
const configArgs = (repo: string): string[] => ["-C", repo, "-c", NO_HOOKS, "config", "-z", "--get-regexp", "^hook\\."];

/** Exit 1 is "no match"; anything else (not a repo, bad config, git missing) is unknown and throws. */
const noMatch = (err: any): boolean => err?.status === NO_MATCH || err?.code === NO_MATCH;

/**
 * The friendly names of the config hooks in `git config -z --get-regexp` output. Each entry is `key\nvalue\0`, and a
 * key is `hook.<name>.<variable>` where the name may itself hold dots, spaces or "=", so it is everything between the
 * first and the last dot.
 */
export const configHookNames = (raw: string): string[] => {
  const names = new Set<string>();
  for (const entry of raw.split("\0")) {
    const key = entry.split("\n", 1)[0] ?? "";
    const last = key.lastIndexOf(".");
    if (!key.startsWith("hook.") || last <= "hook".length) continue;
    names.add(key.slice("hook.".length, last));
  }
  return [...names].sort();
};

/** GIT_CONFIG_COUNT entries that turn each named config hook off. Both keys, so neither alone has to be right. */
const disabling = (names: string[]): NodeJS.ProcessEnv => {
  const pairs: [string, string][] = names.flatMap((n): [string, string][] => [
    [`hook.${n}.enabled`, "false"],
    [`hook.${n}.event`, ""],
  ]);
  const env: NodeJS.ProcessEnv = { GIT_CONFIG_COUNT: String(pairs.length) };
  pairs.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
};

const readConfigHooks = async (repo: string, env: NodeJS.ProcessEnv): Promise<string> => {
  try {
    const { stdout } = await execFileP("git", configArgs(repo), { env, maxBuffer: 2_000_000, timeout: 15_000 });
    return String(stdout ?? "");
  } catch (err) {
    if (noMatch(err)) return "";
    throw new Error(`could not read ${repo}'s hook config, so git was not run: ${(err as Error)?.message ?? err}`);
  }
};

const readConfigHooksSync = (repo: string, env: NodeJS.ProcessEnv): string => {
  try {
    return execFileSync("git", configArgs(repo), { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 });
  } catch (err) {
    if (noMatch(err)) return "";
    throw new Error(`could not read ${repo}'s hook config, so git was not run: ${(err as Error)?.message ?? err}`);
  }
};

/** One git subcommand in `repo`, hooks off unless `runHooks`. Resolves to trimmed stdout; rejects as execFile does. */
export const git = async (repo: string, args: string[], opts: GitOptions = {}): Promise<string> => {
  const env = baseEnv(opts.env);
  const argv = opts.runHooks ? ["-C", repo, ...args] : ["-C", repo, "-c", NO_HOOKS, ...args];
  const childEnv = opts.runHooks ? env : { ...env, ...disabling(configHookNames(await readConfigHooks(repo, env))) };
  const { stdout } = await execFileP("git", argv, { env: childEnv, maxBuffer: opts.maxBuffer ?? 8_000_000, timeout: opts.timeout ?? 60_000 });
  return String(stdout ?? "").trim();
};

/** The same, synchronous, for the callers that must be (a tool's `classify`). Hooks are always off here. */
export const gitSync = (repo: string, args: string[], opts: { env?: NodeJS.ProcessEnv; timeout?: number } = {}): string => {
  const env = baseEnv(opts.env);
  const childEnv = { ...env, ...disabling(configHookNames(readConfigHooksSync(repo, env))) };
  const out = execFileSync("git", ["-C", repo, "-c", NO_HOOKS, ...args], {
    encoding: "utf8",
    env: childEnv,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: opts.timeout ?? 5000,
  });
  return String(out ?? "").trim();
};

export interface HooksFingerprint {
  /** SHA-256, hex, over the hooks folder's path and every file in it, and the `hook.*` config. */
  digest: string;
  /** What would run, for the card: the hook files that are executable and not samples, then `hook.<name>` entries. */
  hooks: string[];
}

/**
 * What hooks this repo would run, as one digest (M0.10). Synchronous because `checkPolicy` is.
 *
 * The folder is the one git would use (`--git-path hooks` follows `core.hooksPath`), and every file under it is
 * hashed by name, executable bit and bytes, samples included: hashing more than runs costs nothing, and deciding
 * which files "count" is where a mistake would hide. A folder that does not exist is a known "no hook files". Any
 * other failure (a file that cannot be read, a dangling link, something that is not a file) throws, so the push is
 * refused: unknown never counts as no hook.
 *
 * The config part is the raw `git config -z --get-regexp '^hook\.'`, so a new `hook.<name>.command` changes the digest.
 * A config hook's command can name a script elsewhere, whose bytes are not in it; `hooks: "approved"` is the owner
 * saying they trust what that config names.
 */
export const hooksFingerprint = (repo: string): HooksFingerprint => {
  const env = baseEnv();
  const config = readConfigHooksSync(repo, env);
  // Asked WITHOUT our `core.hooksPath=/dev/null`, or git answers "/dev/null" and every hook file goes unseen (the
  // first version did exactly that, and test/git-hooks.test.mjs caught it). rev-parse runs no hook; config hooks are
  // still turned off for it, as for every other command.
  const dir = execFileSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-path", "hooks"], {
    encoding: "utf8",
    env: { ...env, ...disabling(configHookNames(config)) },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 5000,
  }).trim();
  if (!dir) throw new Error(`git did not say where ${repo}'s hooks are`);

  const lines: string[] = [];
  const hooks: string[] = [];
  let bytes = 0;
  const walk = (abs: string, rel: string, depth: number): void => {
    if (depth > MAX_HOOK_DEPTH) throw new Error(`${abs} is nested too deep to read`);
    let entries: string[];
    try {
      entries = fs.readdirSync(abs).sort();
    } catch (err: any) {
      // Only the top folder may be absent: git looks for `<dir>/<hook>` and finds nothing, so no hook file runs.
      if (depth === 0 && (err?.code === "ENOENT" || err?.code === "ENOTDIR")) return;
      throw err;
    }
    for (const name of entries) {
      const full = path.join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = fs.statSync(full); // follows links: what git would execute is the target
      if (st.isDirectory()) {
        lines.push(`dir\0${r}`);
        walk(full, r, depth + 1);
      } else if (st.isFile()) {
        bytes += st.size;
        if (lines.length >= MAX_HOOK_FILES || bytes > MAX_HOOK_BYTES) throw new Error(`${dir} holds more than a hooks folder should; not read`);
        const exec = (st.mode & 0o111) !== 0;
        const sha = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
        lines.push(`file\0${r}\0${exec ? "x" : "-"}\0${sha}`);
        if (depth === 0 && exec && !name.endsWith(".sample")) hooks.push(name);
      } else {
        throw new Error(`${full} is not a regular file`);
      }
    }
  };
  walk(dir, "", 0);

  const digest = crypto
    .createHash("sha256")
    .update(`hooks-dir\0${dir}\n${lines.join("\n")}\nconfig\0${config}`)
    .digest("hex");
  return { digest, hooks: [...hooks, ...configHookNames(config).map((n) => `hook.${n}`)] };
};
