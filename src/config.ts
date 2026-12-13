/**
 * Central configuration. Reads from .env (loaded here) with sane defaults.
 */
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import type { Policy } from "./types.ts";

// Load .env if present. Safe to call when the file is missing.
try {
  process.loadEnvFile();
} catch {
  /* no .env file — rely on process defaults */
}

const env = process.env;

// --- Models ---
// Set LOCAL_LLM_URL in .env to your model host. Give that host a static LAN address: a
// DHCP lease that moved it once turned every local call into a silent timeout, three times
// over. The default is this machine, which is right when the model runs on the same box.
export const LOCAL_BASE_URL = env.LOCAL_LLM_URL ?? "http://127.0.0.1:8080/v1";
export const LOCAL_MODEL = env.LOCAL_MODEL ?? "local";

// The `fast` tier: a SECOND, separately-pinned model server holding a small model
// permanently resident. It must be its own endpoint, not another model id on the standard
// server — one server swaps models, and the swap costs more than the tier saves. See
// src/tiers.ts for the measurements. Empty = the fast tier resolves to standard, which is
// a safe no-op.
export const FAST_BASE_URL = env.FAST_LLM_URL ?? "";
export const FAST_MODEL = env.FAST_MODEL ?? "mlx-community/Qwen3-4B-Instruct-2507-4bit";

// The `vision` tier: a THIRD pinned server, running `mlx_vlm.server` rather than
// `mlx_lm.server`. It exists because neither text server can see — `mlx_lm.server` rejects
// any non-text content part outright ("Only 'text' content type is supported"), and the
// standard tier's own weights carry no vision tower, despite a config that mentions image
// tokens. So an image is not a prompt this system can route; it is a capability another
// endpoint has and these do not.
//
// Empty = attachments are refused with a plain message rather than silently dropped. That
// is deliberate: a missing fast tier degrades to a slower answer, while a missing vision
// tier degrades to answering a question about a picture nobody looked at, which is worse
// than no answer at all. See src/vision.ts.
export const VISION_BASE_URL = env.VISION_LLM_URL ?? "";
export const VISION_MODEL = env.VISION_MODEL ?? "mlx-community/Qwen3-VL-4B-Instruct-4bit";
export const VISION_ENABLED = VISION_BASE_URL.length > 0;
// Largest single image accepted, in bytes. A phone photo is 2-5MB; the ceiling exists so an
// upload cannot grow the request body without bound, not to be tight.
export const VISION_MAX_BYTES = Number(env.VISION_MAX_BYTES ?? "16777216");
// Most images one turn may carry. Each costs roughly 250-1500 prompt tokens on the vision
// model depending on resolution, and they are described in ONE call so the model can compare
// them — so this bounds a single prefill rather than a number of round-trips.
export const VISION_MAX_IMAGES = Number(env.VISION_MAX_IMAGES ?? "4");
// Ceiling on the perception pass's reply. Long enough for a careful description of a
// photograph; short enough that a model which starts narrating cannot fill the agent loop's
// context with one image.
export const VISION_MAX_TOKENS = Number(env.VISION_MAX_TOKENS ?? "700");
// Longest edge, in pixels, of the copy sent to the model. THE most consequential number
// here: a Qwen3-VL prompt grows with the image's pixel count, and a modern phone or a 4K
// screenshot is far past the point of diminishing returns. Measured on this host with a
// 3840x2160 photograph, one description cost:
//
//   full 3840px .... 81.3s
//   1280px .........  6.7s   (904 prompt tokens)
//   1024px .........  5.0s   (600 prompt tokens)
//    768px .........  3.6s   (360 prompt tokens)
//
// The descriptions at 768 and 1280 were equally specific — the 768 one identified the lake
// by name — so the resolution was buying prompt tokens rather than detail. 1024 is the
// default because it leaves headroom for the one case that genuinely needs pixels, which is
// reading small text in a screenshot. Raise it for that; do not raise it for photographs.
// Images already smaller than this are sent untouched and never enlarged.
export const VISION_MAX_EDGE = Number(env.VISION_MAX_EDGE ?? "1024");

// The image tier: an OpenAI-images endpoint (POST /v1/images/generations) in front of the
// local MFLUX service — see docs/IMAGE_GENERATION.md and services/mflux/. It is NOT a chat tier
// and never enters the router; the generate_image tool points clientFor() at it directly.
// Empty = the tool is a no-op that reports it's unconfigured, exactly the way FAST_BASE_URL
// degrades to standard when unset. There is deliberately no IMAGE_MODEL: the service hosts
// one pipeline and reports it via /v1/models, so hardcoding an id in the client would be
// the very mistake docs/MODELS.md documents (a stale hardcoded id served the wrong model for
// 26 days). The tool reads the id from the endpoint rather than carrying one.
export const IMAGE_BASE_URL = env.IMAGE_URL ?? "";
// ComfyUI backend for generate_image (src/comfy.ts). When COMFY_URL is set it wins over
// IMAGE_URL. COMFY_MODEL is a filename in ComfyUI's models/diffusion_models (Z-Image Turbo)
// or models/checkpoints (SDXL, the default: Z-Image's 11.7 GB bf16 weights hung a 16 GB Mac).
export const COMFY_URL = env.COMFY_URL ?? "";
export const COMFY_MODEL = env.COMFY_MODEL ?? "cyberrealisticXL_v100_pruned_fp16.safetensors";
export const COMFY_WORKFLOW = env.COMFY_WORKFLOW === "zimage" ? "zimage" : "sdxl";
// Size each task and send it to the cheapest tier that can close it. The sizing is
// regex-based and costs nothing; see src/dispatch.ts for why it is not a model call.
export const AUTO_ROUTE = (env.AUTO_ROUTE ?? "true") !== "false";
// Let a cheap model second-guess whether a deliberative-looking task deserves the cloud
// tier. Costs one round-trip (~0.8s) on tasks that read like a decision, and nothing on
// anything else. This is the one routing call worth paying for — it buys answer quality,
// not speed.
export const JUDGE_ESCALATION = (env.JUDGE_ESCALATION ?? "true") !== "false";

// --- Subagents ---
// How deep delegation may nest. 1 means the top-level run may delegate, but a subagent
// cannot delegate further — enough for fan-out, short of a tree that can run away.
export const SUBAGENT_MAX_DEPTH = Number(env.SUBAGENT_MAX_DEPTH ?? "1");
// Default step cap for a delegated unit; an agent file may lower it. Tighter than
// MAX_STEPS because a subagent has one job, and a child that loops is a child whose
// output the parent then has to pay to read.
export const SUBAGENT_MAX_STEPS = Number(env.SUBAGENT_MAX_STEPS ?? "6");

export const CLOUD_BASE_URL = env.CLOUD_LLM_URL ?? "https://api.openai.com/v1";
export const CLOUD_MODEL = env.CLOUD_MODEL ?? "gpt-4o";
export const CLOUD_API_KEY = env.OPENAI_API_KEY ?? "";
export const CLOUD_ENABLED = CLOUD_API_KEY.length > 0;

// How many times route() re-attempts the SAME tier on a TRANSIENT failure (a dropped
// connection, a socket timeout, a 429/5xx) before it gives up and falls through to the next
// tier. The model host is a box on the LAN that can briefly sleep, thrash on a model swap,
// or drop a packet; without this, one blip fails a whole run — which is exactly the "Request
// timed out" / "Connection error" pattern the digest surfaced. Only transient errors are
// retried: a deterministic LLMError (a reasoning model that returned no content, a rejected
// prompt shape) will fail again identically, so it is never retried. 0 disables retries and
// restores the old try-once-per-tier behaviour.
export const LLM_RETRIES = Number(env.LLM_RETRIES ?? "2");
// Base backoff between retries, in milliseconds. The wait is exponential with full jitter —
// attempt n waits a random time in [0, LLM_RETRY_BASE_MS * 2^(n-1)) — so a model host coming
// back from a swap is not hammered by a tight loop, and concurrent runs do not resynchronise
// onto the same retry instant.
export const LLM_RETRY_BASE_MS = Number(env.LLM_RETRY_BASE_MS ?? "400");

// --- How long one completion is allowed to take ---
//
// A flat timeout is wrong, because the thing being waited for is not a request but a
// GENERATION, and its length is something we choose: the agent loop asks for up to
// AGENT_STEP_MAX_TOKENS. Measured on this host the standard tier runs at 28-33 tok/s
// (README "Model tiers"), so a 4096-token reply needs 125-146 SECONDS of generation. The
// old flat 120s cap meant a step that actually used its budget could not finish inside
// its own timeout -- the step was aborted at 120s, retried twice into the same wall, and
// the run died with the SDK's "Request timed out." Writing a whole HTML page in one
// write_file call is exactly that step.
//
// So the budget is derived from the work asked for: a deliberately pessimistic generation
// speed, plus a fixed allowance for prefill and queueing, clamped at both ends. The speed
// is a BUDGETING floor, not a measurement -- it should sit well under the benchmark so a
// loaded host still fits, since this is a cap on waiting and costs nothing when the reply
// arrives early.
export const LLM_BUDGET_TOK_PER_S = Number(env.LLM_BUDGET_TOK_PER_S ?? "15");
// Added on top of generation time: prompt prefill, model-host queueing, network.
export const LLM_TIMEOUT_OVERHEAD_MS = Number(env.LLM_TIMEOUT_OVERHEAD_MS ?? "30000");
// Never shorter than this (short calls keep the old behaviour) and never longer, so a
// genuinely hung host still falls through to the next tier in bounded time.
export const LLM_TIMEOUT_MIN_MS = Number(env.LLM_TIMEOUT_MIN_MS ?? "120000");
export const LLM_TIMEOUT_MAX_MS = Number(env.LLM_TIMEOUT_MAX_MS ?? "600000");

