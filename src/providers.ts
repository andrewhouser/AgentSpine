/**
 * Providers and the privacy rail (docs/PLATFORM.md section 7, PLAN-open-work section 22 M1.1).
 *
 * A **provider** is one place that answers model calls: an address, a model, a key, and a
 * **class**, which is `local` (this home's own hardware) or `cloud` (somebody else's). The class
 * is what the privacy rule is stated on, never a tier's name:
 *
 *   Private content may go only to a `local` provider, or to a `cloud` provider this home has
 *   accepted for that kind of content. With no such provider for the role, the call is refused.
 *   It is never sent somewhere else instead.
 *
 * Before this file the rule was "private never resolves to `deep`", which held only because the
 * cloud happened to be the one tier called `deep`. A second cloud provider, or a cloud model given
 * the `standard` role, would have walked straight past it.
 *
 * ## Where the class comes from
 *
 * From the setting that declared the provider, not from its address: `LOCAL_LLM_URL`,
 * `FAST_LLM_URL` and `VISION_LLM_URL` declare `local` providers, and `OPENAI_API_KEY` (with
 * `CLOUD_LLM_URL`) declares the `cloud` one. That is what the code did before, and M1.1 promised
 * an unchanged routing table (`test/routing-table.test.mjs`). It has one known accident, written
 * down in PLATFORM section 7: `LOCAL_LLM_URL` pointed at a cloud address is still `local`, so
 * private content goes there. Deriving the class from the address would close that, but it would
 * also change what a working setup does on its next restart, so for now the loader only says so
 * out loud (`providerWarnings`), once, at boot.
 *
 * ## Acceptance (M1.10)
 *
 * `acceptedFor` is the single seam for "this home accepted provider X for content of kind Y". It reads
 * the record a person's click writes into the home's policy (src/acceptance.ts), and says yes only for
 * one of the six source kinds (src/source-kinds.ts). Content carries the kinds it holds (`Carrying.kinds`:
 * a run that read mail and then a calendar holds both), and a cloud target takes it only when EVERY kind
 * is accepted. Content that says no kind, or `unknown`, is never accepted.
 *
 * No store: `tiers.ts` feeds it today's `.env`, tests feed it tables. (It imports `llm.ts` only for
 * `LLMError`, so a refusal is caught where every model error is, and `acceptance.ts` for the record.)
 */
import { isAccepted } from "./acceptance.ts";
import { LLMError } from "./llm.ts";
import { MODEL_HOST_POOL } from "./queue.ts";
import { KIND_LABELS, isSourceKind } from "./source-kinds.ts";

export type ProviderClass = "cloud" | "local";

/** The four providers today's `.env` can declare. A provider registry beyond `.env` (a second cloud provider, a per-home order) will widen this to any id. */
export type ProviderId = "cloud" | "fast" | "local" | "vision";

/**
 * What a run must hold to use a provider (M1.9, PLATFORM section 8). `pool` is the thing that can take only so many
 * at once; `slots` is how many; `held` says a run keeps its slot between steps rather than per call, because on one
 * MLX server two runs taking turns call by call would each pay full prefill every step (docs/MODELS.md). `null`: the
 * provider is granted freely (a cloud API), so a run never waits for it and never holds it.
 */
export interface Lease {
  held: boolean;
  pool: string;
  slots: number;
}

export interface Provider {
  apiKey: string;
  baseUrl: string;
  class: ProviderClass;
  /** The setting that declared it, for messages: "LOCAL_LLM_URL", "OPENAI_API_KEY". */
  declaredBy: string;
  id: ProviderId;
  lease: Lease | null;
  model: string;
}

const HOST_LEASE: Lease = { held: true, pool: MODEL_HOST_POOL, slots: 1 };

/** The `.env` values the loader reads, already defaulted by config.ts. */
export interface ProviderEnv {
  CLOUD_API_KEY: string;
  CLOUD_BASE_URL: string;
  CLOUD_MODEL: string;
  FAST_BASE_URL: string;
  FAST_MODEL: string;
  LOCAL_BASE_URL: string;
  LOCAL_MODEL: string;
  VISION_BASE_URL: string;
  VISION_MODEL: string;
}

/**
 * Today's `.env` as providers. `local` always exists (it has a default address); the others exist
 * only when their setting is non-empty, exactly as the tiers were switched on before. Local
 * providers carry the placeholder key the OpenAI client needs and the model host ignores.
 */
