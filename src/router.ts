/**
 * Model router. Picks a tier, and falls back down the tiers when one is unreachable.
 *
 * Two independent things are being decided here, and keeping them separate is what makes
 * the routing safe:
 *
 *   - **Which tier should do this work** — a cost/latency question, answered by the
 *     caller (an agent's declared tier, the turn classifier, or an explicit override).
 *   - **Which provider is ALLOWED to see this** — a privacy question, answered by
 *     `sensitivity` and the provider's class (src/providers.ts). `"private"` goes only to a
 *     `local` provider, or a `cloud` one accepted for it (M1.10), no matter what the first
 *     question said. `resolveTier` decides it, and `send` checks it again, because every
 *     leg passes through `send` and a fallback must not be the way round it.
 *
 * Fallback is always *downward into local*: if the chosen tier's server is down we try
 * standard, and only reach for cloud when the caller allowed it. A tier being unreachable
 * must never quietly upgrade a private request.
 *
 * `vision` is the exception, and `fallbacksFor` below is where it is made.
 */
import { CloudCapError, guardCloudCall } from "./cloud-cap.ts";
import { mayCarry, RailRefusal } from "./providers.ts";
import type { Carrying } from "./providers.ts";
import { LLM_RETRIES, LLM_RETRY_BASE_MS } from "./config.ts";
import { chatReply, clientFor, LLMError } from "./llm.ts";
import type { ChatOpts, Msg } from "./llm.ts";
import * as store from "./memory/store.ts";
import { StoppedError } from "./stop.ts";
import { resolveTier, tierConfig } from "./tiers.ts";
import type { Tier, TierConfig } from "./tiers.ts";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Backoff before retry attempt `n` (1-based): exponential with FULL jitter — a random wait
 * in [0, base * 2^(n-1)). Jitter matters because several scheduled runs can hit a
 * briefly-down host at once; a fixed delay would resynchronise them onto the same retry
 * instant and stampede the server the moment it recovers.
 */
const backoffMs = (attempt: number): number => Math.floor(Math.random() * LLM_RETRY_BASE_MS * 2 ** (attempt - 1));

/** One tier's failure, in a form that fits on the end of a sentence. */
const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export type Sensitivity = "normal" | "private";
export type Prefer = "cloud" | "local";

export interface RouteOpts extends ChatOpts {
  /** "cloud" asks for the deep role, which the cloud provider serves when there is one. */
  prefer?: Prefer;
  /**
   * Content from a project marked "never leaves" (M1.4): local providers only, and no acceptance
   * (M1.10) unlocks it. Implies private. Taken out of the options here, so it never reaches the
   * chat request itself.
   */
  neverLeaves?: boolean;
  /** "private" goes only to a local provider, or a cloud one accepted for it (src/providers.ts). */
  sensitivity?: Sensitivity;
  /** Which tier should do this work. Defaults to "standard". */
  tier?: Tier;
}

export interface RouteResult {
  /** The model that actually answered, for the audit trail. */
  model: string;
  text: string;
  /** The tier that actually answered — may differ from the one asked for, after fallback. */
  tier: Tier;
  /** The reply hit the token cap and was cut off. See ChatReply in llm.ts. */
  truncated: boolean;
  /** The reply was repeating itself and was stopped. See ChatReply in llm.ts. */
  looped: boolean;
  /** Tokens the answering server reported for this call. See ChatReply in llm.ts. */
  usage?: { completionTokens: null | number; promptTokens: null | number };
  via: "cloud" | "local";
}

