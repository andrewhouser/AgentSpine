import { tagUntrusted } from "../audit.ts";
import { rawDb } from "../memory/store.ts";
import { endOfLocalDay, isLater, readLater } from "../today.ts";
import { describeTask, listTasks } from "./store.ts";

/**
 * Project activity is a relevance signal. Never load the chat text here.
 */
export const briefTasks = (scheduleId: number | null, now = new Date()): string => {
  const previous = rawDb
    .prepare(
      "SELECT started FROM runs WHERE schedule_id = ? AND kind = 'schedule' AND status = 'ok' " +
        "AND parent_run_id IS NULL ORDER BY started DESC LIMIT 1",
    )
    .get(scheduleId) as { started: string } | undefined;
  // Cover a weekend, but don't empty a month's backlog into a returning user's brief.
  const floor = new Date(now.getTime() - 4 * 86_400_000).toISOString();
  const since = previous && previous.started > floor ? previous.started : floor;
  const active = new Set(
    rawDb
      .prepare(
        "SELECT DISTINCT c.project_id FROM runs r JOIN conversations c ON c.id = r.conversation_id " +
          "WHERE r.kind = 'chat' AND r.started > ? AND c.archived = 0 AND c.project_id IS NOT NULL",
      )
      .all(since)
      .map((r) => r.project_id),
  );
  const later = readLater();
  const midnight = endOfLocalDay(now).toISOString();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  // Filter before capping so stale overdue work can't crowd out today's deadlines.
  const picks = listTasks({ limit: -1 }).flatMap((task) => {
    if (isLater(later, `task:${task.id}`, now)) return [];
    const dueToday = task.due && task.due >= today && task.due < midnight;
    const justMissed = task.due && task.due < today && task.due > since;
    const changed = task.updated > since;
    const discussed = active.has(task.project_id);
    if (!dueToday && !justMissed && !changed && !discussed) return [];
    const reasons = [
      dueToday && "due today",
      justMissed && "newly overdue",
      changed && "recently updated",
      discussed && "recent chat in this project",
    ].filter(Boolean);
    const rank = dueToday ? 0 : justMissed ? 1 : discussed && changed ? 2 : discussed ? 3 : 4;
    return [{ task, rank, reasons }];
  });
  picks.sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.rank < 2 ? (a.task.due ?? "").localeCompare(b.task.due ?? "") : b.task.updated.localeCompare(a.task.updated)),
  );
  if (!picks.length) return "No tasks on the shortlist.";
  return tagUntrusted(
    "morning task shortlist",
    picks
      .slice(0, 5)
      .map(({ task, reasons }) => `${reasons.join(", ")} — ${describeTask(task)}`)
      .join("\n"),
  );
};
