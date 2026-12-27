import { tagUntrusted } from "../audit.ts";
import { getRun } from "../memory/store.ts";
import { focusBoard, saveGoal } from "../focus.ts";
import type { Tool } from "../types.ts";

export const focusReview: Tool = {
  name: "focus_review",
  description:
    "Read saved goals, interests, progress, due check-ins and current work with prepared drafts. Use for priorities, goal conversations, coaching, CX leadership, project changes and Today ideas. Pass id for one item.",
  argsSchema: '{ "id"?: string }',
  privateOutput: { neverLeaves: true },
  classify: () => ({ target: "focus", summary: "Review goals and current work", reversibility: "reversible" }),
  checkPolicy: () => ({ allowed: true, reason: "Owner's focus board" }),
  run: async (a, ctx) => {
    const board = focusBoard();
    const project = ctx?.run?.projectId;
    const scheduled = ctx?.runId != null && getRun(ctx.runId)?.kind === "schedule";
    const ideas = board.ideas
      .filter((i) => !scheduled || i.kind === "project" || i.kind === "review" || i.due)
      .filter((i) => project == null || i.project === project || i.kind === "goal" || i.kind === "interest")
      .filter((i) => !a?.id || i.id === a.id || i.topic === a.id)
      .slice(0, a?.id ? 1 : 3)
      .map((i) => ({ ...i, source: i.source.slice(0, a?.id ? 4000 : 900) }));
    // An unattended summary should not reintroduce dismissed items from the
    // goal manager or turn a guessed interest into a phone notification.
    const goals = board.goals
      .filter((g) => !scheduled || ideas.some((i) => i.topic === g.id && i.due))
      .filter((g) => (a?.id ? g.id === a.id || ideas.some((i) => i.topic === g.id) : g.status === "active"))
      .slice(0, 10)
      .map((g) => ({ ...g, history: g.history.slice(0, a?.id ? 3 : 1) }));
    return tagUntrusted("owner goals and project evidence", JSON.stringify({ goals, ideas }));
  },
};
export const goalSave: Tool = {
  name: "goal_save",
  description:
    "Propose saving a goal or enduring interest only when the person asks. Requires approval. For progress or edits read focus_review and include id and version. Priority 1 highest to 3 lowest. days is check-in cadence (1–90, default 7). progress records a note and schedules next check. check overrides next date.",
  argsSchema:
    '{ "kind"?: "goal"|"interest", "title"?: string, "id"?: string, "version"?: number, "next"?: string, "priority"?: number, "days"?: number, "progress"?: string, "check"?: "YYYY-MM-DD", "status"?: "active"|"done"|"paused" }',
  // Only an acknowledgement and the new version, never stored goal text.
  privateOutput: false,
  classify: (a) => ({
    target: "focus",
    summary:
      "Save " +
      (a?.kind === "interest" ? "interest" : "goal") +
      " · " +
      String(a?.title ?? a?.progress ?? a?.id ?? "").slice(0, 140),
    reversibility: "irreversible",
    alwaysConfirm: true,
  }),
  checkPolicy: (_p, _a, run) => ({ allowed: !run || run.conversational, reason: "Only propose changes in a conversation." }),
  run: async (a, ctx) => {
    if (ctx?.queuedByRunId == null) return "ERROR: Goal changes need approval.";
    const goal = saveGoal(a);
    return "Saved " + goal.kind + " " + goal.id + " (version " + goal.version + ").";
  },
};