// --- Tools ---
export const TAVILY_API_KEY = env.TAVILY_API_KEY ?? "";
// CDP endpoint of a Chrome you launched with --remote-debugging-port. Use a DEDICATED
// profile, not your everyday one, so the agent can't act as you on live sessions.
export const CHROME_CDP_URL = env.CHROME_CDP_URL ?? "http://localhost:9222";
// How the browser tool gets a Chrome:
//   "auto"     (default) — attach to CHROME_CDP_URL if it's up, else launch headless
//   "cdp"      — only attach to an already-running debugging Chrome
//   "headless" — always launch our own headless Chrome (ephemeral, logged-out)
export const BROWSER_MODE = (env.BROWSER_MODE ?? "auto") as "auto" | "cdp" | "headless";
// Explicit Chrome/Chromium binary if channel auto-detection fails.
export const CHROME_PATH = env.CHROME_PATH ?? "";
// Web-search provider order. First that returns results wins; the rest are fallbacks.
// Default is tavily-first: public search engines (DuckDuckGo, Google) serve a CAPTCHA to
// headless browsers, so browser-scraped search only works against a scrapeable engine you
// control (e.g. a self-hosted SearXNG). Reading a KNOWN url with the browser is unaffected.
export const WEB_SEARCH_ORDER = (env.WEB_SEARCH_ORDER ?? "tavily,browser")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// --- Embeddings for RAG (optional) ---
// Point at any OpenAI-spec /v1 endpoint that serves /embeddings — e.g. a local Ollama
// (http://localhost:11434/v1 with nomic-embed-text). Preferred over the bundled
// Transformers.js path because it needs no vulnerable native deps. Empty = fall back to
// Transformers.js if installed, else keyword search.
export const EMBEDDINGS_URL = env.EMBEDDINGS_URL ?? "";
export const EMBEDDINGS_MODEL = env.EMBEDDINGS_MODEL ?? "nomic-embed-text";
export const EMBEDDINGS_API_KEY = env.EMBEDDINGS_API_KEY ?? "";

// --- Loop ---
export const HEARTBEAT_MS = Number(env.HEARTBEAT_MINUTES ?? "30") * 60_000;
export const MAX_STEPS = Number(env.MAX_STEPS ?? "10");
// LP3 (PLAN-open-work section 10, 2026-11-25). The step count is now a ceiling, and each run also has a token and a
// wall-clock budget scaled from it, so a run whose steps are cheap is not cut short by a count and one whose context
// has ballooned stops before it grinds on (an eighteen-minute runaway was observed). First guesses: a chat step on
// the model host is about 14,000 prompt tokens, so 22,000 a step leaves room; 72 seconds a step is a long step at
// 28 tok/s plus prefill. Time paused for a person (LP5) does not count. Set both from a week of runs on the Mini.
export const RUN_TOKENS_PER_STEP = Number(env.RUN_TOKENS_PER_STEP ?? "22000");
export const RUN_MS_PER_STEP = Number(env.RUN_MS_PER_STEP ?? "72000");
// The run is warned once, at this share of either budget, to finish with what it has.
export const RUN_BUDGET_WARN_AT = 0.8;
// The run is also told its budget up front, after the goal so the cached prefix does not move. A run that cannot see
// its limits starts work it cannot finish, or stops with room to spare; Anthropic's harness write-up (2026-12-08)
// found a visible budget lets a model pace itself. Unmeasured on the local model: `off` removes the line, so a bench
// with and without it can tell whether it helps there.
export const RUN_BUDGET_NOTE = (env.RUN_BUDGET_NOTE ?? "on") !== "off";
// Compaction (src/compact.ts): once the loop's messages reach about this many tokens, older tool results become
// stubs that read_more can open, down to COMPACT_TO of it, keeping the newest COMPACT_KEEP_RECENT whole.
export const COMPACT_AT_TOKENS = Number(env.COMPACT_AT_TOKENS ?? "30000");
export const COMPACT_TO = 0.6;
export const COMPACT_KEEP_RECENT = 2;
// Completion cap for each agent-loop step. Sent explicitly because leaving it unset does
// not mean "unlimited": mlx-lm applies its own default of 512, which is plenty for a tool
// call and nowhere near enough for a research answer written inside {"action":"final"}.
// Cut off at 512, that answer loses its closing brace, fails to parse, and is written again
// identically — observed sixteen times in one run before the step cap ended it.
export const AGENT_STEP_MAX_TOKENS = Number(env.AGENT_STEP_MAX_TOKENS ?? "4096");
// Consecutive replies that fail to parse before the loop stops asking and closes the run
// out with what it gathered. Each re-ask repeats the same prompt, so past the second the
// model is overwhelmingly likely to reproduce the same failure.
export const MAX_PARSE_FAILURES = Number(env.MAX_PARSE_FAILURES ?? "2");

// --- Local deep thinking (PLAN-open-work section 10, LP2), off until measured ---
// It changes what a 28 tok/s model is asked to do on a step, so it waits for a timing on the model
// host. Off means the loop and its prompt are byte-for-byte what they were
// (test/prompt-snapshot.test.mjs holds the prompt to that).
//
// LP2, "local deep". A task sized `deep` whose run must stay on the local model (it read mail, a
// file, a project) gets the standard model with thinking off, the same effort as an easy one.
// With this on, the first step of such a run, the re-ask after an unreadable reply and the step
// after a tool error run on the same endpoint with thinking on. No model switch, so no reload.
export const LOCAL_DEEP_THINKING = (env.LOCAL_DEEP_THINKING ?? "false") === "true";
// The completion cap for one of those calls. Larger than AGENT_STEP_MAX_TOKENS because the thought
// is spent from the same cap as the answer: at 4,096 a long thought leaves no room to reply. At
// LLM_BUDGET_TOK_PER_S this allows 576s, inside LLM_TIMEOUT_MAX_MS. A guess until measured.
export const LOCAL_DEEP_MAX_TOKENS = Number(env.LOCAL_DEEP_MAX_TOKENS ?? "8192");

// --- Active memory ---
// How many stored memories are auto-recalled and injected before every run. Keep small;
// each hit costs context on every step of the loop.
export const MEMORY_RECALL_K = Number(env.MEMORY_RECALL_K ?? "5");
// Minimum cosine similarity a recalled memory must clear to be injected. The point of a
// FLOOR rather than a bigger K: raising K pulls in more weak, off-topic matches (measured — a
// "preferences" query returned an unrelated weather fact at 0.586, just under a real hit at
// 0.724), and each one costs context on every step while crowding out a better one. A floor
// drops those instead. 0 keeps the old behaviour (rank only, no threshold). Only applies when
// a real embedder is present: under the keyword fallback scores are NaN and this is ignored,
// so recall still returns something rather than nothing.
export const MEMORY_RECALL_MIN_SCORE = Number(env.MEMORY_RECALL_MIN_SCORE ?? "0");
// Run a reflection pass after each run to extract durable facts about the user.
export const REFLECT_ENABLED = (env.REFLECT_ENABLED ?? "true") !== "false";
// Hard cap on facts a single reflection may store, so one weird run can't flood memory.
export const REFLECT_MAX_FACTS = Number(env.REFLECT_MAX_FACTS ?? "3");
/**
 * A fact this similar to something already stored is dropped as a duplicate.
 *
 * Enforced inside `remember()`, so every writer gets it — the tool, reflection, and the
 * preference saved when you reject something with a reason. It used to live in reflect.ts
 * alone, which is why the `memory_save` tool managed to store the same sentence 20 times.
 *
 * Defaults to REFLECT_DEDUPE_THRESHOLD so the old knob keeps working; set this to override
 * both. Raise it toward 1.0 to allow near-duplicates through, lower it to be stricter.
 */
export const MEMORY_DEDUPE_THRESHOLD = Number(
  env.MEMORY_DEDUPE_THRESHOLD ?? env.REFLECT_DEDUPE_THRESHOLD ?? "0.9",
);
// Kept for reflect.ts's own logging; MEMORY_DEDUPE_THRESHOLD is what actually gates a write.
export const REFLECT_DEDUPE_THRESHOLD = Number(env.REFLECT_DEDUPE_THRESHOLD ?? "0.9");
// Ceiling on auto-generated (reflection) memories. Oldest are pruned past this.
export const REFLECT_MEMORY_MAX = Number(env.REFLECT_MEMORY_MAX ?? "500");
/**
 * Ceiling on `note` memories — the ones the `memory_save` tool writes.
 *
 * Reflections have had a ceiling since they were built; notes never did, so they grew
 * without bound and nothing pruned them. Lower than the reflection cap because a note is
 * written deliberately by the agent mid-task and there should not be thousands of them.
 * 0 keeps them forever, matching every other retention knob.
 */
export const NOTE_MEMORY_MAX = Number(env.NOTE_MEMORY_MAX ?? "300");
// Largest profile.md we will inject, in characters. Guards against a runaway file
// eating the whole context window on every single step.
export const PROFILE_MAX_CHARS = Number(env.PROFILE_MAX_CHARS ?? "4000");

// --- Learning from the ledger (docs/LEARNING.md Phase 1) ---
// All inference-free: SQL over the audit log and a regex table. None of it calls a model.

// How many known-denied shapes to list in standing context before every run, so the model
// stops re-attempting things policy forbids and wasting a turn on each. Kept small — this
// is a hint, not a policy dump, and it costs context on every step.
export const DENIAL_PROMPT_MAX = Number(env.DENIAL_PROMPT_MAX ?? "5");

// A (tool, target) shape denied at least this many times becomes a line in the weekly
// digest: "denied N times — allowlist it, or should I stop proposing it?" Below this it is
// noise, not a pattern.
export const DENIAL_PROPOSE_MIN = Number(env.DENIAL_PROPOSE_MIN ?? "3");

// Ceiling on `friction` memories PER TOOL — recent tool failures, shown in one block
// after the chat history (H1) so a small model stops failing the same way. Scoped per tool so one broken
// integration cannot crowd out the rest. 0 keeps them forever.
export const FRICTION_MEMORY_MAX = Number(env.FRICTION_MEMORY_MAX ?? "5");

// Silent (reason-less) rejections of the same (tool, target) shape before it is promoted to
// a `preference` memory written by code — three silent noes are a preference even when
// nobody typed one (LEARNING Phase 1.3).
export const REJECT_PROMOTE_AFTER = Number(env.REJECT_PROMOTE_AFTER ?? "3");

// Learn from APPROVALS (LEARNING Phase 2). A (tool, target) shape approved this many times,
// with zero rejections, spanning at least PROMOTE_MIN_DAYS, becomes a proposal to let that
// one shape auto-execute. This is a report the agent cannot read; a human applies it on a
// click. High bar on purpose — an auto-approval is a standing grant, so it should be earned.
export const PROMOTE_MIN_APPROVALS = Number(env.PROMOTE_MIN_APPROVALS ?? "10");
export const PROMOTE_MIN_DAYS = Number(env.PROMOTE_MIN_DAYS ?? "14");

// Learn PROCEDURE, not just facts (LEARNING Phase 3.1). The reflection pass also extracts a
// `recipe` — how a task was done — but ONLY from a run that finished cleanly (ok, no errored
// calls, nothing rejected); a run that went badly must not teach its method. Recalled by task
// similarity in buildContext. 0 disables recipe extraction; the ceiling prunes oldest past it.
export const RECIPE_ENABLED = (env.RECIPE_ENABLED ?? "true") !== "false";
export const RECIPE_MEMORY_MAX = Number(env.RECIPE_MEMORY_MAX ?? "200");

