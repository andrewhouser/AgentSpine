/**
 * Private output pins the run that read it to the local model.
 *
 * `sensitivity: "private"` already means "only a local provider" (the rail in providers.ts, applied
 * by resolveTier and again at the router's send), but
 * until now only calls that were private on their own, like meeting extraction, passed it. The
 * agent loop did not. A run that called `meeting_list` with a transcript put that transcript
 * in the message history, and the loop's next request carried it to whichever tier the task
 * was sized to, the cloud included if the size was `deep` and a key was set.
 *
 * So a tool declares `privateOutput` (src/types.ts), and once one has run, every later model
 * call in that run is private. The pin is keyed by the ROOT run, so a subagent that read a
 * transcript pins its parent, and a subagent started after the parent read one starts pinned.
 * The summary a child hands back is a report about what it read, which is the same material.
 *
 * The pin is also recorded on the root run's row (`runs.private`), because what a pinned run asked,
 * answered and read stays private after it ends: the search over past runs withholds it from any
 * run that is not itself pinned (PLAN-open-work section 13, H4).
 *
 * A pin can also be SEALED (M1.4, PLAN-open-work section 22): the run holds material from a project
 * marked "never leaves", so its calls carry `neverLeaves` as well, which no acceptance (M1.10) unlocks.
 * Sealing is sticky for the root run like the pin, and implies it.
 *
 * And a pin holds KINDS (M1.10): which kinds of private source are in the run (mail, calendar, files,
 * meetings, sources, memories, profile, pictures; src/source-kinds.ts). A home may accept a cloud provider for some kinds,
 * and the rail lets a pinned call go there only when every kind in the run is accepted. A pin that does
 * not say what it is records `unknown`, which nothing accepts: so every pin from before M1.10, and every
 * tool that only says `privateOutput: true`, stays exactly as local as it was.
 *
 * The pin, seal and kinds are written down on the root run (`runs.pin`) and, through the runner's watcher,
 * on the thread (`conversations.pin`), so a later turn and the search over past runs know all three.
 */
import { markRunPrivate } from "./memory/store.ts";
import type { PinRecord } from "./memory/store.ts";
import { UNKNOWN_KIND } from "./source-kinds.ts";
import { registry } from "./tools/index.ts";
import type { PrivateMark } from "./types.ts";

/** What a pin adds: the kinds of source (none said is `unknown`) and whether it seals. */
export interface RunMark {
  kinds?: readonly string[];
  neverLeaves?: boolean;
}

interface Pin {
  kinds: Set<string>;
  neverLeaves: boolean;
}
/** Root runs that are pinned, with what they hold. */
const pins = new Map<number, Pin>();
/** Called when a root run's pin starts or grows. The runner uses it to mark the conversation local-only. */
const watchers = new Map<number, (pin: PinRecord) => void>();

const snapshot = (p: Pin): PinRecord => ({ kinds: [...p.kinds].sort(), neverLeaves: p.neverLeaves });

/** Run `fn` when `rootRunId` is (or already was) pinned, and again whenever its pin grows. Dropped by releaseRun. */
export const watchPin = (rootRunId: null | number, fn: (pin: PinRecord) => void): void => {
  if (rootRunId == null) return;
  watchers.set(rootRunId, fn);
  const p = pins.get(rootRunId);
  if (p) fn(snapshot(p));
};

/** A declaration's answer as a mark: null for not private, `{}` for private of an unknown kind. */
export const markOf = (decl: PrivateMark | undefined): null | RunMark => (decl === true ? {} : decl ? decl : null);

/**
 * What a call to `tool` adds to its run's pin, or null when its output is not private. Unknown tools are
 * not private. A declaration that throws cannot tell, so the run is sealed: the strictest answer.
 */
export const outputMark = (tool: string, args: unknown, projectId: null | number): null | RunMark => {
  const decl = registry[tool]?.privateOutput;
  if (typeof decl === "function") {
    try {
      return markOf(decl(args, { projectId }));
    } catch {
      return { neverLeaves: true };
    }
  }
  return markOf(decl);
};

/** Whether a call to `tool` returns material that must stay local. */
export const outputIsPrivate = (tool: string, args: unknown, projectId: null | number): boolean => outputMark(tool, args, projectId) !== null;

/**
 * Tools that can return private material, for the learners that only see the audit log and
 * cannot tell which calls were. A per-call tool counts whole: when in doubt, local.
 */
export const privateOutputTools = (): string[] =>
  Object.values(registry)
    .filter((t) => t.privateOutput)
    .map((t) => t.name);

/** Pin a root run (or add to its pin): private from here on, holding `mark.kinds`, sealed if `mark.neverLeaves`. */
export const pinRun = (rootRunId: null | number, mark: RunMark = {}): void => {
  if (rootRunId == null) return;
  let p = pins.get(rootRunId);
  const before = p ? JSON.stringify(snapshot(p)) : null;
  if (!p) {
    p = { kinds: new Set(), neverLeaves: false };
    pins.set(rootRunId, p);
  }
  for (const k of mark.kinds?.length ? mark.kinds : [UNKNOWN_KIND]) p.kinds.add(k);
  // A run already pinned for mail can still be sealed by a marked project later, or gain calendar.
  if (mark.neverLeaves) p.neverLeaves = true;
  const now = snapshot(p);
  if (before === JSON.stringify(now)) return;
  // Written down as well as held in memory: the map above is emptied when the run ends, and the
  // search over past runs (store.searchPastRuns) must still know, months later, that this run's
  // text is private, and whether it is sealed. Its own try, so a failed write neither undoes the pin nor skips the watcher.
  try {
    markRunPrivate(rootRunId, now);
  } catch (err) {
    console.warn(`[sensitivity] could not record the pin on run ${rootRunId}: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    watchers.get(rootRunId)?.(now);
  } catch (err) {
    // Bookkeeping must never undo the pin: the run is already local.
    console.warn(`[sensitivity] pin watcher failed: ${err instanceof Error ? err.message : String(err)}`);
  }
};
export const isPinned = (rootRunId: null | number): boolean => rootRunId != null && pins.has(rootRunId);
/** Whether the run's pin is sealed by a project marked "never leaves" (M1.4). */
export const isSealed = (rootRunId: null | number): boolean => rootRunId != null && pins.get(rootRunId)?.neverLeaves === true;
/** The pin as recorded, or null when the run is not pinned. */
export const pinOf = (rootRunId: null | number): null | PinRecord => {
  const p = rootRunId == null ? undefined : pins.get(rootRunId);
  return p ? snapshot(p) : null;
};

export type Rail = { kinds?: readonly string[]; neverLeaves?: true; sensitivity?: "private" };
/** The rail a pin means for a model call: nothing, private with its kinds, or sealed. */
export const railOf = (pin: null | RunMark): Rail =>
  pin == null
    ? {}
    : pin.neverLeaves
      ? { neverLeaves: true, sensitivity: "private" }
      : { kinds: pin.kinds?.length ? [...pin.kinds] : [UNKNOWN_KIND], sensitivity: "private" };
/** The route options for a run's next model call: nothing, private with its kinds, or private and never-leaves. */
export const railFor = (rootRunId: null | number): Rail => railOf(pinOf(rootRunId));
/** Called when the root run ends, so the map does not grow for the life of the server. */
export const releaseRun = (rootRunId: null | number): void => {
  if (rootRunId == null) return;
  pins.delete(rootRunId);
  watchers.delete(rootRunId);
};