export const providersFromEnv = (values: ProviderEnv): Provider[] => {
  const out: Provider[] = [
    { apiKey: "not-needed", baseUrl: values.LOCAL_BASE_URL, class: "local", declaredBy: "LOCAL_LLM_URL", id: "local", lease: HOST_LEASE, model: values.LOCAL_MODEL },
  ];
  if (values.FAST_BASE_URL) {
    out.push({ apiKey: "not-needed", baseUrl: values.FAST_BASE_URL, class: "local", declaredBy: "FAST_LLM_URL", id: "fast", lease: HOST_LEASE, model: values.FAST_MODEL });
  }
  if (values.VISION_BASE_URL) {
    out.push({ apiKey: "not-needed", baseUrl: values.VISION_BASE_URL, class: "local", declaredBy: "VISION_LLM_URL", id: "vision", lease: HOST_LEASE, model: values.VISION_MODEL });
  }
  if (values.CLOUD_API_KEY) {
    out.push({ apiKey: values.CLOUD_API_KEY, baseUrl: values.CLOUD_BASE_URL, class: "cloud", declaredBy: "OPENAI_API_KEY", id: "cloud", lease: null, model: values.CLOUD_MODEL });
  }
  return out;
};

/**
 * Whether an address is plausibly this home's own: loopback, a private or link-local range, the
 * CGNAT range Tailscale uses, an mDNS or home name, or a bare hostname. Anything else is treated
 * as somebody else's machine. Used only to WARN; see "Where the class comes from" above.
 */
export const addressLooksLocal = (url: string): boolean => {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    // Not a URL at all. The call will fail on its own; this is not the place to say so.
    return true;
  }
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/\.(local|lan|home|internal|home\.arpa)$/.test(host)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(":")) return host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  // A bare name ("modelhost") resolves on the LAN or not at all.
  return !host.includes(".");
};

/**
 * What the loader should say out loud. Today one thing: a provider declared `local` whose address
 * is somebody else's, the accident PLATFORM section 7 names. It is a warning and not a refusal,
 * because refusing would stop a setup that works today on its next restart.
 */
export const providerWarnings = (providers: Provider[]): string[] =>
  providers
    .filter((p) => p.class === "local" && !addressLooksLocal(p.baseUrl))
    .map(
      (p) =>
        `${p.declaredBy} points at ${hostOf(p.baseUrl)}, which does not look like this home's own machine, but it is ` +
        `treated as local: private content (mail, meetings, files) goes there too. Point it at the model host, or ` +
        `use OPENAI_API_KEY and CLOUD_LLM_URL for a cloud model.`,
    );

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * Has this home accepted `provider` for private content of `kind`? Read from the record in the home's
 * policy (src/acceptance.ts): no for a kind outside the six, for `unknown`, and for anything when there
 * is no record, which is every install until a person accepts something.
 */
export type Acceptance = (provider: string, kind: string | undefined) => boolean;
export const acceptedFor: Acceptance = (provider, kind) => isAccepted(provider, kind);

/** The fields of an endpoint the rail looks at. A `TierConfig` has them. */
export interface RailTarget {
  class: ProviderClass;
  provider: string;
}

/**
 * What the rail weighs about the content: its sensitivity and, since M1.4, whether it is marked
 * "never leaves". A bare string is the sensitivity alone, as every caller before M1.4 passed it.
 *
 * `neverLeaves` is a flag beside the sensitivity and not a third sensitivity value on purpose:
 * dozens of places compare `sensitivity === "private"`, and a new word there would read as
 * `normal` to every one of them. The flag only ever narrows, and it implies private.
 */
export interface Carrying {
  /**
   * The kinds of private source this content holds (M1.10): mail, calendar, files, meetings, sources,
   * memories, or `unknown`. A cloud target takes private content only when every one is accepted for it.
   * Absent or empty means the call did not say, and only the `kind` argument of `mayCarry` is asked.
   */
  kinds?: readonly string[];
  /** Content from a project marked "never leaves" (M1.4): local providers only, whatever was accepted. */
  neverLeaves?: boolean;
  sensitivity: string;
}
export type SensitivityInput = Carrying | string;
/** Nothing said (a JavaScript caller, a test) is private: the rail fails closed. */
export const carrying = (input: SensitivityInput | undefined): Carrying =>
  input == null ? { sensitivity: "private" } : typeof input === "string" ? { sensitivity: input } : input;

/**
 * The rail itself: may content of this sensitivity go to this target?
 *
 * The order is the rule. A local target takes anything. Never-leaves content is refused by every
 * other target BEFORE acceptance is asked, so no record M1.10 writes can unlock it, by design or by
 * a bug in that record (test/never-leaves.test.mjs stubs acceptance to yes and proves it).
 */
export const mayCarry = (target: RailTarget, input: SensitivityInput, kind?: string, accepted: Acceptance = acceptedFor): boolean => {
  const { kinds, neverLeaves, sensitivity } = carrying(input);
  if (target.class === "local") return true;
  if (neverLeaves) return false;
  // Kinds say the content holds private sources, whatever the sensitivity word beside them says (M1.15): only content
  // that is not private and names no kind skips acceptance. Nothing typed passes kinds without "private" today.
  if (sensitivity !== "private" && !kinds?.length) return true;
  // Every kind the content holds, or the one kind the caller named. Never `some`: a run holding mail and
  // meetings goes to a provider accepted for both or to none.
  return kinds && kinds.length > 0 ? kinds.every((k) => accepted(target.provider, k)) : accepted(target.provider, kind);
};

