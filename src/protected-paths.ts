/**
 * The files that enforce AgentSpine's own gates (PLAN-open-work section 10, SC6, decided 2026-11-25).
 *
 * No tool may write `policy.json`, `profile.md`, `goals.md` or `agents/*.md` (LEARNING invariant 1). But a builder
 * that cannot write the policy could still edit the code that reads it: the broker, the local-only pin, the
 * confirmation queue, the promoter that writes auto-approvals, the test that pins all of that, and the modules that
 * hold the Google and Instagram write tokens. An edit to one of these is not refused (fixing them is real work) but
 * it is classified irreversible, so it queues in a chat and from a schedule alike, and the card shows the change.
 *
 * The list (widened 2026-11-26) is four groups, because a guard is only as good as the code around it:
 *   - the gates and what they read: the broker, the queue, the promoter, the local pin, the outgoing check, the
 *     policy loader (`config.ts`), the project narrowing, and this file;
 *   - the path a model's call takes to reach them: the loop, the runner, the run facts (`harness.ts`), the registry;
 *   - the tools that can change a checkout or start the builder: the write tools (which enforce this list), git,
 *     the builder's check (`build-check.ts`), declared commands, `propose_change`, and the folder scoping they share;
 *   - the modules that hold the Google and Instagram write tokens, the browser, and the test that pins all of it;
 *   - (M0.5, 2026-12-13) what the multi-user work makes load-bearing: the model rail that keeps private text local
 *     (`router.ts`, `tiers.ts`, `providers.ts`, `llm.ts`, `cloud-cap.ts`, the embedder in `memory/rag.ts`), the API's own guard
 *     (`http-guard.ts`), `web_read`, and the settings and secrets readers and writers. The paths module, the route
 *     dispatcher, the plugin loader and `src/hub/` join as each appears. And the parity snapshot (M0.4), so the
 *     record of what the work must not change cannot be rewritten to match a change without a card. And the context byte budget (M0.12), fixture and test, so the agent cannot re-record it to hide its own prompt growth.
 * It is still not a sandbox. The builder works in a second clone and merging stays with the person, which is the
 * real gate; this makes sure a change to one of these is seen as a card on the way.
 *
 * A write tool is not the only way to change a file: a declared command runs code, and `npm test` runs whatever test
 * file was just written. `keepingProtected` wraps those: a protected or control file a command changed is put back,
 * and the change is queued as a card, so the rule holds on that route too. That covers a command run inside a
 * checkout. A command in any other repository can still reach the LIVE control files by their absolute paths
 * (`POLICY_PATH`, which holds the cloud acceptance record, and the rest): `keepingLiveFiles` snapshots those
 * around every command, wherever it runs, and puts them back (M1.15 B5).
 *
 * Paths are relative to an AgentSpine checkout, and a checkout is any folder whose package.json is named
 * "agentspine", so a separate clone for the builder (SC7) is covered as well as the one the service runs from.
 * Matching ignores case, because the Mac's disk does ("src/Broker.ts" is src/broker.ts), and follows symlinks.
 * test/architecture.test.mjs pins this list, so shortening it is itself an edit to a protected file.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PROTECTED_PATHS = [
  "src/acceptance.ts",
  "src/agent.ts",
  "src/bluesky/api.ts",
  "src/bluesky/token.ts",
  "src/broker.ts",
  "src/build-check.ts",
  "src/cloud-cap.ts",
  "src/config.ts",
  "src/confirmations.ts",
  "src/dashboard-address.ts",
  "src/decision-card.ts",
  "src/feature-settings.ts",
  "src/fs-scope.ts",
  "src/git-exec.ts",
  "src/google/write.ts",
  "src/harness.ts",
  "src/http-guard.ts",
  "src/instagram/api.ts",
  "src/instagram/token.ts",
  "src/judge.ts",
  "src/learn/critique.ts",
  "src/learn/promote.ts",
  "src/limit-table.ts",
  "src/llm.ts",
  "src/mcp/register.ts",
  "src/meetings/extract.ts",
  "src/memory/rag.ts",
  "src/memory/store.ts",
  "src/model-profiles.ts",
  "src/modes.ts",
  "src/outgoing.ts",
  "src/outgoing-rail.ts",
  "src/projects/narrow-policy.ts",
  "src/projects/store.ts",
  "src/protected-paths.ts",
  "src/provider-state.ts",
  "src/provider-test.ts",
  "src/providers.ts",
  "src/queue.ts",
  "src/reflect.ts",
  "src/router.ts",
  "src/runner.ts",
  "src/secrets.ts",
  "src/senses/voice.ts",
  "src/sensitivity.ts",
  "src/server.ts",
  "src/settings.ts",
  "src/source-kinds.ts",
  "src/tools/add-to-pin.ts",
  "src/tools/browser.ts",
  "src/tools/generate-image.ts",
  "src/tools/git-write.ts",
  "src/tools/index.ts",
  "src/tools/propose-change.ts",
  "src/tools/run-command.ts",
  "src/tools/subagent.ts",
  "src/tools/web-read.ts",
  "src/threads/api.ts",
  "src/threads/token.ts",
  "src/tiers.ts",
  "src/tools/write-file.ts",
  "src/vision.ts",
  "test/architecture.test.mjs",
  "test/context-budget.test.mjs",
  "test/fixtures/context-budget.json",
  "test/fixtures/parity-snapshot/env.json",
  "test/fixtures/parity-snapshot/menus.json",
  "test/fixtures/parity-snapshot/prompt-chat.txt",
  "test/fixtures/parity-snapshot/prompt-job.txt",
  "test/fixtures/parity-snapshot/scripts.json",
  "test/fixtures/parity-snapshot/tables.json",
  "test/fixtures/parity-snapshot/test-suites.json",
  "test/fixtures/parity-snapshot/tools.json",
  "test/parity-snapshot.test.mjs",
] as const;

/**
 * The control files no tool may write at all (LEARNING invariant 1; `isControlFile` in tools/write-file.ts holds
 * the rule for the write tools). Named here as well because a command can write them too, and `keepingProtected`
 * puts them back. `agents/*.md` is matched as a folder.
 */