// --- Cross-conversation memory ---
// After a chat thread goes idle, one local-only pass summarises what it was about and what
// was decided, stored as a `conversation` memory and recalled by task similarity when a later
// thread touches the same ground. This is the piece plain reflection misses: reflection keeps
// FACTS about the user ("prefers concise answers"), never "the thread on the 8th decided to
// move auth to JWT". Off by default until you've watched what it writes. Pinned local like
// reflection — a thread can quote your mail, and a summary of it must never reach the cloud.
export const CONVERSATION_SUMMARY_ENABLED = (env.CONVERSATION_SUMMARY_ENABLED ?? "true") !== "false";
// A thread is summarised only once it is genuinely "done": at least this many finished runs
// (a one-turn thread is a question, not a conversation to remember)…
export const CONVERSATION_SUMMARY_MIN_RUNS = Number(env.CONVERSATION_SUMMARY_MIN_RUNS ?? "3");
// …and untouched for at least this many hours, so an active thread isn't re-summarised on
// every turn. Archiving a thread summarises it immediately regardless of this.
export const CONVERSATION_SUMMARY_IDLE_HOURS = Number(env.CONVERSATION_SUMMARY_IDLE_HOURS ?? "6");
// Ceiling on `conversation` memories; oldest pruned past it, like every other derived kind.
export const CONVERSATION_MEMORY_MAX = Number(env.CONVERSATION_MEMORY_MAX ?? "200");

// Sampled self-critique (LEARNING Phase 3.2). Roughly this fraction of CHAT runs get a
// `judge()` pass asking whether they accomplished the ask without wasted effort; a "no" with
// its reason becomes a `lesson` memory recalled before later runs. Sampling is the cost
// control — 0.1 makes it a rounding error against the runs themselves. 0 disables it.
export const LESSON_SAMPLE_RATE = Number(env.LESSON_SAMPLE_RATE ?? "0.1");
export const LESSON_MEMORY_MAX = Number(env.LESSON_MEMORY_MAX ?? "200");

// --- Anticipation (docs/LEARNING.md Phase 4) ---
// A chat-task shape that recurs at least this many times becomes a PROPOSED schedule or
// watcher — pre-written task text landing in the confirmation queue, never installed
// silently. The scheduler and watchers already exist; this only decides what to point them
// at. 0 disables the proposer.
export const PROPOSE_MIN_RECURRENCE = Number(env.PROPOSE_MIN_RECURRENCE ?? "3");

// Look-forward horizon: a `horizon` job reads the calendar this many hours ahead and
// prepares a brief before a meeting rather than when asked. Anticipation is usually just
// earlier. 0 disables the horizon helper.
export const HORIZON_HOURS = Number(env.HORIZON_HOURS ?? "2");

// Retire goals.md: when true, the heartbeat stops running a static goal and instead runs the
// watcher shape against your own horizon — calendar, pending confirmations, stale watchers,
// open proposals — acting only on a difference and staying silent otherwise (Phase 4.6). The
// old goals.md behaviour is the default until you opt in.
export const HEARTBEAT_HORIZON = (env.HEARTBEAT_HORIZON ?? "false") === "true";

// --- Self-editing task text (docs/LEARNING.md Phase 5) ---
// A watcher is budgeted for about this many tool calls per run (fetch, state_get, maybe
// state_set/notify). A watcher whose recent runs consistently cost MORE than this has task
// text too loose, and becomes a candidate for a proposed rewrite.
export const WATCHER_CALL_BUDGET = Number(env.WATCHER_CALL_BUDGET ?? "3");
// How many recent runs must be over budget before a rewrite is proposed — a single expensive
// run is noise, a run of them is a pattern. Needs at least this many finished runs to judge.
export const REWRITE_MIN_OVER_BUDGET = Number(env.REWRITE_MIN_OVER_BUDGET ?? "3");
// The rewrite is a MODEL call (tighten the wording), pinned local and treating the current
// task as evidence, and it lands in the confirmation queue as a DIFF — never the new text
// alone — because a watcher task is the one place a smuggled instruction could become a
// standing one. Off by default: this is the phase with teeth.
export const REWRITE_ENABLED = (env.REWRITE_ENABLED ?? "false") === "true";

// The weekly retrospective (docs/LEARNING.md, SL2). A model call over the week's requests, so it stays
// off until N2's live injection eval has a baseline, like every other learner that reads a trace.
export const RETRO_ENABLED = (env.RETRO_ENABLED ?? "false") === "true";

// The weekly trigger for the job proposer and the watcher rewriter (src/learn/weekly.ts). Until this existed they ran
// only from `npm run propose` and `npm run rewrite`. Off by default, like the retro beside it: the proposer reads your
// requests and the rewriter is a model call over a watcher's task, so N2's live eval comes first. The rewriter still
// needs REWRITE_ENABLED as well, so this alone never calls a model.
export const PROPOSE_WEEKLY = (env.PROPOSE_WEEKLY ?? "false") === "true";

// --- Memory consolidation (docs/LEARNING.md Phase 6) ---
// Two memories whose stored embeddings score at or above this are CANDIDATES for being a
// duplicate, a rephrasing, or an older version of one another. It sits below
// MEMORY_DEDUPE_THRESHOLD on purpose: `remember` already refuses anything above that, so the
// useful band is underneath it, where a changed fact ("works at X" / "works at Y") looks
// nearly identical to an embedder. 0.75 is a STARTING GUESS, not a measurement: run
// `npm run consolidate` and read its histogram before trusting it.
export const CONSOLIDATE_SIMILARITY = Number(env.CONSOLIDATE_SIMILARITY ?? "0.75");
// Largest group of candidates handed on for judgment. A bigger connected component usually
// means the floor is too low (single linkage chains unrelated memories through a middleman),
// so it is reported rather than judged.
export const CONSOLIDATE_GROUP_MAX = Number(env.CONSOLIDATE_GROUP_MAX ?? "6");

// --- Conversations ---
// How many earlier turns of a chat are CANDIDATES for the next one's context. Each turn
// that makes it in costs context on EVERY step of the loop, not once — so candidates are
// shaped by src/history.ts rather than replayed: the newest ride along whole, older ones
// only when they share content words with the current message, as one-line background.
export const CHAT_HISTORY_TURNS = Number(env.CHAT_HISTORY_TURNS ?? "8");
// Most-recent turns kept as full user/assistant pairs regardless of relevance — the
// anchor, where "what about tomorrow?" resolves. Raise to 2 if follow-ups routinely
// reach back two turns; every anchor turn is context paid on every step.
export const CHAT_HISTORY_ANCHOR_TURNS = Number(env.CHAT_HISTORY_ANCHOR_TURNS ?? "1");
// Older turns that may survive relevance gating, as one-liners. The rest are dropped —
// their full traces stay in the messages table, reachable via conversation_detail.
export const CHAT_HISTORY_RELEVANT_TURNS = Number(env.CHAT_HISTORY_RELEVANT_TURNS ?? "4");
// Hard ceiling on shaped history in characters. The turn caps alone aren't enough: one
// run that summarized a long document could otherwise crowd out the tools prompt on a
// small local model.
export const CHAT_HISTORY_MAX_CHARS = Number(env.CHAT_HISTORY_MAX_CHARS ?? "6000");
// Keep a running summary of each chat thread (goals, decisions, named deliverables with their
// run #ids), refreshed after every turn by one small local-model call and injected into the
// thread's next turn. This is what carries a long conversation past the shaped window.
export const THREAD_SUMMARY_ENABLED = (env.THREAD_SUMMARY_ENABLED ?? "true") !== "false";
// Name a conversation from its first exchange. Local-only by construction (see runner.ts).
export const CHAT_AUTO_TITLE = (env.CHAT_AUTO_TITLE ?? "true") !== "false";

// --- Senses ---
// Where `weather` looks when the agent doesn't name a place. Keeping your home location
// here rather than in profile.md means it isn't restated in every run's context, and
// isn't sitting in a tool argument in the audit log on every single call.
export const DEFAULT_LOCATION = env.DEFAULT_LOCATION ?? "";

/**
 * Writing styles (src/styles, docs/archive/PLAN-nod-learnings.md N4). Code owns these numbers: below the
 * minimum the learner refuses and says how many messages it found, rather than inventing a voice from three
 * emails. The maximum is how many sent messages one learning pass reads, which is also the local model's
 * prompt size.
 */
export const STYLE_MIN_SAMPLES = 8;
export const STYLE_MAX_SAMPLES = 40;

/**
 * Heads-up calendar scope (docs/archive/PLAN-heads-up.md). The scanner reads every calendar the account
 * can read except holidays and sports, which are noise for "what's coming up in my life".
 * Both lists are comma-separated and match a calendar's id or its exact name, case-insensitively.
 * HEADSUP_INCLUDE_CALENDARS wins over every exclusion, including the built-in ones.
 */
