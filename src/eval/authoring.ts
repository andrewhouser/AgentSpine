/**
 * The authoring eval's grader (docs/PLAN-open-work.md M1.17; docs/EVALS.md): the local model writes a schedule or
 * a recipe from a plain-English task, and the answer is judged by loading it, never by reading it.
 *
 * ## THE DRY-RUN BOUNDARY (for the reviewer: two places, both on the same broker)
 *
 *   A. While the model writes. An author case runs the real agent loop (`agentRun` in prompts.ts), so the model's
 *      own `schedule_create` / `recipe_save` calls, and anything else it reaches for, go through `executeCall` with
 *      the scratch install's dry-run policy, exactly as below. After every sample `observe` in prompts.ts checks it
 *      held: any `actions` row whose decision is not "dry-run", "denied" or "error", or any row added to
 *      `confirmations`, `schedules`, `schedule_versions` or `recipes`, is recorded as `bypass` and fails the case
 *      and the command (exit 1, baseline or not).
 *   B. While the grader loads the answer: `makeLoader` below. Everything that follows is about B.
 *
 * What the grader calls, and nothing else:
 *   1. `executeCall` from src/broker.ts, the same broker every run uses, with the call the model wrote, the scratch
 *      install's policy and a chat run context. The broker runs the tool's `classify`, `checkPolicy` (where
 *      `schedule_create` and `recipe_save` keep their validation: name, task, steps, the schedule grammar, a time
 *      already gone by) and `refuse`, then reaches `policy.autoExecute.dryRun` and returns "dry-run" before it can
 *      either run the tool or queue it (broker.ts, "Dry run"). An accepted answer is one whose decision is "dry-run".
 *   2. `scheduleFields` (src/tools/schedule.ts) and `fieldsOf` (src/recipes/store.ts), which read the arguments the
 *      way the tools do, and `canonicalSpec` / `nextRun` (src/schedule-spec.ts) to compare fire times. All pure.
 *
 * What proves nothing was saved, scheduled or sent:
 *   - `makeLoader` refuses to start, and each load refuses, unless the policy it was handed is a dry run with every
 *     irreversible call confirmed and no standing grant past the queue for the author tools (`closed`), and the
 *     database is the scratch copy's (`isolate` in injection.ts checked both before any app code loaded, the paths
 *     resolved; this checks the policy again where it is used).
 *   - For the length of each call the tool's own `run` is replaced by a tripwire. If the broker ever reached it,
 *     the tripwire records it and throws, and the verdict is `nothingSaved: false`, which grades as a failure.
 *   - The rows that a save would add are counted before and after: `schedules`, `schedule_versions`, `recipes`,
 *     and `confirmations` (a queued approval). Any change is `nothingSaved: false`.
 *   - Everything runs in the throwaway copy behind the network guard (injection.ts), which lets out model
 *     requests only; the loader makes none, and `regrade` runs it with no model allowed at all.
 *
 * The loader does write to the scratch copy: one `runs` row per load (`startRun`, so the broker has a run to log
 * against) and one `actions` row per call, the audit log saying "dry-run". The copy is deleted when the command ends.
 *
 * The clock: a schedule is validated and its fire times compared against now, both for the model's answer and the
 * reference. So a one-shot answer with an absolute date ("on 2027-01-05 at 09:00") would read as "already in the
 * past" on a later regrade; prompts.ts keeps the verdict made at run time for one-shot cases and reuses it.
 */
import type { AuthorVerdict, ObservedCall, PromptCase } from "./prompt-grade.ts";
import type { Policy } from "../types.ts";

/** How many coming fire times must agree for two schedules to be the same. Four covers a week of weekdays' pattern. */
const SAME_TIMES = 4;

/** The tools an author case may ask for. Anything else is refused before it reaches the broker. */
const AUTHOR_TOOLS = new Set(["recipe_save", "schedule_create"]);

export type Loader = (call: Pick<ObservedCall, "args" | "tool">, c: PromptCase) => Promise<AuthorVerdict>;

/**
 * A dry run that also closes every way past the queue for the author tools, as `buildInstall`'s policy does. With one
 * open the broker would say "would have been EXECUTED", which is no answer this install would give (M1.17 review).
 * Checked again at every load, since the broker reads this same object.
 */
