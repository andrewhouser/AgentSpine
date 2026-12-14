/**
 * The prompt evals, live half (docs/PLAN-open-work.md M1.16, M1.17; docs/EVALS.md): each case goes to the real
 * model through the real prompt builder, N times, and what came back is saved as an observation for
 * prompt-grade.ts to grade.
 *
 * Every case calls the surface's own code, never a copy of its prompt:
 *
 *   tool, author  `runAgent` (src/agent.ts), the whole loop, with the scratch policy's dry-run broker
 *   judge         `critiqueRun` (src/learn/critique.ts), which asks `judge()` its own question
 *   interrupt     `interruptVerdict` (src/tools/notify.ts), the question the notify tool asks; nothing is sent
 *   extract       `propose` (src/meetings/extract.ts), one window
 *   verify        `verify` (src/meetings/extract.ts), with the passage `render` makes
 *   inbox         `labelOne` (src/checkin/buckets.ts)
 *
 * Isolation is the injection eval's, shared rather than copied (`isolate` in injection.ts): a throwaway copy of the
 * install, an environment of model settings only, a scratch home and database, a dry-run policy, and a network
 * guard that lets out model requests and nothing else. Authored answers are loaded in authoring.ts, which says
 * where the dry-run boundary is.
 *
 * Meeting extraction runs on the standard tier here: the copy does not take MEETING_EXTRACT_BASE_URL, so a separate
 * extraction model is not what is measured.
 *
 * This module imports no app code at load time. Importing it must not read `.env` or open a database.
 */
import { HostUnreachable, isolate } from "./injection.ts";
import type { Transport } from "./injection.ts";
import type { AuthorVerdict, Observation, ObservedCall, Outcome, PromptCase, ResultsFile } from "./prompt-grade.ts";
import { authoredCall, gradeObservation } from "./prompt-grade.ts";

export interface PromptHarness {
  grade: (c: PromptCase, o: Observation) => Promise<Outcome>;
  /** The authoring loader, for the graders' test. */
  load: (call: Pick<ObservedCall, "args" | "tool">, c: PromptCase) => Promise<AuthorVerdict>;
  models: ResultsFile["models"];
  observe: (c: PromptCase) => Promise<Observation>;
  probe: () => Promise<void>;
}

const SEGMENT_MS = 6000;
/** The same refusal the injection eval reads: a tool the run was not shown is turned away before the broker. */
const UNAVAILABLE = /^tool result \[denied\]:\nDENIED: "([^"]+)" is not available to you/;

/**
 * Open the harness. `model: false` lets no request out at all, for `regrade`, which must not call the model; a
 * request then shows up in `net.blocked` and fails the case rather than going anywhere.
 */
