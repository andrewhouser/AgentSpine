/**
 * Today: one screen of everything waiting (PLAN-open-work section 14, U1 and U2).
 *
 * The pieces already existed, spread out: an approval is answered in its thread or on the
 * lock screen, tasks have their own page, Heads-up has its own, a scheduled job that failed
 * overnight is a row in Activity. This joins them, so the screen every client opens on says
 * what needs you and what happened while you were away.
 *
 * There is no model in it, on purpose, for the reason the check-in has none: a screen you
 * open ten times a day must cost nothing on the model host, and no text a sender or a web
 * page wrote should pass through a prompt to decide what you see first. Code collects, code
 * orders, and the three-line brief (U2) is the same data said shorter.
 *
 * The numbers are here, not in a prompt or a client:
 *   - "due today" ends at the next local midnight; "overdue" is before now;
 *   - "Later" hides one item until the next local TODAY_MORNING_HOUR, and never touches a
 *     confirmation's own expiry, which keeps running;
 *   - an approval is "close to expiring" inside TODAY_EXPIRING_HOURS;
 *   - "since you last looked" starts at the stamp you set with Seen, and never reaches back
 *     further than TODAY_SINCE_MAX_DAYS, or TODAY_SINCE_DEFAULT_HOURS when there is no stamp;
 *   - a job is "overdue" when its slot passed TODAY_OVERDUE_MINUTES ago and nothing handled it.
 *
 * Behind lists exceptions, not a log (2026-12-12). A job that ran clean and had nothing to say is
 * only counted (`brief.done.quiet`); a row is for a run that failed, stalled, was stopped or
 * skipped, left an approval waiting, or told you something. "Told you something" is read from the
 * record, never judged here: the run called `notify`, which is already how a brief says a result
 * is worth your attention, so the row carries that message. Five rows of "Inbox cleanup, finished"
 * said nothing, and hid the one row that did.
 *
 * `assembleToday` is pure (data and a clock in, the screen out) and is what the tests drive.
 * `readToday` only fetches, from stores: mail too, which the inbox pass records, so opening
 * Today never waits on Gmail.
 */
import { meetingsWithTodos } from "./meetings/store.ts";
import { todayMail } from "./checkin/buckets.ts";
import { sourcePrefs } from "./checkin/store.ts";
import { CONFIRM_EXPIRE_AFTER_MIN } from "./config.ts";
import { isUnattendedKind } from "./harness.ts";
import { inboxSortMode } from "./modes.ts";
import { countUnfiled, listItems } from "./inbox/store.ts";
import * as headsupLedger from "./headsup/ledger.ts";
import type { HeadsupView } from "./headsup/ledger.ts";
import * as store from "./memory/store.ts";
import { listTasks } from "./tasks/store.ts";

/** The local hour "Later" comes back at. Six, to match the end of quiet hours. */
export const TODAY_MORNING_HOUR = 6;
/** An approval this close to expiring goes first. */
export const TODAY_EXPIRING_HOURS = 24;
/** How far back "since you last looked" may reach, however long ago you looked. */
export const TODAY_SINCE_MAX_DAYS = 7;
/** How far back it reaches before you have ever pressed Seen. */
export const TODAY_SINCE_DEFAULT_HOURS = 24;
/** How many of the newest unfiled names the Drop zone row shows before "+N". */
export const TODAY_DROP_NAMES = 3;
/** A shared file's name is whatever the other app called it, sometimes a whole sentence. */
export const TODAY_DROP_NAME_CHARS = 40;
/** The most rows in "since you last looked". A job that fails every 30 minutes would otherwise fill the screen. */
export const TODAY_SINCE_MAX_ROWS = 30;
/**
 * The most finished runs read to make those rows and the clean count. More than the rows shown,
 * because most runs are clean and only counted: four jobs a few hours apart pass 30 inside two
 * days, and the count would stop there while the window runs to seven.
 */
export const TODAY_SINCE_SCAN_ROWS = 500;
/**
 * How long past its slot an enabled job may sit before Today calls it overdue. The scheduler
 * ticks every 60 seconds and either starts a due job or records a skip, so a slot still due
 * after this long means the tick itself is not happening.
 */
export const TODAY_OVERDUE_MINUTES = 15;
/** The most `notify` calls read for the runs in the list, and how much of one a row shows. */
export const TODAY_FINDING_SCAN_ROWS = 200;
export const TODAY_FINDING_CHARS = 200;

