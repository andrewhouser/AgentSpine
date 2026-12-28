/**
 * What the Settings list of model providers shows (M1.11, docs/PLAN-open-work.md section 22).
 *
 * Read-only, built from the same things the router uses: the providers `.env` declares (src/tiers.ts), each one's
 * state (src/provider-state.ts: answering, cooling down until a time, or broken until a person clears it), and each
 * role's ordered list (`orderFor` in src/router.ts) for ordinary and for private content, so the screen shows where a
 * private request may go as well as where an ordinary one goes first. No key is ever in it: only the host.
 *
 * Two actions, both a person's click. Testing one (`POST /api/providers/:id/test`, src/provider-test.ts) sends it one
 * made-up question and changes nothing here. Clearing a broken one (`POST /api/providers/:id/clear`) is a click
 * because a broken key, wrong model name or unpaid bill does not fix itself, and probing it again by itself would
 * only spend another failure.
 */
import { providerStates } from "./provider-state.ts";
import { lastTest } from "./provider-test.ts";
import type { ProviderTest } from "./provider-test.ts";
import { orderFor } from "./router.ts";
import type { Tier } from "./tiers.ts";
import { PROVIDERS } from "./tiers.ts";

export interface ProviderRow {
  class: "cloud" | "local";
  /** Its context window in tokens, only when `.env` declares one (M1.19): runs on it compact to fit. */
  contextWindow?: number;
  /** The setting that declared it ("LOCAL_LLM_URL", "OPENAI_API_KEY"), so the person knows where to change it. */
  declaredBy: string;
  /** Host only: the full address can carry a path or credentials the screen has no need of. */
  host: string;
  id: string;
  /** What a run must hold to use it: one run at a time on a pool, or free (a cloud API). */
  lease: { held: boolean; pool: string; slots: number } | null;
  model: string;
  state: "broken" | "cooling" | "ready";
  /** For cooling: when it is tried again. For broken: since when. */
  at?: string;
  /** The last test a person ran since the server started, or the one going now (src/provider-test.ts). */
  test?: ProviderTest;
  why?: string;
}

export interface ProvidersView {
  /** Each role's list, first choice first, for ordinary content and for private content. */
  order: Record<string, { normal: string[]; private: string[] }>;
  providers: ProviderRow[];
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

const ROLES: Tier[] = ["fast", "standard", "deep", "vision"];

const listFor = (role: Tier, sensitivity: "normal" | "private"): string[] => {
  try {
    return [...new Set(orderFor(role, sensitivity).map((l) => l.config.provider))];
  } catch {
    // A role with nowhere it may go (a private request in a cloud-only home) is an empty list, which the screen says.
    return [];
  }
};

export const providersView = (): ProvidersView => {
  const states = new Map(providerStates().map((s) => [s.provider, s]));
  return {
    order: Object.fromEntries(ROLES.map((r) => [r, { normal: listFor(r, "normal"), private: listFor(r, "private") }])),
    providers: PROVIDERS.map((p) => {
      const s = states.get(p.id);
      const test = lastTest(p.id);
      return {
        class: p.class,
        ...(p.contextWindow === undefined ? {} : { contextWindow: p.contextWindow }),
        declaredBy: p.declaredBy,
        host: hostOf(p.baseUrl),
        id: p.id,
        lease: p.lease,
        model: p.model,
        state: s ? s.state : "ready",
        ...(s ? { at: s.at, why: s.why } : {}),
        ...(test ? { test } : {}),
      };
    }),
  };
};