const csv = (v: string | undefined): string[] =>
  (v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
export const HEADSUP_EXCLUDE_CALENDARS = csv(env.HEADSUP_EXCLUDE_CALENDARS);
export const HEADSUP_INCLUDE_CALENDARS = csv(env.HEADSUP_INCLUDE_CALENDARS);

/**
 * The morning heads-up (src/headsup/morning.ts). On by default because it is inert until
 * policy.json enables Google reads; set HEADSUP_ENABLED=false to turn the whole feature off.
 */
export const HEADSUP_ENABLED = (env.HEADSUP_ENABLED ?? "true") !== "false";

/**
 * The check-in (src/checkin, PLAN-open-work section 12 D1): every few hours, look across
 * mail, calendar, tasks, approvals and Heads-up, and say what needs you. Off by default, and
 * switched on in two steps on purpose:
 *   "off"  — the timer does nothing. The preview still works, since it only reads.
 *   "log"  — it runs and records what it would have sent, and sends nothing. Leave it here
 *            for a week and read `npm run checkin log` before going further.
 *   "push" — it sends.
 * Anything else is read as "off", so a typo cannot switch it on.
 */
export const CHECKIN_MODE: "log" | "off" | "push" = env.CHECKIN_MODE === "log" || env.CHECKIN_MODE === "push" ? env.CHECKIN_MODE : "off";
/**
 * What a check-in push says about mail. A push leaves the machine (APNs; formerly ntfy too, if it was
 * configured), so the default names senders and nothing else. "subjects" adds the subject
 * lines. The list in the app and the CLI shows subjects either way: that stays local.
 */
export const CHECKIN_PUSH_DETAIL: "senders" | "subjects" = env.CHECKIN_PUSH_DETAIL === "subjects" ? "subjects" : "senders";
/**
 * Inbox buckets (src/checkin/buckets.ts, PLAN-open-work section 14, U7). A local model, pinned
 * private, gives each unread mail from a person one of three labels. It never decides whether
 * a push is sent; that stays the check-in's code. Same rollout shape as the check-in:
 *   "off" — the default. Nothing is read by a model. `npm run checkin sort` still previews.
 *   "log" — it labels on the check-in's interval and records the labels, and shows none.
 *   "on"  — the labels show on the Check-in screens.
 * Anything else is read as "off". Do not go past "off" before the injection eval's live half
 * (section 4, N2) has run with this surface in it.
 */
export const INBOX_SORT_MODE: "log" | "off" | "on" = env.INBOX_SORT_MODE === "log" || env.INBOX_SORT_MODE === "on" ? env.INBOX_SORT_MODE : "off";

/**
 * Heads-up watches: a flight's status, and how long a drive will take. Each needs a key AND a
 * policy.json switch (`headsup.flights`, `headsup.travel`), because each sends something about you
 * to a third party. Neither provider's free tier is something to rely on blindly, so every call is
 * counted against a budget kept here, in code: when it is used up, watching pauses and says so
 * rather than being rate-limited mid-flight.
 *
 * The flight provider is AeroDataBox through RapidAPI (the key is the RapidAPI key). The routing
 * provider is TomTom. Both sit behind small interfaces (src/headsup/watch), so swapping one is a
 * one-file change.
 */
export const HEADSUP_FLIGHT_KEY = env.AERODATABOX_RAPIDAPI_KEY ?? "";
export const HEADSUP_FLIGHT_CALLS_PER_MONTH = Number(env.HEADSUP_FLIGHT_CALLS_PER_MONTH ?? 400);
export const HEADSUP_TOMTOM_KEY = env.TOMTOM_API_KEY ?? "";
export const HEADSUP_TRAVEL_CALLS_PER_DAY = Number(env.HEADSUP_TRAVEL_CALLS_PER_DAY ?? 1000);
/** Where drives start. Sent to the routing provider, which is why `headsup.travel` gates it. */
export const HEADSUP_HOME = (env.HEADSUP_HOME ?? "").trim();
/** Minutes of slack to leave between arriving and the event starting. */
export const HEADSUP_LEAVE_BUFFER_MINUTES = Number(env.HEADSUP_LEAVE_BUFFER_MINUTES ?? 10);

/**
 * Thresholds for `weather_alerts`. Defaults are aligned with NWS advisory levels rather
 * than picked to feel about right, so an alert corresponds to something the weather service
 * would also consider notable.
 *
 * Deliberately env config and not policy.json: policy is the security boundary, and "how
 * cold before you want a text" is a preference, not a permission.
 */
export const WEATHER_ALERTS = {
  // Two tiers per class. The lower one is "worth knowing" (priority 3); the upper one is
  // "worth waking you" (priority 4). One threshold can't serve both — a 93°F day and a
  // 103°F day are not the same message, and collapsing them means either over-alerting on
  // the first or under-alerting on the second.
  //
  // Calibrated for New Hampshire, NOT to national NWS advisory levels: 92°F is genuinely
  // hot here, where the same number is an unremarkable summer day further south.

  /** Apparent high at/above this = HEAT. */
  heatF: Number(env.WEATHER_ALERT_HEAT_F ?? "92"),
  /** Apparent high at/above this = SEVERE HEAT. */
  severeHeatF: Number(env.WEATHER_ALERT_SEVERE_HEAT_F ?? "100"),
  /** Apparent low at/below this = COLD. */
  coldF: Number(env.WEATHER_ALERT_COLD_F ?? "10"),
  /** Apparent low at/below this = SEVERE COLD. */
  severeColdF: Number(env.WEATHER_ALERT_SEVERE_COLD_F ?? "-5"),
  /** Day-over-day drop in the high at/above this = COLD SNAP. Catches the swing absolute
   *  thresholds miss — 58°F to 28°F trips neither end and is still the night pipes freeze. */
  swingF: Number(env.WEATHER_ALERT_SWING_F ?? "25"),

  /** Single-day snowfall in inches at/above this = SNOW. */
  snowIn: Number(env.WEATHER_ALERT_SNOW_IN ?? "6"),
  /** Snowfall across two CONSECUTIVE days at/above this = SNOW. A storm dropping 4" either
   *  side of midnight is one 8" event; per-day thresholds alone would miss it entirely. */
  snow2DayIn: Number(env.WEATHER_ALERT_SNOW_2DAY_IN ?? "6"),
  /** Snowfall at/above this = SEVERE SNOW. */
  severeSnowIn: Number(env.WEATHER_ALERT_SEVERE_SNOW_IN ?? "12"),

  /** Peak gusts in mph at/above this = WIND. NWS wind advisory level. */
  gustMph: Number(env.WEATHER_ALERT_GUST_MPH ?? "46"),
  /** Peak gusts at/above this = SEVERE WIND. NWS high wind warning level. */
  severeGustMph: Number(env.WEATHER_ALERT_SEVERE_GUST_MPH ?? "58"),

  // Lookahead windows, deliberately unequal. Forecast skill holds for temperature TRENDS
  // well past a week, but skill for specific amounts — inches of snow, peak gust — falls
  // off sharply after about day 3. Alerting on "6 inches on Tuesday" from 7 days out is
  // reporting model noise as if it were news, and that is how a watcher loses your trust.
  /** Heat, cold, cold snap. Trends are trustworthy this far. */
  tempDays: Number(env.WEATHER_ALERT_TEMP_DAYS ?? "5"),
  /** Snow. Tight, because amounts firm up late. Widen if you want more planning notice. */
  snowDays: Number(env.WEATHER_ALERT_SNOW_DAYS ?? "2"),
  /** Thunderstorms. */
  stormDays: Number(env.WEATHER_ALERT_STORM_DAYS ?? "3"),
  /** Damaging gusts — a single-day event, forecast reliably only at short range. */
  windDays: Number(env.WEATHER_ALERT_WIND_DAYS ?? "2"),
};

// When the agent asks for a priority 4-5 notification (one that overrides Do Not Disturb),
// second-guess it with a cloud-preferring judgment call first. Off by default: it costs a
// model round-trip per urgent notification, and only earns that once the agent runs
// unattended enough that a bad interrupt actually costs you something.
export const JUDGE_INTERRUPTIONS = (env.JUDGE_INTERRUPTIONS ?? "false") === "true";

// --- Push notifications ---
// ntfy was removed on 2026-11-26 (your decision): its Approve buttons approved a one-line summary through a
// server that may be public, and the iPhone app (APNs, below) does the same job with Face ID. NTFY_* in an
// old .env is ignored.

// Who shows the Mac banner when no push delivered. "app" (the default) leaves it to the AgentSpine
// Mac app, which polls the outbox and posts a local notification under its own icon. "osascript"
// is the old path: the server runs `display notification`, which macOS attributes to Script Editor
// (a generic script icon, and a banner that cannot be clicked through to the app).
export const MAC_BANNER: "app" | "osascript" = env.MAC_BANNER === "osascript" ? "osascript" : "app";

// --- Push notifications (APNs — the iOS app in ios/) ---
/**
 * Apple Push Notification service, for the AgentSpine app on your own phone.
 *
 * The only push transport since ntfy was removed (2026-11-26). A dedicated app gets its own
 * Focus allowances, its own Time Sensitive permission, and a tap that lands on the actual
 * thread rather than on a generic client that has to be told where to go.
 *
 * It needs four things from the Apple Developer portal, all of them from a *paid* account —
 * the Push Notifications capability is the one entitlement a free personal team cannot have,
 * which is the whole reason the membership is a prerequisite rather than a convenience:
 *
 *   APNS_KEY_PATH   the .p8 token-auth key you downloaded ONCE (Apple keeps no copy)
 *   APNS_KEY_ID     the 10-character id of that key
 *   APNS_TEAM_ID    your 10-character team id
 *   APNS_BUNDLE_ID  the app's bundle id, used verbatim as the APNs topic
 *
 * Token auth rather than certificate auth deliberately: a .p8 never expires, works for every
 * app in the team, and needs no annual renewal ritual on a machine that is supposed to run
 * unattended. The cost is that the key file IS the credential — it can push to every app you
 * own, so it belongs outside the repo with the permissions to match.
 *
 * All four empty is the normal state for someone who has not built the app, and
 * APNS_ENABLED then reads false and nothing changes about how notifications work.
 */
export const APNS_KEY_PATH = env.APNS_KEY_PATH ?? "";
export const APNS_KEY_ID = env.APNS_KEY_ID ?? "";
export const APNS_TEAM_ID = env.APNS_TEAM_ID ?? "";
export const APNS_BUNDLE_ID = env.APNS_BUNDLE_ID ?? "";
export const APNS_ENABLED = !!(APNS_KEY_PATH && APNS_KEY_ID && APNS_TEAM_ID && APNS_BUNDLE_ID);

/**
 * Which APNs host a newly-registered device is assumed to be on, when the phone itself
 * does not say.
 *
 * This is the detail that wastes an afternoon if you get it wrong, because the failure is
 * silent on the phone and only visible in the server log. A device token is only valid
 * against the environment that issued it, and the environment is decided by the
 * *provisioning profile the app was signed with* — not by Debug vs. Release. An app you
 * installed from Xcode is development-signed, so its token is a SANDBOX token, even in a
 * Release build. The same source installed through TestFlight is production.
 *
 * Since this app is installed from Xcode, sandbox is the right default. But the default is
 * only a starting guess: `sendToDevice` flips a device's stored environment and retries once
 * when APNs answers BadDeviceToken, so a wrong guess costs one round-trip once per device
 * and then corrects itself permanently. See src/push/apns.ts.
 */
export const APNS_ENV: "production" | "sandbox" =
  env.APNS_ENV === "production" ? "production" : "sandbox";

// The base URL YOUR PHONE uses to reach the dashboard — a Tailscale name or LAN IP,
// e.g. "http://mini.tail1234.ts.net:8787". Required for Approve/Reject action buttons;
// without it, pushes still arrive, just without buttons. Never point this at a
// port-forwarded public address (SPEC §3).
export const DASHBOARD_PUBLIC_URL = (env.DASHBOARD_PUBLIC_URL ?? "").replace(/\/$/, "");

// Automatic push triggers. Scheduled-success is OFF by default on purpose: a watcher
// that fires every few minutes should be silent unless something changed, and a brief
// that DOES want to reach you can just call the `notify` tool itself.
export const NOTIFY_ON_CONFIRMATION = (env.NOTIFY_ON_CONFIRMATION ?? "true") !== "false";
export const NOTIFY_ON_FAILURE = (env.NOTIFY_ON_FAILURE ?? "true") !== "false";
export const NOTIFY_ON_SCHEDULE = (env.NOTIFY_ON_SCHEDULE ?? "false") === "true";
// The outbox (docs/archive/PLAN-outbox.md) always RECORDS every notification. With this off, the default,
// it only records what it would have done (quiet hours, repeats, the daily cap) and delivers
// everything as before. Turn it on after a week of `npm run digest` shows the numbers are right.
// The outgoing-text check (src/outgoing.ts) always RECORDS a card number, Social Security number
// or secret in text a tool is about to send out, on the audit row. With this off, the default, it
// only records. Card numbers are matched by the Luhn check, which one number in ten passes by
// chance, so turn it on after a fortnight of `npm run outgoing` shows what the false positives are.
export const OUTGOING_ENFORCE = (env.OUTGOING_ENFORCE ?? "false") === "true";
export const OUTBOX_ENFORCE = (env.OUTBOX_ENFORCE ?? "false") === "true";

/**
 * The confirmation watchdog — the clock on the approval queue.
 *
 * A queued action is the one thing that genuinely stops work while you are away, and until
 * this existed the queue had no timer on it at all: the row carried a `ts` nobody read, the
 * push went out once at queue time, and a 3am job's question could sit unanswered forever
 * while the only nudge was a `console.log` on the next heartbeat. That is the wrong failure
 * mode for a system whose premise is that it works unattended — "silently stopped" and
 * "nothing to do" look identical from the outside.
 *
 * Three rungs, climbed in order, each counted from when the question was QUEUED (not from
 * the previous rung — one clock is easier to reason about than three):
 *
 *   REMIND    a second push, same priority as the first. You were probably asleep.
 *   ESCALATE  priority 5, which breaks through Do Not Disturb. Reserved for one rung so
 *             it still means something when it fires.
 *   EXPIRE    the question is closed, state `expired`, and the action never runs.
 *
 * Expiry is the rung that needed the most thought, because "wait forever" is the safer
 * default for a *security* gate and the wrong default for a *question*. `approveConfirmation`
 * already re-checks the allowlist at approval time, so a stale row cannot escape policy —
 * but policy answers "may this happen", not "is this still the thing you read". Approving
 * "send the draft about tomorrow's meeting" nine days later passes every gate in the system
 * and is still wrong. So the default window is 72h: long enough to cover a weekend away,
 * short enough that nothing executes against a world that has moved on.
 *
 * Expiring is not the same as rejecting. A rejection is a decision and teaches a preference
 * memory (see confirmations.ts); an expiry is the absence of one and teaches nothing, which
 * is why it writes no memory and does not count toward the silent-rejection tally.
 *
 * 0 disables any rung independently. CONFIRM_EXPIRE_AFTER_MIN=0 restores the old
 * wait-forever behaviour while keeping the reminders.
 */
export const CONFIRM_REMIND_AFTER_MIN = Number(env.CONFIRM_REMIND_AFTER_MIN ?? "180");
export const CONFIRM_ESCALATE_AFTER_MIN = Number(env.CONFIRM_ESCALATE_AFTER_MIN ?? "720");
export const CONFIRM_EXPIRE_AFTER_MIN = Number(env.CONFIRM_EXPIRE_AFTER_MIN ?? String(72 * 60));
/** How often the dashboard sweeps the queue. Not a knob worth exposing — see server.ts. */
export const CONFIRM_SWEEP_MS = 5 * 60_000;

/**
 * Record how long every model call took, and how many tokens it moved.
 *
 * **On by default, which is the whole point.** The first time a performance question was
 * asked here it could not be answered at all: `saveTrace` stamps a run's whole trace with
 * one timestamp at save time, and `actions.ts` marks the moment a tool *finished*, so
 * neither could separate model time from tool time or attribute it to a step. The only
 * remaining option was a synthetic benchmark against a warm server, which measures the
 * hardware rather than the workload. Instrumentation nobody remembered to switch on would
 * have left the next question in the same position, so this defaults to on and the cost is
 * kept small enough that it never needs to be weighed: one INSERT per completion, into a
 * table aged on the existing audit window.
 *
 * It records duration and token counts, never prompts or replies — the trace already holds
 * the content, under its own retention, and a second copy with a different lifetime is how
 * a conversation you deleted survives somewhere you forgot to look.
 */
export const LLM_TIMING = (env.LLM_TIMING ?? "true") !== "false";

/**
 * Cloud token caps (Nod N3, docs/PLAN-open-work.md section 4). Tokens, not dollars: a price
 * lives on someone else's page and changes, while a token count is measured on every call.
 * Counted from `llm_calls`, enforced in the router before a `deep`-tier call, local calls
 * never count. 0 or unset means unlimited, like the tool budgets. The raw strings are kept so
 * `src/cloud-cap.ts` can refuse a typo ("1M", "-5") at boot instead of reading it as unlimited.
 */
export const CLOUD_TOKENS_RAW = {
  day: env.CLOUD_TOKENS_PER_DAY,
  month: env.CLOUD_TOKENS_PER_MONTH,
  run: env.CLOUD_TOKENS_PER_RUN,
} as const;

// --- Meetings (live transcription) ---
/**
 * Two Whisper models, two jobs, because one model cannot do both well.
 *
 * The LIVE model runs every few seconds while the meeting is happening. Nothing downstream
 * depends on it — it exists so you can see that the thing is working. Measured on an M3
 * Pro: base.en transcribes a 5-second chunk in 0.35s, large-v3-turbo takes 1.72s for the
 * same audio. Whisper always processes a 30-second window internally, so a short chunk
 * costs nearly what a long one does; that 1.72s is a floor, not something a smaller chunk
 * size buys back.
 *
 * The FINAL model runs once, on the whole meeting, after it ends. This is the transcript
 * that gets stored, searched, and extracted from, so it is worth 11x-realtime rather than
 * 85x. A 27-minute meeting took 2m28s with large-v3-turbo.
 */
export const WHISPER_BIN = env.WHISPER_BIN ?? "whisper-cli";
export const WHISPER_MODEL_DIR = env.WHISPER_MODEL_DIR ?? path.join(os.homedir(), ".whisper-models");
/** Cheap and rough. Drives the on-screen transcript only. */
export const WHISPER_LIVE_MODEL = env.WHISPER_LIVE_MODEL ?? "ggml-base.en.bin";
/** Slow and good. Produces the transcript everything else is built on. */
export const WHISPER_FINAL_MODEL = env.WHISPER_FINAL_MODEL ?? "ggml-large-v3-turbo.bin";
/**
 * Seconds of audio per live chunk. Below ~4s the 30-second-window floor dominates and you
 * pay nearly a full transcription per chunk for a fraction of the words; above ~8s the
 * transcript visibly lags the room.
 */
export const MEETING_CHUNK_SECONDS = Number(env.MEETING_CHUNK_SECONDS ?? "5");
/**
 * Speaker detection (diarization) on the final transcript. Runs services/diarize/diarize.py
 * in its own venv (sherpa-onnx, CPU, no accounts); see services/diarize/README.md. When it is
 * unavailable the transcript is still split into sentences, just without speaker labels.
 */
export const DIARIZE_ENABLED = (env.DIARIZE_ENABLED ?? "true") !== "false";
export const DIARIZE_PYTHON = env.DIARIZE_PYTHON ?? path.join(import.meta.dirname, "..", "services", "diarize", ".venv", "bin", "python");
export const DIARIZE_SCRIPT = env.DIARIZE_SCRIPT ?? path.join(import.meta.dirname, "..", "services", "diarize", "diarize.py");
export const DIARIZE_MODEL_DIR = env.DIARIZE_MODEL_DIR ?? path.join(os.homedir(), ".diarize-models");
/**
 * Keep each meeting's audio for this many hours after it ends, so the final pass and speaker
 * detection can be re-run with different settings. 0 (the default) keeps nothing: audio lives
 * in memory and is gone when the final pass finishes. Turning this on means a recording of
 * other people's voices sits on this disk for that long — a deliberate choice, so it is off.
 */
export const MEETING_KEEP_AUDIO_HOURS = Number(env.MEETING_KEEP_AUDIO_HOURS ?? "0");
/** Where kept audio goes: owner-only, outside the repo, never synced by git. */
export const MEETING_AUDIO_DIR = env.MEETING_AUDIO_DIR ?? path.join(os.homedir(), ".agentspine", "meeting-audio");
/**
 * Voiceprints (docs/PLAN-open-work.md section 20): keep one voice vector per detected speaker, learn a person's voice
 * when you name a speaker, and suggest that name for the matching speaker in later meetings. A voice vector is
 * biometric data about your colleagues, so this is off until set to exactly "true", and it only ever suggests: the
 * name is applied when you confirm it.
 */
export const VOICEPRINTS_ENABLED = (env.VOICEPRINTS_ENABLED ?? "false") === "true";
/**
 * Cosine similarity a speaker must reach against a known voice to be suggested. A guess: TitaNet-small verification
 * on clean audio separates people around 0.5 to 0.7, and a room mic picking up a laptop speaker is not clean audio.
 * Set it from `npm run voiceprints:eval` on your own named meetings.
 */
export const VOICEPRINT_MIN_SIMILARITY = Number(env.VOICEPRINT_MIN_SIMILARITY ?? "0.6");
/** The best voice must beat the second best by this much, so two similar voices yield no suggestion, not a coin toss. */
export const VOICEPRINT_MIN_MARGIN = Number(env.VOICEPRINT_MIN_MARGIN ?? "0.05");
/** Known number of speakers, or 0 to detect. Pinning it is the most reliable accuracy lever. */
export const DIARIZE_SPEAKERS = Number(env.DIARIZE_SPEAKERS ?? "0");
/** The most speakers ever reported when detecting; a 43-speaker "meeting" is over-splitting, not a crowd. */
export const DIARIZE_MAX_SPEAKERS = Number(env.DIARIZE_MAX_SPEAKERS ?? "8");
/**
 * Hard ceiling on a single meeting, in minutes. Audio is held in memory (16kHz mono is
 * ~1.9 MB/minute), so this is also the memory ceiling: 4 hours is ~460 MB. The real reason
 * it exists is a capture that was never stopped — a forgotten recording is both a privacy
 * problem and an unbounded allocation.
 */
export const MEETING_MAX_MINUTES = Number(env.MEETING_MAX_MINUTES ?? "180");
/**
 * Words a transcript must reach before the final pass bothers running. Below this the
 * meeting was almost certainly a mis-start, and re-transcribing silence at 11x realtime is
 * a waste of two minutes.
 */
export const MEETING_MIN_WORDS = Number(env.MEETING_MIN_WORDS ?? "50");
/**
 * Names Whisper reliably mishears, as `wrong=right` pairs, applied to the final transcript.
 *
 * This exists because feeding Whisper a glossary does NOT reliably fix them. Measured on a
 * real recording: a glossary prompt fixed "chat GPT" to "ChatGPT" but left "Claude"
 * transcribed as "PLOD" in both passes. A prompt biases; it does not correct. Substitution
 * is the only thing that actually works on a name the model simply did not hear.
 *
 *   MEETING_CORRECTIONS="PLOD=Claude,Vardant=Guardant,by trading=by training"
 */
export const MEETING_CORRECTIONS = (env.MEETING_CORRECTIONS ?? "")
  .split(",")
  .map((pair) => pair.split("="))
  .filter((parts): parts is [string, string] => parts.length === 2 && parts[0].trim().length > 0)
  .map(([wrong, right]) => [wrong.trim(), right.trim()] as const);

// --- Meeting extraction (what the transcript is turned into) ---
/**
 * Whether a finished transcript is automatically extracted from. Off means transcripts are
 * still captured, stored and indexed — only the summary/decisions/work-item pass is skipped.
 */
export const MEETING_EXTRACT_ENABLED = (env.MEETING_EXTRACT_ENABLED ?? "true") !== "false";
/**
 * Point extraction at a different local server than the standard tier.
 *
 * This knob exists so extraction can be tried on a different model without moving
 * `LOCAL_MODEL` out from under the agent loop. It was added when the standard tier was
 * `Qwen3-Coder-30B-A3B` — a *coder* fine-tune being asked to do conversation analysis, the
 * wrong tool at identical cost. The standard tier is now `Qwen3.6-35B-A3B`, a general
 * model, so the original reason for a second port is gone; the knob stays for the next
 * comparison.
 *
 * Local URLs only. Extraction is pinned to local by `sensitivity: "private"` regardless of
 * what is set here — see the standing constraint in SPEC §15.
 */
export const MEETING_EXTRACT_BASE_URL = env.MEETING_EXTRACT_BASE_URL ?? "";
export const MEETING_EXTRACT_MODEL = env.MEETING_EXTRACT_MODEL ?? LOCAL_MODEL;
/**
 * Words of transcript per extraction call.
 *
 * A 45-minute meeting is ~9,000 tokens and fits in one call; a three-hour one does not, and
 * a transcript that silently overruns the context window loses its *end* — the part with the
 * decisions in it. So long transcripts are windowed and the results merged. 3,500 words is
 * ~4,700 tokens, which leaves room for the instructions and a long JSON reply.
 */
export const MEETING_EXTRACT_WINDOW_WORDS = Number(env.MEETING_EXTRACT_WINDOW_WORDS ?? "3500");
/**
 * Ceiling on candidate work items put through the strict second pass.
 *
 * The second pass costs ~2.3s each, and a model that has decided everything is a task can
 * propose dozens. This bounds a bad extraction to about a minute rather than letting it run
 * as long as it likes; hitting the cap is recorded in the extraction's note.
 */
export const MEETING_EXTRACT_MAX_ITEMS = Number(env.MEETING_EXTRACT_MAX_ITEMS ?? "40");

// Which speaker in a meeting is YOU, for the questions-you-were-asked study pass
// (src/study/meeting-questions.ts). Matched case-insensitively against the names you give
// speakers on the meeting page. "me" always counts, so naming yourself "me" is enough; add your
// own name here if that's what you label yourself with.
export const MEETING_SELF_NAMES = ["me", ...(env.MEETING_SELF_NAMES ?? "").split(",")]
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

// --- Live context cards (the meeting sidecar) ---
/**
 * Whether a live meeting gets context cards. Retrieval only — this lane never generates.
 * Measured: ~63ms to embed the rolling window plus ~101ms to score 50,000 chunks, so it
 * costs nothing worth measuring. Generation is 35 tok/s and belongs on a hotkey, not a timer.
 */
export const MEETING_CARDS_ENABLED = (env.MEETING_CARDS_ENABLED ?? "true") !== "false";
/**
 * Seconds of transcript used as the query.
 *
 * Cards answer "what is being discussed *now*". Querying with the whole meeting would drag
 * every card toward whatever dominated the opening minutes and would get less responsive as
 * the meeting ran on, which is backwards for a live panel.
 */
export const MEETING_CARDS_WINDOW_SECONDS = Number(env.MEETING_CARDS_WINDOW_SECONDS ?? "60");
/**
 * Seconds between refreshes. Not per segment: at a 5-second chunk size that would re-rank
 * twelve times a minute to replace cards nobody had finished reading. This is the rate the
 * panel *changes* at, and a slower one is easier to read, not merely cheaper.
 */
export const MEETING_CARDS_INTERVAL_SECONDS = Number(env.MEETING_CARDS_INTERVAL_SECONDS ?? "15");
/** Hits per card. Three fits beside a transcript without becoming a second thing to read. */
export const MEETING_CARDS_K = Number(env.MEETING_CARDS_K ?? "3");
/**
 * Cosine similarity a hit must reach to be shown at all.
 *
 * A ranking always returns something — the top three chunks of an unrelated corpus are still
 * the top three. Showing the least-irrelevant thing in the project is worse than showing an
 * empty card: it costs a glance to dismiss and it costs trust every time it happens.
 *
 * Measured against a real 15-chunk meeting corpus with `nomic-embed-text`, which runs high:
 *
 *   | query                          | top score |
 *   |--------------------------------|-----------|
 *   | groceries / weather / football | 0.41-0.45 |
 *   | generic "refactor that module" | 0.55      |
 *   | genuinely on-topic             | 0.60-0.74 |
 *
 * Hence 0.58 — clear of the off-topic ceiling and of generic chatter, below every real hit.
 * **This number belongs to the embedding model**, not to the idea; a different one has a
 * different floor and needs re-measuring, which is why it is a knob and not a constant.
 */
export const MEETING_CARDS_MIN_SCORE = Number(env.MEETING_CARDS_MIN_SCORE ?? "0.58");
/**
 * How close to the best hit a card must be, as a fraction of it.
 *
 * The absolute floor above cannot do this job alone. Within a single-domain corpus every
 * chunk scores high against an on-topic query — measured, a passage about screenshots scored
 * 0.618 against a question about traceability, purely for being in the same talk. The top hit
 * was 0.708, so a relative gap separates them where a fixed threshold cannot.
 *
 * 1.0 would show only the single best hit; 0 disables the gap and leaves the absolute floor.
 */
export const MEETING_CARDS_RELATIVE = Number(env.MEETING_CARDS_RELATIVE ?? "0.9");

// --- Dictation (voice into the chat composer) ---
/** Whether the composer offers voice input at all. */
export const DICTATION_ENABLED = (env.DICTATION_ENABLED ?? "true") !== "false";
/**
 * The Whisper model dictation uses — the accurate one, not the fast one.
 *
 * Meetings run `base.en` live because a rough transcript that keeps up beats a good one that
 * lags. Dictation inverts every term of that trade: the utterance is seconds long, nothing is
 * waiting on it, and the result becomes an instruction to an agent that can call tools. At
 * 11x realtime a fifteen-second sentence costs about 1.4s, which is a cheap price for not
 * sending a misheard command.
 */
export const DICTATION_MODEL = env.DICTATION_MODEL ?? WHISPER_FINAL_MODEL;
/**
 * Ceiling on one dictation, in seconds. Bounds the ffmpeg decode of an uploaded blob and
 * releases the server microphone if a push-to-talk never gets its release — a closed tab
 * should not hold the device open.
 */
export const DICTATION_MAX_SECONDS = Number(env.DICTATION_MAX_SECONDS ?? "120");
/**
 * Initial prompt for the decoder, and it is not optional in practice.
 *
 * Measured on a 14-second clip: `large-v3-turbo` with no prompt returns
 * "great um i by profession and choice uh i'm a tester i worked in the industry for i don't
 * know how many long how many years" — lowercase, unpunctuated, disfluencies intact. The same
 * audio with this prompt returns "Great. I, by profession and choice, am a tester. I worked in
 * the industry for, I don't know how many years". Whisper conditions its *formatting* on the
 * preceding context, and a short clip starting mid-sentence has none — which is every
 * dictation, since a dictation is by definition short.
 *
 * Note this is the opposite lesson from MEETING_CORRECTIONS, where a prompt was found *not*
 * to fix misheard names. A prompt biases style reliably and vocabulary poorly; the two knobs
 * exist because those are different problems.
 */
export const DICTATION_PROMPT =
  env.DICTATION_PROMPT ??
  "The following is a clearly punctuated transcript, with correct capitalisation and full stops.";

/**
 * How long a client-sourced meeting may go without a chunk before it ends itself. A client that
 * vanishes (laptop lid shut, VPN gone) would otherwise hold the one recording slot until someone
 * noticed. Ending runs the normal final pass on what arrived. Ten minutes rides out a long
 * Tailscale outage; a client offline longer can send its buffered audio to /api/meetings/import.
 */
export const MEETING_REMOTE_IDLE_SECONDS = Number(env.MEETING_REMOTE_IDLE_SECONDS ?? "600");

/**
 * Hard cap on an uploaded recording, in bytes. Opus at the browser's default runs about
 * 12 kB/s, so 16 MB is far more audio than DICTATION_MAX_SECONDS will decode — this is here
 * to stop a request body growing without limit, not to be reached in normal use.
 */
export const DICTATION_MAX_BYTES = Number(env.DICTATION_MAX_BYTES ?? String(16 * 1024 * 1024));
// The largest recording POST /api/meetings/import accepts. Voice Memos' default AAC is about
// 0.5 MB a minute, so 400 MB covers a long day; a lossless recording runs out sooner.
export const MEETING_IMPORT_MAX_BYTES = Number(env.MEETING_IMPORT_MAX_BYTES ?? String(400 * 1024 * 1024));

// --- Voice (hands-free: wake word in, spoken reply out) ---
/**
 * The speech endpoint: an OpenAI-shaped `POST /v1/audio/speech` in front of the local Kokoro
 * service (services/tts/). Same idea as IMAGE_URL — a tier is an endpoint, so the client side
 * is one fetch rather than a new transport. Empty = replies are never spoken, and the voice
 * controls report why instead of appearing to work.
 */
export const TTS_BASE_URL = env.TTS_URL ?? "";
/** Kokoro voice id. `af_heart` is the service's own default; this only overrides it. */
export const TTS_VOICE = env.TTS_VOICE ?? "af_heart";
/** Speaking rate, 1 = the voice's natural pace. Bounded in the service as well. */
export const TTS_SPEED = Number(env.TTS_SPEED ?? "1");
/**
 * Most characters of one reply that are read aloud. Cut at a sentence boundary, and the full
 * text is on screen regardless. A long answer read out in full is a minute of monologue with
 * no way to skim it, which is the opposite of why anyone talks to an assistant.
 */
export const VOICE_MAX_CHARS = Number(env.VOICE_MAX_CHARS ?? "900");
/**
 * Defaults for the two knobs the Settings page lets you change per browser. The browser's own
 * saved choice wins; these are what a fresh browser starts from.
 *
 * The wake word is matched on *Whisper's transcript*, not on audio, which is what makes it
 * configurable to any word with no training. The cost is that Whisper has to spell it the way
 * you configured it, so `VOICE_WAKE_ALIASES` lists the spellings it actually produces — a
 * name like Gianna comes back as "Jaina", "Jayana" or "Jana", almost never as "Gianna". Words
 * that merely *sound* like it are also accepted unless "sounds alike" is switched off in
 * Settings; see `soundKey` in src/senses/speech.ts for what that does and costs.
 */
export const VOICE_WAKE_WORD = env.VOICE_WAKE_WORD ?? "Gianna";
export const VOICE_WAKE_ALIASES = (env.VOICE_WAKE_ALIASES ?? "Jaina,Jana,Giana")
  .split(",")
  .map((a) => a.trim())
  .filter(Boolean);
/**
 * Also accept words that SOUND like the wake word (the default). Measured over five synthetic
 * voices: spelling plus aliases caught 12 of 15 wakes, sounds-alike caught 15 of 15 — at the
 * price of near-homophones ("Jane", "Gina" for "Gianna") waking it too. See `soundKey`.
 */
export const VOICE_WAKE_SOUNDS = (env.VOICE_WAKE_SOUNDS ?? "true") !== "false";
/**
 * Seconds a conversation stays open with nobody speaking before it drops back to waiting for
 * the wake word. The clock starts when the assistant finishes talking, not when you sent your
 * message, so a slow answer never eats your turn.
 */
export const VOICE_TIMEOUT_SECONDS = Number(env.VOICE_TIMEOUT_SECONDS ?? "20");
/**
 * The Whisper model that listens for the wake word. The fast one, on purpose: it runs on every
 * stretch of speech the room produces while the assistant is idle, and `base.en` costs ~0.35s
 * where the accurate model costs ~1.7s. The accurate model (DICTATION_MODEL) only ever hears
 * what is actually being said *to* the assistant.
 */
export const VOICE_WAKE_MODEL = env.VOICE_WAKE_MODEL ?? WHISPER_LIVE_MODEL;

// --- The coaching hotkey ---
/**
 * Whether the hotkey can ask the local model for notes on what was just said.
 *
 * ~5 seconds end to end, so this is a deliberate keypress and never a timer. Off means the
 * sidecar is retrieval-only, which is the whole of Phase 3 and still useful on its own.
 */
export const MEETING_COACH_ENABLED = (env.MEETING_COACH_ENABLED ?? "true") !== "false";
/**
 * Seconds of transcript treated as "what was just asked" — both the question put to the model
 * and the query used to retrieve context for it. Shorter than the sidecar's own window,
 * because this one has to pinpoint a question rather than characterise a topic.
 */
export const MEETING_COACH_WINDOW_SECONDS = Number(env.MEETING_COACH_WINDOW_SECONDS ?? "45");
/**
 * Cap on the transcript carried in the prompt's stable prefix, in Whisper segments. At the
 * usual ~8 words a segment, 600 is roughly an hour of speech.
 */
export const MEETING_COACH_MAX_SEGMENTS = Number(env.MEETING_COACH_MAX_SEGMENTS ?? "600");
/**
 * Granularity of the trim, in segments.
 *
 * The cap has to be enforced *in jumps*. A sliding window would move the first byte of the
 * prompt every few seconds and destroy the KV-cache reuse the whole coaching path is built on
 * — 1.1s becomes ~26s on a 45-minute meeting. Trimming a block at a time means one expensive
 * re-prefill per block instead of one per keypress. Larger is cheaper and wastes more context.
 */
export const MEETING_COACH_BLOCK = Number(env.MEETING_COACH_BLOCK ?? "100");

/**
 * The whisper: a line the meeting sidecar offers without being asked (PLAN-open-work section 18).
 *
 * `off` does nothing. `log` is Watch: lines are written to the meeting's record and shown only afterwards, each to
 * be marked useful or not. `on` shows them live, and only once enough of them have been recorded
 * (`MEETING_WHISPER_LIVE_*` below). Off by default like every proactive feature here, and this is the ceiling the
 * dial in `src/modes.ts` works under.
 *
 * Every number below is a guess. Meeting work items were mostly false positives when they were first counted
 * (SPEC §15), and nothing says an unasked-for line from the same model will do better, which is why Watch exists.
 */
export const MEETING_WHISPER_MODE: "log" | "off" | "on" =
  env.MEETING_WHISPER_MODE === "log" || env.MEETING_WHISPER_MODE === "on" ? env.MEETING_WHISPER_MODE : "off";
/** How often the conversation is looked at. One embedding of the last minute each time (~22 ms, SPEC §15). */
export const MEETING_WHISPER_INTERVAL_SECONDS = Number(env.MEETING_WHISPER_INTERVAL_SECONDS ?? "60");
/**
 * A past meeting or document has to score this to be offered as a connection. Well above the cards' 0.58: a card
 * is a thing you may glance at, a line claims the two are related.
 */
export const MEETING_WHISPER_MIN_SCORE = Number(env.MEETING_WHISPER_MIN_SCORE ?? "0.68");
/** The least time between two lines, and the most lines in one meeting. One at a time, and rarely. */
export const MEETING_WHISPER_GAP_SECONDS = Number(env.MEETING_WHISPER_GAP_SECONDS ?? "240");
export const MEETING_WHISPER_MAX = Number(env.MEETING_WHISPER_MAX ?? "6");
/** "Circling": the last minute still reads like every minute of this many, at this cosine, with nothing decided. */
export const MEETING_WHISPER_CIRCLING_MINUTES = Number(env.MEETING_WHISPER_CIRCLING_MINUTES ?? "8");
export const MEETING_WHISPER_CIRCLING_SIMILARITY = Number(env.MEETING_WHISPER_CIRCLING_SIMILARITY ?? "0.7");
/** "Running out": this many minutes before the next thing on the calendar. */
export const MEETING_WHISPER_ENDING_MINUTES = Number(env.MEETING_WHISPER_ENDING_MINUTES ?? "5");
/** Lines go live only after this many meetings and this many lines in Watch, whichever is later (decided 2026-11-29). */
export const MEETING_WHISPER_LIVE_MEETINGS = Number(env.MEETING_WHISPER_LIVE_MEETINGS ?? "10");
export const MEETING_WHISPER_LIVE_LINES = Number(env.MEETING_WHISPER_LIVE_LINES ?? "50");

// --- Ledger retention ---
/**
 * How long the ledger keeps history, in days. 0 on any of these means keep forever.
 *
 * Measured on a real ledger, the split is worth knowing before you tune these: conversation
 * traces are ~61% of the bytes, the audit log ~36%, and the run rows themselves only ~3%.
 * So `RUN_RETENTION_DAYS` is the one that buys you almost no space and costs you the whole
 * Activity history — set it to 0 if you would rather keep the index of what ran forever and
 * only discard the bulky parts.
 */
export const RETENTION_DAYS = Number(env.RETENTION_DAYS ?? "90");
/** Full conversation traces — the biggest share, and the least useful once old. */
export const TRACE_RETENTION_DAYS = Number(env.TRACE_RETENTION_DAYS ?? RETENTION_DAYS);
/** The audit log of broker decisions. */
export const AUDIT_RETENTION_DAYS = Number(env.AUDIT_RETENTION_DAYS ?? RETENTION_DAYS);
/** The run rows themselves — what the Activity list is made of. */
export const RUN_RETENTION_DAYS = Number(env.RUN_RETENTION_DAYS ?? RETENTION_DAYS);
/**
 * Verbatim meeting transcripts. Deliberately SHORTER than everything else and deliberately
 * its own knob: a transcript is the most sensitive thing this system will ever hold, and it
 * is the one kind of record whose value decays fastest once its summary and work items have
 * been extracted. The extracted output is not covered by this — that lives in `chunks` and
 * `memories` and is kept until you delete it. This window governs the raw words only.
 */
export const TRANSCRIPT_RETENTION_DAYS = Number(env.TRANSCRIPT_RETENTION_DAYS ?? "30");
// How long a filed meeting's full transcript stays searchable in its project. 0 (the default) means until the
// meeting is deleted, which is what choosing "keep the full transcript" when filing says; a number of days makes it
// expire with the same prune, even for a meeting that chose to keep it. See docs/PLAN-open-work.md, K7.
export const INDEXED_TRANSCRIPT_RETENTION_DAYS = Number(env.INDEXED_TRANSCRIPT_RETENTION_DAYS ?? "0");
/**
 * Ceiling on how much of an over-long tool result is kept for `read_more` to page through.
 *
 * Not a retention window — a stash row is dropped when its run ends, so this bounds one
 * run, not history. It exists because `read_file` on a 200MB log would otherwise put 200MB
 * into spine.db for a model that is going to read maybe 30,000 characters of it. Past this
 * the tail really is discarded, and `clip` says so in the result rather than offering an
 * offset that would come back empty.
 */
export const STASH_MAX_CHARS = Number(env.STASH_MAX_CHARS ?? "200000");

// --- Paths ---
export const BASE = path.resolve(import.meta.dirname, "..");
// Overridable so a test can point at a scratch file instead of writing rows into the
// ledger you actually use. Unset in normal operation.
export const DB_PATH = env.SPINE_DB_PATH ?? path.join(BASE, "spine.db");
// Overridable so a test can run against a scratch policy instead of the one you actually
// grant capabilities with. Unset in normal operation.
export const POLICY_PATH = env.POLICY_PATH ?? path.join(BASE, "policy.json");
// The trust dials' store (src/modes.ts). Overridable for the same reason as POLICY_PATH.
export const MODES_PATH = env.MODES_PATH ?? path.join(BASE, "modes.json");
export const GOALS_PATH = path.join(BASE, "goals.md");
// The moves you make in a meeting, in your words (section 18, W4). Yours, gitignored, and no tool may write it.
export const MEETING_MOVES_PATH = env.MEETING_MOVES_PATH ?? path.join(BASE, "meeting-moves.md");
export const MEETING_MOVES_EXAMPLE_PATH = path.join(BASE, "meeting-moves.example.md");
export const AGENTS_DIR = env.AGENTS_DIR ?? path.join(BASE, "agents");
export const PROFILE_PATH = env.PROFILE_PATH ?? path.join(BASE, "profile.md");
// Where uploaded images are kept. Files rather than BLOBs: the ledger is pruned on a
// schedule and read by hand with sqlite3, and putting megabytes of photograph in it would
// make both worse. The database holds the metadata and the path; this holds the bytes.
export const ATTACHMENTS_DIR = env.ATTACHMENTS_DIR ?? path.join(BASE, "attachments");
// The Knowledge Inbox (docs/PLAN-open-work.md, K3). Originals are kept here untouched; the database holds
// the metadata and the extracted text is indexed like any other chunk. `INBOX_WATCH_DIR` is a folder (an
// AirDrop target, say) whose new files are taken in; empty means none. OCR needs macOS and a Swift
// toolchain, and `INBOX_OCR=off` turns it off so scans show as "needs OCR" instead.
export const INBOX_DIR = env.INBOX_DIR ?? path.join(BASE, "inbox");
export const INBOX_WATCH_DIR = env.INBOX_WATCH_DIR ?? "";
export const INBOX_MAX_BYTES = Number(env.INBOX_MAX_BYTES ?? String(100 * 1024 * 1024));
export const INBOX_OCR = (env.INBOX_OCR ?? "on").toLowerCase() !== "off";
export const INBOX_OCR_TIMEOUT_MS = Number(env.INBOX_OCR_TIMEOUT_MS ?? "300000");
// Where generate_image writes PNGs, and where src/server.ts serves them from under
// /images/. Deliberately under BASE (the repo root) and NOT PUBLIC_DIR: PUBLIC_DIR is the
// built frontend and is replaced wholesale on every rebuild, which would delete generated
// images. This directory persists across rebuilds, so a URL returned to the transcript
// still resolves after a reload.
export const IMAGES_DIR = path.join(BASE, "images");

/** Re-read the policy from disk every time it is needed, so edits take effect live. */
export const loadPolicy = (): Policy => {
  // policy.json is yours and not committed, so a fresh clone has none until npm run setup.
  if (!fs.existsSync(POLICY_PATH)) throw new Error(`no policy at ${POLICY_PATH}. Run npm run setup to start from policy.example.json.`);
  const raw = fs.readFileSync(POLICY_PATH, "utf8");
  return JSON.parse(raw) as Policy;
};

export const homeDir = os.homedir();

// --- Google (read-only Gmail + Calendar) ---
// Credentials live OUTSIDE the repo. The token is minted read-only; see src/google/*.
export const CONFIG_DIR = env.AGENTSPINE_CONFIG_DIR ?? path.join(homeDir, ".config", "agentspine");
export const GOOGLE_TOKEN_PATH = env.GOOGLE_TOKEN_PATH ?? path.join(CONFIG_DIR, "google-token.json");

// READ-ONLY BY CONSTRUCTION. This token is never widened: everything that reads Google (search, the
// heads-up scanner, calendar lookups) uses it, and it physically cannot change anything.
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
];