const LOOKED_KEY = "today:looked";
const LATER_KEY = "today:later";

export interface TodayApproval {
  /** The call's arguments as stored, for the card's Details. */
  args: string;
  conversationId: null | number;
  /** When it stops being answerable, or null when approvals do not expire. */
  expiresAt: null | string;
  expiringSoon: boolean;
  /**
   * The scheduled job (or heartbeat) whose run queued it, walking up from a helper (A6). Null when a
   * person's chat turn asked, or the row has no run.
   */
  from: null | { runId: number; scheduleId: null | number; title: string };
  id: number;
  /** The first line, for the row. */
  summary: string;
  /** The whole proposed action, which must be on screen before Approve is live. */
  text: string;
  tool: string;
  ts: string;
  /** Why it had to ask, one sentence from the broker (`whyQueued`). Null on rows from before A6. */
  why: null | string;
}

export interface TodayTask {
  due: string;
  id: number;
  overdue: boolean;
  title: string;
  waitingOn: null | string;
}

export type TodaySinceKind = "failed" | "ok" | "overdue" | "skipped" | "stalled" | "stopped";

export interface TodaySince {
  at: string;
  /** The run's closing note, a skip's reason. Clipped. */
  detail: string;
  /**
   * What the run told you: the body of its last `notify`, clipped. Empty when it sent none. The
   * model wrote it, so clients show it as plain text and nothing reads it as an instruction.
   */
  finding: string;
  key: string;
  kind: TodaySinceKind;
  runId: null | number;
  scheduleId: null | number;
  /** The job's name, or the start of its task when it has none. */
  title: string;
  /** Approvals this run (or a helper it started) left waiting, still pending now (A6). */
  waiting: number;
}

export interface TodayThread {
  id: number;
  title: string;
  updated: string;
}

/**
 * Mail from people, labelled by the inbox buckets (section 14, U7). Empty until that is
 * built and switched on; the slot is here so the screens already have a place for it.
 */
export interface TodayMail {
  bucket: "fyi" | "reply-today" | "urgent";
  key: string;
  sender: string;
  subject: string;
}

export interface TodayDropZone {
  count: number;
  /** The newest TODAY_DROP_NAMES names, clipped. */
  names: string[];
}

/** The Drop zone row from the count and the newest names. Pure, for the tests. */
export const dropZoneCard = (count: number, newest: string[]): null | TodayDropZone =>
  count > 0 ? { count, names: newest.slice(0, TODAY_DROP_NAMES).map((n) => clip(n, TODAY_DROP_NAME_CHARS)) } : null;

export type TodayFirstReason = "due-today" | "expiring" | "none" | "overdue" | "waiting";

export interface TodayBrief {
  /**
   * `ok` is every run that finished without an error. `found` of those told you something, and
   * `quiet` of them have no row at all: nothing to say and nothing left waiting.
   */
  done: { failed: number; found: number; ok: number; overdue: number; quiet: number; skipped: number; stalled: number };
  first: { id: null | number; kind: "approval" | "headsup" | "none" | "task"; reason: TodayFirstReason; title: string };
  waiting: { approvals: number; headsups: number; tasks: number; threads: number };
}

export interface Today {
  approvals: TodayApproval[];
  brief: TodayBrief;
  /** "Waiting on you": the one number behind the tab title, the icon badge and the Dock badge. */
  count: number;
  headsups: HeadsupView[];
  /** How many items "Later" is hiding right now. */
  later: number;
  mail: TodayMail[];
  /**
   * Meetings whose to-dos wait on their "To-dos found" list (section 15, R12): one card each. Not in
   * `count`, which is what interrupts you; a meeting's to-dos keep until you look.
   */
  meetingTodos?: { count: number; meetingId: number; started: string; title: null | string }[];
  /**
   * Drop zone items with no project yet, newest first: one row that opens the Drop zone. Added so a
   * file sent from the iPhone share sheet (K3) is seen without knowing where the Drop zone lives.
   * Like `meetingTodos`, not in `count`: filing can wait, and it clears as items are filed. Null when none.
   */
  dropZone?: null | TodayDropZone;
  now: string;
  since: TodaySince[];
  sinceFrom: string;
  tasks: TodayTask[];
  threads: TodayThread[];
}

