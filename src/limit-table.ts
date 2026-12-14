/**
 * What a provider's failed answer means for routing (M1.6, PLAN-open-work section 22; PLATFORM section 7,
 * "Several providers, in order"). One table per API kind, because the same status means different things:
 * OpenAI's 429 is a rate limit when its code is `rate_limit_exceeded` and an unpaid bill when it is
 * `insufficient_quota`, and only the code and the headers tell them apart.
 *
 * ## Four outcomes, and everything else is today's handling
 *
 * - `rate_limit`: the provider is at its limit. With a reset time in the headers it cools down until then;
 *   with none, a wait that doubles from `FIRST_WAIT_MS` up to `WAIT_CEILING_MS` (src/provider-state.ts).
 *   Never retried in place: the next request to it would be refused the same way, so the router moves down.
 * - `broken`: a rejected key, a model name the provider does not know, a quota or bill with no reset. It is
 *   skipped until a person clears it, and the person is told once.
 * - `retry_here`: overloaded or briefly down. Retried on the same provider first, as `src/router.ts` always
 *   has, and leaves no state behind.
 * - No row matches: exactly what happened before this table, `retryable` decides a retry in place and then
 *   the router moves down, with no state. A plain 400 or a context-length error is about the prompt, not
 *   the provider, so nothing here marks a provider broken for it. Unknown never defaults to broken.
 *
 * ## Where the rows come from
 *
 * Every row today is `source: "docs"`: written from the provider's published documentation, NOT from an
 * answer recorded on this install, because recording needs the owner's keys. Written 2026-12-13 from what
 * those pages said as remembered, not re-read against them that night; a row a recording or the live page
 * contradicts is wrong, not the recording. The shape is chosen so a
 * recording replaces a row rather than the code: add the recorded answer to
 * `test/fixtures/limit-answers.json` with `"source": "recorded"`, run `test/limit-table.test.mjs`, and
 * change the row here only if the recording disagrees, flipping its `source` to `"recorded"`.
 *
 * A local server (mlx_lm.server, llama.cpp, Ollama, vLLM, LM Studio) is never marked broken or cooled by
 * this table. None of them documents a rate limit or a quota, and a local provider is the only place
 * private work may go: a false "broken" would refuse every private request until a person noticed.
 * A real local fault fails each call, loudly, as it did before.
 */
import type { LLMError } from "./llm.ts";

export type ApiKind = "anthropic" | "local" | "openai" | "openai-compatible";

export type LimitOutcome = "broken" | "rate_limit" | "retry_here";

export interface LimitRow {
  /** The HTTP status, or "network" for a failure with no answer at all (refused, reset, unreachable). */
  status: "network" | number;
  /** The provider's error code or type (`LLMError.code`); absent matches any. */
  code?: RegExp;
  outcome: LimitOutcome;
  /** "docs" until a real answer from this provider has been recorded and agrees. */
  source: "docs" | "recorded";
  /** Where the row was read from. */
  ref: string;
}

const OPENAI_ERRORS = "https://platform.openai.com/docs/guides/error-codes";
const OPENAI_LIMITS = "https://platform.openai.com/docs/guides/rate-limits";
const ANTHROPIC_ERRORS = "https://docs.anthropic.com/en/api/errors";
const ANTHROPIC_LIMITS = "https://docs.anthropic.com/en/api/rate-limits";

/**
 * Rows are matched in order; the first whose status and code both match wins. A row with a code goes
 * before the row for the same status without one.
 */
