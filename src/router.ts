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
 *
 * Since M1.5 the fallback is a role's ordered list of providers (`orderFor`), walked by
 * `walkProviders`: a provider at its limit or broken (src/provider-state.ts, read through the
 * limit table in src/limit-table.ts) is passed over without a request, and a run that moved down
 * stays where it moved (`stayOn`). PLATFORM section 7, "Several providers, in order".
 */
import { CloudCapError, guardCloudCall } from "./cloud-cap.ts";
import { apiKindOf, classify } from "./limit-table.ts";
import { availability, claim, noteAnswered, noteBroken, noteLimited, settle } from "./provider-state.ts";
import { mayCarry, RailRefusal } from "./providers.ts";
import type { Carrying, Lease, ProviderId } from "./providers.ts";
import { compactPoint } from "./compact.ts";
import { CONTEXT_RESERVE_TOKENS, LLM_RETRIES, LLM_RETRY_BASE_MS } from "./config.ts";
import { chatReply, clientFor, LLMError } from "./llm.ts";
import type { ChatOpts, Msg } from "./llm.ts";
import * as store from "./memory/store.ts";
import { holdModelHost } from "./queue.ts";
import { StoppedError, throwIfStopped } from "./stop.ts";
import { PROVIDERS, resolveTier, tierConfig } from "./tiers.ts";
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
  /**
   * The kinds of private source the request holds (M1.10: mail, calendar, files, meetings, sources, memories).
   * A private request reaches a cloud provider only when the home accepted it for every one; none given means
   * none accepted. Taken out of the options here like `neverLeaves`.
   */
  kinds?: readonly string[];
  /** "private" goes only to a local provider, or a cloud one accepted for it (src/providers.ts). */
  sensitivity?: Sensitivity;
  /** Which tier should do this work. Defaults to "standard". */
  tier?: Tier;
  /**
   * The provider this run moved to earlier (`RouteResult.stayOn`), so it starts there rather than at the top
   * of the list: the next provider has no cached prefix, so a run that switched stays switched until it ends
   * (PLATFORM section 7). Ignored when that provider is not in this role's list, may not carry this request
   * (the pin wins), or is not available. A thread's next run passes nothing and starts from the top.
   */
  stayOn?: string;
}

/**
 * Why the first provider in the list did not answer: the data for the thread's quiet line ("Answered by B.
 * A is at its limit until 3:10 pm"). Absent when the first provider answered.
 */
export interface FirstChoice {
  provider: string;
  /** At its limit, broken, failed this time, or the run had moved off it at an earlier step. */
  reason: "broken" | "cooling" | "failed" | "moved";
  /** ISO time a cool-down ends. */
  until?: string;
  /** What it said, as status and code, or the error. */
  why?: string;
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
  /** The provider that answered. */
  provider: string;
  /** Why not the first in the list, when it was not. */
  firstChoice?: FirstChoice;
  /** What the run should pass as `stayOn` next: the provider it moved to, or nothing when it is on the first. */
  stayOn?: string;
}