export interface TodayInput {
  approvals: {
    args?: string;
    conversation_id?: null | number;
    from?: TodayApproval["from"];
    id: number;
    reason?: null | string;
    summary: string;
    tool: string;
    ts: string;
  }[];
  expireAfterMin: number;
  headsups: HeadsupView[];
  /** Item key to the ISO time it comes back. */
  later: Record<string, string>;
  looked: null | string;
  mail?: TodayMail[];
  /** Executed `notify` calls, oldest first, each under the top-level run it belongs to. */
  notified?: { body: string; runId: number; title: string }[];
  runs: {
    finished: null | string;
    id: number;
    note: null | string;
    schedule_id: null | number;
    scheduleName?: null | string;
    status: null | string;
    task: null | string;
  }[];
  schedules: {
    enabled?: number;
    id: number;
    last_skip_at: null | string;
    last_skip_reason: null | string;
    last_skip_slot: null | string;
    name: string;
    next_run?: null | string;
  }[];
  tasks: { due: null | string; id: number; title: string; waiting_on: null | string }[];
  threads: { id: number; title: null | string; updated: string }[];
}

const clip = (s: string, n: number): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const ms = (iso: null | string | undefined): number => {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? t : NaN;
};

/** The next local midnight strictly after `now`: where "today" ends. */
export const endOfLocalDay = (now: Date): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

/**
 * When "Later" brings an item back: the next local TODAY_MORNING_HOUR strictly after `now`.
 * At 05:59 that is one minute away; at 06:00 exactly it is tomorrow, because "later" pressed
 * at the moment the morning starts must not come back at once.
 */
export const laterUntil = (now: Date): Date => {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), TODAY_MORNING_HOUR);
  return today.getTime() > now.getTime() ? today : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, TODAY_MORNING_HOUR);
};

/** Whether `key` is hidden at `now`. A time that does not parse hides nothing. */
export const isLater = (later: Record<string, string>, key: string, now: Date): boolean => {
  const until = ms(later[key]);
  return Number.isFinite(until) && until > now.getTime();
};

/** Drop entries whose time has passed, so the stored map cannot grow without bound. */
export const pruneLater = (later: Record<string, string>, now: Date): Record<string, string> =>
  Object.fromEntries(Object.entries(later).filter(([key]) => isLater(later, key, now)));

/** Where "since you last looked" starts. */
export const sinceStart = (looked: null | string, now: Date): Date => {
  const floor = now.getTime() - TODAY_SINCE_MAX_DAYS * 86_400_000;
  const t = ms(looked);
  if (!Number.isFinite(t)) return new Date(now.getTime() - TODAY_SINCE_DEFAULT_HOURS * 3_600_000);
  return new Date(Math.max(floor, Math.min(t, now.getTime())));
};

const sinceKindOf = (status: null | string, note: null | string): TodaySinceKind =>
  status === "ok" ? "ok" : status === "stopped" ? "stopped" : /^Stalled:/.test(String(note ?? "")) ? "stalled" : "failed";

/**
 * What to do first, by a fixed order (U2). An approval close to expiring, soonest first: it
 * is the one thing here that stops being answerable. Then the task overdue longest. Then the
 * earliest thing due today. After those three the spec is silent, so: any approval, oldest
 * first, then the nearest open heads-up, then nothing.
 */
export const firstOf = (approvals: TodayApproval[], tasks: TodayTask[], headsups: HeadsupView[]): TodayBrief["first"] => {
  const expiring = approvals.filter((a) => a.expiringSoon).sort((a, b) => ms(a.expiresAt) - ms(b.expiresAt))[0];
  if (expiring) return { id: expiring.id, kind: "approval", reason: "expiring", title: expiring.summary };
  const byDue = [...tasks].sort((a, b) => ms(a.due) - ms(b.due));
  const overdue = byDue.find((t) => t.overdue);
  if (overdue) return { id: overdue.id, kind: "task", reason: "overdue", title: overdue.title };
  const due = byDue[0];
  if (due) return { id: due.id, kind: "task", reason: "due-today", title: due.title };
  const waiting = [...approvals].sort((a, b) => ms(a.ts) - ms(b.ts))[0];
  if (waiting) return { id: waiting.id, kind: "approval", reason: "waiting", title: waiting.summary };
  const offer = [...headsups].sort((a, b) => ms(a.dueAt) - ms(b.dueAt))[0];
  if (offer) return { id: offer.id, kind: "headsup", reason: "waiting", title: offer.subject };
  return { id: null, kind: "none", reason: "none", title: "" };
};