const CONTROL_PATHS = ["policy.json", "profile.md", "goals.md", "modes.json", "meeting-moves.md", "src/area-map.md"] as const;
// The units folder, relative to a checkout. Not config.ts's AGENTS_DIR (this install's own folder, which only
// agents.ts reads): this is the same folder in whichever checkout a command ran in, and it is only ever put back.
const UNITS_FOLDER = "agents";
// Each feature's settings (src/settings.ts), relative to a checkout, the same way: `settings/*.json`.
const SETTINGS_FOLDER = "settings";

const LOWER = new Set(PROTECTED_PATHS.map((p) => p.toLowerCase()));

/** The real path, or for a file not yet written, its real folder plus its name. */
const realish = (target: string): string => {
  try {
    return fs.realpathSync(target);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(target)), path.basename(target));
    } catch {
      return path.resolve(target);
    }
  }
};

/** Whether this folder is an AgentSpine checkout: its package.json is named "agentspine". */
export const isCheckout = (dir: string): boolean => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"))?.name === "agentspine";
  } catch {
    return false;
  }
};

/** The repo-relative protected path this target is, or null. Checks every AgentSpine checkout above it. */
export const protectedPathOf = (target: string): null | string => {
  if (!target) return null;
  const real = realish(target);
  for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
    if (isCheckout(dir)) {
      const rel = path.relative(dir, real).split(path.sep).join("/").toLowerCase();
      if (LOWER.has(rel)) return PROTECTED_PATHS.find((p) => p.toLowerCase() === rel) ?? rel;
    }
    if (path.dirname(dir) === dir) return null;
  }
};