const send = async (
  config: TierConfig,
  messages: Msg[],
  opts: ChatOpts,
  sensitivity: Carrying | Sensitivity,
  firstChoice?: FirstChoice,
): Promise<RouteResult> => {
  // The model host's slot (M1.9, src/queue.ts). A run that gave it up because it stays on the cloud takes it back here,
  // before anything is sent to the host: here and not only at the agent's step boundary because a step's walk wraps
  // round to the host when the cloud fails, and a subagent or a closing answer starts at the top of its own list. A
  // no-op for a run that holds it, which is every run that never moved. First, before the rail and the cap, so both
  // are asked after any wait. It decides only when the call may start, never where it goes: the leg, the messages and
  // the rail's input were fixed before it, and the wait changes none of them. The wait fails only when the stall
  // watchdog abandons the run, which it does after asking it to stop, so it ends as a stop: never as a failed leg
  // that would send the walk on to the next provider.
  if (leaseOf(config.provider) !== null) {
    let waited: boolean;
    try {
      waited = await holdModelHost();
    } catch {
      throw new StoppedError();
    }
    // A stop asked for during the wait lands here, as it lands on resume after `yieldToPerson`.
    if (waited) throwIfStopped(opts.runId);
  }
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
  // `provider` likewise: it is what `llm_calls.provider` records, and what each provider's cap counts.
  const { looped, text, truncated, usage } = await chatReply(clientFor(config.baseUrl, config.apiKey), config.model, messages, {
    ...opts,
    provider: config.provider,
    tier: config.tier,
  });
  const via = config.class;
  // Written down against the run so the thread can say what really answered. A bookkeeping
  // failure must never fail the call it describes.
  if (opts.runId != null) {
    try {
      store.noteServed(opts.runId, { firstChoice, model: config.model, provider: config.provider, tier: config.tier, via });
    } catch (err) {
      console.warn(`[router] could not note which model served run ${opts.runId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { firstChoice, looped, model: config.model, provider: config.provider, text, tier: config.tier, truncated, usage, via };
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
  firstChoice?: FirstChoice,
): Promise<RouteResult> => {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= LLM_RETRIES; attempt++) {
    try {
      return await send(config, messages, opts, sensitivity, firstChoice);
    } catch (err) {
      lastErr = err;
      // A timeout is transient-looking but is NOT worth re-attempting here: it says this
      // endpoint could not produce this reply inside the window, and the next attempt sends
      // the same prompt with the same window. Observed cost of treating it as retryable:
      // three full timeouts back to back before the first fallback was even tried. The
      // fallback below is the useful response to a timeout; a retry is pure latency.
      // Nor is a limit or a broken provider (src/limit-table.ts): the same request would be refused the same
      // way, so the walk below moves down at once. Before M1.6 a 429 was retried here like a dropped socket.
      const verdict = err instanceof LLMError ? classify(apiKindOf(config), err).kind : "unmatched";
      const retryable = err instanceof LLMError && err.retryable && !err.timedOut && verdict !== "rate_limit" && verdict !== "broken";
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
 * its provider is `cloud` (configured or not), not because of its name. `orderFor` below turns
 * this into a role's ordered list (M1.5), and `walkProviders` walks it with cool-downs.
 */
export const fallbacksFor = (chosen: Tier, sensitivity: Carrying | Sensitivity): Tier[] => {
  if (chosen === "vision") return [];
  return (["standard", "deep"] as Tier[]).filter((t) => mayCarry(tierConfig(t), sensitivity));
};

/** One entry of a role's ordered list. A `note` is a leg already decided against, with the reason to report. */
export interface Leg {
  config: TierConfig;
  note?: string;
}

/**
 * A role's ordered list of providers, as today's `.env` produces it: the provider `resolveTier` picks, then
 * `fallbacksFor`'s, with a fallback at the first one's address and model reported rather than sent (an
 * unconfigured tier carries standard's address, see tiers.ts "Degrading safely"). This is the order the
 * router always walked, now a value, so the routing table (test/routing-table.test.mjs) pins it.
 *
 * An empty slot is never sent to: it is kept as a "not configured" note and nothing more (the owner's answer
 * to M1.1 left (c), 2026-12-14). It carries standard's address, so sending to it re-sent to standard: with a
 * fast tier and no key, a failed `fast` call tried standard twice, and the second try was reported
 * `via: "cloud"`, checked against the cloud cap and counted as cloud tokens. The routing table's rows for that
 * case were re-recorded with this change.
 *
 * Throws `RailRefusal` when nothing serving the role may carry the request.
 */
export const orderFor = (wanted: Tier, sensitivity: Carrying | Sensitivity): Leg[] => {
  const head = resolveTier(wanted, sensitivity);
  const legs: Leg[] = [{ config: head }];
  for (const t of fallbacksFor(head.tier, sensitivity)) {
    const config = tierConfig(t);
    if (!config.configured) {
      // WHY it was skipped is what the error used to lack: "deep: not configured" is the difference
      // between "the cloud was tried and refused us" and "there was never a cloud to try".
      if (t !== head.tier) legs.push({ config, note: "not configured" });
      continue;
    }
    if (config.baseUrl === head.baseUrl && config.model === head.model) {
      if (t !== head.tier) legs.push({ config, note: `same endpoint as ${head.tier}` });
      continue;
    }
    legs.push({ config });
  }
  return legs;
};

const clock = (ms: number): string => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** Learn from a failure what the limit table says about the provider. Only a provider that exists has state. */
const learn = (config: TierConfig, err: unknown): void => {
  if (!config.configured || !(err instanceof LLMError)) return;
  const v = classify(apiKindOf(config), err);
  if (v.kind === "rate_limit") noteLimited(config.provider, v.until, v.why);
  else if (v.kind === "broken") noteBroken(config.provider, v.why);
};

/**
 * Walk a role's ordered list (PLATFORM section 7, "Several providers, in order"): the first provider that is
 * eligible and available answers, and a failure moves down.
 *
 * - **Eligible** is the rail, asked of every leg: one that may not carry this request is passed over, so a
 *   fallback never widens what may leave. With no eligible leg at all it is a `RailRefusal`.
 * - **Available** is src/provider-state.ts: a provider cooling down or broken is passed over without a
 *   request. One whose cool-down has ended is probed by this request alone.
 * - **A switch happens only here**, between calls, never inside one: a call that fails has ended, and the
 *   next leg is sent the same `messages`, so the system block is byte-identical on whichever provider
 *   answers. The run then carries `stayOn` and starts there at its next step.
 * - **Not a fall-through**: a stop, the rail, and a token cap on the first provider actually tried. A cap is
 *   a decision: the person (or the schedule's owner) is told and decides, and quietly answering elsewhere
 *   would run an unattended loop on a model nobody picked for it. Reached after another leg failed, a cap is
 *   one more provider that could not answer, as before.
 *
 * Every tried leg's failure is kept. This used to be a bare `catch {}` that rethrew the FIRST tier's error,
 * so a run where the local model timed out and the cloud key was then rejected reported only "Request timed
 * out.": what reaches the person now names each tier and what it said.
 */
/**
 * Where the walk starts in a role's carriable legs: at the provider the run moved to (`stayOn`) when it is in the
 * list, past the first, and available; else at the top. Shared with `compactAtFor`, which must size a step for the
 * provider this picks.
 */
const startAt = (legs: Leg[], stayOn: string | undefined): number => {
  if (!stayOn || stayOn === legs[0]?.config.provider) return 0;
  const i = legs.findIndex((l) => !l.note && l.config.configured && l.config.provider === stayOn);
  return i > 0 && availability(stayOn).ok ? i : 0;
};

export const walkProviders = async (
  role: Tier,
  list: Leg[],
  messages: Msg[],
  opts: ChatOpts,
  sensitivity: Carrying | Sensitivity,
  stayOn?: string,
): Promise<RouteResult> => {
  const legs = list.filter((l) => mayCarry(l.config, sensitivity));
  if (!legs.length) {
    throw new RailRefusal(
      role,
      list.map((l) => `${l.config.provider}: ${l.config.class}`).join(", ") || "none",
      typeof sensitivity === "string" ? {} : sensitivity,
    );
  }
  const head = legs[0].config;
  /** Why `provider` is not answering, from its state; `otherwise` when it has none (it failed, or was left). */
  const stateOf = (provider: string, otherwise: string | null): FirstChoice => {
    const a = availability(provider);
    if (a.ok) return otherwise == null ? { provider, reason: "moved" } : { provider, reason: "failed", why: otherwise };
    return a.reason === "broken"
      ? { provider, reason: "broken", why: a.why }
      : { provider, reason: "cooling", until: new Date(a.until).toISOString(), why: a.why };
  };
  const whyNotFirst = (): FirstChoice => (head.configured ? stateOf(head.provider, null) : { provider: head.provider, reason: "moved" });
  const start = startAt(legs, stayOn);
  let firstChoice: FirstChoice | undefined = start > 0 ? whyNotFirst() : undefined;
  const failures: string[] = [];
  let firstErr: unknown = null;
  let tried = 0;
  let previous = "";
  // From where the run is, down the list, then round to the ones above it: a run that moved off the first
  // provider must not fail a step the first could now answer (before M1.5 every step started at the top).
  const order = [...legs.slice(start), ...legs.slice(0, start)];
  for (const { config, note } of order) {
    if (note) {
      failures.push(`${config.tier}: ${note}`);
      continue;
    }
    let probe = false;
    if (config.configured) {
      const a = claim(config.provider);
      if (!a.ok) {
        const until = a.reason === "cooling" ? a.until : null;
        failures.push(`${config.tier}: ${config.provider} ${until != null ? `is at its limit until ${clock(until)}` : "is broken"} (${a.why})`);
        firstChoice ??= stateOf(config.provider, null);
        continue;
      }
      probe = a.probe;
    }
    const isFirstTry = tried === 0;
    tried++;
    if (!isFirstTry) console.warn(`[router] ${previous} failed (${reason(firstErr)}), falling back to ${config.tier}`);
    try {
      const r = await sendWithRetry(config, messages, opts, sensitivity, config.provider === head.provider ? undefined : firstChoice);
      if (config.configured) noteAnswered(config.provider);
      return { ...r, ...(config.provider !== head.provider ? { stayOn: config.provider } : {}) };
    } catch (err) {
      if (err instanceof RailRefusal || err instanceof StoppedError) throw err;
      if (err instanceof CloudCapError && isFirstTry) throw err;
      learn(config, err);
      if (firstErr == null) firstErr = err;
      failures.push(`${config.tier}: ${reason(err)}`);
      if (!isFirstTry) console.warn(`[router] fallback ${config.tier} also failed: ${reason(err)}`);
      // What it said just now decides the reason: at its limit (and until when), broken, or failed this once.
      firstChoice ??= config.configured ? stateOf(config.provider, reason(err)) : { provider: config.provider, reason: "failed", why: reason(err) };
      previous = config.tier;
    } finally {
      // A probe that ended without a verdict on the limit (a stop, our own timeout, an overloaded answer)
      // gives the probe back; one that answered or was limited again has already been decided.
      if (probe) settle(config.provider);
    }
  }
  if (tried === 0) {
    throw new LLMError(`no provider for the ${role} role is available — ${failures.join("; ")}`, { retryable: false });
  }
  const message =
    head.tier === "vision"
      ? `the vision endpoint could not answer, and no other tier can read an image — ${failures.join("; ")}`
      : `every model tier failed — ${failures.join("; ")}`;
  throw new LLMError(message, {
    retryable: firstErr instanceof LLMError && firstErr.retryable,
    timedOut: firstErr instanceof LLMError && firstErr.timedOut,
  });
};

/**
 * Whether anything that serves `role` may carry this content: the rail over the role's whole list, without
 * sending. For the agent loop to refuse a private tool up front, with a sentence, in a home where nothing could
 * read its output (M1.10), rather than pin the run into a refusal at its next request.
 */
export const canCarry = (role: Tier, sensitivity: Carrying | Sensitivity): boolean => {
  try {
    return orderFor(role, sensitivity).some((l) => mayCarry(l.config, sensitivity));
  } catch (err) {
    if (err instanceof RailRefusal) return false;
    throw err;
  }
};

/**
 * What the rail weighs at every leg. A never-leaves call is private as well, so code that only knows "private" (the
 * fallback list, the cap) treats it at least that strictly. Kinds ride along only on a private call: they are what
 * acceptance is asked about.
 */
const railInput = ({ kinds, neverLeaves, sensitivity: level = "normal" }: Pick<RouteOpts, "kinds" | "neverLeaves" | "sensitivity">): Carrying | Sensitivity =>
  neverLeaves ? { neverLeaves: true, sensitivity: "private" } : level === "private" && kinds?.length ? { kinds, sensitivity: "private" } : level;

/**
 * Where an agent step compacts (M1.19, `compactPoint` in compact.ts): for the provider its request goes to first,
 * picked as `walkProviders` picks it, without sending. That is where the run moved (`stayOn`) if that provider may
 * still carry the request and is available, else the first leg of the role's list under the rail as it is now that
 * is not cooling or broken. So a run that moved to the cloud and has just read mail compacts for the local provider
 * its next request will go to, and an accepted cloud provider still counts as one that may carry it. A provider with
 * no window declared, or a rail nothing may carry (the step itself will say so, and compaction must not change that
 * error), gets `ceiling`.
 *
 * A fallback inside one request is not foreseen: when the provider picked here fails that request, the next leg gets
 * messages sized for the first, and if they overflow its window that is an ordinary failed call (docs/MODELS.md, "no
 * row matches"), never a broken mark. A step that lands elsewhere moves the run, so its next step compacts there.
 */
type StepOpts = Pick<RouteOpts, "kinds" | "neverLeaves" | "sensitivity" | "stayOn" | "tier">;

/** The provider a step's request goes to first, picked as `walkProviders` picks it, without sending; null when the rail lets nothing carry it. */
const firstProviderFor = (opts: StepOpts): null | ProviderId => {
  const sensitivity = railInput(opts);
  let legs: Leg[];
  try {
    legs = orderFor(opts.tier ?? "standard", sensitivity).filter((l) => mayCarry(l.config, sensitivity));
  } catch (err) {
    if (err instanceof RailRefusal) return null;
    throw err;
  }
  if (!legs.length) return null;
  const start = startAt(legs, opts.stayOn);
  const first = [...legs.slice(start), ...legs.slice(0, start)].find((l) => !l.note && (!l.config.configured || availability(l.config.provider).ok));
  return (first ?? legs[0]).config.provider;
};

export const compactAtFor = (opts: StepOpts, ceiling: number): number => {
  const id = firstProviderFor(opts);
  if (id == null) return ceiling;
  return compactPoint(PROVIDERS.find((p) => p.id === id)?.contextWindow, ceiling, CONTEXT_RESERVE_TOKENS);
};

/**
 * What a provider asks a run to hold (src/providers.ts). A provider this `.env` does not declare counts as the model
 * host's: an empty role carries standard's address, so when in doubt the slot is taken, which costs a run that already
 * holds it nothing.
 */
const leaseOf = (id: ProviderId): Lease | null => {
  const p = PROVIDERS.find((x) => x.id === id) ?? PROVIDERS.find((x) => x.id === "local");
  return p ? p.lease : null;
};

/**
 * Whether a run that moved (`stayOn`) will start its next step on a provider that needs no lease, so it can give the
 * model host's slot up at the step boundary (M1.9, `stepAside` in src/queue.ts). Only a run that moved and stays moved:
 * a run on its first provider is where it always was, and keeps what it holds. Advisory, never a choice of provider:
 * the step itself is routed as ever, under the rail as it is then, and if it lands on the host after all the router
 * takes the slot back first (`send`). Picked as `compactAtFor` picks it, so a run that has just read private material
 * is told no here, since the provider it moved to may not carry the next request.
 */
export const startsOffHost = (opts: StepOpts): boolean => {
  if (!opts.stayOn) return false;
  const id = firstProviderFor(opts);
  if (id == null) return false;
  return PROVIDERS.find((x) => x.id === id)?.lease === null;
};

export const route = async (messages: Msg[], opts: RouteOpts = {}): Promise<RouteResult> => {
  const { kinds, neverLeaves, prefer = "local", sensitivity: level = "normal", stayOn, tier = "standard", ...chatOpts } = opts;
  const sensitivity = railInput({ kinds, neverLeaves, sensitivity: level });

  // `prefer: "cloud"` is the older spelling of "use the deep tier" and still means it.
  const wanted = prefer === "cloud" ? "deep" : tier;
  // Throws `RailRefusal` when no provider for the role may carry this; that reaches the caller
  // as it is, since anything else would be sending it somewhere the rail forbids.
  return walkProviders(wanted, orderFor(wanted, sensitivity), messages, chatOpts, sensitivity, stayOn);
};
