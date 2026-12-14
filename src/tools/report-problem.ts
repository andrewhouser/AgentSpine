/**
 * report_problem: an unattended run's way to say that the task or its setup is broken.
 *
 * A 3am schedule that finds a missing file, a credential that no longer works or a tool that answers with nothing
 * has no one to tell. Before this it either wrote the trouble into its summary, where it reads like a result, or
 * worked around it quietly. Anthropic's harness write-up (2026-12-08) found that reports like these turn up harness
 * bugs nobody knew were there. So the run gets one plain tool: the report is kept with the run as a note, shown on
 * the run page beside "paused" and "stopped at its budget", and nothing else happens.
 *
 * Only for runs nobody is watching: a chat turn has a person to say it to, so `settingTools` in src/agent.ts
 * leaves this out there. Writing a note changes nothing outside the ledger, so it needs no policy entry, the same as
 * harness_status. The text is the model's own words and may echo a page it read, so it is shown as plain text only.
 */
import { addRunNote, runNotes } from "../memory/store.ts";
import { publish } from "../events.ts";
import type { ClassifiedAction, Policy, PolicyDecision, Tool } from "../types.ts";

/** What a report is about. A short fixed list, so the run page and a later count can group them. */
export const PROBLEM_AREAS = ["missing", "credential", "tool", "instructions", "other"] as const;
export type ProblemArea = (typeof PROBLEM_AREAS)[number];

/** Long enough for a path and an error line; a report is a pointer, not a log. */
export const PROBLEM_MAX_CHARS = 500;
/** Per run. A run that keeps reporting is stuck, and the third note already says so. */
export const PROBLEMS_PER_RUN = 3;

export const reportProblem: Tool = {
  name: "report_problem",
  // Stated, not left out (M1.15): what this returns is none of the private kinds, so the run stays as it was.
  privateOutput: false,
  description:
    "Tell the user that something about this task or its setup is broken, so they can fix it: a file or folder the " +
    "task expects is missing, a sign-in or key no longer works, a tool returned nothing or an error that is not " +
    "about your input, or the instructions contradict each other or cannot be followed. It records a note with this " +
    "run and does nothing else. Then carry on with whatever part of the task still works. Not for ordinary results " +
    "or for a search that simply found nothing.",
  argsSchema: `{"area": "${PROBLEM_AREAS.join('" | "')}", "problem": "what is wrong, naming the file, tool or error"}`,
  classify: (): ClassifiedAction => ({ reversibility: "reversible", summary: "Note a problem with this run", target: "run notes" }),
  checkPolicy: (_p: Policy): PolicyDecision => ({ allowed: true, reason: "keeps a note with the run's own record" }),
  run: async (args, ctx) => {
    const problem = String(args?.problem ?? "").trim();
    if (!problem) return 'Nothing recorded: say what is wrong in "problem".';
    const area: ProblemArea = (PROBLEM_AREAS as readonly string[]).includes(String(args?.area)) ? (args.area as ProblemArea) : "other";
    const runId = ctx.runId ?? null;
    if (runId == null) return "Nothing recorded: this call has no run to keep the note with.";
    // Counted from the run's own notes, not a map in memory, so nothing grows with every run the server ever saw.
    if (runNotes(runId).filter((n) => n.kind === "problem").length >= PROBLEMS_PER_RUN) {
      return `Not recorded: this run has already reported ${PROBLEMS_PER_RUN} problems. Finish with what you have.`;
    }
    const text = problem.length > PROBLEM_MAX_CHARS ? `${problem.slice(0, PROBLEM_MAX_CHARS - 1)}…` : problem;
    addRunNote(runId, "problem", { area, text });
    publish(runId, { area, text, type: "problem" });
    return "Recorded with this run for the user to see. Carry on with what still works.";
  },
};
