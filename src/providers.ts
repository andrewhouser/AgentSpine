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
 * From the address (decided 2026-12-14, M1.15 B2). `OPENAI_API_KEY` (with `CLOUD_LLM_URL`) declares a
 * `cloud` provider whatever its address: a class only ever gets stricter. `LOCAL_LLM_URL`, `FAST_LLM_URL` and
 * `VISION_LLM_URL` are `local` only when their address is this home's own, by `addressClass`:
 *
 *   - an IP literal in loopback (127/8, ::1), the private ranges (10/8, 172.16/12, 192.168/16, fc00::/7),
 *     link-local (169.254/16, fe80::/10) or the CGNAT range Tailscale hands out (100.64/10), IPv4-mapped
 *     IPv6 included; `localhost` and `*.localhost`, which RFC 6761 pins to loopback;
 *   - a bare name ("modelhost") or a home or mDNS name (`.local`, `.lan`, `.home`, `.internal`,
 *     `.home.arpa`), but only once a lookup found every address it has to be one of the above. The lookup
 *     (`lookUpHomeNames`) runs once, when tiers.ts loads, with a timeout; a name that fails or times out is
 *     `cloud`, and the answer holds until the next restart (a name that later moves is not noticed).
 *   - anything else, an address that does not parse included, is `cloud`. A public name is not looked up,
 *     so a name that happens to point at a private address through somebody's DNS is still `cloud`: give
 *     the model host by its LAN address or a home name instead.
 *
 * Before this the class came from the setting, so `LOCAL_LLM_URL` pointed at a cloud address was `local`
 * and private content went there (the accident PLATFORM section 7 names); the loader only warned. Now that
 * provider is `cloud`, a private request with nothing else local for the role is refused (`RailRefusal`),
 * and the boot warning says why. The same rule judges direct endpoints (`endpointClass`), which no longer
 * trust a host for being some provider's: a cloud `FAST_LLM_URL` used to make its host's embeddings "local".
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
import dns from "node:dns";
import net from "node:net";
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
  /**
   * Its context window in tokens, when `.env` declares one (`LOCAL_CONTEXT_WINDOW` and the like, M1.19). Absent when
   * not: the window is then unknown and a run on it compacts at `COMPACT_AT_TOKENS`, as every run did before.
   */
  contextWindow?: number;
  /** The setting that declared it, for messages: "LOCAL_LLM_URL", "OPENAI_API_KEY". */
  declaredBy: string;
  id: ProviderId;
  lease: Lease | null;
  model: string;
}

const HOST_LEASE: Lease = { held: true, pool: MODEL_HOST_POOL, slots: 1 };

/** The `.env` values the loader reads, already defaulted (and the windows checked) by config.ts. */
export interface ProviderEnv {
  CLOUD_API_KEY: string;
  CLOUD_CONTEXT_WINDOW?: number;
  CLOUD_BASE_URL: string;
  CLOUD_MODEL: string;
  FAST_BASE_URL: string;
  FAST_CONTEXT_WINDOW?: number;
  FAST_MODEL: string;
  LOCAL_BASE_URL: string;
  LOCAL_CONTEXT_WINDOW?: number;
  LOCAL_MODEL: string;
  VISION_BASE_URL: string;
  VISION_CONTEXT_WINDOW?: number;
  VISION_MODEL: string;
}

/**
 * What a lookup found for each home name an address used, by lower-case host: `true` when every address
 * it has is this home's own. Filled once at load (`lookUpHomeNames`); a name missing from it is `cloud`.
 */
export type HostVerdicts = ReadonlyMap<string, boolean>;
const NO_VERDICTS: HostVerdicts = new Map();

/**
 * Today's `.env` as providers. `local` always exists (it has a default address); the others exist
 * only when their setting is non-empty, exactly as the tiers were switched on before. Providers from the
 * model-host settings carry the placeholder key the OpenAI client needs and the model host ignores, and
 * the model host's lease, even when their address makes them `cloud`: the lease is about how that setting
 * is used (one run at a time), and only the class is about where text may go.
 */