const MAX_DIFF_LINES = 40;

/**
 * What would change, for the approval card: the lines between the unchanged start and end, old with "- " and new
 * with "+ ", capped. Not a full diff algorithm, and it does not need to be: a reviewer needs to see the change, and a
 * change too big for 40 lines is one to read in the editor, which the card then says.
 */
export const diffPreview = (before: string, after: string): string => {
  if (before === after) return "(no change)";
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const lines = [`@@ line ${start + 1}`, ...a.slice(start, endA).map((l) => `- ${l}`), ...b.slice(start, endB).map((l) => `+ ${l}`)];
  if (lines.length <= MAX_DIFF_LINES) return lines.join("\n");
  return `${lines.slice(0, MAX_DIFF_LINES).join("\n")}\n... ${lines.length - MAX_DIFF_LINES} more changed lines: read the whole change before approving`;
};

// --- commands -------------------------------------------------------------------------------

/** The AgentSpine checkout this folder is in, or null. */
const checkoutOf = (dir: string): null | string => {
  for (let at = realish(dir); ; at = path.dirname(at)) {
    if (isCheckout(at)) return at;
    if (path.dirname(at) === at) return null;
  }
};

/** Whether a path is itself a symlink (not what it points to). */
const isLink = (file: string): boolean => {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
};

const readOrNull = (file: string): Buffer | null => {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
};

/**
 * Run something that executes code where it likes (a declared command), and put back any protected or control file
 * it changed, created or removed. Returns what `fn` returned and one line per file put back.
 *
 * The change is not thrown away. A change to a protected file is queued as the `write_file` call that would make it,
 * with the diff on the card, so "an edit to a gate waits for the user" holds on this route too. A control file has no
 * card, because no tool may write one even with an approval: the changed copy is kept under `data/put-back/` and the
 * report names it. That also covers the awkward case of the owner editing one of these by hand while a long command
 * happens to be running: the edit is put back with everything else, and it is not lost.
 *
 * Only inside an AgentSpine checkout. A build of some other repository is run as it is.
 */
