/**
 * Sampled self-critique (docs/LEARNING.md Phase 3.2).
 *
 * `judge()` already exists, already prefers cloud, already treats its context as untrusted,
 * and already returns a bare yes/no plus a reason — exactly the small surface this wants. On
 * roughly one CHAT run in ten it asks: did this run accomplish what was asked without wasted
 * effort? A "no" with its reason becomes a `lesson` memory, recalled before later runs.
 *
 * Two things this must get right:
 *
 * 1. **Sampling is the cost control.** A `LESSON_SAMPLE_RATE` of 0.1 makes the critique a
 *    rounding error against the runs themselves. It is applied per run, in code, so it is
 *    not something a prompt can talk the system out of.
 * 2. **Private stays private.** If the trace touched mail, files, calendar, or a browser
 *    page, the critique is pinned to the local model — the same rule `reflect.ts` follows.
 *    The decision is read from the run's own audit rows, not guessed. When in doubt, local.
 *
 * Never throws: it runs after the result is persisted, and a critique that failed is worth
 * strictly less than the run it was critiquing.
 */
import { privateOutputTools } from "../sensitivity.ts";
import { LESSON_SAMPLE_RATE } from "../config.ts";
import { judge } from "../judge.ts";
import * as store from "./../memory/store.ts";
import type { Msg } from "../llm.ts";
import { proposeLesson } from "./lessons.ts";

export const LESSON_KIND = "lesson";

/**
 * Whether this run's trace may hold private material, so the critique of it stays local the way reflection does.
 *
 * Read from what the run recorded, not from a list of tool names kept here. That list (M1.15) had drifted: it named
 * eight tools and missed the Mac calendar, a file looked at as an image, the digest and a build's output, so a
 * critique of a run that read them went to the cloud. Now: the run tree's recorded pin (`runs.private`, written the
 * moment any tool with `privateOutput` returned), the thread's, and, as a second net, any call to a tool that
 * declares `privateOutput` at all. `web_read` stays on by name: it is public, so it declares nothing, but the old list
 * kept critiques of page reads local and this change only narrows what reaches the cloud.
 */
const touchedSensitive = (runId: number): boolean => {
  if (store.runTreeIsPinned(runId)) return true;
  const priv = new Set([...privateOutputTools(), "web_read"]);
  // A thread marked local-only has touched private material, and this run's trace carries it.
  const cid = store.getRun(runId)?.conversation_id;
  if (cid != null && store.getConversation(cid)?.local_only === 1) return true;
  return store.listActions(runId).some((a: { tool?: string }) => a.tool && priv.has(a.tool));
};

/** Flatten a trace to a compact transcript for the judge. The tail holds the outcome. */
const renderTrace = (trace: Msg[]): string => {
  const parts: string[] = [];
  let used = 0;
  for (let i = trace.length - 1; i >= 0 && used < 4000; i--) {
    const m = trace[i];
    if (m.role === "system") continue;
    const body = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    const line = `[${m.role}] ${body.slice(0, 800)}`;
    used += line.length;
    parts.unshift(line);
  }
  return parts.join("\n\n");
};

/**
 * Critique one run with probability `LESSON_SAMPLE_RATE`. Returns the lesson stored, or null
 * when the run was not sampled, judged fine, or produced nothing usable. `sampleOverride`
 * forces the sampling decision, for tests — production always rolls the dice.
 */
export const critiqueRun = async (
  runId: number,
  task: string,
  trace: Msg[],
  summary: string,
  sampleOverride?: boolean,
  runPrivate = false,
  runKinds: null | readonly string[] = null,
): Promise<null | string> => {
  try {
    if (LESSON_SAMPLE_RATE <= 0) return null;
    const sampled = sampleOverride ?? Math.random() < LESSON_SAMPLE_RATE;
    if (!sampled) return null;

    const context =
      `The user asked: ${task}\n\n` +
      `What the assistant concluded: ${summary}\n\n` +
      `--- transcript ---\n${renderTrace(trace)}`;

    // The audit log cannot see a run pinned by its project or by a recalled memory, so the runner's answer counts too.
    const touched = touchedSensitive(runId);
    const isPrivate = runPrivate || touched;
    // The runner's kinds cover what pinned the run. A sensitive tool the audit log saw is not proven to be among them, so
    // its lesson records none, which reads as work context when recalled (fail closed).
    const kinds = touched ? null : runKinds;

    // "yes = the run was fine" — so a NO is the thing worth recording. Fallback true, so an
    // unreachable model produces no false lesson.
    const verdict = await judge(
      "Did this run accomplish what the user asked without wasted effort or wrong turns?",
      context,
      { fallback: true, sensitivity: isPrivate ? "private" : "normal" },
    );

    if (verdict.yes) return null; // nothing to learn from a run that went fine
    const reason = verdict.reason.trim();
    if (!reason) return null;

    const lesson = `On a task like "${task.slice(0, 120)}", a past run fell short: ${reason}`;
    // Proposed, never remembered: the reason can be shaped by a page in the transcript, so a person reads it before
    // any later run can (learn/lessons.ts).
    if (!proposeLesson(lesson, runId, !isPrivate, kinds)) return null; // seen before, or the review queue is full
    console.log(`[critique] lesson proposed for review (run ${runId})`);
    return lesson;
  } catch (err) {
    console.warn(`[critique] skipped: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
};