export const LIMIT_TABLE: Record<ApiKind, LimitRow[]> = {
  anthropic: [
    { outcome: "broken", ref: ANTHROPIC_ERRORS, source: "docs", status: 401 }, // authentication_error
    { outcome: "broken", ref: ANTHROPIC_ERRORS, source: "docs", status: 402 }, // billing_error
    { outcome: "broken", ref: ANTHROPIC_ERRORS, source: "docs", status: 403 }, // permission_error
    { code: /^not_found_error$/, outcome: "broken", ref: ANTHROPIC_ERRORS, source: "docs", status: 404 }, // the model name
    { outcome: "rate_limit", ref: ANTHROPIC_LIMITS, source: "docs", status: 429 }, // rate_limit_error, with retry-after
    { outcome: "retry_here", ref: ANTHROPIC_ERRORS, source: "docs", status: 500 }, // api_error
    { outcome: "retry_here", ref: ANTHROPIC_ERRORS, source: "docs", status: 504 }, // timeout_error
    { outcome: "retry_here", ref: ANTHROPIC_ERRORS, source: "docs", status: 529 }, // overloaded_error
    { outcome: "retry_here", ref: ANTHROPIC_ERRORS, source: "docs", status: "network" },
  ],
  local: [
    // Overloaded or down. Never a cool-down: see the header.
    { outcome: "retry_here", ref: "local OpenAI-compatible servers", source: "docs", status: 429 },
    { outcome: "retry_here", ref: "local OpenAI-compatible servers", source: "docs", status: 500 },
    { outcome: "retry_here", ref: "local OpenAI-compatible servers", source: "docs", status: 502 },
    { outcome: "retry_here", ref: "local OpenAI-compatible servers", source: "docs", status: 503 },
    { outcome: "retry_here", ref: "local OpenAI-compatible servers", source: "docs", status: 504 },
    { outcome: "retry_here", ref: "local OpenAI-compatible servers", source: "docs", status: "network" },
  ],
  openai: [
    { outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 401 }, // invalid_api_key, and an org the key is not in
    { outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 403 }, // unsupported country, region or territory
    { code: /^model_not_found$/, outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 404 },
    // The bill: same status as a rate limit, no reset, and only a person can fix it.
    { code: /^insufficient_quota$/, outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 429 },
    { outcome: "rate_limit", ref: OPENAI_LIMITS, source: "docs", status: 429 }, // rate_limit_exceeded, x-ratelimit-reset-*
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 500 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 502 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 503 }, // overloaded, "slow down"
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 504 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: "network" },
  ],
  // Any other cloud host speaking the OpenAI wire format (OpenRouter, Together, a company gateway). The
  // OpenAI rows, plus 402, which OpenRouter documents for credits that have run out.
  "openai-compatible": [
    { outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 401 },
    { outcome: "broken", ref: "https://openrouter.ai/docs/api-reference/errors", source: "docs", status: 402 },
    { outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 403 },
    { code: /^model_not_found$/, outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 404 },
    { code: /^insufficient_quota$/, outcome: "broken", ref: OPENAI_ERRORS, source: "docs", status: 429 },
    { outcome: "rate_limit", ref: OPENAI_LIMITS, source: "docs", status: 429 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 500 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 502 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 503 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: 504 },
    { outcome: "retry_here", ref: ANTHROPIC_ERRORS, source: "docs", status: 529 },
    { outcome: "retry_here", ref: OPENAI_ERRORS, source: "docs", status: "network" },
  ],
};

/**
 * The API a provider speaks, from its class and address. A local provider is `local` wherever it points;
 * a cloud one is named by its host, and any host not known here gets the generic OpenAI-compatible rows.
 */
export const apiKindOf = (p: { baseUrl: string; class: string }): ApiKind => {
  if (p.class === "local") return "local";
  let host = "";
  try {
    host = new URL(p.baseUrl).hostname.toLowerCase();
  } catch {
    /* an address that does not parse gets the generic rows */
  }
  if (host === "api.openai.com") return "openai";
  if (host === "api.anthropic.com") return "anthropic";
  return "openai-compatible";
};

// --- reset times -------------------------------------------------------------------------------------

/**
 * The longest cool-down a header is believed for: one day. The longest documented window is a day (OpenAI's
 * per-day request and token limits), so a reset further off than that is read as a mistake, not obeyed for a
 * week. A probe after a day costs one request.
 */
export const MAX_RESET_MS = 24 * 60 * 60 * 1000;

/** The shortest: a reset already past or "0s" still waits one second, so a burst does not re-hit it at once. */
export const MIN_RESET_MS = 1000;

/**
 * OpenAI's reset headers are Go-style durations: "1s", "6m0s", "20ms", "1h2m3.5s" (OPENAI_LIMITS). Returns
 * milliseconds, or null for anything else.
 */
