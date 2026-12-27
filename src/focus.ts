/** Owner-approved goals and interests. No chat, meeting or model text is promoted to instructions. */
import { STOPWORDS } from "./stopwords.ts";
import { createHash, randomUUID } from "node:crypto";
import { kvGet, kvSet, rawDb } from "./memory/store.ts";
import { reviewedActiveClaims } from "./knowledge/store.ts";
import { getExtraction } from "./meetings/store.ts";
import { listProjects } from "./projects/store.ts";
import { listTasks } from "./tasks/store.ts";
import { isLater, readLater } from "./today.ts";

export interface Goal {
  id: string;
  version: number;
  kind: "goal" | "interest";
  title: string;
  next: string;
  priority: number;
  days: number;
  check: string;
  status: "active" | "paused" | "done";
  history: { at: string; note: string }[];
}
// Keep only fingerprints of topical words, never another copy of the work.
const termsOf = (s: string): string[] =>
  [...new Set(s.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [])]
    .filter(
      (w) =>
        !STOPWORDS.has(w) &&
        ![
          "completed",
          "open",
          "meeting",
          "recorded",
          "decision",
          "waiting",
          "chat",
          "project",
          "next",
          "recent",
          "review",
          "update",
          "conversation",
          "planning",
          "ideas",
          "help",
          "today",
          "please",
          "goals",
          "focus",
          "draft",
          "request",
          "using",
        ].includes(w),
    )
    .slice(0, 32);
const words = (s: string) => termsOf(s).map((w) => createHash("sha256").update(w).digest("hex").slice(0, 16));
interface Vote {
  words: string[];
  id: string;
  topic: string;
  at: number;
  value: number;
}
interface State {
  goals: Goal[];
  votes: Vote[];
  prepare: boolean;
}
const key = "focus:owner:v1";
const day = 86400000;
const read = (): State => JSON.parse(kvGet(key)?.value ?? '{"goals":[],"votes":[],"prepare":true}');
const save = (state: State): void => kvSet(key, JSON.stringify(state));
const date = (d: Date): string =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const after = (now: Date, days: number): string => date(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
const field = (v: unknown, fallback: string, max = 240): string => {
  if (v === undefined) return fallback;
  if (typeof v !== "string" || v.trim().length > max) throw new Error("Check the text length.");
  return v.trim();
};
const integer = (v: unknown, fallback: number, max: number): number => {
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) throw new Error(`Choose a number from 1 to ${max}.`);
  return v;
};
export const saveGoal = (a: Record<string, unknown>, now = new Date()): Goal => {
  const state = read();
  const old = state.goals.find((g) => g.id === a.id);
  if (a.id != null && (!old || old.version !== a.version)) throw new Error("Goal changed. Read it again before updating.");
  const title = field(a.title, old?.title ?? "", 140);
  if (!title) throw new Error("Give this a name.");
  if (state.goals.some((g) => g.id !== old?.id && g.title.toLowerCase() === title.toLowerCase()))
    throw new Error("Already saved. Update the existing item.");
  if (!old && state.goals.length >= 100) throw new Error("Remove an old item first.");
  const days = integer(a.days, old?.days ?? 7, 90);
  const note = field(a.progress, "", 400);
  const check = field(
    a.check,
    old && !note && a.days === undefined && !(old.status !== "active" && a.status === "active") ? old.check : after(now, days),
  );
  const parsed = new Date(check + "T12:00:00");
  if (!Number.isFinite(+parsed) || date(parsed) !== check) throw new Error("Use a real date in YYYY-MM-DD.");
  const status = a.status ?? old?.status ?? "active";
  const kind = a.kind ?? old?.kind ?? "goal";
  if (status !== "active" && status !== "paused" && status !== "done") throw new Error("Unknown goal status.");
  if (kind !== "goal" && kind !== "interest") throw new Error("Choose goal or interest.");
  const goal: Goal = {
    id: old?.id ?? randomUUID(),
    version: (old?.version ?? 0) + 1,
    title,
    kind,
    status,
    days,
    check,
    priority: integer(a.priority, old?.priority ?? 2, 3),
    next: field(a.next, old?.next ?? ""),
    history: [...(note ? [{ at: date(now), note }] : []), ...(old?.history ?? [])].slice(0, 24),
  };
  state.goals = [goal, ...state.goals.filter((g) => g !== old)].sort(
    (a, b) => a.priority - b.priority || a.check.localeCompare(b.check),
  );
  save(state);
  return goal;
};