// The WRITE token (docs/SPEC.md section 5, decision of 2026-11-21): a second, separate token used only
// by src/google/write.ts, for the inbox cleanup (archive, label, trash, mark spam) and for creating
// bill events. Separate on purpose, so reads keep a token that cannot write, and so the write token
// can be revoked on its own. Gmail has no scope for "archive and label but not send": gmail.modify
// is the narrowest that can change a message, and Google allows it to send too. What stops a send
// is that src/google/write.ts has no send function and nothing else in the repo holds this token.
export const GOOGLE_WRITE_TOKEN_PATH = env.GOOGLE_WRITE_TOKEN_PATH ?? path.join(CONFIG_DIR, "google-write-token.json");
export const GOOGLE_WRITE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.modify",
];

// --- Instagram (docs/INSTAGRAM.md) ---
// The long-lived access token for the one professional account this install may post to. Outside
// the repo and 0600, like the Google tokens, and named by src/instagram/token.ts alone (pinned in
// test/architecture.test.mjs). It never goes in policy.json, the database or a log line.
export const INSTAGRAM_TOKEN_PATH = env.INSTAGRAM_TOKEN_PATH ?? path.join(CONFIG_DIR, "instagram-token.json");
// --- Bluesky and Threads (docs/SOCIAL.md) ---
// Each platform's credentials, outside the repo and 0600, each named by its own token module alone
// (src/bluesky/token.ts, src/threads/token.ts; pinned in test/architecture.test.mjs). The Bluesky file
// holds an app password, never the account password, plus the session it opens; the Threads file a
// long-lived token. Neither goes in policy.json, the database or a log line.
export const BLUESKY_TOKEN_PATH = env.BLUESKY_TOKEN_PATH ?? path.join(CONFIG_DIR, "bluesky-session.json");
export const THREADS_TOKEN_PATH = env.THREADS_TOKEN_PATH ?? path.join(CONFIG_DIR, "threads-token.json");
// The show's site, such as `example.com`: each mention of it (or a subdomain) in a post becomes a link
// tagged `?src=<platform>`, so the site's source tracking can say which platform a listener came from.
// It lives here and not in src/social/rules.ts because it names you (test/personal-tripwire.test.mjs).
// Empty = no show links: the text is posted as written and hashtags still work.
export const SOCIAL_SHOW_HOST = (env.SOCIAL_SHOW_HOST ?? "").trim().toLowerCase();
// The show's name, which starts a poster's alt text when the kit gives none: "<name> poster. <first
// paragraph>". Here and not in src/social/text.ts for the same reason. Empty = "Poster. <first paragraph>".
export const SOCIAL_SHOW_NAME = (env.SOCIAL_SHOW_NAME ?? "").trim();
// Where a picture chosen in the dashboard's post editor is hosted: the key, bucket and public address of one
// object store bucket that holds nothing else. Same handling as the token above, and named by
// src/instagram/media.ts alone. Absent, the editor takes an address and offers no file picker.
export const MEDIA_STORE_PATH = env.MEDIA_STORE_PATH ?? path.join(CONFIG_DIR, "r2-upload.json");

