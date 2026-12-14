/**
 * Model tiers — send the smallest unit that can actually close the ticket.
 *
 * Four roles, each a distinct OpenAI-spec endpoint:
 *
 *   fast      a small always-resident local model. Trivial questions, lookups, sign-off.
 *   standard  the workhorse local model. Everything with tools in it. The default.
 *   deep      the cloud model. The rare call that genuinely needs judgment.
 *   vision    a local model that can SEE. Reached only by an input the others cannot read.
 *
 * ## `vision` is not a rung on the same ladder
 *
 * The other three are ordered by capability and price, and routing between them trades an
 * answer's quality against its latency. `vision` is not on that scale at all: it is reached
 * because of what the INPUT is, never because of how hard the task looks. An image cannot be
 * answered better or worse by the standard tier — `mlx_lm.server` refuses a non-text content
 * part with `Only 'text' content type is supported`, and the standard model's weights carry
 * no vision tower to use even if it accepted one.
 *
 * That is why nothing here ever *sizes* a task to `vision`, and why `resolveTier` will not
 * silently fall back to it or away from it. `fallbacksFor` in router.ts is the second half of
 * that rule — it decides where a call goes when the endpoint chosen here turns out to be down,
 * and it gives `vision` no fallbacks at all for exactly the reason above. Attachments decide it, in `runner.ts`, before
 * sizing happens — and a turn carrying an image gets a perception pass on this endpoint
 * whose text output is handed to whichever tier then does the actual work. See src/vision.ts
 * for why the seeing model is not also the one holding the tools.
 *
 * ## Why a tier is an ENDPOINT and not just a model name
 *
 * The obvious design is one server and a `model` field per request. Measured on this
 * setup, that is worse than not routing at all: `mlx_lm.server` holds one model resident,
 * so alternating between two costs ~1.7s to reach a 3B and **~7.9s to get back to the
 * big one**, against ~0.6s when staying put. Routing a simple question to the small model
 * saves ~0.2s of generation and then pays ~8s to switch back.
 *
 * So a tier is a *separate always-warm server*. Two `mlx_lm.server` processes on the model
 * host — the big MoE on :8080, a 3B on :8081 — never swap, and the routing is finally
 * worth doing. See docs/MODELS.md for the launch commands.
 *
 * ## Why the big model is the standard tier and not the "big, slow" one
 *
 * The standard tier — `Qwen3.6-35B-A3B` since 2026-09-08, `Qwen3-Coder-30B-A3B` before it —
 * is a mixture-of-experts with ~3B active parameters per token, so it measures 28.0 tok/s
 * against a dense 3B's 37.0 — within ~25%, while being far more capable. There is no speed
 * tax for making it the default, which is why `fast` is a narrow optimisation for trivial
 * turns rather than the tier most work should land on.
 *
 * The 35B is a *reasoning* model, and those numbers hold only because `chat()` in llm.ts
 * sends `chat_template_kwargs.enable_thinking: false` to every local endpoint. See the
 * comment on `NO_THINKING` there for what happens without it.
 *
 * ## Degrading safely
 *
 * With `FAST_LLM_URL` unset, `fast` resolves to `standard` and every routing decision
 * becomes a no-op. Nothing here has to be switched on for the system to work, and turning
 * the fast tier on later is one environment variable, not a code change.
 *
 * ## Tiers are roles; providers have the class (M1.1)
 *
 * A tier is now a *role* served by a provider (src/providers.ts), and the privacy rule is
 * stated on the provider's class, `local` or `cloud`, never on the word `deep`. `deep` is still
 * the role the cloud provider fills when `OPENAI_API_KEY` is set, and still the name stamped on
 * its rows. Privacy, whether the cap applies, and `via` are decided by class; the cap's COUNT is
 * read per provider from `llm_calls.provider` (M1.5), with the `.env` cloud provider's older rows
 * still found by their `deep` stamp (store.ts). Each role's ordered list of providers is built from
 * this file by `orderFor` in router.ts; the routing it produces from today's `.env` is pinned by
 * `test/routing-table.test.mjs`.
 */