export const providersFromEnv = (values: ProviderEnv, verdicts: HostVerdicts = NO_VERDICTS): Provider[] => {
  // The window is set only when declared, so a provider from an `.env` that declares none is the object it always was.
  const windowOf = (w: number | undefined): { contextWindow?: number } => (w === undefined ? {} : { contextWindow: w });
  const hostSlot = (id: ProviderId, declaredBy: string, baseUrl: string, model: string, window: number | undefined): Provider => ({
    apiKey: "not-needed",
    baseUrl,
    class: addressClass(baseUrl, verdicts),
    ...windowOf(window),
    declaredBy,
    id,
    lease: HOST_LEASE,
    model,
  });
  const out: Provider[] = [hostSlot("local", "LOCAL_LLM_URL", values.LOCAL_BASE_URL, values.LOCAL_MODEL, values.LOCAL_CONTEXT_WINDOW)];
  if (values.FAST_BASE_URL) out.push(hostSlot("fast", "FAST_LLM_URL", values.FAST_BASE_URL, values.FAST_MODEL, values.FAST_CONTEXT_WINDOW));
  if (values.VISION_BASE_URL) out.push(hostSlot("vision", "VISION_LLM_URL", values.VISION_BASE_URL, values.VISION_MODEL, values.VISION_CONTEXT_WINDOW));
  if (values.CLOUD_API_KEY) {
    out.push({
      apiKey: values.CLOUD_API_KEY,
      baseUrl: values.CLOUD_BASE_URL,
      class: "cloud",
      ...windowOf(values.CLOUD_CONTEXT_WINDOW),
      declaredBy: "OPENAI_API_KEY",
      id: "cloud",
      lease: null,
      model: values.CLOUD_MODEL,
    });
  }
  return out;
};

/** The host of a URL, lower-case, brackets and a trailing dot removed; null when it does not parse or has none. */
const hostIn = (url: string): null | string => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "") || null;
  } catch {
    return null;
  }
};

/**
 * Whether an IP address is this home's own: loopback, a private or link-local range, a unique-local IPv6
 * address, or the CGNAT range (100.64/10). CGNAT is in because Tailscale gives every machine on a tailnet an
 * address there, and that is how a home reaches its model host from away; it is also where a carrier's NAT
 * lives, which a model host is never behind. IPv4-mapped IPv6 is judged by the IPv4 inside it, in either
 * spelling (`::ffff:10.0.0.9`, or `::ffff:a00:9` as the URL parser writes it).
 */
