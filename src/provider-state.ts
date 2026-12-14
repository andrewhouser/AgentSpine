/**
 * Which providers are at their limit or broken, and until when (M1.5 and M1.6, PLAN-open-work section 22;
 * PLATFORM section 7, "Several providers, in order"). The router reads this before each leg and writes it
 * after each answer; `src/limit-table.ts` decides what an answer means.
 *
 * **In memory, per process, for now.** A restart forgets every cool-down and every broken mark. That is
 * the safe direction: a forgotten cool-down costs one refused request that re-learns it, and a forgotten
 * broken mark costs one failed request and one more message to the person (at most one a day, see
 * `tellBroken`). In hub mode the cool-down for a shared key is the hub's to hold, so every spine learns it
 * at once (PLATFORM section 7); a person's own key keeps cooling down here.
 *
 * ## States
 *
 * - none: available.
 * - cooling: refused until `until`. After that ONE request may probe it (`claim` hands the probe to the
 *   first caller and keeps everyone else off until it ends). A probe that is limited again restarts the
 *   cool-down; one that answers clears the state. A probe that ends any other way (overloaded, a stop, our
 *   own timeout) gives the probe back without deciding anything.
 * - broken: skipped until a person clears it (`clearProvider`, for the dashboard). It does not come back by
 *   itself, because nothing that can happen on its own fixes a rejected key or an unpaid bill.
 */
import { notify } from "./notify.ts";

/**
 * The doubling wait for a rate limit that gave no reset time. 30 s first: the commonest window is a minute,
 * so 30 s then 60 s covers it within two probes. Doubling after that, to a ceiling of 10 minutes, so a
 * provider at a longer limit the headers did not name (a daily token limit) is probed at most six times an
 * hour, each probe one request.
 */
export const FIRST_WAIT_MS = 30_000;
export const WAIT_CEILING_MS = 10 * 60_000;

export const waitFor = (strikes: number): number => Math.min(WAIT_CEILING_MS, FIRST_WAIT_MS * 2 ** Math.max(0, strikes - 1));

interface Cooling {
  kind: "cooling";
  /** Whether a request is probing it right now. */
  probing: boolean;
  /** How many limits in a row without an answer in between: what the doubling counts. */
  strikes: number;
  /** Epoch ms. */
  until: number;
  /** Whether `until` came from the provider's own reset header, or from the doubling. */
  untilSaid: boolean;
  why: string;
}

interface Broken {
  kind: "broken";
  /** Epoch ms. */
  since: number;
  why: string;
}

type State = Broken | Cooling;

const STATES = new Map<string, State>();

export type Availability =
  | { ok: true; probe: boolean }
  | { ok: false; reason: "broken"; why: string }
  | { ok: false; reason: "cooling"; until: number; why: string };

/** Whether a request may go to this provider now. Does not claim the probe: see `claim`. */
export const availability = (id: string, now: number = Date.now()): Availability => {
  const s = STATES.get(id);
  if (!s) return { ok: true, probe: false };
  if (s.kind === "broken") return { ok: false, reason: "broken", why: s.why };
  if (now < s.until || s.probing) return { ok: false, reason: "cooling", until: s.until, why: s.why };
  return { ok: true, probe: true };
};

/**
 * Take the provider for one request: `availability`, and if its cool-down has ended this request is the
 * probe, so every other caller sees it as cooling until the probe is decided or `settle` gives it back.
 */
export const claim = (id: string, now: number = Date.now()): Availability => {
  const a = availability(id, now);
  const s = STATES.get(id);
  if (a.ok && a.probe && s?.kind === "cooling") s.probing = true;
  return a;
};

/**
 * It answered, so it is not at its limit now. A broken mark stays: only a person clears that, and a request
 * already in flight when it broke is no proof it was fixed.
 */
export const noteAnswered = (id: string): void => {
  if (STATES.get(id)?.kind === "cooling") STATES.delete(id);
};

/** It said it is at its limit. `until` is the reset it gave, or null for the doubling wait. */
export const noteLimited = (id: string, until: null | number, why: string, now: number = Date.now()): void => {
  const before = STATES.get(id);
  if (before?.kind === "broken") return;
  const strikes = (before?.kind === "cooling" ? before.strikes : 0) + 1;
  STATES.set(id, {
    kind: "cooling",
    probing: false,
    strikes,
    until: until ?? now + waitFor(strikes),
    untilSaid: until != null,
    why,
  });
};

/** A request ended without deciding anything about the limit. Gives a probe back. */
export const settle = (id: string): void => {
  const s = STATES.get(id);
  if (s?.kind === "cooling") s.probing = false;
};

export type Tell = (title: string, body: string, opts: Parameters<typeof notify>[2]) => unknown;
let tellFn: Tell = (title, body, opts) => notify(title, body, opts);

/** For tests: where "the person is told" goes. */
export const setTell = (fn: Tell): void => {
  tellFn = fn;
};

const pad = (n: number): string => String(n).padStart(2, "0");
const localDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * It is broken: skipped until a person clears it. Told once, the same way a cloud cap breach is
 * (src/cloud-cap.ts): one push through `notify`, de-duplicated by the outbox on a key per provider per day,
 * so a restart that re-learns it the same day does not push it again. Unlike a cap breach it is pushed for
 * chat runs too, because a chat run that fell through to another provider shows no error at all. A failure
 * to tell is logged and changes nothing.
 */
export const noteBroken = (id: string, why: string, now: number = Date.now()): void => {
  if (STATES.get(id)?.kind === "broken") return;
  STATES.set(id, { kind: "broken", since: now, why });
  const body =
    `The model provider "${id}" refused a request (${why}): a rejected key, a model name it does not know, or a ` +
    `quota or bill with no reset. It is skipped until you fix it and clear it in Settings; the next provider in ` +
    `the list answers meanwhile.`;
  console.warn(`[providers] ${body}`);
  try {
    void Promise.resolve(tellFn("A model provider needs attention", body, { dedupeKey: `provider-broken:${id}:${localDay(new Date(now))}`, priority: 3, source: "run" })).catch(
      (err: unknown) => console.warn(`[providers] could not tell the person: ${err instanceof Error ? err.message : String(err)}`),
    );
  } catch (err) {
    console.warn(`[providers] could not tell the person: ${err instanceof Error ? err.message : String(err)}`);
  }
};

/**
 * A person fixed it (a new key, the bill paid, the model name corrected): forget its state, so the next new
 * run tries it first again. For the dashboard's Settings → providers screen; nothing else calls it.
 * Returns whether there was anything to clear.
 */
export const clearProvider = (id: string): boolean => STATES.delete(id);

export interface ProviderStateView {
  provider: string;
  state: "broken" | "cooling";
  /** ISO time: when a cool-down ends, or when it broke. */
  at: string;
  /** Whether the cool-down's end came from the provider's own header (true) or the doubling wait. */
  untilSaid?: boolean;
  /** What the provider said: status and code. */
  why: string;
}

/** Every provider that is not simply available, for Settings. */
export const providerStates = (): ProviderStateView[] =>
  [...STATES.entries()].map(([provider, s]) =>
    s.kind === "broken"
      ? { at: new Date(s.since).toISOString(), provider, state: "broken", why: s.why }
      : { at: new Date(s.until).toISOString(), provider, state: "cooling", untilSaid: s.untilSaid, why: s.why },
  );

/** For tests only. */
export const resetProviderStates = (): void => {
  STATES.clear();
};