import {
  CLOUD_API_KEY,
  CLOUD_BASE_URL,
  CLOUD_CONTEXT_WINDOW,
  CLOUD_MODEL,
  COMFY_URL,
  EMBEDDINGS_URL,
  FAST_BASE_URL,
  FAST_CONTEXT_WINDOW,
  FAST_MODEL,
  IMAGE_BASE_URL,
  LOCAL_BASE_URL,
  LOCAL_CONTEXT_WINDOW,
  LOCAL_MODEL,
  MEETING_EXTRACT_BASE_URL,
  TTS_BASE_URL,
  VISION_BASE_URL,
  VISION_CONTEXT_WINDOW,
  VISION_MODEL,
} from "./config.ts";
import { registerProviderHosts } from "./acceptance.ts";
import { endpointClass, guardEndpoint, lookUpHomeNames, pickOrRefuse, providersFromEnv, providerWarnings } from "./providers.ts";
import type { Provider, ProviderClass, ProviderId, SensitivityInput } from "./providers.ts";

export type Tier = "deep" | "fast" | "standard" | "vision";

export const TIERS: Tier[] = ["fast", "standard", "deep", "vision"];

export interface TierConfig {
  apiKey: string;
  baseUrl: string;
  /**
   * The class of the provider this role's slot holds. An empty slot keeps the class of the
   * provider it would hold: an unconfigured `deep` is `cloud`, so the rail treats the role the
   * same whether or not a key is set. See `empty` below for why that matters.
   */
  class: ProviderClass;
  /** False when the tier has no endpoint of its own and falls back to another. */
  configured: boolean;
  model: string;
  /** The provider in this role's slot, present or not. Caps count by it; acceptance (M1.10) asks by it. */
  provider: ProviderId;
  tier: Tier;
}

/**
 * The home names among this install's addresses, looked up once as this module loads (M1.15 B2): a bare or
 * `.local`-style name is `local` only if every address it resolves to is this home's own, and `cloud` if the
 * lookup fails or takes longer than `HOME_NAME_LOOKUP_MS`. Awaited here, at the top, because the class is read
 * synchronously everywhere after this; an install that names its hosts by IP address (the usual one) looks
 * nothing up and waits for nothing. The answers hold until the next restart.
 */
const HOME_NAMES = await lookUpHomeNames([
  LOCAL_BASE_URL,
  FAST_BASE_URL,
  VISION_BASE_URL,
  EMBEDDINGS_URL,
  TTS_BASE_URL,
  IMAGE_BASE_URL,
  COMFY_URL,
  MEETING_EXTRACT_BASE_URL,
]);

export const PROVIDERS: Provider[] = providersFromEnv({
  CLOUD_API_KEY,
  CLOUD_BASE_URL,
  CLOUD_CONTEXT_WINDOW,
  CLOUD_MODEL,
  FAST_BASE_URL,
  FAST_CONTEXT_WINDOW,
  FAST_MODEL,
  LOCAL_BASE_URL,
  LOCAL_CONTEXT_WINDOW,
  LOCAL_MODEL,
  VISION_BASE_URL,
  VISION_CONTEXT_WINDOW,
  VISION_MODEL,
}, HOME_NAMES);

// What acceptance is of: the host each provider points at now (src/acceptance.ts, M1.15).
registerProviderHosts(PROVIDERS);

// Said once, at boot: a model-host setting whose address made it `cloud` (see "Where the class comes from" in
// providers.ts). The class has already been decided; this says why private requests will be refused there.
for (const w of providerWarnings(PROVIDERS)) console.warn(`[providers] ${w}`);

const provider = (id: ProviderId): Provider | undefined => PROVIDERS.find((p) => p.id === id);

const serving = (p: Provider, tier: Tier): TierConfig => ({
  apiKey: p.apiKey,
  baseUrl: p.baseUrl,
  class: p.class,
  configured: true,
  model: p.model,
  provider: p.id,
  tier,
});

// `local` always exists: config.ts gives LOCAL_LLM_URL a default.
const standard: TierConfig = serving(provider("local") as Provider, "standard");

/**
 * A role whose provider is missing. It carries `standard`'s address, as every unconfigured tier
 * always has (the boot banner and the router's "not configured" message read it), and the class
 * of the provider it stands for, or `standard`'s if that is stricter: an empty slot holds standard's
 * address, so it must never be more trusted than standard. (Without that, an empty `vision` slot would
 * be `local` at a cloud `LOCAL_LLM_URL`, and `resolveTier` judges vision by its slot's class.)
 *
 * An empty slot is never sent to (2026-12-14, the owner's answer to M1.1 (c)): `orderFor` in router.ts
 * keeps it only as a "not configured" note. It used to be sent to, so with a fast tier and no key a
 * failed fast call tried standard twice, the second time reported `via: "cloud"`, checked against the
 * cloud cap and counted as cloud tokens.
 */
const empty = (tier: Tier, id: ProviderId, cls: ProviderClass): TierConfig => ({
  ...standard,
  class: cls === "cloud" || standard.class === "cloud" ? "cloud" : "local",
  configured: false,
  provider: id,
  tier,
});