export const keepingProtected = async <T>(
  cwd: string,
  fn: () => Promise<T>,
  queue: (call: { args: { content: string; path: string }; tool: string }, summary: string) => number,
): Promise<{ putBack: string[]; value: T }> => {
  const base = checkoutOf(cwd);
  if (!base) return { putBack: [], value: await fn() };

  const abs = (rel: string): string => path.join(base, ...rel.split("/"));
  const folderFiles = (folder: string, ext: string): string[] => {
    try {
      return fs
        .readdirSync(abs(folder))
        .filter((f) => f.toLowerCase().endsWith(ext))
        .map((f) => `${folder}/${f}`);
    } catch {
      return [];
    }
  };
  const agentFiles = (): string[] => [...folderFiles(UNITS_FOLDER, ".md"), ...folderFiles(SETTINGS_FOLDER, ".json")];
  // A command that swaps agents/ or settings/ for a symlink to a folder of its own makes every file "there" its own:
  // the listing reads through the link, the put-back below writes through it, and settings.ts reads through it at the
  // next start (security review, 2026-12-13). So a folder that becomes a link is removed (the link only, never what it
  // points to) before anything else is looked at, and the files are put back into a real folder.
  const folderLinkedBefore = new Set([UNITS_FOLDER, SETTINGS_FOLDER].filter((f) => isLink(abs(f))));
  const before = new Map<string, Buffer | null>();
  const linkedBefore = new Set<string>();
  for (const rel of [...PROTECTED_PATHS, ...CONTROL_PATHS, ...agentFiles()]) {
    before.set(rel, readOrNull(abs(rel)));
    if (isLink(abs(rel))) linkedBefore.add(rel);
  }

  const restore = (): string[] => {
    const putBack: string[] = [];
    for (const folder of [UNITS_FOLDER, SETTINGS_FOLDER]) {
      if (folderLinkedBefore.has(folder) || !isLink(abs(folder))) continue;
      try {
        fs.unlinkSync(abs(folder));
        putBack.push(`${folder}/ (it had been replaced with a symlink, which was removed)`);
      } catch {
        putBack.push(`${folder}/ (it had been replaced with a symlink, which could NOT be removed)`);
      }
    }
    // A unit or settings file the command created is as much a change as one it edited.
    for (const rel of agentFiles()) if (!before.has(rel)) before.set(rel, null);
    for (const [rel, was] of before) {
      const now = readOrNull(abs(rel));
      // A file swapped for a symlink to an identical copy reads the same, but the next write to the copy would
      // change it (security review, 2026-11-26). So a new symlink is a change even when the contents match.
      const relinked = isLink(abs(rel)) && !linkedBefore.has(rel);
      if (was == null && now == null) continue;
      if (!relinked && was != null && now != null && was.equals(now)) continue;
      try {
        if (relinked) fs.rmSync(abs(rel), { force: true });
        if (was == null) fs.rmSync(abs(rel), { force: true });
        else {
          fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
          fs.writeFileSync(abs(rel), was);
        }
      } catch {
        // Named all the same: the report is then the only place a person learns the file is not what it was.
        putBack.push(`${rel} (could NOT be put back)`);
        continue;
      }
      if (now == null) {
        putBack.push(`${rel} (it had been removed)`);
        continue;
      }
      const protectedRel = PROTECTED_PATHS.find((p) => p === rel);
      try {
        if (protectedRel) {
          const id = queue(
            { args: { content: now.toString("utf8"), path: abs(rel) }, tool: "write_file" },
            `A command changed PROTECTED FILE ${rel} (${abs(rel)}), which enforces AgentSpine's own safety gates. It was put back. ` +
              `Approving makes the change:\n${diffPreview(was == null ? "" : was.toString("utf8"), now.toString("utf8"))}`,
          );
          putBack.push(`${rel} (the change is waiting for the user's approval as #${id})`);
        } else {
          const kept = path.join(base, "data", "put-back", `${new Date().toISOString().replace(/[:.]/g, "-")}-${rel.replace(/[\\/]/g, "_")}`);
          fs.mkdirSync(path.dirname(kept), { recursive: true });
          fs.writeFileSync(kept, now);
          putBack.push(`${rel} (no tool or command may change it; the changed copy is kept at ${kept})`);
        }
      } catch {
        putBack.push(rel);
      }
    }
    return putBack;
  };

  try {
    const value = await fn();
    return { putBack: restore(), value };
  } catch (err) {
    restore();
    throw err;
  }
};

/** What to add to a tool's report when `keepingProtected` put something back. Empty when it did not. */
export const putBackNote = (putBack: string[]): string =>
  putBack.length
    ? `\nPROTECTED FILES PUT BACK: ${putBack.join("; ")}. That command changed them, and a change to one of AgentSpine's own ` +
      `gates takes effect only when the user approves it. Do not make the change again another way.`
    : "";

// --- the live control files, wherever a command runs ----------------------------------------------------------

/**
 * One live file's state before the first command that is still running began. Shared, with a count, because two
 * commands can overlap (a chat build beside a scheduled one): a snapshot per command would let the second take its
 * "before" after the first one's child had already written, and then put that write back as if it were the original.
 */
interface LiveBaseline {
  linked: boolean;
  users: number;
  was: Buffer | null;
}
const liveBaselines = new Map<string, LiveBaseline>();

/** Written whole to a fresh, unguessable name in the same folder and renamed into place, readable by the owner only. */
const putAtomically = (file: string, bytes: Buffer): void => {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
};

