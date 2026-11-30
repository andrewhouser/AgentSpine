/**
 * Memory tools exposing the local RAG store to the agent. Both are treated as
 * reversible (they only touch the agent's own local memory), so they auto-run.
 *
 * The exception is a save from a run nobody is watching. It may have just read a hostile page or email, and a memory
 * is recalled by later runs as trusted context, so it waits in the weekly review (learn/lessons.ts). It is held rather
 * than queued as an approval: a routine note must not stall a 3am job or ring the phone.
 */
import { holdMemory, LESSON_LIMITS } from "../learn/lessons.ts";
import { remember, recall } from "../memory/rag.ts";
import type { ClassifiedAction, Policy, PolicyDecision, Tool } from "../types.ts";

const always = (_p: Policy): PolicyDecision => ({ allowed: true, reason: "local memory access" });

export const memorySave: Tool = {
  name: "memory_save",
  description: "Store a durable fact in long-term memory for future runs. From a scheduled run it waits for the user's review first.",
  argsSchema: '{ "text": string, "kind"?: string }',
  classify: (a): ClassifiedAction => ({
    reversibility: "reversible",
    target: "memory",
    summary: `Remember: "${String(a?.text ?? "").slice(0, 80)}"`,
  }),
  checkPolicy: (p) => always(p),
  run: async (a, ctx) => {
    // `preApproved` is a schedule, watcher or heartbeat, and every subagent under one. No `run` at all is a call a
    // person just approved from the queue, which they have read.
    if (ctx?.run?.preApproved && !ctx.run.conversational) {
      return (await holdMemory(String(a?.text ?? ""), ctx.runId ?? null))
        ? "held for the user's weekly review, NOT saved yet: no run can recall it until they keep it. Nothing more to do; do not retry."
        : `not saved: empty, longer than ${LESSON_LIMITS.memoryChars} characters, already known, held or reviewed before, or too many are waiting for review. Do not retry.`;
    }
    const saved = await remember(String(a?.text ?? ""), a?.kind ?? "note", { origin: "tool", runId: ctx?.runId });
    return saved ? "saved to long-term memory." : "not saved: already known (or empty).";
  },
};

export const memoryRecall: Tool = {
  name: "memory_recall",
  // Whole tool, not per row: what it returns can come from a private run, and the declaration is read before the result.
  privateOutput: true,
  description: "Retrieve relevant facts from long-term memory.",
  argsSchema: '{ "query": string, "k"?: number }',
  classify: (a): ClassifiedAction => ({
    reversibility: "reversible",
    target: "memory",
    summary: `Recall: "${String(a?.query ?? "")}"`,
  }),
  checkPolicy: (p) => always(p),
  run: async (a) => {
    // The tracker counts these as uses (section 15, R6); the run is already pinned by `privateOutput` above.
    const hits = await recall(String(a?.query ?? ""), Number(a?.k ?? 5), 0, { private: false });
    return hits.length ? hits.map((h, i) => `${i + 1}. ${h}`).join("\n") : "(no relevant memories)";
  },
};
