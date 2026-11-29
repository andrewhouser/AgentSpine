/**
 * The builder's check as a stop condition in code (PLAN-open-work section 10, SC8, built 2026-11-29).
 *
 * The builder used to be told, in a sentence, to run the checks and commit when they pass. Nothing held it to that: a
 * run could commit untested code, or say the checks passed when they never ran. A prompt is a request. This is the
 * gate, and it rests on one fact code can see: which exact files were on disk when the declared check exited 0.
 *
 * That fact is a git tree id. It is computed over the whole working folder (tracked and new files, minus what git
 * ignores) through a throwaway index, so the builder's own staging is not touched and does not change the answer.
 *   - A pass counts only when the tree is the same before and after the check. A check that rewrote files tested
 *     something that is no longer there.
 *   - A commit in the builder's clone must have an index equal to the passed tree. Comparing the index, not the
 *     folder, is what stops a partial `add` from committing a mix nobody ran.
 *   - A build run is verified only when ITS OWN pass matches the folder as it ends. An old run's pass on an untouched
 *     checkout says nothing about this one.
 *
 * It applies to a builder's clone only: an AgentSpine checkout that is not the one the service runs from. Other
 * repositories keep `git_write`'s ordinary rules. It is not a sandbox. The check runs the clone's own code, so a
 * change that guts a test still passes it; the person's review of the branch is what catches that.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { BASE } from "./config.ts";
import { kvGet, kvSet } from "./memory/store.ts";
import { isCheckout } from "./protected-paths.ts";

const exec = promisify(execFile);

/** The declared command a builder's clone must pass. A name in policy.build, never a command line. */
export const CHECK_COMMAND = "check";

/** How many times an unverified finish is sent back to the same builder before the run ends as not verified. */
export const MAX_CHECK_RETURNS = 3;

/** What a build run must achieve, fixed when it starts and never taken from the model. */
export interface BuildGoal {
  /** The declared command that must exit 0. */
  command: string;
  /** What the change is for, in the approved proposal's words. */
  goal: string;
  /** The clone it works in. */
  repo: string;
}

interface CheckPass {
  at: string;
  runId: null | number;
  tree: string;
}

const real = (dir: string): string => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
};

/** Whether this folder is a clone the builder works in: an AgentSpine checkout other than the served one. */
export const isBuilderClone = (dir: string, served: string = BASE): boolean =>
  isCheckout(dir) && real(dir).toLowerCase() !== real(served).toLowerCase();

const git = async (repo: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> => {
  const { stdout } = await exec("git", ["-C", repo, ...args], { env, maxBuffer: 8_000_000, timeout: 60_000 });
  return String(stdout ?? "").trim();
};

/** The tree id of everything in the working folder, or null when git cannot say (which never counts as a match). */
export const workingTree = async (repo: string): Promise<null | string> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-tree-"));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, "index") };
  try {
    // Starting from HEAD keeps a tracked file that .gitignore also matches in the answer.
    await git(repo, ["read-tree", "HEAD"], env);
    await git(repo, ["add", "-A", "--", "."], env);
    return (await git(repo, ["write-tree"], env)) || null;
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
};

/** The tree a commit made now would hold. */
const stagedTree = async (repo: string): Promise<null | string> => {
  try {
    return (await git(repo, ["write-tree"])) || null;
  } catch {
    return null;
  }
};

const keyFor = (repo: string, command: string): string => `build-check:${real(repo).toLowerCase()}#${command}`;

const lastPass = (repo: string, command: string): CheckPass | null => {
  try {
    const row = kvGet(keyFor(repo, command));
    const pass = row?.value ? (JSON.parse(row.value) as CheckPass) : null;
    return pass?.tree ? pass : null;
  } catch {
    return null;
  }
};

/**
 * Record how the check ended. Anything but a clean pass over files that did not move clears the record, so a failure
 * after a pass cannot leave the older pass standing.
 */
export const recordCheck = (
  repo: string,
  command: string,
  result: { after: null | string; before: null | string; passed: boolean; runId: null | number },
): boolean => {
  const ok = result.passed && result.before != null && result.before === result.after;
  const pass: CheckPass = { at: new Date().toISOString(), runId: result.runId, tree: ok ? result.before! : "" };
  kvSet(keyFor(repo, command), JSON.stringify(pass));
  return ok;
};

/** Why a commit in this repo must be refused, or null when it may go ahead (or the rule does not apply here). */
export const commitRefusal = async (repo: string, served: string = BASE): Promise<null | string> => {
  if (!isBuilderClone(repo, served)) return null;
  const pass = lastPass(repo, CHECK_COMMAND);
  if (!pass)
    return (
      `the "${CHECK_COMMAND}" command has no pass on record for ${repo}: it never ran, its last run failed, or it ` +
      `changed files while it ran. Run it with run_command, and commit when it passes.`
    );
  const staged = await stagedTree(repo);
  if (staged && staged === pass.tree) return null;
  return (
    `what is staged is not what "${CHECK_COMMAND}" passed on. Stage every change (git_write "add" with no paths); if ` +
    `anything was edited since the check, run it again first.`
  );
};

/** After a commit: whether it holds exactly the files that passed. A repository hook can change them on the way in. */
export const commitMatchesPass = async (repo: string): Promise<boolean> => {
  const pass = lastPass(repo, CHECK_COMMAND);
  try {
    return !!pass && (await git(repo, ["rev-parse", "HEAD^{tree}"])) === pass.tree;
  } catch {
    return false;
  }
};

/** What is missing before this run counts as done, or null when code saw its check pass on the files as they are now. */
export const unverified = async (goal: BuildGoal, runId: number): Promise<null | string> => {
  const pass = lastPass(goal.repo, goal.command);
  if (!pass || pass.runId !== runId) return `"${goal.command}" has not passed in this run, or its last run failed`;
  const now = await workingTree(goal.repo);
  return now && now === pass.tree ? null : `files changed after "${goal.command}" last passed`;
};

/** The finding sent back to the builder, in the conversation that already holds the reasons for its choices. */
export const findingMessage = (goal: BuildGoal, finding: string): string =>
  `Not finished: ${finding}. The goal is: ${goal.goal}. Run "${goal.command}" in ${goal.repo} with run_command, fix ` +
  `what it reports, and finish only after it passes on your last edit. If you cannot get it to pass, finish and say ` +
  `exactly what fails. The run will be recorded as not verified.`;
