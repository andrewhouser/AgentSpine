/**
 * The weekly trigger for the job proposer and the watcher rewriter (docs/PLAN-open-work.md section 4a, decided
 * 2026-12-10).
 *
 * Both were written "intended for a weekly schedule", and nothing called them: they ran only when you typed
 * `npm run propose` or `npm run rewrite`, so ROLLOUT steps 3 and 5 and SL7 had nothing to act on. This runs them
 * once a week at the same Sunday-evening moment as the weekly review and the retrospective, so what they queue is
 * waiting when you open the review.
 *
 * It adds no new power. The proposer is inference-free and only queues `schedule_create` cards, disabled, for you to
 * read; the rewriter only queues `schedule_update` cards as diffs, and does nothing unless REWRITE_ENABLED is also
 * set. Neither applies anything. Off unless PROPOSE_WEEKLY is exactly "true".
 *
 * One try per week, marked before it runs: both learners swallow their own errors, and a week missed costs one
 * week, where a retry loop on a broken model host would cost a request every sweep.
 */
import { PROPOSE_WEEKLY } from "../config.ts";
import { localDay } from "../cloud-cap.ts";
import { isQuietNow } from "../headsup/prefs.ts";
import { kvGet, kvSet } from "../memory/store.ts";
import { REVIEW_HOUR, REVIEW_WEEKDAY } from "../outbox-rules.ts";
import { runProposer } from "./propose.ts";
import { runRewriter } from "./rewrite.ts";

const LAST_KEY = "learners:weekly:last";

/** The review's moment (Sunday from REVIEW_HOUR, outside quiet hours), once per local day it falls on. */
export const weeklyLearnersDue = (now: Date = new Date(), enabled: boolean = PROPOSE_WEEKLY): boolean => {
  if (!enabled) return false;
  if (now.getDay() !== REVIEW_WEEKDAY || now.getHours() < REVIEW_HOUR || isQuietNow(now)) return false;
  return kvGet(LAST_KEY)?.value !== localDay(now);
};

export interface WeeklyLearnersResult {
  proposals: number[];
  rewrites: number[];
}

let running = false;

/**
 * Run the proposer, then the rewriter, if this week's turn is due. Returns the confirmation ids each queued, or
 * null when nothing ran. Never throws. `learners` is a test seam.
 */
export const runWeeklyLearners = async (
  now: Date = new Date(),
  opts: { enabled?: boolean; learners?: { propose: () => number[]; rewrite: () => Promise<number[]> } } = {},
): Promise<null | WeeklyLearnersResult> => {
  if (running || !weeklyLearnersDue(now, opts.enabled ?? PROPOSE_WEEKLY)) return null;
  running = true;
  const { propose, rewrite } = opts.learners ?? { propose: runProposer, rewrite: runRewriter };
  try {
    kvSet(LAST_KEY, localDay(now));
    const proposals = propose();
    // Separate try: a rewriter that failed must not hide the proposals already queued.
    let rewrites: number[] = [];
    try {
      rewrites = await rewrite();
    } catch (err) {
      console.warn(`[weekly learners] rewriter skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
    console.log(`[weekly learners] queued ${proposals.length} job proposal(s) and ${rewrites.length} watcher rewrite(s) for review`);
    return { proposals, rewrites };
  } catch (err) {
    console.warn(`[weekly learners] skipped: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  } finally {
    running = false;
  }
};