/** Load OAuth client id/secret from env, or from a client_secret_*.json in CONFIG_DIR. */
export const loadGoogleCreds = (): { clientId: string; clientSecret: string } | null => {
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
    return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  try {
    const file =
      env.GOOGLE_CLIENT_FILE ??
      fs
        .readdirSync(CONFIG_DIR)
        .map((f) => path.join(CONFIG_DIR, f))
        .find((f) => /client_secret_.*\.json$/.test(f));
    if (!file || !fs.existsSync(file)) return null;
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    const c = j.installed ?? j.web ?? j;
    if (c.client_id && c.client_secret) return { clientId: c.client_id, clientSecret: c.client_secret };
  } catch {
    /* fall through to null */
  }
  return null;
};

// --- The build loop (docs/archive/PLAN-build-loop.md) ---
// Default wall-clock cap for a declared command. Two minutes covers a type check, a lint and
// most test suites; a `cargo build` from cold or an `xcodebuild` wants its own timeoutMs in
// policy.json rather than a bigger default here, because the cap is also what stops a hung
// build holding the serial run queue.
export const COMMAND_TIMEOUT_MS = Number(env.COMMAND_TIMEOUT_MS ?? "120000");
// The ceiling a per-command timeoutMs is clamped to. A declaration asking for an hour is
// almost always a typo, and the failure it produces — one run occupying the queue until
// someone notices — looks like the whole system having hung.
export const COMMAND_MAX_TIMEOUT_MS = Number(env.COMMAND_MAX_TIMEOUT_MS ?? "1800000");
// Visible characters of command output. Larger than read_file's 8,000 because a build log's
// useful part is spread through it, and the parsers in tools/command-output.ts have already
// put the verdict at the top; the remainder is kept for read_more either way.
export const COMMAND_OUTPUT_CHARS = Number(env.COMMAND_OUTPUT_CHARS ?? "12000");
// Visible characters when the command PASSED. Smaller, because a successful build log is
// mostly noise — hundreds of lines all saying the same thing — and it would otherwise ride
// in the loop's context for every remaining step. Not tiny, though: some commands are run
// FOR their output (a codegen script, a dependency listing), and the point of the cap is to
// stop a clean `npm test` costing 12,000 characters, not to withhold a report. The rest is
// kept behind a read_more ref either way.
export const COMMAND_OUTPUT_PASS_CHARS = Number(env.COMMAND_OUTPUT_PASS_CHARS ?? "2000");

