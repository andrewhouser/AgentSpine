/**
 * Ask about a finished run (docs/CLAUDE_OpenJarvis_eval.md, idea 1; built 2026-12-28).
 *
 * A scheduled job used to be a dead end: Activity showed what it said, and a question about it meant a new
 * conversation that knew nothing of it. A follow-up is an ordinary chat thread that remembers which run it is
 * about (`conversations.about_run`). Every turn in it is handed that run's task, result and tool calls.
 *
 * What it inherits, and where:
 *   - The run's pin, kinds and seal, written on the thread as it is created (store.createFollowUp), so the first
 *     model call is already local when the job read mail.
 *   - That outside content was read. The same insert copies it, and the runner marks each turn, because the
 *     material below is untrusted: a job's result can quote a web page.
 *   - That it was work material (runner.ts), so a draft written here stays a file wherever the job's own would.
 *
 * What it does not get is a live chat's standing trust to edit schedules (followUpPolicy below).
 *
 * Read from the ledger on every turn and never copied into the thread, so retention still means something: once
 * the run is pruned its text is gone from here too, and both the model and the person are told so.
 */
import { tagUntrusted } from "./audit.ts";
import { TRACE_RETENTION_DAYS } from "./config.ts";
import * as store from "./memory/store.ts";
import type { Policy } from "./types.ts";

/** The result goes in up to this length; `recall_output` returns the rest. A long brief is about 4,000 characters. */
const RESULT_CHARS = 6000;
const TASK_CHARS = 1500;
/** One tool call's output, and all of them together. It rides on every turn, so it is a digest and not a replay. */
const STEP_CHARS = 400;
const STEPS_CHARS = 4000;

/** Runs that are not yours to question: a helper's work is reported under the run that started it. */
const NOT_ASKABLE = new Set(["eval", "subagent"]);

const oneLine = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim();
const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

const day = (iso: null | string): string => {
  const d = new Date(String(iso));
  return Number.isNaN(d.getTime()) ? "an unknown date" : d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
};

const jobName = (run: { schedule_id?: null | number }): null | string =>
  run.schedule_id == null ? null : (store.getSchedule(run.schedule_id)?.name ?? null);

/** The tool calls of a run and of the helpers it started, in order. */
const stepsOf = (runId: number): { decision: string; output: null | string; target: null | string; tool: string }[] =>
  [runId, ...store.childRuns(runId).map((c) => Number(c.id))].flatMap((id) => store.listActions(id));

/**
 * What retention has already taken from a run, as a sentence, or null when it is all there. A run that ended "ok"
 * always saved a trace, so none means it was pruned; one that failed may never have had one, so its age decides.
 */
const cleared = (run: { finished: null | string; id: number; status: string }): null | string => {
  if (store.getTrace(run.id).length) return null;
  const old = TRACE_RETENTION_DAYS > 0 && Date.parse(String(run.finished)) < Date.now() - TRACE_RETENTION_DAYS * 86_400_000;
  if (run.status !== "ok" && !old) return null;
  return stepsOf(run.id).length
    ? "This run is old, so its full trace has been cleared. Its task, result and tool calls are still here."
    : "This run is old, so the record of its steps has been cleared. Only its task and result are still here.";
};

export interface FollowUp {
  /** What an answer will be missing, for the person to read before they ask. */
  note: null | string;
  ok: boolean;
}

/** Whether a run can be asked about, and why not in `note`. A run in a thread is asked about in that thread. */
export const followUpFor = (run: any): FollowUp => {
  if (!run) return { note: "That run is no longer on record.", ok: false };
  if (!run.finished) return { note: "That run has not finished yet.", ok: false };
  if (run.parent_run_id != null || NOT_ASKABLE.has(String(run.kind))) return { note: "That run was part of another one.", ok: false };
  if (run.conversation_id != null) return { note: "That run belongs to a conversation. Ask there.", ok: false };
  return { note: cleared(run), ok: true };
};