export const ipIsLocal = (ip: string): boolean => {
  const v = ip.toLowerCase();
  const family = net.isIP(v);
  if (family === 4) {
    const [a, b] = v.split(".").map(Number);
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (family !== 6) return false;
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (dotted) return ipIsLocal(dotted[1]);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return ipIsLocal(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (v === "::1") return true;
  const first = v.startsWith("::") ? 0 : parseInt(v.split(":")[0], 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
};

/** Names that may be this home's own, if a lookup agrees: a bare name, or a home or mDNS suffix. */
const HOME_NAME = /\.(local|lan|home|internal|home\.arpa)$/;

/**
 * What an address says before any lookup: `local` (a local IP literal, or `localhost`), `cloud` (anything
 * else, an address that does not parse included), or `lookup`: a home name whose class waits on what it
 * resolves to. See "Where the class comes from" above.
 */
export const addressShape = (url: string): "cloud" | "local" | "lookup" => {
  const host = hostIn(url);
  if (!host) return "cloud";
  if (host === "localhost" || host.endsWith(".localhost")) return "local";
  if (net.isIP(host)) return ipIsLocal(host) ? "local" : "cloud";
  return !host.includes(".") || HOME_NAME.test(host) ? "lookup" : "cloud";
};

/** The class an address earns: its shape, with a home name `local` only when the lookup at load said so. */
export const addressClass = (url: string, verdicts: HostVerdicts = NO_VERDICTS): ProviderClass => {
  const shape = addressShape(url);
  if (shape !== "lookup") return shape;
  return verdicts.get(hostIn(url) ?? "") === true ? "local" : "cloud";
};

/**
 * The older yes/no spelling, kept for callers that judge a URL with no lookups to hand: `local` only by the address
 * itself, so a home name is NOT local here (it was, unresolved, before M1.15 B2). A caller that wants the home names
 * looked up at load should ask `classOfAddress` in tiers.ts instead.
 */
export const addressLooksLocal = (url: string): boolean => addressClass(url) === "local";

/** Every address a name has, as the system resolver gives them (so `/etc/hosts` and mDNS count). */
export type Lookup = (host: string) => Promise<string[]>;
// Read at call time, not bound at import, so a test can stand in for the resolver.
const systemLookup: Lookup = async (host) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/**
 * How long one home name may take to look up. An mDNS name with nobody answering takes about five seconds
 * to fail on macOS, and this runs while the server loads; two seconds is ample for a LAN or `/etc/hosts`.
 */
export const HOME_NAME_LOOKUP_MS = 2_000;

/**
 * Look up the home names among `urls`, once, in parallel: a name is this home's own only when it resolved
 * and every address is (`ipIsLocal`). A failure or a timeout is `false`, so it fails closed to `cloud`.
 * Addresses that need no lookup (IP literals, `localhost`, public names) are left out and cost nothing.
 */
export const lookUpHomeNames = async (urls: string[], lookup: Lookup = systemLookup, timeoutMs = HOME_NAME_LOOKUP_MS): Promise<Map<string, boolean>> => {
  const hosts = [...new Set(urls.filter((u) => u && addressShape(u) === "lookup").map((u) => hostIn(u) as string))];
  const out = new Map<string, boolean>();
  await Promise.all(
    hosts.map(async (host) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const addrs = await Promise.race([
          lookup(host),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("timed out")), timeoutMs);
          }),
        ]);
        out.set(host, addrs.length > 0 && addrs.every(ipIsLocal));
      } catch {
        out.set(host, false);
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return out;
};

/**
 * What the loader should say out loud: a provider from a model-host setting (`LOCAL_LLM_URL`, `FAST_LLM_URL`,
 * `VISION_LLM_URL`) whose address made it `cloud`. Until 2026-12-14 such a provider was still `local`; now it
 * is refused private content, which a working setup notices as refusals, so the reason is said at boot.
 */
export const providerWarnings = (providers: Provider[]): string[] =>
  providers
    .filter((p) => p.id !== "cloud" && p.class === "cloud")
    .map(
      (p) =>
        `${p.declaredBy} points at ${hostOf(p.baseUrl)}, which is not this home's own machine as far as its address shows ` +
        `(a public address or name, or a home name that did not look up to a private address when the server started), so ` +
        `it is treated as a cloud provider: private content (mail, meetings, files) is refused there unless a person ` +
        `accepts it on the Providers screen. Point it at the model host by its LAN address or a home name, or use ` +
        `OPENAI_API_KEY and CLOUD_LLM_URL for a cloud model.`,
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
 * Reached from `.env` when the model-host setting's address makes it `cloud` (M1.15 B2: a public address,
 * or a home name that did not look up to a private one), and in the cloud-only homes of PLATFORM section 7.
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
 * `route()`. The same rule as a provider's (`addressClass`), with the same lookups made at load.
 *
 * It used to also trust the host of any provider declared local, which made a cloud `FAST_LLM_URL`
 * vouch for its host's embeddings (M1.15 B2). Now a host is local only by its own address; the model
 * host on another port is still local because its address is, not because a provider named it.
 */
export const endpointClass = (url: string, verdicts: HostVerdicts = NO_VERDICTS): ProviderClass => addressClass(url, verdicts);

/**
 * The rail for a direct endpoint: returns nothing when `input` may go to `url`, and throws
 * `RailRefusal` naming the service and its address when it may not. The same `mayCarry` the
 * router uses, so acceptance (M1.10) and the never-leaves mark (M1.4) mean the same here.
 */
export const guardEndpoint = (
  service: string,
  url: string,
  input: SensitivityInput,
  verdicts: HostVerdicts = NO_VERDICTS,
  kind?: string,
  accepted: Acceptance = acceptedFor,
): void => {
  const cls = endpointClass(url, verdicts);
  // `endpoint:` keeps a service from ever matching a provider id in the acceptance record (which refuses
  // a colon): a direct endpoint is not a provider a person accepted, so private text reaches it only local.
  if (mayCarry({ class: cls, provider: `endpoint:${service}` }, input, kind, accepted)) return;
  const { kinds, neverLeaves } = carrying(input);
  throw new RailRefusal(service, `${service} at ${hostOf(url)} is not local`, { kinds: kinds?.length ? kinds : kind ? [kind] : undefined, neverLeaves });
};