/**
 * "mail and calendar", for a refusal a person reads. Kinds outside the six (a service name, `unknown`)
 * read as "material of a kind that cannot be accepted", which is the truth about them.
 */
export const kindsPhrase = (kinds: readonly string[] | undefined): string => {
  const named = [...new Set(kinds ?? [])].map((k) => (isSourceKind(k) ? KIND_LABELS[k].toLowerCase() : null));
  if (!named.length || named.some((n) => n === null)) return "material of a kind no acceptance covers";
  return named.length === 1 ? `${named[0]}` : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
};

/**
 * A private call with nowhere it may go. Not retryable, and `route()` rethrows it untouched, the
 * same as a cloud cap: falling through to some other provider is exactly what the rail forbids.
 * Unreachable from today's `.env`, which always has a local provider; it exists for the cloud-only
 * homes of PLATFORM section 7 and the ordered lists of M1.5.
 */
export class RailRefusal extends LLMError {
  readonly role: string;
  constructor(role: string, detail: string, opts: { kinds?: readonly string[]; neverLeaves?: boolean } = {}) {
    super(
      opts.neverLeaves
        ? `No provider may receive this: it comes from a project marked "never leaves", and nothing that serves the ${role} ` +
            `role is local (${detail}). Nothing was sent.`
        : `No provider may receive this: the request holds private ${kindsPhrase(opts.kinds)}, and nothing that serves the ${role} role is ` +
            `local or accepted for it (${detail}). A person can accept a cloud provider for it on the Providers screen. Nothing was sent.`,
      { retryable: false },
    );
    this.name = "RailRefusal";
    this.role = role;
  }
}

/**
 * The first candidate, in order, that exists and may carry this sensitivity, or null. Candidates
 * that are not configured are skipped (the old "an unconfigured tier becomes standard" falls out
 * of listing standard's provider after it).
 */
export const pickProvider = <T extends RailTarget & { configured: boolean }>(
  candidates: T[],
  sensitivity: SensitivityInput,
  kind?: string,
  accepted: Acceptance = acceptedFor,
): null | T => candidates.find((c) => c.configured && mayCarry(c, sensitivity, kind, accepted)) ?? null;

/**
 * `pickProvider`, or a `RailRefusal` naming every candidate and why it could not take the call.
 * `resolveTier` is this over the role's list; tests call it with a cloud-only one.
 */
export const pickOrRefuse = <T extends RailTarget & { configured: boolean }>(
  role: string,
  candidates: T[],
  sensitivity: SensitivityInput,
  kind?: string,
  accepted: Acceptance = acceptedFor,
): T => {
  const pick = pickProvider(candidates, sensitivity, kind, accepted);
  if (pick) return pick;
  const { kinds, neverLeaves } = carrying(sensitivity);
  throw new RailRefusal(role, candidates.map((c) => `${c.provider}: ${c.configured ? c.class : "not configured"}`).join(", "), {
    kinds: kinds?.length ? kinds : kind ? [kind] : undefined,
    neverLeaves,
  });
};

/**
 * The class of an address that is not a provider (M1.2): the embeddings, speech and image
 * services, and the meeting-extraction knob, which are reached directly rather than through
 * `route()`.
 *
 * Stricter than `addressLooksLocal`, which only warns: an address that does not parse is
 * `cloud` here, not local. An address is `local` when its host is the host of a provider the
 * person declared local (the model host, whatever its name), or when it looks like this home's
 * own by the same rule as above (loopback, a private range, a home name). Anything else is
 * somebody else's machine. Matched on the host and not the port, because a declared-local host
 * is a machine the person vouched for, and the model host serves more than one port.
 */
export const endpointClass = (url: string, providers: Provider[]): ProviderClass => {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "cloud";
  }
  if (!host) return "cloud";
  const declaredLocal = providers.some((p) => {
    if (p.class !== "local") return false;
    try {
      return new URL(p.baseUrl).hostname.toLowerCase() === host;
    } catch {
      return false;
    }
  });
  return declaredLocal || addressLooksLocal(url) ? "local" : "cloud";
};

/**
 * The rail for a direct endpoint: returns nothing when `input` may go to `url`, and throws
 * `RailRefusal` naming the service and its address when it may not. The same `mayCarry` the
 * router uses, so acceptance (M1.10) and the never-leaves mark (M1.4) mean the same here.
 */
export const guardEndpoint = (
  service: string,
  url: string,
  input: SensitivityInput,
  providers: Provider[],
  kind?: string,
  accepted: Acceptance = acceptedFor,
): void => {
  const cls = endpointClass(url, providers);
  // `endpoint:` keeps a service from ever matching a provider id in the acceptance record (which refuses
  // a colon): a direct endpoint is not a provider a person accepted, so private text reaches it only local.
  if (mayCarry({ class: cls, provider: `endpoint:${service}` }, input, kind, accepted)) return;
  const { kinds, neverLeaves } = carrying(input);
  throw new RailRefusal(service, `${service} at ${hostOf(url)} is not local`, { kinds: kinds?.length ? kinds : kind ? [kind] : undefined, neverLeaves });
};