const fastP = provider("fast");
const fast: TierConfig = fastP ? serving(fastP, "fast") : empty("fast", "fast", "local");

const cloudP = provider("cloud");
const deep: TierConfig = cloudP ? serving(cloudP, "deep") : empty("deep", "cloud", "cloud");

/**
 * Unconfigured, this one keeps `standard`'s address like the others — but nothing reads it
 * in that state, because every caller checks `visionConfigured()` first and says so out loud
 * when the answer is no. The shape is kept uniform so `describeTiers` and the boot banner
 * need no special case.
 */
const visionP = provider("vision");
const vision: TierConfig = visionP ? serving(visionP, "vision") : empty("vision", "vision", "local");

const BY_TIER: Record<Tier, TierConfig> = { deep, fast, standard, vision };

export const tierConfig = (tier: Tier): TierConfig => BY_TIER[tier] ?? standard;

/**
 * Who may serve each role, in order. The rail picks the first that exists and may carry the
 * request. `standard` last in `fast` and `deep` is the old "an unconfigured tier silently becomes
 * standard", and also the old "private `deep` resolves to standard", now one rule instead of two.
 * `vision` has no second entry: see "`vision` is not a rung" above.
 */
const CANDIDATES: Record<Tier, TierConfig[]> = {
  deep: [deep, standard],
  fast: [fast, standard],
  standard: [standard],
  vision: [vision],
};

/** Whether any cloud provider is configured at all: what "is there a cloud to plan for" means now. */
export const cloudConfigured = (): boolean => PROVIDERS.some((p) => p.class === "cloud");

/**
 * Whether a tier is worth routing to — it has its own endpoint AND that endpoint differs
 * from standard. Routing "fast" at the same server the standard tier uses would pay the
 * model-swap cost described above for nothing, so callers check this before deciding.
 */
export const tierIsDistinct = (tier: Tier): boolean => {
  const t = tierConfig(tier);
  return t.configured && !(t.baseUrl === standard.baseUrl && t.model === standard.model);
};

/**
 * The tier a request should actually run on.
 *
 * `sensitivity: "private"` is a hard rail, by construction rather than by policy: a private
 * request resolves only to a `local` provider, or to a `cloud` one accepted for it (M1.10; none
 * is yet), whatever the caller asked for. With no such provider for the role it throws
 * `RailRefusal` rather than send anywhere else. This is the guarantee `reflect.ts` relies on,
 * enforced in one place; the router checks it again at the send.
 */
export const resolveTier = (tier: Tier, sensitivity: SensitivityInput): TierConfig => {
  // `vision` is the one tier with no substitute. Quietly resolving it to `standard` would
  // send an image to a server that cannot read one, and the failure would arrive as an HTTP
  // 400 about content parts rather than as "no vision endpoint is configured". So it is
  // returned as-is, configured or not, and the caller — which checked `visionConfigured()`
  // before getting here — owns the honest message. The rail still applies to it.
  // Vision counts as present for the pick, so the rail decides and `configured` does not.
  if (tier === "vision") {
    pickOrRefuse(tier, [{ ...vision, configured: true }], sensitivity);
    return vision;
  }
  return pickOrRefuse(tier, CANDIDATES[tier] ?? [standard], sensitivity);
};

/**
 * The class of a direct address (embeddings, speech, images, the extraction knob), by its own address
 * and the home-name lookups made at load (a name not looked up then is `cloud`). See `endpointClass`
 * in providers.ts; M1.2 and M1.15 B2 in PLAN-open-work section 22.
 */
export const classOfAddress = (url: string): ProviderClass => endpointClass(url, HOME_NAMES);

/** Throws `RailRefusal` unless `input` may go to the direct address `url`. `service` names it in the error. */
export const guardAddress = (service: string, url: string, input: SensitivityInput, kind?: string): void =>
  guardEndpoint(service, url, input, HOME_NAMES, kind);

/** Whether an image can actually be looked at right now. */
export const visionConfigured = (): boolean => vision.configured;

/** One-line summary for the boot banner, so the running tiers are never a guess. */
export const describeTiers = (): string =>
  TIERS.map((t) => {
    const c = tierConfig(t);
    // `vision` has no substitute, so "→standard" would be a lie about what happens next.
    if (!c.configured) return `${t}=${t === "vision" ? "off" : "→standard"}`;
    return `${t}=${c.model.replace(/^mlx-community\//, "").slice(0, 28)}`;
  }).join("  ");
