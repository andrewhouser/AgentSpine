/**
 * What each model may be sent and how long it is given: a table in code, never in a prompt (M1.7,
 * docs/PLAN-open-work.md section 22; PLATFORM section 7, "What the model layer must stop assuming").
 *
 * Until 2026-12-13 these were facts about one machine spread through the code: the thinking switch
 * (`chat_template_kwargs`) went to every address that was not the cloud URL, a temperature went to
 * everything, and one set of timeouts and one compaction point served every model. That fits a small
 * local model behind MLX. It does not fit a newer cloud model, which can reject sampling parameters
 * outright. So a model now gets a profile, matched by where it is served and by its name, and a model
 * nobody has measured gets a conservative one: nothing optional in the request.
 *
 * The profiles for today's models carry today's numbers exactly (the timeouts and compaction point
 * still come from `.env`; since M1.19 the compaction point is a ceiling that a provider's declared context
 * window can lower, docs/MODELS.md "Context windows"), so an existing install behaves as before; `test/routing-table.test.mjs`
 * records the thinking switch on every request and holds that.
 *
 * Not here on purpose: the tool-description mode (`TOOL_DOCS_MODE`). It shapes the system block, so it
 * is fixed for a thread, not chosen per model: a run that moves to another provider (M1.5) must not
 * rewrite its cached prefix.
 */
import {
  COMPACT_AT_TOKENS,
  LLM_BUDGET_TOK_PER_S,
  LLM_TIMEOUT_MAX_MS,
  LLM_TIMEOUT_MIN_MS,
  LLM_TIMEOUT_OVERHEAD_MS,
} from "./config.ts";

export interface ModelProfile {
  /** Which row matched, for logs and tests. */
  id: string;
  /** Measured on real work, or a cautious guess for a model nobody has run here. */
  measured: boolean;
  /** Send `chat_template_kwargs.enable_thinking` (MLX and other chat-template servers read it). */
  thinkingSwitch: boolean;
  /** Send `temperature`. Some newer cloud models refuse a request that carries one. */
  sampling: boolean;
  /** The generation speed a timeout is budgeted at (a floor, not a measurement), and the bounds. */
  budgetTokPerS: number;
  timeoutOverheadMs: number;
  timeoutMinMs: number;
  timeoutMaxMs: number;
  /**
   * The loop compacts older tool results once its messages reach about this many tokens: the ceiling. A provider that
   * declares its context window compacts lower when its window needs it (M1.19, `compactAtFor` in router.ts).
   */
  compactAtTokens: number;
}

/** What a profile is chosen by. `cloud` is whether the address is a cloud provider's. */
export interface ModelTarget {
  cloud: boolean;
  model: string;
}

// Today's numbers, from `.env` and its defaults, shared by every row that was in use before profiles.
const today = {
  budgetTokPerS: LLM_BUDGET_TOK_PER_S,
  compactAtTokens: COMPACT_AT_TOKENS,
  timeoutMaxMs: LLM_TIMEOUT_MAX_MS,
  timeoutMinMs: LLM_TIMEOUT_MIN_MS,
  timeoutOverheadMs: LLM_TIMEOUT_OVERHEAD_MS,
};

interface Row {
  match: (t: ModelTarget) => boolean;
  profile: ModelProfile;
}

/** First match wins. The last row matches everything. */
export const PROFILES: readonly Row[] = [
  {
    // Any model on a local server: what every local call got before profiles. The local host is
    // MLX (or Ollama, LM Studio, llama.cpp), which reads the thinking switch or ignores it.
    match: (t) => !t.cloud,
    profile: { ...today, id: "local", measured: true, sampling: true, thinkingSwitch: true },
  },
  {
    // The OpenAI models this project has run as its cloud tier: a temperature, no thinking switch.
    match: (t) => t.cloud && /^(?:gpt-4o|gpt-4\.1|gpt-4-|gpt-4$|gpt-3\.5)/.test(t.model),
    profile: { ...today, id: "openai-chat", measured: true, sampling: true, thinkingSwitch: false },
  },
  {
    // A cloud model nobody has measured here: nothing optional in the request, so a model that refuses
    // sampling parameters still answers. One that would have taken a temperature runs at its own default.
    match: () => true,
    profile: { ...today, id: "unmeasured-cloud", measured: false, sampling: false, thinkingSwitch: false },
  },
];

export const profileFor = (target: ModelTarget): ModelProfile => PROFILES.find((r) => r.match(target))!.profile;

/** How long to allow one completion under a profile, when the caller did not say (see `timeoutForTokens` in llm.ts). */
export const timeoutFor = (profile: ModelProfile, maxTokens?: number): number => {
  if (!maxTokens || maxTokens <= 0) return profile.timeoutMinMs;
  const generation = (maxTokens / Math.max(1, profile.budgetTokPerS)) * 1000;
  return Math.min(profile.timeoutMaxMs, Math.max(profile.timeoutMinMs, Math.round(generation + profile.timeoutOverheadMs)));
};
