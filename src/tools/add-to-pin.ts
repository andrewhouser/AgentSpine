/**
 * For a tool that only learns what it returned while it runs: add that to its run's pin (src/sensitivity.ts).
 *
 * A `privateOutput` declaration is decided from the arguments. Two tools cannot know from those whether what
 * they return holds a sealed source (M1.4): `memory_recall` (a recalled memory written by a sealed run) and
 * `find_past_output` (a hit from a sealed past run). Each calls this with what it saw, before returning, so the
 * run is sealed before its next model call, the same moment the loop's own pin lands.
 *
 * Imported lazily: sensitivity.ts imports the tool registry, which imports every tool, so a static import here
 * would close that cycle.
 */
import { rootOf } from "../stop.ts";

export const addToPin = async (runId: null | number | undefined, mark: { kinds?: readonly string[]; neverLeaves?: boolean }): Promise<void> => {
  if (runId == null) return;
  const { pinRun } = await import("../sensitivity.ts");
  pinRun(rootOf(runId), mark);
};
