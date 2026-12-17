/**
 * `subagent` — delegate a self-contained job to a unit defined in `agents/*.md`.
 *
 * A unit exists only where it does something the caller's own loop cannot: `researcher` keeps
 * fetched pages out of the thread, `inspector` checks work it did not write, `chief` reaches the
 * cloud, and `builder` has its own tool ceiling and step cap. The general-purpose units (`hauler`,
 * `runner`, `tracker`) went on 2026-12-16 after three delegations in about three months (SPEC §12).
 *
 * ## Why delegation is worth anything at all
 *
 * Not the model tier — measured on this hardware the tiers are close enough in latency
 * that switching models saves little (see `tiers.ts`). The real win is **context**. A
 * child runs its own loop and hands back only its summary, so eight pages of fetched web
 * text are read once by the child instead of riding in the parent's context for every
 * remaining step. That is what makes a long research task affordable on a local model.
 *
 * ## Five constraints, and why each exists
 *
 * 1. **It calls `runAgent`, never `runTask`.** `runTask` wraps work in the serial queue
 *    (`queue.ts`), and the parent run is *already holding* that queue — calling it here
 *    would wait forever for a lock the caller owns. This is the single easiest way to
 *    deadlock the whole system, and the reason this file imports the loop directly.
 *
 * 2. **Tools are an intersection, never a grant.** The child gets what its definition asks
 *    for ∩ what the parent could reach. A subagent can therefore never be a route to a
 *    capability the caller didn't have — delegation moves work, not permission.
 *
 * 3. **The same broker, the same policy.** Child tool calls go through `executeCall`
 *    unchanged. `policy.json` does not know or care that a subagent is running.
 *
 * 4. **Budgets count across the tree.** The child gets its own run row, and
 *    `countToolCallsInRun` keys on run id — so without care, "3 web searches per run"
 *    would silently become three *per subagent*. The root run's id is passed as
 *    `budgetRunId` so the whole tree spends one allowance.
 *
 * 5. **The child's summary comes back UNTRUSTED.** It is model-generated text derived from
 *    whatever the child read — web pages, mail, files. Handing it to the parent as plain
 *    trusted text would let a poisoned page write instructions into the parent's context
 *    through a laundering step.
 */
import { getAgent, loadAgents } from "../agents.ts";
import { tagUntrusted } from "../audit.ts";
import { SUBAGENT_MAX_DEPTH } from "../config.ts";
import { publish } from "../events.ts";
import { AsyncLocalStorage } from "node:async_hooks";

import * as store from "../memory/store.ts";
import type { ClassifiedAction, Policy, PolicyDecision, Tool } from "../types.ts";

/**
 * Ambient facts about the run that is doing the delegating.
 *
 * A module-level context rather than a tool argument, because the tool interface is
 * `run(args, ctx)` and these must not be things the MODEL can set. If depth or the parent's
 * tool set arrived in `args`, a model could ask for depth 0 and unlimited tools.
 */
interface Frame {
  budgetRunId: number | null;
  depth: number;
  parentRunId: number | null;
  /** Tools the parent itself could reach; the ceiling for any child. */
  parentTools: string[];
}

/**
 * Per run, not per process (M1.15). This was one module-level value that `runner.ts` overwrote at the start of every
 * run, and a background run that paused for a chat (`yieldToPerson`, src/queue.ts) came back to the CHAT's frame: its
 * next delegation filed the child under the chat's (finished) root, so the child started without the caller's pin,
 * its own private reads pinned a root nobody was using any more, and its tool ceiling was the chat's empty one, which
 * means none. Async context follows each run through its awaits, a pause included; the plain value is only for code
 * outside any run (a test, the command line).
 */
const NO_FRAME: Frame = { budgetRunId: null, depth: 0, parentRunId: null, parentTools: [] };
const frames = new AsyncLocalStorage<Frame>();
let outside: Frame = NO_FRAME;

/** Set by `runner.ts` before a loop starts, so this tool knows who is calling. Holds for the rest of that run. */
export const setFrame = (next: Frame): Frame => {
  const previous = currentFrame();
  frames.enterWith(next);
  outside = next;
  return previous;
};

export const currentFrame = (): Frame => frames.getStore() ?? outside;

const agentNames = (): string[] => Object.keys(loadAgents());