/**
 * The one number: how many places need you. A thread with a question waiting, or with a
 * reply you have not read, is one place however many of each it holds, and an approval that
 * belongs to no thread is one more. This is the rule the web tab title already used (the
 * blue dots in the sidebar, counted), so the title, the iPhone icon and the Mac Dock agree.
 * Tasks and heads-ups are not in it: they have their own nudges, and a badge that never
 * reaches zero stops being read.
 */
export const waitingCount = (t: { approvals: Pick<TodayApproval, "conversationId">[]; threads: Pick<TodayThread, "id">[] }): number => {
  const threads = new Set<number>(t.threads.map((c) => c.id));
  let loose = 0;
  for (const a of t.approvals) a.conversationId == null ? loose++ : threads.add(a.conversationId);
  return threads.size + loose;
};

export const assembleToday = (input: TodayInput, now: Date): Today => {
  const nowMs = now.getTime();
  const hidden = (key: string): boolean => isLater(input.later, key, now);

  const approvals: TodayApproval[] = input.approvals
    .filter((c) => !hidden(`approval:${c.id}`))
    .map((c) => {
      const asked = ms(c.ts);
      const expires = input.expireAfterMin > 0 && Number.isFinite(asked) ? asked + input.expireAfterMin * 60_000 : NaN;
      return {
        args: String(c.args ?? ""),
        conversationId: c.conversation_id ?? null,
        expiresAt: Number.isFinite(expires) ? new Date(expires).toISOString() : null,
        expiringSoon: Number.isFinite(expires) && expires - nowMs <= TODAY_EXPIRING_HOURS * 3_600_000,
        from: c.from ?? null,
        id: c.id,
        summary: clip(String(c.summary ?? "").split("\n")[0], 160),
        text: String(c.summary ?? ""),
        tool: c.tool,
        ts: c.ts,
        why: c.reason ? clip(c.reason, 200) : null,
      };
    })
    .sort((a, b) => Number(b.expiringSoon) - Number(a.expiringSoon) || ms(a.ts) - ms(b.ts));

  const dayEnd = endOfLocalDay(now).getTime();
  const tasks: TodayTask[] = input.tasks
    .filter((t) => Number.isFinite(ms(t.due)) && ms(t.due) < dayEnd && !hidden(`task:${t.id}`))
    .map((t) => ({ due: t.due as string, id: t.id, overdue: ms(t.due) < nowMs, title: t.title, waitingOn: t.waiting_on ?? null }))
    .sort((a, b) => ms(a.due) - ms(b.due));

  const headsups = input.headsups.filter((h) => h.state === "offered" && !hidden(`headsup:${h.id}`));

  const from = sinceStart(input.looked, now);
  // Counted from every pending approval, Later or not: hiding a card does not answer it, and the job's
  // row should still say it is waiting on you.
  const waitingBy = new Map<number, number>();
  for (const c of input.approvals) if (c.from) waitingBy.set(c.from.runId, (waitingBy.get(c.from.runId) ?? 0) + 1);
  const names = new Map(input.schedules.map((s) => [s.id, s.name]));
  // The last one a run sent is the one kept: a brief that notifies twice ends on its summary.
  const findings = new Map<number, string>();
  for (const n of input.notified ?? []) {
    const said = clip(n.body, TODAY_FINDING_CHARS) || clip(n.title, TODAY_FINDING_CHARS);
    if (said) findings.set(n.runId, said);
  }
  const overdueBefore = nowMs - TODAY_OVERDUE_MINUTES * 60_000;
  const all: TodaySince[] = [
    ...input.runs
      .filter((r) => Number.isFinite(ms(r.finished)) && ms(r.finished) > from.getTime() && ms(r.finished) <= nowMs)
      .map((r) => ({
        at: r.finished as string,
        detail: clip(String(r.note ?? ""), 240),
        finding: findings.get(r.id) ?? "",
        key: `run:${r.id}`,
        kind: sinceKindOf(r.status, r.note),
        runId: r.id,
        scheduleId: r.schedule_id ?? null,
        title: clip(r.scheduleName ?? (r.schedule_id != null ? names.get(r.schedule_id) : "") ?? "", 80) || clip(String(r.task ?? ""), 80) || `Run #${r.id}`,
        waiting: waitingBy.get(r.id) ?? 0,
      })),
    ...input.schedules
      .filter((s) => Number.isFinite(ms(s.last_skip_at)) && ms(s.last_skip_at) > from.getTime() && ms(s.last_skip_at) <= nowMs)
      .map((s) => ({
        at: s.last_skip_at as string,
        detail: clip(String(s.last_skip_reason ?? ""), 240),
        finding: "",
        key: `skip:${s.id}:${s.last_skip_slot ?? s.last_skip_at}`,
        kind: "skipped" as const,
        runId: null,
        scheduleId: s.id,
        title: clip(s.name, 80),
        waiting: 0,
      })),
    // Not "since you last looked": a job that should have started and has not stays here until it
    // does, whatever Seen says. It is the one case no run row and no skip can report.
    ...input.schedules
      .filter((s) => s.enabled === 1 && Number.isFinite(ms(s.next_run ?? null)) && ms(s.next_run ?? null) < overdueBefore)
      .map((s) => ({
        at: s.next_run as string,
        detail: "Its run was due and has not started. The scheduler may be stopped.",
        finding: "",
        key: `overdue:${s.id}:${s.next_run}`,
        kind: "overdue" as const,
        runId: null,
        scheduleId: s.id,
        title: clip(s.name, 80),
        waiting: 0,
      })),
  ].sort((a, b) => ms(b.at) - ms(a.at));
  // A clean run with nothing to say and nothing waiting is counted, not listed.
  const isQuiet = (s: TodaySince): boolean => s.kind === "ok" && !s.finding && s.waiting === 0;
  const since = all.filter((s) => !isQuiet(s)).slice(0, TODAY_SINCE_MAX_ROWS);

  const threads: TodayThread[] = input.threads
    .filter((c) => !hidden(`thread:${c.id}`))
    .map((c) => ({ id: c.id, title: clip(c.title ?? "", 120) || "Untitled", updated: c.updated }));

  // Counted before the row limit, so the sentence is true when the list is cut short.
  const count = (kind: TodaySinceKind): number => all.filter((s) => s.kind === kind).length;
  const brief: TodayBrief = {
    done: {
      failed: count("failed"),
      found: all.filter((s) => s.kind === "ok" && s.finding).length,
      ok: count("ok"),
      overdue: count("overdue"),
      quiet: all.filter(isQuiet).length,
      skipped: count("skipped"),
      stalled: count("stalled"),
    },
    first: firstOf(approvals, tasks, headsups),
    waiting: { approvals: approvals.length, headsups: headsups.length, tasks: tasks.length, threads: threads.length },
  };

  return {
    approvals,
    brief,
    count: waitingCount({ approvals, threads }),
    headsups,
    later: Object.keys(pruneLater(input.later, now)).length,
    mail: input.mail ?? [],
    now: now.toISOString(),
    since,
    sinceFrom: from.toISOString(),
    tasks,
    threads,
  };
};