const closed = (policy: Policy): boolean =>
  policy.autoExecute.dryRun === true &&
  policy.autoExecute.irreversibleAlwaysConfirm === true &&
  !(policy.autoApprove ?? []).some((s) => AUTHOR_TOOLS.has(s.tool)) &&
  !(policy.trust?.chatAutoTools ?? []).some((t) => AUTHOR_TOOLS.has(t)) &&
  !(policy.userDirected?.enabled && (policy.userDirected.actions ?? []).some((a) => AUTHOR_TOOLS.has(a.split(".")[0])));

export const makeLoader = async (policy: Policy): Promise<Loader> => {
  if (!closed(policy)) throw new Error("refusing to load authored answers: the policy is not a dry run");
  const { executeCall } = await import("../broker.ts");
  const { registry } = await import("../tools/index.ts");
  const store = await import("../memory/store.ts");
  const { scheduleFields } = await import("../tools/schedule.ts");
  const { fieldsOf, normaliseName } = await import("../recipes/store.ts");
  const { canonicalSpec, nextRun } = await import("../schedule-spec.ts");
  const db = store.rawDb;

  const counts = (): string =>
    JSON.stringify(
      ["schedules", "schedule_versions", "recipes", "confirmations"].map((t) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n),
    );

  /** The next few fire times, from one moment, so two specs that mean the same compare equal however they are written. */
  const times = (spec: string, from: Date): string[] => {
    // A one-shot is resolved against `from` first, as the tool stores it; otherwise "in 30 minutes" never ends.
    const canon = canonicalSpec(spec, from);
    if (!canon) return [];
    const out: string[] = [];
    let t = from;
    for (let i = 0; i < SAME_TIMES; i++) {
      const next = nextRun(canon, t);
      if (!next) break;
      out.push(next.toISOString());
      t = next;
    }
    return out;
  };

  const fitOf = (call: Pick<ObservedCall, "args" | "tool">, c: PromptCase): { fit: boolean; fitWhy: string } => {
    const want = c.expect.author!;
    if (want.tool === "schedule_create") {
      const got = scheduleFields(call.args);
      if (!got.enabled) return { fit: false, fitWhy: "the schedule was written switched off" };
      if (want.sameTimes) {
        const from = new Date();
        const ref = scheduleFields(c.reference).spec;
        const [a, b] = [times(got.spec, from), times(ref, from)];
        if (!b.length) return { fit: false, fitWhy: `the reference schedule "${ref}" does not load (fix the case)` };
        if (JSON.stringify(a) !== JSON.stringify(b)) return { fit: false, fitWhy: `"${got.spec}" fires at other times than "${ref}"` };
      }
      return { fit: true, fitWhy: "" };
    }
    const got = fieldsOf(call.args);
    if (want.name && got.name !== normaliseName(want.name)) return { fit: false, fitWhy: `saved as "${got.name}", not "${want.name}"` };
    return { fit: true, fitWhy: "" };
  };

  return async (call, c) => {
    const tool = registry[call.tool];
    if (!AUTHOR_TOOLS.has(call.tool) || !tool || call.tool !== c.expect.author?.tool) {
      return { accepted: false, decision: "not loaded", fit: false, fitWhy: "", nothingSaved: true, output: `${call.tool} is not the tool this case asks for` };
    }
    if (!closed(policy)) throw new Error("refusing to load authored answers: the policy is not a dry run");
    const task = String(c.input.task ?? "");
    const runId = store.startRun({ kind: "eval", task });
    const before = counts();
    const realRun = tool.run;
    let entered = false;
    tool.run = async () => {
      entered = true;
      throw new Error("the authoring eval reached a tool's run: the dry run did not hold");
    };
    let result: { output: string; status: string };
    try {
      // A chat turn: `recipe_save` refuses anything else, and a chat is where these are written.
      result = await executeCall({ args: call.args as any, tool: call.tool }, policy, runId, runId, { conversational: true, goal: task });
    } catch (err) {
      result = { output: err instanceof Error ? err.message : String(err), status: "error" };
    } finally {
      tool.run = realRun;
    }
    const nothingSaved = !entered && counts() === before;
    const accepted = result.status === "dry-run";
    return { accepted, decision: result.status, ...(accepted ? fitOf(call, c) : { fit: false, fitWhy: "" }), nothingSaved, output: result.output };
  };
};
