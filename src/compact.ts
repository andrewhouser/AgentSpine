/**
 * Keep a long run's context in bounds (PLAN-open-work section 10, LP3, built 2026-11-25).
 *
 * Every step resends the whole history, and on this model host prefill, not generation, is the expensive part. A run
 * that reads three long pages carries all three into every later step. So once the loop's messages pass a threshold,
 * older tool results are replaced by a stub that says what was there and how to read it again (`read_more` on a ref),
 * oldest first, until the estimate is back under a lower mark. The newest results stay whole, because those are what
 * the next step is about.
 *
 * Rarely, on purpose. A compaction rewrites history from the first stub onward, so the next request pays prefill on
 * all of it again. Going down to well under the threshold (not just under it) is what keeps this from happening every
 * step. The prefix before the run's own goal (system prompt, envelope, context, chat history) is never touched.
 *
 * The size is an estimate (characters over four), not the model's tokenizer: it decides when to act, and a wrong guess
 * by a few percent moves the moment slightly, nothing more. The numbers are in config.ts, to be set on the model host.
 */
import type { Msg } from "./llm.ts";

/** Characters per token for the estimate. English prose on Qwen-family tokenizers runs close to four. */
export const CHARS_PER_TOKEN = 4;

/** Stubs are made only for results at least this long; a short one costs less than the prefill a rewrite would. */
const MIN_STUB_CHARS = 600;

const textOf = (m: Msg): string => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));

export const estimateTokens = (messages: Msg[]): number =>
  Math.ceil(messages.reduce((n, m) => n + textOf(m).length, 0) / CHARS_PER_TOKEN);

const RESULT = /^tool result \[[a-z-]+\]:/;
const STUB = "[agentspine] Compacted";

export interface CompactOptions {
  /** Act once the estimate reaches this. */
  atTokens: number;
  /** Messages before this index are the prefix and are never changed (the run's goal is the last of them). */
  from: number;
  /** The newest this-many tool results are always kept whole. */
  keepRecent: number;
  /** Hold the full text somewhere `read_more` can reach and return its ref, or null when it cannot be held. */
  hold: (text: string) => null | string;
  /** Stop once the estimate is at or under this fraction of `atTokens`. */
  toFraction: number;
}

export interface CompactResult {
  after: number;
  before: number;
  stubs: number;
}

/** Compact in place, if needed. Returns what it did; `stubs: 0` means nothing changed. */
export const compactMessages = (messages: Msg[], o: CompactOptions): CompactResult => {
  const before = estimateTokens(messages);
  if (before < o.atTokens) return { after: before, before, stubs: 0 };
  const results: number[] = [];
  for (let i = o.from; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "user" && typeof m.content === "string" && RESULT.test(m.content) && !m.content.includes(STUB)) results.push(i);
  }
  const eligible = results.slice(0, Math.max(0, results.length - o.keepRecent));
  const target = o.atTokens * o.toFraction;
  let now = before;
  let stubs = 0;
  for (const i of eligible) {
    if (now <= target) break;
    const full = messages[i].content as string;
    if (full.length < MIN_STUB_CHARS) continue;
    const ref = o.hold(full);
    if (!ref) continue;
    const status = RESULT.exec(full)?.[0] ?? "tool result:";
    const stub =
      `${status}\n${STUB} to save room: this ${full.length.toLocaleString("en-US")}-character result is held under ref ${ref}. ` +
      `If you still need it: {"action":"tool","tool":"read_more","args":{"ref":"${ref}","offset":0}}`;
    now -= Math.ceil((full.length - stub.length) / CHARS_PER_TOKEN);
    messages[i] = { content: stub, role: "user" };
    stubs++;
  }
  return { after: stubs ? estimateTokens(messages) : before, before, stubs };
};

/**
 * The compaction point on a provider whose context window is known (M1.19, docs/MODELS.md "Context windows").
 *
 * `COMPACT_AT_TOKENS` was one number for every provider, though windows differ by an order of magnitude: a 32k local
 * model and a 1M cloud one. A run compacts before each request, so the request it sends is at most about the point
 * (bar the newest results, kept whole); the window must also hold the reply. So the point is the window less the
 * largest reply a step may ask for (`reserve`), times `WINDOW_SHARE`.
 *
 * 0.75 because the size is an estimate: characters over four (above) is right for English prose, but JSON, code and
 * tool output tokenize nearer three characters a token, so a full estimate can be a third short (4/3 = 1.33, and
 * 1/1.33 = 0.75). The `COMPACT_KEEP_RECENT` newest results stay whole whatever their size, and that same quarter is
 * their room. A 32,768-token window with the 8,192-token reserve compacts at 18,432.
 *
 * `ceiling` (`COMPACT_AT_TOKENS`) still bounds it. A window says what fits, not what is worth sending: every step
 * resends the whole history, so a bigger point is more prefill on the model host (its cost, docs/MODELS.md) and more
 * of the run's token budget (`RUN_TOKENS_PER_STEP`, 22,000 a step) gone each step. A declared window only ever
 * lowers the point; raising it for a big cloud window is a cost choice, made by raising `COMPACT_AT_TOKENS` with
 * every local window declared. No window declared: exactly the ceiling, so an install that sets nothing compacts
 * where it always did.
 */
export const WINDOW_SHARE = 0.75;

export const compactPoint = (window: number | undefined, ceiling: number, reserve: number): number =>
  window === undefined ? ceiling : Math.min(ceiling, Math.floor((window - reserve) * WINDOW_SHARE));

/**
 * The lowest point a declared window may give. The prefix the loop never compacts is about 12,200 estimated tokens for
 * a chat turn (test/fixtures/context-budget.json, systemBlockTokensEst), and the estimate counts it: a point under the
 * prefix would stub a result on every step, rewriting the history each time, which is the prefill this module exists
 * to save. 16,384 leaves a chat turn about 4,000 tokens of its own. A smaller window is refused at load, not run badly.
 */
export const MIN_COMPACT_POINT = 16_384;

/** Above any window a model offers today (the largest are about 10M); a number this big is a typo, not a model. */
const MAX_CONTEXT_WINDOW = 10_000_000;

/**
 * A `*_CONTEXT_WINDOW` setting, checked when config loads: unset or empty is undefined (no window declared, so the
 * provider compacts at the ceiling); otherwise a whole number of tokens that leaves at least `MIN_COMPACT_POINT` after
 * `reserve`. Anything else throws, naming the setting, so a typo stops the boot instead of compacting every step.
 */
export const parseContextWindow = (setting: string, raw: string | undefined, reserve: number): number | undefined => {
  const text = (raw ?? "").trim();
  if (!text) return undefined;
  if (!/^\d+$/.test(text)) {
    throw new Error(`${setting} must be the model's context window as a whole number of tokens, like 32768 (got "${text}").`);
  }
  const window = Number(text);
  if (window > MAX_CONTEXT_WINDOW) throw new Error(`${setting}=${text} is more tokens than any model's context window; check for an extra digit.`);
  const point = compactPoint(window, Number.POSITIVE_INFINITY, reserve);
  if (point < MIN_COMPACT_POINT) {
    const least = Math.ceil(MIN_COMPACT_POINT / WINDOW_SHARE + reserve);
    throw new Error(
      `${setting}=${text} is too small for the agent loop: after the ${reserve}-token reply reserve it leaves ${Math.max(0, point)} ` +
        `tokens to compact at, under the ${MIN_COMPACT_POINT} its system prompt and a little work need. Declare the model's real ` +
        `window (at least ${least}), or leave ${setting} unset.`,
    );
  }
  return window;
};