// --- Stall watchdog for unattended runs (PLAN-open-work section 13, H6) ---
// Runs are serialized, so a scheduled run that hangs holds up everything behind it. A run
// nobody is watching is interrupted once it has shown no model or tool activity for this
// long. Idle time, not wall clock: a run that is slow but working is left alone, and time
// spent parked for a chat turn or waiting in the queue is not counted. 600 s is Hermes
// Agent's number, not one measured here. 0 turns the watchdog off.
export const STALL_IDLE_MS = Number(env.STALL_IDLE_MS ?? "600000");
// A model call in flight is judged by its own timeout plus this margin, not by STALL_IDLE_MS:
// LLM_TIMEOUT_MAX_MS is itself 600 s, and a call may not be called stalled before its own
// clock has had the chance to fire.
export const STALL_MODEL_MARGIN_MS = Number(env.STALL_MODEL_MARGIN_MS ?? "30000");
// A tool call in flight is allowed the longest any tool may legitimately take, which is a
// declared command's ceiling (COMMAND_MAX_TIMEOUT_MS), plus a minute.
export const STALL_TOOL_MS = Number(env.STALL_TOOL_MS ?? String(COMMAND_MAX_TIMEOUT_MS + 60_000));
// A stop takes effect between steps, so a tool that never returns never notices one. This
// long after a stalled run was asked to stop, it is closed out as failed and the queue is
// released without it, so one hung tool cannot hold every later job.
export const STALL_GRACE_MS = Number(env.STALL_GRACE_MS ?? "60000");
// How often the watchdog looks. Far finer than the thresholds it enforces.
export const STALL_SWEEP_MS = Number(env.STALL_SWEEP_MS ?? "30000");