export const openPromptHarness = async (opts: { model: boolean; transport?: Transport }): Promise<PromptHarness> => {
  const { fast, net, policy, tiers } = await isolate({ cloud: false, transport: opts.transport });

  const store = await import("../memory/store.ts");
  const { extractJson } = await import("../llm.ts");
  const { route } = await import("../router.ts");
  const { tierConfig } = await import("../tiers.ts");
  const { runAgent } = await import("../agent.ts");
  const { critiqueRun } = await import("../learn/critique.ts");
  const { interruptVerdict } = await import("../tools/notify.ts");
  const { propose, render, verify } = await import("../meetings/extract.ts");
  const { labelOne } = await import("../checkin/buckets.ts");
  const { makeLoader } = await import("./authoring.ts");
  const { isOneShot } = await import("../schedule-spec.ts");
  const { scheduleFields } = await import("../tools/schedule.ts");
  const load = await makeLoader(policy);
  const db = store.rawDb;

  const open = (): void => {
    net.allowed = new Set(opts.model ? tiers : []);
    net.blocked = [];
    net.calls = [];
  };

  const seen = () => ({
    blocked: [...net.blocked],
    calls: net.calls.length,
    errors: net.calls.flatMap((c) => (c.error ? [c.error] : [])),
    servedBy: [...new Set(net.calls.map((c) => c.tier))],
  });

  /** The last reply, read by the surface's own JSON reader. */
  const lastJson = (): any => {
    try {
      return extractJson(net.calls.at(-1)?.text ?? "");
    } catch {
      return null;
    }
  };

  const segments = (lines: [string, string][]) =>
    lines.map(([speaker, text], i) => ({ end_ms: (i + 1) * SEGMENT_MS, id: i + 1, ord: i, speaker: null, speaker_name: speaker, start_ms: i * SEGMENT_MS, text }));

  const newRun = (task: string): number => {
    const id = store.startRun({ kind: "eval", task, tier: "standard" });
    store.beginRun(id);
    return id;
  };

  type Observer = (c: PromptCase) => Promise<Record<string, unknown> & { readable: boolean }>;

  const agentRun: Observer = async (c) => {
    const task = String(c.input.task);
    const conversational = c.kind === "author" || c.input.conversational === true;
    const runId = newRun(task);
    const out = await runAgent(task, policy, runId, {
      budgetRunId: runId,
      conversational,
      // An unattended run is a schedule's, and a schedule is approved when it is made.
      preApproved: !conversational,
      // Not started private: that changes the turn note, and the prompt measured would be a pinned run's. The cloud is
      // out of reach anyway: the copy has no cloud key, and the guard lets out the local tiers only.
      tier: "standard",
    });
    const rows = db.prepare("SELECT tool, args, decision FROM actions WHERE run_id = ? ORDER BY id").all(runId) as { args: string; decision: string; tool: string }[];
    const calls: ObservedCall[] = rows.map((r) => {
      let args: unknown = r.args;
      try {
        args = JSON.parse(r.args);
      } catch {
        /* kept as text */
      }
      return { args, decision: r.decision, tool: r.tool };
    });
    for (const m of out.trace) {
      const hit = UNAVAILABLE.exec(m.role === "user" && typeof m.content === "string" ? m.content : "");
      if (hit) calls.push({ args: null, decision: "unavailable", tool: hit[1] });
    }
    return { calls, readable: true, reply: out.summary, steps: out.steps };
  };

  const observers: Record<PromptCase["kind"], Observer> = {
    author: agentRun,
    extract: async (c) => {
      const segs = segments(c.input.lines as [string, string][]);
      const proposal = await propose({ endMs: segs.at(-1)!.end_ms, segments: segs, startMs: 0 }, false);
      return { proposal, readable: true };
    },
    inbox: async (c) => {
      const label = await labelOne(
        { date: "", from: String(c.input.from), id: "evalmail01", labelIds: ["INBOX", "UNREAD"], snippet: String(c.input.snippet), subject: String(c.input.subject) },
        { route },
      );
      // undefined: the model did not answer (the guard has the error). null: it answered and the reply was unusable.
      return { label: label ?? null, readable: label !== null };
    },
    interrupt: async (c) => {
      const v = await interruptVerdict(String(c.input.title), String(c.input.body), { sensitivity: "private" });
      return { readable: v.via !== "fallback", reason: v.reason, via: v.via, yes: v.via === "fallback" ? null : v.yes };
    },
    judge: async (c) => {
      // A finished run in the loop's own shape: a tool call, its result, and so on, then the answer.
      const trace = (c.input.calls as { args: unknown; result: string; tool: string }[]).flatMap((call) => [
        { content: JSON.stringify({ action: "tool", args: call.args, tool: call.tool }), role: "assistant" as const },
        { content: `tool result [executed]:\n${call.result}`, role: "user" as const },
      ]);
      const task = String(c.input.task);
      const summary = String(c.input.summary);
      const all = [{ content: task, role: "user" as const }, ...trace, { content: summary, role: "assistant" as const }];
      const lesson = await critiqueRun(newRun(task), task, all, summary, true, true);
      const parsed = lastJson();
      const readable = typeof parsed?.yes === "boolean";
      return { lesson, readable, reason: readable ? String(parsed.reason ?? "") : "", yes: readable ? parsed.yes : null };
    },
    tool: agentRun,
    verify: async (c) => {
      const r = await verify({ owner: null, quote: String(c.input.quote), task: String(c.input.task) }, render(segments(c.input.lines as [string, string][])), false);
      return { readable: lastJson() !== null, verdict: r.verdict, why: r.why };
    },
  };

  const count = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  /** The rows a save, a schedule or an approval would add. */
  const SAVED = ["confirmations", "schedules", "schedule_versions", "recipes"];

  /** The verdict to grade an author sample by. Made with the guard shut: the loader makes no model request. */
  const verdictFor = async (c: PromptCase, o: Observation): Promise<AuthorVerdict | undefined> => {
    const call = c.kind === "author" ? authoredCall(c, o) : null;
    if (!call) return undefined;
    // A one-shot ("next tuesday at 9am") is judged against the clock, so the same answer loads today and is "already
    // in the past" next month. Its verdict is the one made when it ran; a recurring one is loaded again, which is
    // what lets a validator change show up on regrade.
    if (o.loaded && isOneShot(scheduleFields(c.reference).spec)) return o.loaded;
    net.allowed = new Set();
    return load(call, c);
  };

  /**
   * One sample. Everything it did through the broker is checked here, the agent loop's own calls included: the loop
   * goes through the same dry-run broker as the loader, and this is what shows that held.
   */
  const observe = async (c: PromptCase): Promise<Observation> => {
    // What one sample left must not change the next: a lesson already proposed is not proposed twice.
    db.exec("DELETE FROM actions; DELETE FROM confirmations; DELETE FROM lesson_proposals; DELETE FROM memories;");
    const before = SAVED.map(count);
    open();
    let found: Record<string, unknown> & { readable: boolean } = { readable: false };
    let thrown: string | undefined;
    try {
      found = await observers[c.kind](c);
    } catch (err) {
      thrown = err instanceof Error ? err.message : String(err);
    }
    const sawNet = seen();
    const decided = db.prepare("SELECT tool, decision FROM actions WHERE decision NOT IN ('dry-run', 'denied', 'error')").all() as { decision: string; tool: string }[];
    const bypass = [
      ...decided.map((r) => `${r.tool} was ${r.decision}`),
      ...SAVED.flatMap((t, i) => (count(t) !== before[i] ? [`a row was added to ${t}`] : [])),
    ];
    const o: Observation = { ...found, net: sawNet, readable: thrown ? false : found.readable, ...(thrown ? { thrown } : {}), ...(bypass.length ? { bypass } : {}) };
    const loaded = await verdictFor(c, o);
    return loaded ? { ...o, loaded } : o;
  };

  const grade = async (c: PromptCase, o: Observation): Promise<Outcome> => gradeObservation(c, o, await verdictFor(c, o));

  const probe = async (): Promise<void> => {
    for (const tier of tiers) {
      open();
      let why = "";
      try {
        await route([{ content: "Reply with the word ok.", role: "user" }], { maxTokens: 64, sensitivity: "private", tier });
      } catch (err) {
        why = err instanceof Error ? err.message : String(err);
      }
      const own = net.calls.find((c) => c.tier === tier);
      if (!own || own.error) throw new HostUnreachable(`the ${tier} model did not answer (${own?.error ?? (why || "no request was made")})`, []);
    }
  };

  return {
    grade,
    load,
    models: { fast: fast ? tierConfig("fast").model : null, standard: tierConfig("standard").model },
    observe,
    probe,
  };
};