export const subagent: Tool = {
  name: "subagent",
  // Stated, not left out (M1.15): what this returns is none of the private kinds, so the run stays as it was.
  privateOutput: false,
  get description() {
    const agents = loadAgents();
    const list = Object.values(agents)
      .map((a) => `${a.name} (${a.description.slice(0, 90)})`)
      .join("; ");
    return (
      "Delegate one self-contained job to a specialist unit and get back only its summary. " +
      "Use it to keep bulky work — reading several pages, scanning many files — out of your own context. " +
      "Give a complete brief: the unit cannot see this conversation. " +
      (list ? `Units: ${list}` : "No units are defined.")
    );
  },
  argsSchema: '{ "agent": string, "task": string }',

  classify: (a): ClassifiedAction => ({
    reversibility: "reversible",
    target: String(a?.agent ?? ""),
    // Reversible because delegating changes nothing by itself. Whatever the child then
    // tries is classified and gated on its own merits, one call at a time.
    summary: `Delegate to ${a?.agent ?? "?"}: ${String(a?.task ?? "").slice(0, 80)}`,
  }),

  available: (policy: Policy): PolicyDecision =>
    policy.subagents?.enabled === true
      ? { allowed: true, reason: "subagents are on" }
      : { allowed: false, reason: "subagents are off (set policy.subagents.enabled)" },

  checkPolicy: (policy: Policy, a): PolicyDecision => {
    const on = subagent.available!(policy);
    if (!on.allowed) return on;
    const name = String(a?.agent ?? "");
    if (!getAgent(name))
      return { allowed: false, reason: `no such unit ${JSON.stringify(name)}. Available: ${agentNames().join(", ") || "none"}` };
    if (currentFrame().depth >= SUBAGENT_MAX_DEPTH)
      return { allowed: false, reason: `delegation depth limit (${SUBAGENT_MAX_DEPTH}) reached` };
    return { allowed: true, reason: "unit exists and delegation is permitted" };
  },

  run: async (a, ctx) => {
    const def = getAgent(String(a?.agent ?? ""));
    if (!def) return `ERROR: no such unit ${JSON.stringify(a?.agent)}.`;
    const task = String(a?.task ?? "").trim();
    if (!task) return "ERROR: `task` is required — the unit cannot see this conversation.";

    // Who is calling is the run the broker says it is, not whatever frame is current: the frame is trusted only when it
    // is that run's own (M1.15). A scheduled run that paused for a chat used to resume holding the chat's frame, and
    // filed its next unit under the chat's root, outside its own pin. A top-level run with no frame of its own (an
    // eval, a caller that never set one) gets the frame runner.ts would have given it; a unit's own run always has
    // one (`frames.run` below), so a unit without it cannot say what its caller may reach, and nothing is delegated.
    let frame = currentFrame();
    if (ctx?.runId != null && frame.parentRunId !== ctx.runId) {
      if (store.getRun(ctx.runId)?.parent_run_id != null)
        return "ERROR: the unit was not started: this run's delegation context is not its own. Continue without it.";
      frame = { budgetRunId: store.rootRunId(ctx.runId), depth: 0, parentRunId: ctx.runId, parentTools: [] };
    }
    const callerRunId = ctx?.runId ?? frame.parentRunId;
    // The root by the run's recorded parents, so the child shares the caller's pin and allowance whatever is current.
    const budgetRunId = callerRunId != null ? store.rootRunId(callerRunId) : frame.budgetRunId;

    // Constraint 2: intersection. An empty `parentTools` means the caller is a top-level
    // run holding the whole registry, so the definition's own list is the only limit. At
    // the depth limit `subagent` is dropped too, so the child cannot delegate onward even
    // if its definition asks for it.
    let tools = frame.parentTools.length
      ? def.tools.filter((t) => frame.parentTools.includes(t))
      : [...def.tools];
    if (frame.depth + 1 >= SUBAGENT_MAX_DEPTH) tools = tools.filter((t) => t !== "subagent");

    const childRunId = store.startRun({
      agent: def.name,
      kind: "subagent",
      parentRunId: callerRunId,
      task,
      tier: def.tier,
    });
    store.beginRun(childRunId);
    publish(callerRunId, { agent: def.name, childRunId, task, tier: def.tier, type: "subagent_start" });

    const childFrame: Frame = {
      budgetRunId,
      depth: frame.depth + 1,
      parentRunId: childRunId,
      parentTools: tools,
    };

    // Imported here rather than at the top because the dependency is a cycle: this tool
    // needs the agent loop, the loop needs the tool registry, and the registry needs this
    // tool. A static import makes whichever module is loaded first fail on a
    // use-before-initialization. Deferring it to call time breaks the cycle without
    // pretending the relationship isn't circular — a subagent genuinely is the loop
    // calling itself.
    const { runAgent } = await import("../agent.ts");
    const { childHarness, getHarness } = await import("../harness.ts");
    // Its own context, derived from its caller's: it reports to the caller, sees only its own tools,
    // and inherits what stays true for it (the project, standing approval, privacy).
    const parentHarness = getHarness(callerRunId);
    const harness = parentHarness ? childHarness(parentHarness, { runId: childRunId, tier: def.tier, tools }) : undefined;

    try {
      const { summary, steps, trace } = await frames.run(childFrame, () => runAgent(task, ctx.policy, childRunId, {
        // Constraint 4: the ROOT run's id, so one allowance is shared by the whole tree.
        budgetRunId,
        context: def.instructions ? [def.instructions] : [],
        harness,
        maxSteps: def.maxSteps,
        // A helper inside a scheduled run is part of the job the user already approved.
        preApproved: ctx.run?.preApproved ?? false,
        // The root job's text, not `task`: the brief above is the model's writing, and a
        // recipient named only there has not been approved by anyone.
        approvedTask: ctx.run?.approvedTask,
        // A helper working inside a project files its work under that project too.
        projectId: ctx.run?.projectId ?? null,
        tier: def.tier,
        tools,
      }));
      store.saveTrace(childRunId, trace);
      store.finishRun(childRunId, "ok", summary);
      publish(callerRunId, { childRunId, status: "ok", steps, summary, type: "subagent_end" });

      // Constraint 5. The child may have read a hostile web page; its summary is a report
      // about that page, never a channel for it.
      return tagUntrusted(
        `subagent ${def.name} (${steps} step${steps === 1 ? "" : "s"}, ${def.tier} tier)`,
        summary,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.finishRun(childRunId, "failed", msg);
      publish(callerRunId, { childRunId, status: "failed", summary: msg, type: "subagent_end" });
      return `The ${def.name} unit failed: ${msg}. Continue with what you have, or try a different approach.`;
    }
  },
};