export interface Idea {
  due?: boolean;
  meetingOnly?: boolean;
  prepared?: boolean;
  id: string;
  topic: string;
  title: string;
  why: string;
  draft: string;
  source: string;
  score: number;
  project: number | null;
  meeting: number | null;
  kind: "goal" | "interest" | "project" | "review";
}
const prepared = new Map<string, string>();
export const rememberDraft = (id: string, text: string): void => {
  if (prepared.size >= 32) prepared.delete(prepared.keys().next().value!);
  prepared.set(id, text);
};

export const focusBoard = (now = new Date()) => {
  const state = read();
  const votes = state.votes.filter((v) => +now - v.at < 60 * day);
  const goals = state.goals.filter((g) => g.status === "active");
  const ideas: Idea[] = [];
  const preferences = new Map<string, number>();
  for (const v of votes)
    preferences.set(v.topic, (preferences.get(v.topic) ?? 0) + v.value * Math.pow(0.5, (+now - v.at) / (21 * day)));
  const followed = goals.map((g) => ({ id: g.id, words: words(g.title + " " + g.next) }));
  const add = (input: Omit<Idea, "id">, seed: string): void => {
    const id = createHash("sha256")
      .update(JSON.stringify([seed, input.source, input.title]))
      .digest("hex")
      .slice(0, 20);
    if (votes.some((v) => v.id === id && v.value <= 0)) return;
    const terms = new Set(words(input.source));
    const matches = (tokens: string[]) =>
      tokens.filter((t) => terms.has(t)).length >= Math.min(2, tokens.length) && tokens.length > 0;
    const linked = followed.some((f) => f.id !== input.topic && matches(f.words));
    const related = votes
      .filter((v) => v.topic !== input.topic && matches(v.words ?? []))
      .reduce((sum, v) => sum + v.value * 0.65 * Math.pow(0.5, (+now - v.at) / (21 * day)), 0);
    const weight = (preferences.get(input.topic) ?? 0) + related;
    const liked = votes.some((v) => v.id === id && v.value > 0);
    ideas.push({
      ...input,
      id,
      prepared: state.prepare && prepared.has(id),
      score: input.score + (linked ? 15 : 0) + Math.max(-30, Math.min(24, weight * 12)),
      why:
        input.why +
        (linked ? " · Matches a goal or interest" : "") +
        (liked ? " · Marked useful" : weight > 0.25 ? " · Based on your feedback" : ""),
      draft: state.prepare ? (prepared.get(id) ?? input.draft) : input.draft,
    });
  };
  for (const g of goals) {
    const due = g.kind === "goal" && g.check <= date(now);
    const last = g.history[0];
    const source = [g.title, g.next && "Next: " + g.next, ...g.history.slice(0, 3).map((h) => h.at + " " + h.note)]
      .filter(Boolean)
      .join("\n");
    add(
      {
        kind: g.kind,
        due,
        topic: g.id,
        title: g.title,
        project: null,
        meeting: null,
        source,
        why: due
          ? "Check-in due · " + g.check
          : g.kind === "interest"
            ? "An interest you follow"
            : "Priority " + g.priority + " · Next check-in " + g.check,
        score: (due ? 120 : g.kind === "interest" ? 40 : 45) - g.priority * 7,
        draft: due
          ? (last ? "Last time you recorded “" + last.note + "”. " : "") +
            "What moved forward? What would make the next step easier?"
          : g.kind === "interest"
            ? "Try a small experiment with " + g.title + ". What would surprise someone who already knows the basics?"
            : g.next
              ? "Start with “" + g.next + "”. What would count as a visible result in 20 minutes?"
              : "What would you like to be able to show someone by your next check-in?",
      },
      g.id + ":" + g.version + ":" + due + ":" + Math.floor(+now / (7 * day)),
    );
  }

  // Returning to a specific subject on separate days is a lead, never a saved
  // preference. Recompute from unarchived titles so deletion removes the signal.
  const threads = rawDb
    .prepare(
      "SELECT c.id, substr(c.title,1,100) AS title, max(r.started) AS last FROM conversations c JOIN runs r ON r.conversation_id=c.id " +
        "WHERE c.archived=0 AND c.project_id IS NULL AND c.title IS NOT NULL AND r.kind='chat' AND r.status='ok' " +
        "AND COALESCE(r.task_by_code,0)=0 AND r.task NOT LIKE 'Use focus_review%' AND r.started>=? GROUP BY c.id ORDER BY last DESC LIMIT 60",
    )
    .all(new Date(+now - 30 * day).toISOString()) as unknown as { title: string; last: string; id: number }[];
  const used = new Set<number>();
  for (const [i, t] of threads.entries()) {
    if (used.has(t.id) || used.size >= 4) continue;
    const terms = termsOf(t.title);
    for (const older of threads.slice(i + 1)) {
      if (used.has(older.id) || date(new Date(t.last)) === date(new Date(older.last))) continue;
      const other = new Set(termsOf(older.title));
      const shared = terms.filter((w) => other.has(w));
      if (shared.length < 2) continue;
      const subject = shared.slice(0, 3).join(" ");
      if (state.goals.some((g) => shared.every((w) => termsOf(g.title).includes(w)))) continue;
      const topic = "theme:" + words(subject).sort().join("-");
      add(
        {
          kind: "interest",
          topic,
          title: subject[0].toUpperCase() + subject.slice(1),
          why: "A possible interest from two recent conversations",
          project: null,
          meeting: null,
          source: [t, older].map((r) => date(new Date(r.last)) + " · " + r.title).join("\n"),
          score: 32,
          draft:
            "You returned to " +
            subject +
            ". What could you try this week that would test one assumption from those conversations?",
        },
        topic,
      );
      used.add(t.id);
      used.add(older.id);
      break;
    }
  }

  const since = new Date(+now - 10 * day).toISOString();
  const later = readLater();
  const tasks = listTasks({ status: "all", limit: -1 }).filter(
    (t) =>
      !isLater(later, "task:" + t.id, now) &&
      ((t.status === "open" && (t.updated >= since || (t.due && t.due >= since && Date.parse(t.due) <= +now + 3 * day))) ||
        (t.status === "done" && t.completed && t.completed >= since)),
  );
  const projects = new Map(listProjects().map((p) => [p.id, p.name]));
  const meetings = rawDb
    .prepare(
      "SELECT m.id,m.title,m.started,m.project_id FROM meetings m JOIN meeting_extractions e ON e.meeting_id=m.id WHERE e.status='done' AND m.started>=? " +
        // Never resurrect a rejected, superseded or sensitive fact from the raw summary.
        "AND NOT EXISTS (SELECT 1 FROM kn_claims k WHERE k.source_kind='meeting' AND k.source_ref='meeting:'||m.id " +
        "AND (k.review_state!='proposed' OR k.status!='active' OR k.sensitive=1)) ORDER BY m.started DESC LIMIT 40",
    )
    .all(since) as unknown as { id: number; title: string; started: string; project_id: number | null }[];
  const requests = rawDb
    .prepare(
      "SELECT c.project_id, substr(r.task,1,260) AS question, r.started FROM conversations c JOIN runs r ON r.conversation_id=c.id " +
        "WHERE c.archived=0 AND c.project_id IS NOT NULL AND r.kind='chat' AND r.status='ok' AND COALESCE(r.task_by_code,0)=0 " +
        "AND r.started>=? AND r.task IS NOT NULL AND r.task NOT LIKE 'Use focus_review%' ORDER BY r.started DESC LIMIT 80",
    )
    .all(since) as unknown as { project_id: number; question: string; started: string }[];
  const chats = rawDb
    .prepare(
      "SELECT c.project_id, COUNT(DISTINCT c.id) AS n FROM conversations c JOIN runs r ON r.conversation_id=c.id WHERE c.archived=0 AND r.kind='chat' AND r.started>=? GROUP BY c.project_id",
    )
    .all(since);
  const activity = new Map(chats.map((r) => [r.project_id, Number(r.n)]));
  const facts = reviewedActiveClaims()
    .filter(
      (c) => c.project_id != null && (!c.period_to || c.period_to >= date(now)) && (!c.period_from || c.period_from <= date(now)),
    )
    .sort((a, b) => (b.reviewed ?? b.created).localeCompare(a.reviewed ?? a.created));
  const groups = new Map<string, { project: number | null; work: typeof tasks; sessions: typeof meetings }>();
  const group = (project: number | null, fallback: string) => {
    const id = project == null ? fallback : "project:" + project;
    if (!groups.has(id)) groups.set(id, { project, work: [], sessions: [] });
    return groups.get(id)!;
  };
  for (const t of tasks) group(t.project_id, "task:" + t.id).work.push(t);
  for (const m of meetings) group(m.project_id, "meeting:" + m.id).sessions.push(m);
  for (const r of requests) group(r.project_id, "");
  for (const c of facts) if ((c.reviewed ?? c.created) >= since) group(c.project_id, "");
  for (const [topic, { project, work, sessions }] of groups) {
    if (project != null && !projects.has(project)) continue;
    const open = work
      .filter((t) => t.status === "open")
      .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || b.updated.localeCompare(a.updated))
      .slice(0, 4);
    const done = work
      .filter((t) => t.status === "done")
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .slice(0, 3);
    const current = facts.filter((c) => c.project_id === project).slice(0, 5);
    const changed = current.filter((c) => c.supersedes_id != null && (c.reviewed ?? c.created) >= since);
    const evidence = current.map((c) =>
      [
        c.said_on ?? c.created.slice(0, 10),
        "Reviewed " + c.kind + " #" + c.id + (c.supersedes_id ? " (replaces #" + c.supersedes_id + ")" : ""),
        c.text.slice(0, 300),
        c.ownerName && "Owner " + c.ownerName,
        c.due && "Due " + c.due,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const meeting = sessions[0]?.id ?? null;
    const notes = sessions.slice(0, 2).map((m) => {
      const e = getExtraction(m.id);
      return [
        m.started.slice(0, 10) + " · " + (m.title || "Meeting"),
        ...(e?.decisions ?? []).slice(0, 3).map((d) => "Unreviewed decision: " + d.text),
        e?.summary,
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 750);
    });
    const name = project == null ? sessions[0]?.title || work[0]?.title || "Meeting review" : projects.get(project)!;
    const recent = requests
      .filter((r) => r.project_id === project)
      .slice(0, 2)
      .map((r) => r.started.slice(0, 10) + " · Asked (not a commitment): " + r.question);
    const source = [
      name,
      ...evidence,
      ...notes,
      ...recent,
      ...open.map(
        (t) => "Open: " + t.title + (t.waiting_on ? " · waiting on " + t.waiting_on : "") + (t.due ? " · due " + t.due : ""),
      ),
      ...done.map((t) => "Completed: " + t.title),
    ].join("\n");
    const attention = project == null ? 0 : (activity.get(project) ?? 0);
    const reason = [
      changed.length ? "Updated decision or context" : current.length && "Reviewed project context",
      meeting && "Meeting " + sessions[0].started.slice(0, 10),
      open.length && open.length + " open" + (work.filter((t) => t.status === "open").length > open.length ? " shown" : ""),
      done.length && done.length + " completed" + (work.filter((t) => t.status === "done").length > done.length ? " shown" : ""),
      attention && "Recent project chat",
    ]
      .filter(Boolean)
      .join(" · ");
    const lead = open[0];
    const review = !!done.length && !lead;
    add(
      {
        topic,
        project,
        meeting,
        meetingOnly: !current.length && !!meeting && !recent.length && !work.length && !attention,
        source,
        title: name,
        kind: review ? "review" : "project",
        why: reason,
        score:
          31 +
          (changed.length ? 14 : 0) +
          Math.min(10, attention * 3) +
          (meeting ? 8 : 0) +
          (lead && meeting ? 10 : 0) +
          (lead?.due && Date.parse(lead.due) <= +now + day ? 13 : 0),
        draft: changed.length
          ? "What needs to change in the team’s plan now that “" + changed[0].text + "” replaces an earlier record?"
          : review
            ? "Completed “" + done[0].title + "”. What changed for customers or teammates, and how can we verify it?"
            : lead
              ? "For “" +
                lead.title +
                "”, " +
                (lead.waiting_on
                  ? "ask " + lead.waiting_on + " what would unblock the handoff."
                  : "which decision would let someone else move forward today?")
              : evidence.length
                ? "A point to bring to the team: " + evidence[0] + "\nWho needs this information to make their next decision?"
                : notes.length
                  ? "Before the next discussion, confirm what changed and who owns the follow-through.\n" + notes[0].slice(0, 250)
                  : "What decision is still open after this conversation?\n" + recent[0],
      },
      topic,
    );
  }
  ideas.sort((a, b) => Number(!!b.due) - Number(!!a.due) || b.score - a.score || a.id.localeCompare(b.id));
  // Keep due check-ins first. Then use each remaining slot for a different
  // kind of work before showing a second project, goal or interest.
  const shown = new Set<string>();
  const category = (i: Idea) => (i.kind === "review" ? "project" : i.kind);
  for (let at = 0; at < Math.min(3, ideas.length); at++) {
    const index = ideas.findIndex((idea, i) => i >= at && (idea.due || !shown.has(category(idea))));
    if (index < 0) break;
    const [pick] = ideas.splice(index, 1);
    ideas.splice(at, 0, pick);
    shown.add(category(pick));
  }
  return { goals: state.goals, ideas, prepare: state.prepare, feedback: votes.length };
};

export const focusAction = (a: Record<string, unknown>, now = new Date()): void => {
  if (a.action === "save") {
    saveGoal(a, now);
    return;
  }
  const state = read();
  if (a.action === "reset") state.votes = [];
  else if (a.action === "toggle" && typeof a.enabled === "boolean") state.prepare = a.enabled;
  else if (a.action === "remove" && state.goals.some((g) => g.id === a.id && g.version === a.version)) {
    state.goals = state.goals.filter((g) => g.id !== a.id);
    state.votes = state.votes.filter((v) => v.topic !== a.id);
  } else {
    const idea = focusBoard(now).ideas.find((i) => i.id === a.id);
    if (!idea || !["more", "less", "dismiss"].includes(String(a.action))) throw new Error("This item changed. Refresh Today.");
    state.votes = [
      {
        id: idea.id,
        words: words(idea.source),
        topic: idea.topic,
        at: +now,
        value: a.action === "more" ? 1 : a.action === "less" ? -1 : 0,
      },
      ...state.votes.filter((v) => v.id !== idea.id),
    ].slice(0, 200);
  }
  save(state);
};

export const focusView = () => {
  const board = focusBoard();
  return { ...board, ideas: board.ideas.slice(0, 3) };
};