export const parseDuration = (text: string): null | number => {
  const s = text.trim();
  if (!s || !/^(?:\d+(?:\.\d+)?(?:h|ms|m|s))+$/.test(s)) return null;
  let ms = 0;
  for (const [, num, unit] of s.matchAll(/(\d+(?:\.\d+)?)(h|ms|m|s)/g)) {
    const n = Number(num);
    ms += unit === "h" ? n * 3_600_000 : unit === "m" ? n * 60_000 : unit === "s" ? n * 1000 : n;
  }
  return ms;
};

/**
 * When the provider says its limit resets, as an epoch ms, or null when it did not say (or said something
 * that does not parse, which is treated the same: no reset, so the doubling wait applies).
 *
 * In order: `retry-after-ms`, then `retry-after` (whole seconds, or an HTTP date; both providers send it on a
 * 429), then the per-limit resets: OpenAI's `x-ratelimit-reset-{requests,tokens}` (durations) and Anthropic's
 * `anthropic-ratelimit-*-reset` (RFC 3339 times). Of those, the ones whose matching `remaining` is 0 are the
 * limits actually hit; if none says 0, the latest reset is taken, since waiting a little long costs one
 * provider for a little while and waiting too short costs a wasted probe.
 */
export const resetAt = (headers: Record<string, string>, now: number): null | number => {
  const clamp = (at: number): number => Math.min(now + MAX_RESET_MS, Math.max(now + MIN_RESET_MS, at));
  const ms = headers["retry-after-ms"];
  if (ms != null && /^\d+(?:\.\d+)?$/.test(ms.trim())) return clamp(now + Number(ms));
  const after = headers["retry-after"];
  if (after != null) {
    if (/^\d+(?:\.\d+)?$/.test(after.trim())) return clamp(now + Number(after) * 1000);
    const date = Date.parse(after);
    if (!Number.isNaN(date)) return clamp(date);
  }
  const hit: number[] = [];
  const all: number[] = [];
  for (const [name, value] of Object.entries(headers)) {
    let at: null | number = null;
    let remaining: string | undefined;
    const openai = /^x-ratelimit-reset-(.+)$/.exec(name);
    const anthropic = /^anthropic-ratelimit-(.+)-reset$/.exec(name);
    if (openai) {
      const d = parseDuration(value);
      at = d == null ? null : now + d;
      remaining = headers[`x-ratelimit-remaining-${openai[1]}`];
    } else if (anthropic) {
      const t = Date.parse(value);
      at = Number.isNaN(t) ? null : t;
      remaining = headers[`anthropic-ratelimit-${anthropic[1]}-remaining`];
    }
    if (at == null) continue;
    all.push(at);
    if (remaining != null && Number(remaining) === 0) hit.push(at);
  }
  const pick = hit.length ? hit : all;
  return pick.length ? clamp(Math.max(...pick)) : null;
};

// --- the verdict ---------------------------------------------------------------------------------------

export type Verdict =
  | { kind: "broken"; row: LimitRow; why: string }
  | { kind: "rate_limit"; row: LimitRow; until: null | number; why: string }
  | { kind: "retry_here"; row: LimitRow }
  | { kind: "unmatched" };

const isNetwork = (err: LLMError): boolean => err.status == null && err.retryable && !err.timedOut;

/** What a failure means for the provider that gave it. Our own timeout is never the provider's limit. */
export const classify = (api: ApiKind, err: LLMError, now: number = Date.now()): Verdict => {
  if (err.timedOut) return { kind: "unmatched" };
  const status: "network" | null | number = err.status ?? (isNetwork(err) ? "network" : null);
  if (status == null) return { kind: "unmatched" };
  const row = LIMIT_TABLE[api].find((r) => r.status === status && (!r.code || (err.code != null && r.code.test(err.code))));
  if (!row) return { kind: "unmatched" };
  const said = `${status}${err.code ? ` ${err.code}` : ""}`;
  if (row.outcome === "broken") return { kind: "broken", row, why: said };
  if (row.outcome === "rate_limit") return { kind: "rate_limit", row, until: resetAt(err.headers, now), why: said };
  return { kind: "retry_here", row };
};
