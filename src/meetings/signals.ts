/**
 * Meeting signals: what code can see in the shape of a conversation (PLAN-open-work section 18, W3).
 *
 * A whisper has two halves. *When* to say something is decided here, by functions over numbers and words that can
 * be tested without a model. *What* to say is the model's, in `whisper.ts`. That split is the project's usual one
 * (code owns the numbers, the model owns the judgment), and it is also the only affordable one: a model reading
 * the transcript every minute to ask "is anything worth saying?" would cost seconds of prefill each time and hold
 * the one local model the coach hotkey needs.
 *
 * Two signals are built, the two code can detect on its own (decided 2026-11-29). "One voice", "left hanging" and
 * "decided, no owner" wait: the first needs live speaker labels, which only the final pass has, and the other two
 * are heuristics over wording that should be counted in Watch before anything is built on them.
 *
 * Every threshold is passed in. The numbers live in `config.ts`, and they are guesses until Watch has counted them.
 */

/** One look at the conversation: when, and the embedding of the minute before it. */
export interface TopicSample {
  /** Milliseconds from the start of the meeting. */
  atMs: number;
  vector: ArrayLike<number>;
}

/** 0 for anything that cannot be compared, never NaN: a NaN here would pass every `>=` test as false, silently. */
export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

/**
 * Words that mean something was settled or taken. Deliberately the past tense and the first person: "we need to
 * decide" is the opposite of a decision, and it is exactly what a circling meeting says.
 */
const DECIDED = /\b(?:we(?:'ve| have)? decided|decision is|let'?s go with|we(?:'ll| will) go with|going with|agreed|action item|i(?:'ll| will) (?:take|own|do|handle|pick)|(?:can|will) you (?:take|own)|you(?:'ll| will) own|settled)\b/i;

export const decided = (text: string): boolean => DECIDED.test(text);

const MINUTE = 60_000;

/**
 * Circling: the last minute still reads like every minute of the stretch before it, and nothing was decided.
 *
 * "Reads like" is the cosine between the newest sample and each earlier one, not between neighbours: a talk that
 * drifts a little every minute ends up somewhere else, and neighbours would never notice. The stretch has to be
 * covered by samples, one for most of its minutes, so a capture that was paused is not mistaken for one topic.
 *
 * Returns how long it has been going on, which is the reason shown beside the line ("circling 9 min").
 */
export const circling = (
  samples: TopicSample[],
  nowMs: number,
  /** What was said during the stretch. A decision in it means the talk went somewhere. */
  said: string,
  opts: { minutes: number; similarity: number },
): { minutes: number } | null => {
  const past = samples.filter((s) => s.atMs <= nowMs).sort((a, b) => a.atMs - b.atMs);
  const latest = past.at(-1);
  if (!latest) return null;
  // Walk back from now for as long as the topic holds.
  let from = latest.atMs;
  let held = 0;
  for (let i = past.length - 1; i >= 0; i--) {
    if (cosine(latest.vector, past[i]!.vector) < opts.similarity) break;
    from = past[i]!.atMs;
    held++;
  }
  const minutes = Math.round((latest.atMs - from) / MINUTE);
  if (minutes < opts.minutes) return null;
  // One sample for at least three minutes in four of it.
  if (held < minutes * 0.75) return null;
  if (decided(said)) return null;
  return { minutes };
};

/** A calendar event that starts this close to the meeting's own start is the meeting, not what follows it. */
const SAME_EVENT_MS = 10 * MINUTE;

/**
 * Running out: the next thing on the calendar starts in a few minutes.
 *
 * The calendar cache keeps when events start and not when they end (`src/calendar-cache.ts`), so this is not
 * "the meeting is scheduled to finish". It is the hard stop you actually have, which on a manager's back-to-back
 * day is the same moment. Only start times are used: an event's title is someone else's text and never reaches a
 * prompt.
 */
export const runningOut = (
  now: Date,
  meetingStarted: Date,
  eventStarts: Date[],
  opts: { minutes: number },
): { minutesLeft: number } | null => {
  const after = meetingStarted.getTime() + SAME_EVENT_MS;
  const next = eventStarts
    .map((d) => d.getTime())
    .filter((ms) => Number.isFinite(ms) && ms > after)
    .sort((a, b) => a - b)[0];
  if (next === undefined) return null;
  const left = (next - now.getTime()) / MINUTE;
  if (left <= 0 || left > opts.minutes) return null;
  return { minutesLeft: Math.ceil(left) };
};