const send = async (config: TierConfig, messages: Msg[], opts: ChatOpts, sensitivity: Carrying | Sensitivity): Promise<RouteResult> => {
  // The rail, again. `resolveTier` and `fallbacksFor` already kept private content off any
  // provider that may not carry it; this is the one place every leg passes, so a future caller
  // that builds its own list cannot get round it. Unreachable today, and a refusal if reached.
  if (!mayCarry(config, sensitivity)) {
    throw new RailRefusal(config.tier, `${config.provider} is ${config.class}`, typeof sensitivity === "string" ? {} : sensitivity);
  }
  // The cloud token cap (src/cloud-cap.ts). Here rather than in route() because this is the one
  // place every cloud request passes through, fallback legs included, so a cap cannot be
  // skipped by a call that reached the cloud as somebody's second choice. Throws before
  // anything is sent; local providers never reach it. Counted per provider.
  if (config.class === "cloud") guardCloudCall(opts.runId, { provider: config.provider });
  // `tier` is stamped here rather than by the caller because this is the first point that
  // knows which tier is actually being asked. On a fallback the caller's answer is stale,
  // and a timing row blaming `fast` for a call that `standard` served would make the one
  // table meant to settle arguments the source of a new one.
  const { looped, text, truncated, usage } = await chatReply(clientFor(config.baseUrl, config.apiKey), config.model, messages, {
    ...opts,
    tier: config.tier,
  });
  const via = config.class;
  // Written down against the run so the thread can say what really answered. A bookkeeping
  // failure must never fail the call it describes.
  if (opts.runId != null) {
    try {
      store.noteServed(opts.runId, { model: config.model, tier: config.tier, via });
    } catch (err) {
      console.warn(`[router] could not note which model served run ${opts.runId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { looped, model: config.model, text, tier: config.tier, truncated, usage, via };
};

/**
 * Send to one tier, re-attempting the SAME endpoint on a transient failure before giving up.
 *
 * This is the layer that absorbs a flaky LAN model host: a dropped connection or a 5xx
 * retries here (up to `LLM_RETRIES` times, with jittered backoff) rather than failing the
 * run or bouncing to another tier. A deterministic `LLMError` — a 4xx, a reasoning model
 * that returned no content — is NOT retryable and rethrows immediately, so a real bug fails
 * fast instead of being retried into a slow failure. Our OWN timeout is a third case and is
 * also not retried; see the note at the catch below. When retries are
 * exhausted the last error propagates, and the tier-fallback loop in `route` takes over.
 */
const sendWithRetry = async (
  config: TierConfig,
  messages: Msg[],
  opts: ChatOpts,
  sensitivity: Carrying | Sensitivity,
): Promise<RouteResult> => {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= LLM_RETRIES; attempt++) {
    try {
      return await send(config, messages, opts, sensitivity);
    } catch (err) {
      lastErr = err;
      // A timeout is transient-looking but is NOT worth re-attempting here: it says this
      // endpoint could not produce this reply inside the window, and the next attempt sends
      // the same prompt with the same window. Observed cost of treating it as retryable:
      // three full timeouts back to back before the first fallback was even tried. The
      // fallback below is the useful response to a timeout; a retry is pure latency.
      const retryable = err instanceof LLMError && err.retryable && !err.timedOut;
      if (!retryable || attempt === LLM_RETRIES) break;
      const wait = backoffMs(attempt + 1);
      console.warn(
        `[router] ${config.tier} transient failure (attempt ${attempt + 1}/${LLM_RETRIES + 1}), ` +
          `retrying in ${wait}ms: ${err instanceof Error ? err.message : String(err)}`,
      );
      await sleep(wait);
    }
  }
  throw lastErr;
};

/**
 * Which tiers may answer for `chosen` when `chosen` cannot.
 *
 * ## `vision` has no substitute, and this is the second place that has to know it
 *
 * `tiers.ts` states the rule at length and `resolveTier` enforces half of it: a request for
 * `vision` is never quietly resolved to `standard`, because the text servers cannot read an
 * image — `mlx_lm.server` answers a non-text content part with `Only 'text' content type is
 * supported`, and the standard model's weights carry no vision tower regardless.
 *
 * The other half is here, and it was missing. `resolveTier` decides where a call goes before
 * it is made; this decides where it goes when the endpoint it chose turns out to be down. A
 * vision endpoint that is unreachable used to fall back to `standard`, which posted the image
 * to a server that cannot read one — so "the vision server is down" arrived as an HTTP 400
 * about content parts, sending whoever read it to look in entirely the wrong place.
 *
 * So: no fallbacks for vision. The honest failure is that there is nothing else that can see.
 *
 * For everything else the order is standard, then deep, minus any whose provider the rail
 * forbids for this sensitivity. Today that drops `deep` from a private request's list because
 * its provider is `cloud` (configured or not), not because of its name. M1.5 replaces the fixed
 * pair with each role's ordered provider list and cool-downs.
 */
export const fallbacksFor = (chosen: Tier, sensitivity: Carrying | Sensitivity): Tier[] => {
  if (chosen === "vision") return [];
  return (["standard", "deep"] as Tier[]).filter((t) => mayCarry(tierConfig(t), sensitivity));
};

export const route = async (messages: Msg[], opts: RouteOpts = {}): Promise<RouteResult> => {
  const { neverLeaves, prefer = "local", sensitivity: level = "normal", tier = "standard", ...chatOpts } = opts;
  // What the rail weighs at every leg below. A never-leaves call is private as well, so code that
  // only knows "private" (the fallback list, the cap) treats it at least that strictly.
  const sensitivity: Carrying | Sensitivity = neverLeaves ? { neverLeaves: true, sensitivity: "private" } : level;

  // `prefer: "cloud"` is the older spelling of "use the deep tier" and still means it.
  const wanted = prefer === "cloud" ? "deep" : tier;
  // Throws `RailRefusal` when no provider for the role may carry this; that reaches the caller
  // as it is, since anything else would be sending it somewhere the rail forbids.
  const chosen = resolveTier(wanted, sensitivity);

  try {
    return await sendWithRetry(chosen, messages, chatOpts, sensitivity);
  } catch (err) {
    // A cloud cap is a decision, not an outage, so it is not routed around. If the cloud was
    // the first choice the person (or the schedule's owner) is told and decides; quietly
    // answering from a local tier would run an unattended loop on a model nobody picked for it.
    // Reached as a fallback leg below, it is only one more tier that could not answer.
    if (err instanceof CloudCapError) throw err;
    // Neither is the rail: a refusal is the answer, not an outage to route round.
    if (err instanceof RailRefusal) throw err;
    // A stop is the user's decision too; another tier must not pick the turn back up.
    if (err instanceof StoppedError) throw err;
    // The chosen tier could not answer — down, or unable to finish inside its window. Try
    // standard, then — only if this isn't private — deep. Each fallback tier gets its own retry budget for the same reason: the
    // fallback is worth nothing if a single blip on it fails the run too.
    //
    // Every leg's failure is kept. This used to be a bare `catch {}` that rethrew the FIRST
    // tier's error, so a run where the local model timed out and the cloud key was then
    // rejected reported only "Request timed out." — the cloud leg left no trace at all, in
    // the log or on screen, and there was no way to tell from the dashboard whether it had
    // even been attempted. What reaches the user now names each tier and what it said.
    const fallbacks = fallbacksFor(chosen.tier, sensitivity);
    const failures = [`${chosen.tier}: ${reason(err)}`];
    for (const next of fallbacks) {
      const config = tierConfig(next);
      // An unconfigured tier carries standard's address (see tiers.ts "Degrading safely"),
      // so both of these are the same skip — but WHY it was skipped is the thing that was
      // missing from the error. "deep: not configured" is the difference between "the cloud
      // was tried and refused us" and "there was never a cloud to try".
      if (config.baseUrl === chosen.baseUrl && config.model === chosen.model) {
        if (next !== chosen.tier) {
          failures.push(`${next}: ${config.configured ? `same endpoint as ${chosen.tier}` : "not configured"}`);
        }
        continue;
      }
      try {
        console.warn(`[router] ${chosen.tier} failed (${reason(err)}), falling back to ${next}`);
        return await sendWithRetry(config, messages, chatOpts, sensitivity);
      } catch (fallbackErr) {
        failures.push(`${next}: ${reason(fallbackErr)}`);
        console.warn(`[router] fallback ${next} also failed: ${reason(fallbackErr)}`);
      }
    }
    const message =
      chosen.tier === "vision"
        ? `the vision endpoint could not answer, and no other tier can read an image — ${failures.join("; ")}`
        : `every model tier failed — ${failures.join("; ")}`;
    throw new LLMError(message, {
      retryable: err instanceof LLMError && err.retryable,
      timedOut: err instanceof LLMError && err.timedOut,
    });
  }
};