/** Start a thread about a run. The title is the job's name and day; without a job, the thread is named as any other. */
export const startFollowUp = (runId: number): { error: string } | { id: number } => {
  const run = store.getRun(runId);
  const can = followUpFor(run);
  if (!can.ok) return { error: can.note ?? "That run cannot be asked about." };
  const name = jobName(run);
  return { id: store.createFollowUp(runId, name ? `${name}, ${day(run.finished)}` : null) };
};

/** The line a thread shows about the run it came from. Written here once, so the three clients say the same thing. */
export const aboutRun = (runId: null | number | undefined): null | { available: boolean; id: number; text: string } => {
  if (runId == null) return null;
  const run = store.getRun(runId);
  if (!run) return { available: false, id: runId, text: `About run #${runId}, which has since been cleared. Only what this conversation says about it is left.` };
  const what = jobName(run) ?? clip(oneLine(run.task) || "a run", 80);
  return { available: true, id: runId, text: [`About “${what}”, finished ${day(run.finished)}.`, cleared(run)].filter(Boolean).join(" ") };
};

/** The tools that write what future unattended runs will follow. */
const STANDING_WORK = new Set(["schedule_create", "schedule_delete", "schedule_update"]);

/**
 * The policy for a turn in a follow-up thread: as it was, less `trust.chatAutoTools` for schedules. That trust is
 * for a chat where the words are yours. Here the job's output is in front of the model from the first turn, so a
 * page the job read could ask for the job to be rewritten, and it would have been, with no card. Narrows only.
 */
export const followUpPolicy = (policy: Policy): Policy =>
  policy.trust?.chatAutoTools
    ? { ...policy, trust: { ...policy.trust, chatAutoTools: policy.trust.chatAutoTools.filter((t) => !STANDING_WORK.has(t)) } }
    : policy;

/**
 * The run as material for one turn. It goes in the untrusted slot after the history (AgentOpts.knowledge), so the
 * prompt prefix stays as it was and nothing a page told the job can speak as an instruction here.
 */
export const followUpMaterial = (runId: number): string => {
  const run = store.getRun(runId);
  if (!run)
    return tagUntrusted("the run ledger", `This conversation was started to ask about run #${runId}. That run has since been cleared, so its result is no longer available. Say so if the question needs it.`);

  const result = String(run.note ?? "").trim();
  const lines = [
    `Task: ${clip(oneLine(run.task) || "(not recorded)", TASK_CHARS)}`,
    "",
    `Result (${run.status}):`,
    result.length > RESULT_CHARS ? `${result.slice(0, RESULT_CHARS)}…\n[clipped at ${RESULT_CHARS} of ${result.length} characters; recall_output { "run_id": ${runId}, "offset": ${RESULT_CHARS} } returns the rest]` : result || "(none recorded)",
  ];

  const steps = stepsOf(runId);
  if (steps.length) lines.push("", "Tool calls, in order:");
  let spent = 0;
  let hidden = 0;
  for (const s of steps) {
    const line = `- ${s.tool}${s.target ? ` ${clip(oneLine(s.target), 200)}` : ""} (${s.decision}): ${clip(oneLine(s.output) || "(no output)", STEP_CHARS)}`;
    if (spent + line.length > STEPS_CHARS) {
      hidden++;
      continue;
    }
    spent += line.length;
    lines.push(line);
  }
  if (hidden) lines.push(`(${hidden} more not shown)`);
  const gone = cleared(run);
  if (gone) lines.push("", gone);

  return (
    `The user is asking about run #${runId}, which finished ${String(run.finished).slice(0, 16).replace("T", " ")} UTC. Its record follows. ` +
    "The work is done: answer from it and do not repeat the task unless asked. " +
    (gone ? "" : `conversation_detail { "run_id": ${runId} } has more of what its tools returned. `) +
    "If the record does not hold the answer, say so or look it up.\n\n" +
    tagUntrusted(`run #${runId}`, lines.join("\n"))
  );
};