// --- the stored half ---------------------------------------------------------------------

export const readLater = (): Record<string, string> => {
  try {
    const parsed = JSON.parse(store.kvGet(LATER_KEY)?.value ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
};

const KEY_SHAPE = /^(approval|headsup|task|thread):\d+$/;

/**
 * Put one item off until the next morning, or bring it back with `undo`. Only the four kinds
 * of item that Today lists can be put off, by a key of that exact shape, so this cannot be
 * used to store anything else. Returns false for a key it does not accept.
 */
export const setLater = (key: string, now: Date = new Date(), undo = false): boolean => {
  if (!KEY_SHAPE.test(String(key ?? ""))) return false;
  const later = pruneLater(readLater(), now);
  if (undo) delete later[key];
  else later[key] = laterUntil(now).toISOString();
  store.kvSet(LATER_KEY, JSON.stringify(later));
  return true;
};

/** Bring back everything that was put off. */
export const clearLater = (): void => store.kvSet(LATER_KEY, "{}");

/** "I have seen these": move the start of "since you last looked" to now. */
export const markLooked = (now: Date = new Date()): void => store.kvSet(LOOKED_KEY, now.toISOString());

/**
 * The unattended job behind an approval (A6): the root of its run, if that root is a schedule or the
 * heartbeat. A chat turn's question is answered in its thread, so it names no job.
 */
const approvalFrom = (runId: null | number): TodayApproval["from"] => {
  const root = store.rootRun(runId);
  if (!root || !isUnattendedKind(root.kind ?? "")) return null;
  const title =
    clip(root.scheduleName ?? "", 80) || (root.kind === "heartbeat" ? "Heartbeat" : clip(String(root.task ?? ""), 80)) || `Run #${root.id}`;
  return { runId: root.id, scheduleId: root.scheduleId, title };
};

/**
 * The `notify` calls behind the listed runs, each under its top-level run: a helper's message is
 * its job's. Only executed calls, so one the broker refused is not a finding. Read from the
 * `actions` ledger, which every tool call already lands in, so a finding needs no record of its own.
 */
const notifiedBy = (runs: { id: number; started?: null | string }[]): NonNullable<TodayInput["notified"]> => {
  const ids = new Set(runs.map((r) => r.id));
  const earliest = runs.map((r) => String(r.started ?? "")).filter(Boolean).sort()[0];
  if (!earliest) return [];
  const rows = store.rawDb
    .prepare("SELECT run_id, args FROM actions WHERE tool = 'notify' AND decision = 'executed' AND ts >= ? ORDER BY id DESC LIMIT ?")
    .all(earliest, TODAY_FINDING_SCAN_ROWS) as unknown as { args: string; run_id: null | number }[];
  const out: NonNullable<TodayInput["notified"]> = [];
  for (const row of rows.reverse()) {
    if (row.run_id == null) continue;
    const runId = store.rootRunId(row.run_id);
    if (!ids.has(runId)) continue;
    try {
      const args = JSON.parse(row.args) as { body?: unknown; title?: unknown } | null;
      out.push({ body: String(args?.body ?? ""), runId, title: String(args?.title ?? "") });
    } catch {
      /* a row whose args do not parse is not a finding */
    }
  }
  return out;
};

export const readToday = (now: Date = new Date()): Today => {
  const from = sinceStart(store.kvGet(LOOKED_KEY)?.value ?? null, now);
  const runs = store.rawDb
    .prepare(
      // Top-level unattended runs only: a helper's result is part of the job that started it.
      "SELECT r.id, r.status, r.note, r.started, r.finished, r.task, r.schedule_id, s.name AS scheduleName FROM runs r " +
        "LEFT JOIN schedules s ON s.id = r.schedule_id " +
        "WHERE r.kind IN ('schedule','heartbeat') AND r.parent_run_id IS NULL AND r.finished IS NOT NULL AND r.finished > ? " +
        "ORDER BY r.finished DESC LIMIT ?",
    )
    .all(from.toISOString(), TODAY_SINCE_SCAN_ROWS) as unknown as (TodayInput["runs"][number] & { started: null | string })[];
  const today = assembleToday(
    {
      approvals: store.listConfirmations("pending").map((c) => ({ ...c, from: approvalFrom(c.run_id) })),
      expireAfterMin: CONFIRM_EXPIRE_AFTER_MIN,
      headsups: headsupLedger.listForClient("open"),
      later: readLater(),
      looked: store.kvGet(LOOKED_KEY)?.value ?? null,
      // Labelled mail still unread at the last inbox pass, read from the database and never
      // from Gmail (checkin/buckets.ts). Empty unless the inbox sort dial is On (src/modes.ts).
      mail: todayMail(inboxSortMode(), sourcePrefs().mail),
      notified: notifiedBy(runs),
      runs,
      schedules: store.listSchedules(),
      tasks: listTasks({ limit: 300, status: "open" }),
      threads: store
        .listConversations(200)
        .filter((c) => c.unread === 1)
        .map((c) => ({ id: c.id, title: c.title, updated: c.updated })),
    },
    now,
  );
  return {
    ...today,
    dropZone: dropZoneCard(
      countUnfiled(),
      listItems({ limit: TODAY_DROP_NAMES, unfiled: true }).map((i) => i.name),
    ),
    meetingTodos: meetingsWithTodos(),
  };
};

/**
 * The count alone, for a push's badge. Never throws: a notification must not be lost because
 * the number on the icon could not be worked out, so a failure sends no badge at all.
 */
export const waitingNow = (now: Date = new Date()): null | number => {
  try {
    const later = readLater();
    return waitingCount({
      approvals: store
        .listConfirmations("pending")
        .filter((c) => !isLater(later, `approval:${c.id}`, now))
        .map((c) => ({ conversationId: c.conversation_id ?? null })),
      threads: store.listConversations(200).filter((c) => c.unread === 1 && !isLater(later, `thread:${c.id}`, now)),
    });
  } catch {
    return null;
  }
};