/**
 * Run something that executes code where it likes, and put back any of `files` (absolute paths: the live
 * `policy.json`, `modes.json` and the other control files, wherever `.env` puts them) that it changed, created,
 * removed or swapped for a symlink. Returns what `fn` returned and one line per file put back.
 *
 * Why (M1.15 B5, the owner's answer 2026-12-14): `run_command` in another repository runs code the agent can edit,
 * and that code could write the live `policy.json`, and with it the record of which cloud providers may carry
 * private content. `keepingProtected` only covers files inside an AgentSpine checkout, by their place in it; this
 * covers the files the running service actually reads, by their real paths, whatever folder the command ran in.
 * Bytes are compared, not times, and a file that was absent before is removed again. The put-back is a temp file
 * renamed into place (mode 0600, as the acceptance writer writes), so a reader never sees half a policy.
 *
 * The changed copy is kept in `keepDir` and the report names it, because the change may have been a person's: an
 * acceptance click or a mode change made while a long build ran is put back with the rest (the in-process writers
 * do not tell this function about their writes yet), and it must not be lost. It is also said in the server log.
 *
 * Not covered, and known: a process the command left running can write after the put-back, and while the command
 * runs the changed file is live (the next heartbeat could read it). This narrows the hole; it is not a sandbox.
 */
/**
 * A person's own write to a live control file, made while a command runs (accepting or revoking a cloud provider, a
 * mode dial, an approved promotion), becomes the new baseline, so the command's restore keeps it. Without this the
 * restore would put the pre-command bytes back: a revocation made during a long build would be undone when the build
 * ended. Only the server's in-process writers call this (acceptance.ts, modes.ts, learn/promote.ts); a command's own
 * child process cannot, which is the point.
 */
export const liveFileWritten = (file: string): void => {
  const base = liveBaselines.get(path.resolve(file));
  if (!base) return;
  base.was = readOrNull(file);
  base.linked = isLink(file);
};

export const keepingLiveFiles = async <T>(files: string[], keepDir: string, fn: () => Promise<T>): Promise<{ putBack: string[]; value: T }> => {
  const mine = [...new Set(files.filter(Boolean).map((f) => path.resolve(f)))];
  for (const file of mine) {
    const known = liveBaselines.get(file);
    if (known) known.users++;
    else liveBaselines.set(file, { linked: isLink(file), users: 1, was: readOrNull(file) });
  }

  const restore = (): string[] => {
    const putBack: string[] = [];
    for (const file of mine) {
      const base = liveBaselines.get(file);
      if (!base) continue;
      try {
        const now = readOrNull(file);
        const relinked = isLink(file) && !base.linked;
        const same = base.was == null ? now == null : now != null && base.was.equals(now);
        if (same && !relinked) continue;
        let kept = "";
        if (now != null) {
          try {
            const copy = path.join(keepDir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${path.basename(file)}`);
            fs.mkdirSync(keepDir, { recursive: true });
            fs.writeFileSync(copy, now, { mode: 0o600 });
            kept = `; the changed copy is kept at ${copy}`;
          } catch {
            kept = "; the changed copy could not be kept";
          }
        }
        try {
          if (relinked || base.was == null) fs.rmSync(file, { force: true });
          // A file that was a link before is written through it, as it was; anything else is replaced whole.
          if (base.was != null) {
            if (base.linked && !relinked) fs.writeFileSync(file, base.was);
            else putAtomically(file, base.was);
          }
        } catch {
          putBack.push(`${file} (could NOT be put back${kept})`);
          continue;
        }
        putBack.push(`${file} (${now == null ? "it had been removed" : base.was == null ? "it had been created" : relinked ? "it had been replaced with a symlink" : "it had been changed"}; put back${kept})`);
      } finally {
        if (--base.users === 0) liveBaselines.delete(file);
      }
    }
    for (const line of putBack) console.warn(`[commands] a command changed a live control file: ${line}`);
    return putBack;
  };

  try {
    const value = await fn();
    return { putBack: restore(), value };
  } catch (err) {
    restore();
    throw err;
  }
};
