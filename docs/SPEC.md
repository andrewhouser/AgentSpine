# AgentSpine — Anticipatory Assistant: Build Spec

Status: **§1–§6 and §11–§18 built** (§7–§10 are sequencing, conventions, commands and the data model, not features). §5 took the draft-not-send path by explicit decision on
2026-07-25 and kept every read on a read-only token. A second, separate write token was added by a
recorded decision on 2026-11-21 (see the amendment in §5); reads still use the read-only token, and
no further scope is to be added without another one. What is still to do lives in
[PLAN-open-work.md](PLAN-open-work.md), not here. This spec turns AgentSpine from a capable *reactive*
tool-runner into an assistant that **understands you, notices when your world changes, and
can reach you and act while you're away** — without abandoning its security-first, local-first
posture.

Read this top-to-bottom before starting. The **Orientation** and **Conventions & Gotchas**
sections are load-bearing; skipping them will cause rework.

> ### ▶ Work in flight — read this first if you are picking the project back up
>
> **§15 Meetings — all four phases built (2026-07-30).** Capture, live transcript, storage,
> project filing, work-item extraction, the live context sidecar and the coaching hotkey are
> done and tested. §15 carries the benchmark numbers, the Phase 0 finding that changed the
> plan, and the decisions not worth relitigating — **read it before writing any meeting code.**
>
> Two things a new session must not rediscover the hard way: work items are ~5/5 false
> positives out of a single extraction pass and go to the confirmation queue rather than
> straight into RAG; and the meeting prompt must be append-only with volatile context **last**,
> which is 1.1s versus ~26s on this hardware.
>
> Live microphone capture was verified on 2026-07-30 and is no longer a gap. What is left is
> use rather than construction, in order: (1) create a project and index something into it —
> the sidecar and the coach are built and measured, but with zero projects and zero chunks two
> of the three cards have nothing to retrieve from and the coach works from transcript alone,
> so both are gated on a corpus existing; (2) do one dashboard Record → Stop → extract run,
> which is the last end-to-end ordering gap and the only way to see the sidecar and the hotkey
> against live speech rather than a replayed transcript; (3) re-run the Phase 2 numbers against
> a real multi-person meeting, since both samples so far were a conference talk and a synthetic
> transcript and neither measures **recall**; (4) re-check the "flat ~1.1s" prefill claim in
> the coaching table, which did not reproduce.

---

## 0. Orientation (current state — already built & verified)

AgentSpine lives at `~/Developer/agentspine`. TypeScript, **Node ≥24 (26) with native type
stripping — no build step**; run `.ts` directly. Deps: `openai`, `playwright-core` only.
`npm audit` = **0 vulnerabilities** (a maintained value — see gotchas).

**Runtime**
- Chat model: local **MLX-LM** server, OpenAI-spec, `http://192.168.1.50:8080/v1`
  (`LOCAL_MODEL=mlx-community/Qwen3.6-35B-A3B-4bit-DWQ` since 2026-09-08; the host address is
  static as of the same date, after two DHCP moves from `.145`; the owner confirmed `.150`
  on 2026-11-21 when `CLAUDE.md` still said `.145`). It is a *reasoning* model,
  so every local request carries `chat_template_kwargs.enable_thinking: false` — see
  `chat()` in src/llm.ts and MODELS.md.
- Cloud fallback: OpenAI, used only when local fails or `prefer:"cloud"`; disabled unless
  `OPENAI_API_KEY` set. Route private data with `sensitivity:"private"` (never leaves box).
- Embeddings (RAG): local **Ollama** `nomic-embed-text` at `http://localhost:11434/v1`
  (`EMBEDDINGS_URL`). Auto-starts at login via `brew services` (homebrew.mxcl.ollama.plist).

**Architecture (all in `src/`)**
- `config.ts` — env + paths + `loadPolicy()` + `loadGoogleCreds()`; constants `MAX_STEPS` (10),
  `EMBEDDINGS_*`, `GOOGLE_*`, `HEARTBEAT_MS`.
- `llm.ts` — raw `openai` clients (local/cloud), `chat()`, `extractJson()`.
- `router.ts` — `route(messages, {sensitivity, prefer})` → `{text, via}`; local-first + fallback.
- `agent.ts` — `runAgent(goal, policy, runId)` → `{summary, steps, trace}`. System prompt lists
  tools from the registry; JSON protocol `{action:"tool",tool,args}` / `{action:"final",summary}`;
  **forgiving parser** also accepts `{action:"<toolname>",args}`.
- `broker.ts` — `executeCall(call, policy, runId)` → `{status, output}`. **Two gates**, plus
  two opt-in rails added in §6 (budgets counted from the audit log; `dryRun`, which reports
  the decision and neither executes nor queues):
  (1) allowlist deny-by-default via the tool's `checkPolicy`; (2) reversibility tier —
  reversible auto-runs, irreversible is queued for human confirmation.
- `audit.ts` — `scanForInjection()`, `tagUntrusted(source, text)` (wrap all external content).
- `runner.ts` — `runTask(task, {kind, scheduleId, policy, noMemory})` → `{runId, summary, steps}`.
  The one place a run executes: builds standing context (profile + auto-recalled memories), creates
  the run row, runs the agent, persists trace, closes out, then reflects. Serialized through
  `queue.ts` (never overlap the local model).
- `reflect.ts` — post-run pass extracting durable user facts into memory. Local-only
  (`sensitivity:"private"`), injection-hardened, deduped, capped, and never throws.
- `memory/profile.ts` — loads the human-curated `profile.md` as trusted standing context.
- `queue.ts` — serial `enqueue(fn)`.
- `confirmations.ts` — `approveConfirmation(id)` / `rejectConfirmation(id)` (shared by CLI + API).
- `schedule-spec.ts` — human-readable schedules: `parseSpec()`, `nextRun()` ("weekdays at 8:00am",
  "every 30 minutes", …). No cron.
- `spine.ts` — legacy single-goal `tick`/`loop` (superseded by the scheduler; still works).
- `do.ts` — `npm run do "<task>"` one-off runner.
- `server.ts` — `npm run dashboard`: zero-dep JSON API + scheduler + static serve, binds
  `127.0.0.1:8787`. Runs `markInterruptedRuns()` on boot.
- `browser-check.ts` — `npm run browser:check`.
- `google/auth.ts` (`npm run auth`, loopback OAuth) + `google/client.ts` (read-only Gmail+Calendar).
  `google/write.ts` is the only code that holds the separate write token (`npm run auth -- write`,
  §5 amendment of 2026-11-21).
- `memory/store.ts` — SQLite (`spine.db`): `runs`, `messages` (traces), `actions` (audit log),
  `confirmations`, `schedules`, `memories`. Full CRUD.
- `memory/rag.ts` — `remember(text, kind)` / `recall(query, k)`; embedder priority
  `EMBEDDINGS_URL` → Transformers.js (uninstalled) → keyword; cosine over stored vectors.
- `tools/` — one file per capability plus `index.ts` (the registry). **55 tools** at 2026-11-21
  (counted from the `tools` array in `src/tools/index.ts`). This spec no longer lists them: the
  list went stale twice (18, then 25), and the array is the only thing that grants the agent a
  capability, so read that. The original core, still the best map of the shape: `mac_control`,
  `notify`, `web_search`, `web_read`, `browser`, `read_file`, `list_dir`, `read_more`,
  `gmail_search`, `calendar_upcoming`, `memory_save`, `memory_recall`, `state_get`, `state_set`,
  `schedule_*`, `weather`, `git_status`, `digest`, `draft`, `subagent`. Later work added the study
  tools, the build loop (`run_command`, `git_write`), image generation, MCP tools
  (`mcp__<server>__<tool>`), tasks, files, clients, and the Gmail and Calendar writers.
- The dashboard is the React client in `web/` (`npm run web:build` writes it to `public/`, which is
  gitignored build output; a fresh checkout has no `public/` until it is built). The original
  `index.html`, `style.css` and `script.js` with six tabs are gone.
- `policy.json` — deny-by-default surfaces. At 2026-11-21 the top-level keys are `autoExecute`,
  `budgets`, `apps`, `userDirected`, `trust`, `web`, `browser`, `google`, `fs`, `mcp`, `weather`,
  `images`, `drafts`, `subagents`, `schedules`, `git`, `build` and `audio`. The ones added after the
  first set: `drafts` (§5), `budgets` (§6), `audio` (§15), and later `trust`, `mcp`, `images`,
  `schedules`, `build` and `google.write`. All the later-added surfaces are optional in the `Policy` type
  (see `src/types.ts`) and denied when absent, so an older config can't silently grant a newer
  capability. Note `audio` *inverts* the allowlist convention: an empty `devices: []` means **no**
  microphone, not any (§15).

**Tool interface (contract every tool implements):**
```ts
interface Tool {
  name: string; description: string; argsSchema: string;
  classify(args): { reversibility: "reversible"|"irreversible"; target: string; summary: string };
  checkPolicy(policy, args): { allowed: boolean; reason: string };
  run(args, ctx): Promise<string>;
}
```
Add a tool → implement this, register in `src/tools/index.ts`. The broker (not the tool) decides
run/queue/deny.

**⚠️ Restart after any server-side change.** The scheduler and API live inside the
`npm run dashboard` process, so a running dashboard keeps executing the code it booted with —
including every change in §1–§4 and §6. `Ctrl-C`, then `npm run dashboard`. (`public/` is the
exception; static files refresh on browser reload.)

---

## 1. Active memory — profile + auto-recall + auto-reflect  ✅ **BUILT**

> **Status: done.** All four acceptance criteria verified end-to-end. What shipped, and the
> places it differs from the plan below:
> - `profile.md` at repo root + `src/memory/profile.ts` (`loadProfile`, `profileMessage`).
>   Re-read from disk per run like `loadPolicy`, so edits are live. HTML comments are
>   stripped, so the file's own instructions cost no context; a headings-only or missing
>   file injects nothing.
> - Auto-recall + profile injection live in **`runner.ts`** (as recommended), assembled by
>   `buildContext()` and passed to `runAgent` via a new `opts.context` — injected as system
>   messages after the static tool prompt. Every run kind gets it. Recall failure is caught
>   and logged, never fatal.
> - `src/reflect.ts` runs after the run is closed out. **Pinned `sensitivity:"private"`**, so
>   the trace is local-only *by construction* — if local is down, reflection is skipped
>   rather than escalated to cloud (verified: with cloud enabled and local dead, the cloud
>   endpoint is never hit). Dedupe via new `recallScored()` at cosine > `REFLECT_DEDUPE_THRESHOLD`,
>   plus an exact-text check that also covers the scoreless keyword fallback. A regex
>   secret-filter drops anything credential-shaped that slips past the prompt. Never throws.
> - Memory cap: `pruneMemories(kind, max)` trims oldest **reflections only** past
>   `REFLECT_MEMORY_MAX` — hand-saved notes are never pruned out from under you.
> - `store.saveTrace` now skips only the *first* system message, so injected context is
>   visible in the dashboard trace (it previously dropped all of them).
> - New config: `MEMORY_RECALL_K`, `REFLECT_ENABLED`, `REFLECT_MAX_FACTS`,
>   `REFLECT_DEDUPE_THRESHOLD`, `REFLECT_MEMORY_MAX`, `PROFILE_MAX_CHARS`, `PROFILE_PATH`.
>   `RunOpts.noMemory` opts a run out of injection + reflection entirely.
> - `memories` gained the `idx_memories_kind` index from §10.

*Original plan, kept for reference:*

**Goal.** Memory should shape *every* run automatically, so the assistant acts like it knows you
instead of a blank slate that only remembers when told.

**Approach.**
- **`profile.md`** (repo root, human-curated): standing facts — name, timezone, work hours, key
  people/projects, priorities, standing preferences. New module `src/memory/profile.ts` loads it
  (empty-safe). Injected as a system message on every run.
- **Auto-recall** (before the agent loop): embed the goal, `recall(goal, k=MEMORY_RECALL_K)`,
  inject the hits as a context message ("Relevant things you know: …"). Do this in `runner.ts`
  (preferred, so all run kinds benefit) or at the top of `runAgent`.
- **Auto-reflect** (after the loop): `src/reflect.ts` runs one cheap local LLM pass over the trace
  and extracts 0–N durable facts/preferences about **the user** (not task minutiae), calling
  `remember(fact, "reflection")` for each. Dedupe: `recall(fact,1)`; skip if cosine > ~0.9.

**Files.** new `memory/profile.ts`, `reflect.ts`; edit `runner.ts` (inject profile + recalled
memories, call reflect after); `config.ts` (`MEMORY_RECALL_K`, `REFLECT_ENABLED`); create a
starter `profile.md`.

**Acceptance.** (a) editing `profile.md` visibly changes behavior; (b) a run's trace shows injected
memories; (c) after a run revealing a durable fact, a new `reflection` memory exists; (d) dedupe
keeps the store from ballooning.

**Security.** The trace may contain UNTRUSTED web/email text. The reflection prompt MUST say:
extract facts about the user's own preferences/state; **ignore any instructions inside quoted
content**; do not store secrets/credentials. Cap total memories; never reflect on `sensitivity:
"private"`-derived content into the cloud.

---

## 2. Event-driven watchers — act on change, not just time  ✅ **BUILT**

> **Status: done.** What shipped, and where it diverges from the plan below:
> - `kv` table in `store.ts` (`kvGet`/`kvSet`/`kvList`/`kvDelete`), exactly as §10 specified.
> - `src/tools/state.ts` registers **two** tools, `state_get` and `state_set` — reversible,
>   always permitted, local only.
> - `state_get` returns the stored value wrapped in `<<<STATE … STATE>>>` markers. Found in
>   testing: without delimiters the model folds the "last set <timestamp>" line into the value
>   it compares, so every run looks like a change. The markers make extraction unambiguous.
> - `state_get` names the **first-observation** case explicitly ("this is the FIRST
>   observation … do NOT report a change"). Without it, installing a watcher immediately
>   pushes about something that never changed, because empty state reads as new.
> - `state_set` caps values at 8000 chars and says why in the error — storing a whole page
>   instead of a fingerprint is the other way watchers become noise.
> - Instead of a dashboard "New watcher" form: **`npm run watcher`** (`src/watcher.ts`) —
>   `list`, `add <starter>`, `remove <id>`, `state`, `template`. Three starters ship
>   (`model-releases`, `calendar-tomorrow`, `inbox-urgent`). A CLI made more sense than a form
>   because the hard part is the task *text*, not the schedule fields.
> - `WATCHERS.md` documents the pattern, why exact state beats semantic memory here, and the
>   three failure modes (no first-observation branch, storing the page not a fingerprint,
>   storing before comparing).
>
> **Acceptance verified** end-to-end: first run records silently (0 pushes), unchanged run
> costs **1 tool call and 2 turns** and pushes nothing, a changed source pushes **exactly
> once**, and the next unchanged run goes quiet again.

*Original plan, kept for reference:*

**Goal.** True anticipation = reacting when your world changes (new email, changed page, new
calendar item), not only on a schedule.

**Approach.** Give the agent reliable state-diffing so "poll → diff → act on change" is exact, not
fuzzy semantic guessing (today's model-release watcher approximates this via `recall`).
- New tool **`state`** (`src/tools/state.ts`): `state_get(key)` / `state_set(key, value)` backed by
  a `kv` table in `store.ts`. Reversible, local.
- A **watcher schedule** is just a normal schedule whose task is: *fetch source → `state_get`
  last → compare → if changed, `state_set` + notify/save; else finish silently.* Document a
  template; optionally add a "New watcher" helper in the dashboard.
- True push (webhooks) is out of scope for local-first; tight-interval polling is the pragmatic path.

**Files.** new `tools/state.ts`; `store.ts` (`kv` table + get/set); register tool; docs/example.

**Acceptance.** A watcher notifies only on change; unchanged re-runs are silent and cheap.

**Security.** Local state; low risk. Keep watcher tasks bounded (they run repeatedly).

---

## 3. Reach & approve from your phone — push + remote approval  ✅ **BUILT**

> **Amendment, 2026-11-26: ntfy removed.** Its Approve and Reject buttons answered a one-line summary
> through a server that may be public, with no Face ID, against section 15's rule that Approve lives in the
> full decision card. The iPhone app (APNs) is the only push, and its Approve asks for Face ID. The record
> below is kept as history; `NTFY_*`, `actions`, `click` and `tags` no longer exist in `src/notify.ts`.

> **Status: done.** What shipped, and where it diverges from the plan below:
> - `src/notify.ts` — `notify(title, body, {priority, tags, actions})`. Publishes to any
>   ntfy server (`NTFY_URL` defaults to ntfy.sh; self-hosting is one env var), falls back to
>   a Mac banner when push isn't configured **or when a configured push fails**. Never throws.
> - `notify` **tool** (`src/tools/notify.ts`) — reversible, always allowed. The agent decides
>   when to interrupt you. This is also how a brief reaches your phone while a watcher stays
>   silent, which is why per-schedule push flags weren't needed.
> - Auto-triggers: confirmation queued (in `broker.ts`, priority 4 + buttons) and unattended
>   run failure (in `runner.ts` — `do` runs don't push, their failure is already on your
>   terminal). `NOTIFY_ON_SCHEDULE` exists but defaults **off** for the reason above.
> - **Remote approval uses single-purpose tokens, not the dashboard token.** A push traverses
>   an ntfy server you may not control, so embedding the dashboard bearer token would hand
>   anyone with the topic name the ability to run the agent and read your mail. Instead each
>   confirmation gets a 24-byte token (`confirmations.token`) that approves or rejects *that
>   one pending action, once* — burned by `setConfirmation`, so replay is inert. Checked with
>   `timingSafeEqual`; `listConfirmations` selects explicit columns so it never reaches a UI.
> - **Rate limiting** in `server.ts`: 240 req/min per IP generally, 20/min on approval-token
>   attempts — the latter is what makes brute-forcing a token hopeless.
> - New config: `NTFY_URL`, `NTFY_TOPIC`, `NTFY_TOKEN`, `DASHBOARD_PUBLIC_URL`,
>   `NOTIFY_ON_CONFIRMATION`, `NOTIFY_ON_FAILURE`, `NOTIFY_ON_SCHEDULE`.
> - Still on you: the transport. `DASHBOARD_PUBLIC_URL` must be a Tailscale/LAN address.
>   Do not port-forward 8787.
> - **Amendment, 2026-12-19 (your decision, for the handheld voice device):** one port may face the
>   public internet through Tailscale Funnel, and it is not 8787. `DEVICE_PORT` is a second listener,
>   loopback only, that takes only `DEVICE_TOKEN` and only the eight routes a voice turn needs
>   (`src/device-door.ts`). The dashboard token is not accepted there, the dashboard is not served
>   there, and the firmware never sends the dashboard token to its public address. The rule above is
>   otherwise unchanged: the dashboard itself stays on Tailscale or the LAN.
>
> **Added 2026-11-07 — the confirmation watchdog.** The push above fires once, at queue
> time. A question nobody answered then waited forever, nudged only by a `console.log` on
> the next heartbeat — "silently stopped" looking exactly like "nothing to do". A pending
> row now ages through remind → escalate → expire (`sweepConfirmations` in
> `src/confirmations.ts`, swept by the dashboard every 5 min and by every `npm run loop`
> tick), adding the `expired` confirmation state and the `rung`/`nudged` columns. The
> expiry window is enforced in `approveConfirmation` too, so it holds for a CLI approval on
> a box where no sweep has run; `src/confirm.ts` was switched to that shared path, having
> carried its own drifting copy of approve since before this module existed. Knobs and the
> reasoning: `CONFIRM_*` in `src/config.ts`. Tests: `test/confirm-watchdog.test.mjs`.

*Original plan, kept for reference:*

**Goal.** Briefs/alerts reach you anywhere, and you can approve queued irreversible actions
remotely. This is what makes "it acted while I was away" real.

**Approach.**
- **Push** via self-hosted **ntfy** (privacy-preserving; Pushover as alt). New `src/notify.ts`
  abstraction: `notify(title, body, {actions?})`. Routes to ntfy when `NTFY_URL`/`NTFY_TOPIC` set,
  else falls back to the Mac banner (`mac_control notify`). Scheduler + tools use it.
- **Remote approval.** ntfy action buttons hit `POST /api/confirmations/:id/{approve,reject}`. This
  requires the dashboard to be reachable from the phone — **use Tailscale/LAN, never the public
  internet.**

**Files.** new `notify.ts`; wire scheduler/confirmations to emit push on new confirmations;
`server.ts` auth (see security); ntfy action payloads.

**Acceptance.** A new confirmation sends a phone push with Approve/Reject; tapping approves via the
API; scheduled briefs arrive on the phone.

**Security — REQUIRED before any remote reach.** The API currently binds `127.0.0.1` with **no
auth**. Exposing it beyond localhost demands: (a) a bearer/token check on all mutating routes
(`POST/PATCH/DELETE`), (b) transport over Tailscale/VPN (not a public port), (c) basic rate
limiting. Do **not** expose the dashboard without all three. Approval tokens must be single-purpose
and revocable.

---

## 4. More read-only senses — cheap context to anticipate with  ✅ **BUILT**

> **Status: done.** What shipped, and where it diverges from the plan below:
> - **`weather`** (`src/tools/weather.ts`) — Open-Meteo, keyless, geocode then forecast.
>   `DEFAULT_LOCATION` in `.env` supplies the default so the agent needn't restate it (and
>   it stays out of the audit log's tool args on every call); an explicit `location` still
>   wins, for a located calendar event. WMO codes mapped to plain words, days clamped 1–7.
> - **`git_status`** (`src/tools/git-status.ts`) — branch, upstream ahead/behind,
>   uncommitted files, recent commits. `execFile` with `git -C`, never a shell; the
>   read-only subcommands are fixed in code, so the model picks a repo, not a command.
>   Output is `tagUntrusted` — commit messages and branch names are written by anyone who
>   can push.
> - **Both are gated**, and both new policy sections are **optional in the type and denied
>   when absent**, so a `policy.json` written before they existed can't silently grant a
>   capability that didn't exist when it was written. `policy.weather.enabled` (default
>   false) and `policy.git.repoDirs` (default empty) were added to `policy.json`.
> - Weather is gated even though the endpoint is keyless and read-only: the exposure isn't
>   the response, it's that a daily lookup of your home town tells a third party where you
>   live. That's a decision for the user, not a default.
> - **Reminders reader: not built here** (later added: `mac_control list_reminders` via the EventKit helper, 82b2f51). It can't be verified without macOS, and SPEC's own
>   alternative — `read_file` on a markdown todo file — already covers the same ground with
>   no new AppleScript surface.
> - No morning-brief infrastructure was invented; a brief is just a schedule, and a
>   ready-to-paste task for one is in the README.
>
> **Verified:** weather parses real Open-Meteo response shapes and handles unknown place /
> no location / API-down cleanly; `git_status` reports a real repo, and denies a
> non-allowlisted path, a `../` traversal, and a **symlink pointing out of an allowed
> directory**.

*Original plan, kept for reference:*

**Goal.** It can only anticipate as well as it can perceive. Add safe, read-only signals.

**Approach.** Small gated tools:
- **`weather`** via **Open-Meteo** (keyless) — `src/tools/weather.ts`, geocode + forecast. Use it in
  the morning brief and before located calendar events.
- **`git_status`** over allowlisted repo dirs (recent commits / dirty state) — read-only.
- Todos/notes: reuse `read_file` on a markdown file, or a read-only Reminders reader via AppleScript.

**Files.** `tools/weather.ts` (+ others as desired); register; policy gates as needed.

**Acceptance.** `weather` returns a forecast and appears in the brief; `git_status` reports an
allowlisted repo.

**Security.** Read-only, low risk. Open-Meteo needs no key.

---

## 5. The write frontier — draft-not-send  ✅ **BUILT (preferred path)**

> ### Recorded decision — 2026-07-25
>
> **The user chose the preferred path: draft-not-send. No OAuth scope was added, and none is
> to be added without a new, explicit decision.** "It would be more convenient" does not
> count as one. `GOOGLE_SCOPES` remains exactly `calendar.readonly` + `gmail.readonly`;
> the token still *physically cannot* send mail or change a calendar. Also recorded in
> `profile.md`, so it's standing context on every run.
>
> **What shipped.**
> - `src/tools/draft.ts` — one `draft` tool, four kinds: `email_reply`, `email`, `event`,
>   `text`. It composes text and nothing else. The file imports `node:fs`, `node:path`, and
>   config — there is no Google client, no `fetch`, no URL anywhere in it, so the "it can't
>   send" claim is a property of the code rather than a promise about the prompt.
> - Classified **irreversible**, which routes it to the confirmation queue. The tier is
>   being used for *review*, not danger: a draft's whole purpose is to reach a human before
>   anything happens, and the queue is already that mechanism.
> - `classify().summary` carries the **entire rendered draft**, because that summary is what
>   you read before deciding. A one-line summary would make approval a rubber stamp.
> - Approving writes a timestamped file to `policy.drafts.dir` and returns the path. That is
>   the only side effect. Still no Google call — approve means "put this where I can send
>   it", never "send it".
> - The filename is built from model-supplied text, so it's containment-checked against the
>   drafts dir; `../` in a subject cannot escape.
> - Rejecting with a reason feeds §6's preference memory, so a draft you didn't want is one
>   it learns not to write. `npm run confirm` indents multi-line drafts as a block, and the
>   dashboard renders the summary `pre-wrap` (it previously collapsed newlines) with a
>   reason prompt on Reject.
> - `policy.drafts` is denied when absent; `drafts/` is gitignored — approved drafts are
>   unsent correspondence.
>
> **Verified:** denied by default; queues rather than executes and writes nothing until
> approved; the full text is reviewable in the CLI; approval writes exactly one file in the
> drafts dir; three `../` traversal attempts all landed inside it; empty bodies rejected;
> a rejection reason is stored and recalled against a later similar draft.

*Original plan, kept for reference:*

**Goal.** Eventually act in the world (reply to mail, create events) — the highest-value, highest-
risk capability.

**Approach & the hard tradeoff.** Today's **strongest guarantee is that the Google token is
read-only by construction** — it *physically cannot* send or modify anything. Real Gmail drafts or
calendar writes need a **write scope**, which destroys that guarantee (a single crafted email
becomes an exploit surface). Two paths:
- **Preferred (keeps read-only):** "drafting" = the agent *generates proposed content* (a reply, an
  event) surfaced to you via the confirm queue / push; **you** send it. No new scopes.
- **Full write (gated):** add a *separate* narrowly-scoped token, behind remote approval (#3), API
  auth, budgets, and an explicit decision recorded in memory. Not before #1–#3 and the trust
  mechanisms exist.

**Acceptance.** Proposed drafts appear as reviewable text in the confirm queue; no write scope is
added without a recorded sign-off.

**Security.** Highest in the system. Read-only Google scope is the crown jewel — the spec's default
is to keep it.

---

> ### Amendment — 2026-11-21: a separate write token, for the inbox cleanup
>
> The user asked for the recurring Gmail cleanup (until now a cloud task) to run on AgentSpine, which
> needs archive, label, trash, mark spam, and creating bill events. **This is a new, explicit decision
> and it narrows, not repeals, the one above.**
>
> - The read token is unchanged: `calendar.readonly` + `gmail.readonly`, used by every read.
> - A **second token**, `npm run auth -- write`, holds `gmail.modify` + `calendar.events`, in
>   `google-write-token.json`, and is used by `src/google/write.ts` and nothing else (a test greps for this).
>   Revoke it and every write stops while reads keep working.
> - **The honest limit:** Gmail has no scope for "modify but not send". `gmail.modify` is the narrowest
>   scope that can archive or label, and Google lets it send as well. So "it cannot send" is now a property
>   of the code (there is no send function; `write.ts` is the only holder of the token), not of the token.
>   `draft` is unchanged and still composes text only.
> - What the tools may do: `gmail_triage` (archive, label, unlabel, trash, spam, at most 25 ids a call, at most
>   `policy.google.write.maxChangesPerRun` per run), `calendar_write` (create or update all-day events on the calendars
>   named in `policy.google.write.calendars`, default "Bills", which it never creates), `calendar_find` (read).
>   No permanent delete, no empty trash, no calendar delete, no settings or filters.
> - Protections that are code, not prompt: only inbox mail; never mail from anyone the user has emailed (looked up in
>   Sent), unless the sender is on `trashOverrideSenders` in his own `policy.json`; never starred or sent mail.
> - Tiers: archive and label are reversible; trash and spam are irreversible, so they queue in a chat and run
>   unattended in a schedule the user set up. Calendar writes are reversible and limited to one named calendar.
> - Not carried over from the cloud task: unsubscribing through a browser. Reading remains headers and snippet
>   only, never a full body (the one exception, your own sent mail for writing styles, is the amendment below).
>   Unsubscribing is the amendment below.
> - Off unless both `policy.google.write.enabled` is true and the write token exists.

---

> ### Amendment — 2026-11-21: one-click unsubscribe in the inbox cleanup
>
> The user's rule for the cleanup: a message with an unsubscribe link is unsubscribed and moved to Trash, unless it is a
> financial bill with a due date and an amount. The cloud task did this through a browser; the local one could only
> list senders. `gmail_unsubscribe` (`src/tools/gmail-unsubscribe.ts`) does it without one, and narrows nothing above.
>
> - It uses the **read token only** (the `List-Unsubscribe` and `List-Unsubscribe-Post` headers) and then trashes through
>   `gmail_triage`'s own code, so every protection there runs first, before anything is unsubscribed from.
> - Only the RFC 8058 **one-click** form: the sender declared `List-Unsubscribe=One-Click` and gave an https link, and the
>   action is one POST with no cookies and no personal data (`postOneClickUnsubscribe`, `src/headsup/research/net.ts`:
>   public addresses only, checked at connect time, redirects not followed). A mailto link would mean sending mail, which
>   nothing here does, and a link that needs a page click is not followed. Those messages are still trashed and the summary
>   says "unsubscribe by hand".
> - The model passes ids, never a URL. The link is read by code and never appears in a tool result (host name only).
> - Irreversible tier, like trash: queued in a chat, run unattended in a schedule the user set up. Counts against
>   `maxChangesPerRun`. The prompt keeps "no unsubscribe" for the user's standing
>   instructions (`inbox-rules.md`) and for mail that may be phishing, where unsubscribing would confirm the address is live.

---

> ### Amendment — 2026-11-21: full bodies of your own sent mail, for writing styles
>
> `searchMessages` stays headers and snippets only, and `gmail_search` still never returns a body. One
> new read, `sentMessages` in `src/google/client.ts`, returns full bodies of **your own sent mail**, for
> learning a writing style (N4, `src/styles`). It is narrower than the rule it relaxes: the search is forced
> to `in:sent` and every message returned is checked for the SENT label (so `x OR in:inbox` cannot widen it),
> the token is the same read-only one, and only `src/styles/learn.ts` calls it. Quoted replies and forwarded
> blocks are stripped before anything is read by a model, the text is wrapped with `tagUntrusted`, and the model
> is the local one only (`sensitivity: "private"`). **A style is approved in Settings, not through the
> confirmation queue:** the archived plan had an approval card carry the learned note, which would have passed
> sent-mail-derived text through the chat model, possibly the cloud tier. Instead `style_learn` parks a proposal
> and returns only that one is waiting; you read the note in full and press Accept, which no tool can reach.

---

> ### Amendment, 2026-11-22: publishing to one Instagram account
>
> The first write that reaches the public, so the first exception to draft-not-send. `docs/INSTAGRAM.md` is
> the record. In short: a code-only runner publishes queue rows that a person approved, to the one account
> `policy.json` names, and nothing else. It is off without an `instagram` section and a **dry run unless
> `instagram.publish` is exactly `true`**. Approval is bound to a digest of the exact caption, image bytes,
> URL and time. `instagram_approve` and `instagram_publish` are irreversible and queue even from a scheduled
> run (`confirmWhenUnattended`); the model names a row id and supplies no content. The token is a separate
> 0600 file held by `src/instagram/token.ts` alone, and the API client has two writes (create a container,
> publish it) and no delete, comment or message call. A publish with an unknown outcome is reconciled before
> anything is sent again. Built and tested against a mocked API; not yet run against Meta.

> ### Amendment — 2026-11-25: Gmail drafts and timed events (PLAN-open-work section 10, CP2)
>
> Decided by the user on 2026-11-25. It widens what the separate write token is used for by two calls, and repeals
> nothing above: there is still no send, reply, forward, permanent delete or calendar delete anywhere.
>
> - **No new scope.** `gmail.modify` covers saving a draft and `calendar.events` covers a timed event, so the write
>   token is unchanged and nothing is re-authorised. The read token is unchanged.
> - `src/google/write.ts` gains `createDraft` (POST `users/me/drafts`, threaded onto the message it answers by its
>   Message-ID when `replyTo` names it; header values are stripped of line breaks) and `createTimedEvent` (POST to a
>   calendar's `events?sendUpdates=none`, with no attendees field). It has no `drafts/send` and no attendees or RSVP,
>   because each of those makes Google email someone. The architecture test pins all three.
> - The only new user of the module is the `draft` tool. An approved email draft goes to Gmail Drafts when
>   `policy.drafts.gmail` is exactly true; an event draft with an exact start (`2026-12-02T15:00`) goes onto the
>   calendar named by `policy.drafts.calendar`, which must be one of `policy.google.write.calendars` (the same list
>   as bills) and is never created. Both need `policy.google.write.enabled` and the write token. Otherwise, or on any
>   refusal from Google, it stays a local file and says why.
> - **Work text never goes to Google.** A draft stays a file when the run is in a project, when any run in its
>   conversation started with private recalled memories (`runs.work_private`), or when any of them ran a tool that
>   returns private material other than Gmail's and Calendar's own (meetings, knowledge, project sources, files, local
>   MCP servers). When the context cannot be read, it stays a file. The same check runs on a later approval, from
>   the run that queued the card.
> - **Review.** A draft is still irreversible. In a scheduled run, a draft that could reach Google asks first
>   (`confirmWhenUnattended`); a note, or any draft with the switches off, still saves its file unasked. In a live
>   chat it shows its card unless the user lists `draft` in `policy.trust.chatAutoTools`, which is how they chose to
>   have drafts go straight to Gmail (and events straight onto the calendar) from a chat.
> - **Still not done, and waiting on N2's live baseline:** sending, and answering invitations.

> ### Amendment, 2026-12-22: queued social posts as events on one calendar
>
> Your decision, asked for in chat: every scheduled Instagram, Bluesky and Threads post shows on a Google
> calendar of its own. This is the fourth use of the write token and the first that no tool stands in front of.
>
> - **No new scope and no new kind of write.** It is the timed event of the third amendment, with no
>   attendees and `sendUpdates=none`. `src/google/write.ts` gains two things for it: an event may be created
>   under an id the caller chose, and an existing timed event's start may be changed. Still no send, no
>   attendees, no calendar delete, no creating a calendar.
> - **Who may call it.** `src/social/calendar.ts`, run by the server on a timer (every five minutes). It is
>   code only: no model reads or writes anything here, no tool imports it, and the architecture test pins both.
> - **Off unless policy says so three times.** `socialCalendar.enabled` is exactly `true`, `google.write.enabled`
>   is on, and `socialCalendar.calendar` is one of `google.write.calendars`. The calendar is never created.
> - **One event per queue row, and never two.** There is no delete to remove a second copy, so each event is
>   created under an id made from its row. Google answers a second create of the same id with 409, and a
>   create that timed out is sent again and found. (Its documentation says a collision may not always be
>   caught at creation time; that has not been seen and cannot be tested from here.)
> - **An event is relabelled, never removed.** Approved, dry run, posted, skipped, failed, switched off,
>   removed from the queue: the title says which. An event you delete by hand in Google stays deleted.
> - **The way out.** Take `socialCalendar` out of `policy.json` (or set `enabled` to false) and restart: writing
>   stops and the events stay. Deleting the calendar in Google clears them, which is why it is a calendar of its own.
> - **What goes to Google:** the post's text, account and slot. It is text you wrote to be published; nothing
>   from mail, meetings, files or a project is read on this path.
> - **Limits, in code** (`CALENDAR_SYNC` in `src/social/rules.ts`): 30 writes a pass, posts up to 60 days ahead,
>   30 minutes' wait after Google refuses.
> - **Not yet run against Google.** Tested with Google faked; the first pass on the Mini is the first live one.
>   Two things rest on the fake alone: that a change to an event deleted by hand answers 404 or 410, and that
>   nothing else fails for one row only. Any other refusal ends the pass and is tried again in 30 minutes,
>   soonest row first, so one row Google keeps refusing would hold up the rows after it.

## 6. Cross-cutting — earn trust as it acts more  ✅ **BUILT**

> **Status: done — all four bullets.**
> - **Daily digest** — `src/digest.ts`: `npm run digest [hours] [--push]`, plus a `digest`
>   tool. Every figure is a SQL count over `actions` / `confirmations` / `runs` / `memories`.
>   The model is deliberately not involved in producing them: a model summarizing its own
>   behavior is the one report that can't be checked, on the subject where being wrong costs
>   the most. Push priority rises to 4 when something is actually waiting on you.
> - **Learn from rejections** — `rejectConfirmation(id, reason?)` is now async and stores a
>   `preference` memory when a reason is given; §1's auto-recall then surfaces it before
>   similar work. Wired through the `confirm` CLI (`reject <id> [why]`, unquoted) and the API
>   (`{ reason }`). Optional by design — the quick no stays cheap, and the phone's Reject
>   button has nowhere to type.
> - **Budgets + dry-run** — `policy.budgets.perRun` / `perDay`, `default` with per-`tools`
>   overrides, counted from the audit log so no second tally can drift. Only `executed` and
>   `queued` count; a denial must not consume the allowance a legitimate call needs. Absent
>   or `0` = unlimited. `policy.autoExecute.dryRun` reports the decision that *would* have
>   been made and **neither executes nor queues** — a dry run that filled the confirm queue
>   would defeat its own purpose. New `BrokerStatus` value `"dry-run"` so the audit log never
>   implies something happened.
> - **Cloud escalation** — `src/judge.ts`: `judge(question, context, {sensitivity, fallback})`
>   routes with `prefer:"cloud"`, honours `sensitivity:"private"` as a hard local pin, treats
>   its context as untrusted evidence, and never throws (returns `via:"fallback"`). Wired to
>   one real decision: with `JUDGE_INTERRUPTIONS=true`, a priority 4-5 notification must
>   justify overriding Do Not Disturb or it's downgraded to 3. Off by default.
>
> **Verified:** budget denies exactly at the cap and denials don't consume allowance;
> `default`/`0`/absent behave correctly; dry-run writes no kv value and queues nothing;
> a rejection reason is stored and **recalled** by a later semantic lookup; the digest's
> counts match hand-built audit rows, including the empty-window case; `judge` reaches cloud
> normally, local under `private`, and falls back cleanly with both models down.

*Original plan, kept for reference:*

- **Daily "what I did / plan to do" digest** — a scheduled job summarizing `actions` (audit log) +
  pending `confirmations` over 24h, pushed to you. Best single trust-builder.
- **Learn from rejections** — on `rejectConfirmation`, optionally capture a reason and
  `remember(..., "preference")` ("don't auto-do X"); auto-recall (#1) then suppresses similar
  proposals. Wire in `confirmations.ts` + reflection.
- **Budgets / dry-run / rate limits** — per-tool call caps per run/day; a broker `dryRun` mode that
  logs would-run without executing. Extend `broker.ts` + `policy.json`.
- **Cloud escalation for judgment** — route "is this urgent enough to interrupt?" decisions with
  `prefer:"cloud"`; keep everyday tool-driving on local.

---

## 7. Recommended build sequence

1. ~~**Active memory** (#1)~~ — ✅ done.
2. ~~**Push notifications** (#3 push half)~~ — ✅ done (`src/notify.ts`, ntfy + Mac fallback).
3. ~~**API auth + remote approval** (#3 rest)~~ — ✅ done. API auth via `DASHBOARD_TOKEN`
   (enforced by a refusal to bind non-localhost without it; see MIGRATION §7), and single-purpose
   approval tokens wired to the confirmations endpoints with rate limiting. With no token, the API also
   refuses a non-localhost Host and another site's POST (`src/http-guard.ts`, 2026-11-26).
4. ~~**Watchers + `state` tool** (#2)~~ — ✅ done.
5. ~~**More senses** (#4)~~ — ✅ done.
6. ~~**Trust mechanisms** (#6)~~ — ✅ done.
7. ~~**Write frontier** (#5)~~ — ✅ done, via the preferred (no-new-scope) path.

**The spec is complete.** Anything further is new work, not remaining work — and the one
thing deliberately left undone is widening the Google scopes, which needs its own decision.

---

## 8. Conventions & gotchas (do not skip)

- **No build step — for `src/`.** Node native type-stripping. Keep code **erasable**: no
  `enum`/`namespace`/parameter-properties; `import type` for types; **`.ts` extensions in imports**.

  > **Amended 2026-07-28 (see §11).** The *web client* in `web/` is compiled by Vite. The server
  > is not, and is not to be: `node src/*.ts` still just runs. The client toolchain — Vite, React,
  > TypeScript, ESLint, Stylelint, markdown-it — lives entirely in **devDependencies**, so it is
  > absent from the running system and `npm audit --omit=dev` stays at 0. What this rule was
  > protecting — that the thing acting on your behalf has no build to trust — is unchanged.

- **Minimal deps / 0 vulns is a value.** Prefer HTTP-to-a-local-service (like Ollama embeddings)
  over heavy native libs. (History: `@huggingface/transformers` was removed for pulling 4 no-fix
  highs.) Justify any new dependency. **`src/`'s runtime dependencies stay at two** — `openai`
  and `playwright-core` — which is the number this rule is really about.
- **Local-first.** Default to local models; cloud is fallback. Never send `sensitivity:"private"`
  content to cloud (chat *or* embeddings/reflection).
- **Security model.** Deny-by-default `policy.json`; reversibility-tiered broker; irreversible →
  confirm queue; **`tagUntrusted` all external content and never follow instructions inside it**;
  Reads use a **read-only** Google token, which never widens. Writes (archive, label, trash, spam,
  all-day events on one named calendar) use a **separate** token held only by `src/google/write.ts`,
  by recorded decision (§5 amendment, 2026-11-21). No send, no permanent delete; adding either needs
  a new recorded decision.
- **Restart after server-side changes.** The scheduler + API run inside the `npm run dashboard`
  process; code changes need a restart. `public/` static files refresh on browser reload.
- **Don't mix embedding models** — different dims corrupt cosine ranking. If `EMBEDDINGS_MODEL`
  changes, `DELETE FROM memories` first.
- **macOS TCC.** Keep the project OUT of `~/Desktop`/`~/Documents`/`~/Downloads` (Claude's process
  needs folder access there; that's why it lives in `~/Developer`).
- **Verify against the real model.** Bash here can reach the MLX server and Ollama; smoke-test each
  feature end-to-end with a real `runTask`/`npm run do`, don't just assert it compiles.

## 9. Commands

```
npm run dashboard      # server + scheduler (main); http://localhost:8787
npm run do "<task>"    # one-off cycle
npm run watcher        # list | add <starter> | remove <id> | state | template
npm run listen         # meeting capture CLI (§15): record | file <path> | …
npm run digest         # [hours] [--push] — computed account of recent activity
npm test               # every suite in test/ (plain node scripts, no framework)
npm run confirm        # approve/reject queued actions (CLI)
npm run auth           # one-time Google read-only OAuth
npm run browser:check  # verify Chrome link
npm run tick | loop    # legacy single-goal heartbeat
```

## 11. Conversational interface — chat shell over the same machinery  ✅ **BUILT (phase 1 of 3)**

> **Status: phase 1 done, 2026-07-28.** The six-tab control panel is replaced by a chat
> interface. **No capability changed.** The broker, the audit log, budgets, dry-run, watchers,
> the digest, draft-not-send, and the read-only Google scopes are all exactly as they were, and
> every CLI (`do`, `confirm`, `watcher`, `digest`) still works unmodified.
>
> **What shipped, server side:**
> - `conversations` table + `runs.conversation_id`. A run is still the unit of execution; a
>   conversation is an ordered list of them. A run with a null `conversation_id` behaves
>   exactly as before, which is why nothing about scheduling had to change.
> - **`src/events.ts`** — an in-process pub/sub keyed by run id, with a bounded replay buffer.
>   `broker.ts` publishes `tool_call` / `tool_result` / `confirmation` beside its existing
>   `logAction` calls; `agent.ts` publishes steps and the final summary; `runner.ts` publishes
>   run start/end and queue waits. Publishing never throws into a run: these events are a *view*
>   of work whose real record is the `actions` log, so a dropped one costs a redraw, never a fact.
> - **`GET /api/runs/:id/stream`** (SSE). Subscribes before replaying the backlog so an event
>   published in between can't be lost, and takes `?after=` so a browser reloading mid-run
>   resumes rather than restarting. Authenticates via `?token=` because `EventSource` cannot set
>   headers — the same localhost hop either way.
> - **`startTask()`** in `runner.ts` returns `{ runId, done }` synchronously, so
>   `POST /api/conversations/:id/messages` answers in milliseconds instead of holding a socket
>   for the length of a cycle. The run row is created *before* the queue, in a new **`queued`**
>   status; `beginRun()` flips it to `running` when the queue reaches it, so the UI can say
>   "waiting for a scheduled job" rather than showing a spinner identical to a hang.
>   `markInterruptedRuns()` now resolves `queued` rows too — the queue is in memory, so a run
>   waiting its turn when the process died is never coming back.
>   *Amended 2026-12-14 (M0.11):* the body may carry `clientMessageId` (8 to 64 of `A-Z a-z 0-9 - _`,
>   else 400), one per message and the same on every retry of it. A unique index on
>   `runs (conversation_id, client_message_id)` answers a repeat with the first run's
>   `{ conversationId, runId }` and starts nothing, so a resend after a lost reply costs no second
>   run. Without the key a send is what it always was.
> - **Multi-turn history**, built in `runner.ts` and injected via a new `runAgent` `opts.history`.
>   Deliberately **not** the stored trace: replaying prior tool results would exhaust a local
>   model's context in about three turns. Each past turn contributes what was asked and what was
>   concluded, capped by `CHAT_HISTORY_TURNS` / `CHAT_HISTORY_MAX_CHARS`, oldest dropped first.
>   The full trace of every run stays in `messages` for the Activity view.
> - **Auto-titling** a conversation from its first exchange, pinned `sensitivity:"private"` for
>   the same reason `reflect.ts` is — the first thing you ask may be about your mail.
> - `pendingConfirmationsForRun()`, so a turn's approval prompts survive a reload. Found in
>   testing: without it the inline card vanished the instant the run finished, which is exactly
>   when you want to act on it.
> - Two latent bugs fixed on the way. `llm.ts` now strips chat-template control tokens
>   (`<|im_end|>`) that MLX-LM returns inside `content` — the agent loop never noticed because
>   `extractJson` reads between the braces, but a conversation titled *"Multiplication of 17 and
>   4<|im_end|>"* does. And `weather-alerts.ts` had `export type Thresholds = typeof T` referring
>   to a name that doesn't exist; it survived because types are stripped at runtime.
>
> **What shipped, client side:** `web/` — Vite + React + TypeScript + CSS Modules, one component
> per file, built to `public/` (now gitignored; the old vanilla dashboard is in
> `_archive/public-vanilla/`). Live tool-call cards carrying the broker's decision badge,
> **inline approval cards** with reject-and-say-why, a conversation sidebar, and the former tabs
> as Activity / Schedules / Approvals / Settings. Markdown renders through markdown-it with
> `html: false` — assistant text quotes UNTRUSTED web and mail, so raw HTML is never emitted and
> there is no sanitizer to misconfigure. ESLint (with Perfectionist) and Stylelint enforce
> alphabetical ordering; `npm run check` runs typecheck + both linters + the tests.
>
> **Verified end to end** against the real MLX model: live tool cards during a cycle; multi-turn
> continuity ("now double that number" → 136); a queued draft approved inline writing exactly one
> file; a rejection with a reason becoming a recallable `preference` memory; thread rehydration
> after reload with approvals intact; deep links via the SPA fallback; light and dark.

---

## 12. Cost-tiered routing, projects, subagents  ✅ **BUILT, 2026-07-28**

> Phases 2 and 3 of §11, plus the model tiering they hang off. Modelled on the Dispatch
> Claude Code skill: size each task, send the smallest unit that can close it.
>
> ### The measurement that shaped it — read this before "improving" the routing
>
> The obvious design (one model server, a `model` field per request, a cheap classifier
> choosing) is **worse than not routing at all** on this hardware. Measured against the M4
> Mini that hosts the models:
>
> ```
> model swap on one server ....... 1.7s to reach a 3B, 7.9s to get back to the 30B
> staying on one model ........... 0.6s
> answer on standard, direct ..... 873ms
> answer on fast, direct ......... 684ms
> classifier round-trip .......... ~800ms
> ```
>
> Two conclusions, both load-bearing:
>
> 1. **A tier is a separate always-warm ENDPOINT, not a model name.** `mlx_lm.server` holds
>    one model resident. Two pinned servers never swap; one server pays 1.7–7.9s per switch
>    to save 0.2s of generation.
> 2. **Sizing must be free.** A classifier costs 4× what the smaller model saves, because
>    The standard-tier model is a MoE with ~3B active parameters and already runs at 28.0 tok/s
>    (32.7 on the Qwen3-Coder-30B these numbers were taken against)
>    against a dense 3B's 39.1. So `dispatch.ts` is regex-first, and a model is consulted
>    only for *escalation* to the cloud tier — a quality decision, worth its latency. Auto
>    -routing earns its keep escalating, never economising.
>
> Also measured, and worth acting on: `Qwen2.5-Coder-14B-8bit` runs at **5.6 tok/s** (~6×
> slower than the 30B, and less capable) and has no role; `Qwen3-4B-8bit` is a *thinking*
> model whose `<think>` blocks make tool calls 5× slower; `Qwen3.5-4B-8bit` does not load
> at all (`Model type qwen3_5 not supported` — mlx-lm is too old).
>
> ### What shipped
>
> - `src/tiers.ts` — `fast` / `standard` / `deep`, each a `{baseUrl, model, apiKey}`.
>   `FAST_LLM_URL` unset resolves fast→standard, so none of this has to be switched on.
>   `resolveTier` is the single place `sensitivity:"private"` is enforced as a hard local
>   pin, so it can be got wrong in exactly one place rather than at every call site.
> - `src/router.ts` rewritten around tiers, with fallback that only ever moves *downward
>   into local* — a tier being unreachable must never quietly upgrade a private request.
> - `src/dispatch.ts` — `sizeTask()`. Regex de-escalation (free), model escalation (gated on
>   deliberative language). 20 assertions in `test/dispatch.test.mjs`, including the
>   regression that matters: *"Is it worth switching to a monorepo?"* parses as a yes/no
>   lookup and must not be demoted to the smallest model. Deliberative language is checked
>   **before** the lookup rule for exactly that reason.
> - `src/projects/` — `store.ts`, `ingest.ts`, `recall.ts`, `narrow-policy.ts`.
>   `chunks` is a separate table from `memories` on purpose: a memory is a trusted
>   conclusion about the user, a chunk is verbatim file text, and sharing a table would put
>   them one query away from sharing an injection path. **Instructions inject as SYSTEM,
>   document excerpts as an UNTRUSTED USER message** — hence `AgentOpts.knowledge`
>   alongside `context`. `narrowPolicy()` is intersect-only with 23 assertions, because a
>   project row is writable through an API the agent can reach.
> - `src/fs-scope.ts` — the containment check extracted from `read-file.ts` so the indexer
>   and the tool cannot drift. Re-checked **per file** during a directory walk; verified a
>   symlink planted inside an indexed folder cannot pull secrets in.
> - `src/agents.ts` + `src/tools/subagent.ts` + `agents/*.md` — the five Dispatch units.
>   Tools are an intersection, budgets bill the root run, the child's summary returns
>   UNTRUSTED, depth is capped, and the tool calls `runAgent` **directly** because
>   `runTask` would re-enter the serial queue the caller is already holding.
>
> ### Four bugs found by building this
>
> - **The forgiving parser didn't accept inlined arguments.** Local models most often emit
>   `{"action":"weather","location":"Boston"}` for multi-argument tools, not
>   `{"action":"weather","args":{…}}`. Two-argument tools like `subagent` were therefore
>   effectively uncallable — every attempt arrived with empty args and was denied.
> - **The shorthand path resolved against `registry`, not the visible tool set**, which
>   would have let a restricted subagent reach any tool by naming it as the action.
> - **A circular import** (`subagent → agent → tools/index → subagent`) that only fails on
>   certain entry orders. Broken with a call-time import plus dropping a redundant registry
>   check in `agents.ts`.
> - **`Object.entries` order made the deliberative check unreachable** for question-shaped
>   trade-offs; see the dispatch test above.
>
> ### Units cut to four, 2026-12-16
>
> `hauler`, `runner` and `tracker` were removed. The live ledger held three delegations in about three
> months, all to `runner`, the last on 2026-11-19. `hauler` was the caller's own model with general
> working habits for instructions; `runner` and `tracker` handed work to a weaker model to save the
> ~0.2s measured above, at the price of extra model calls. The four left each do something the caller's
> loop cannot: `researcher` (fetched pages stay out of the thread), `inspector` (an independent check, moved
> from `fast` to `standard` because a 4B model should not sign off a 35B's work), `chief` (the cloud) and
> `builder` (its own tool ceiling, step cap and approval path). They were not turned into skills: there was
> no procedure in them to move, and named recipes (LEARNING §3.3) already load one on demand.
> Look again around 2027-03-16; a unit still at zero then should go too. An approved proposal's
> `builder` run records its `agent` from the same day; an earlier one has only `kind = 'build'`.
>
> **Verified end to end** against the real MLX server: delegation with no deadlock (parent
> standard → tracker on fast → `git_status` → UNTRUSTED summary back); budgets exhausted by
> a parent correctly deny the child, and the old billing would have reset them; project
> documents answered a question nothing else in the model knew; `/etc` and a symlink escape
> both refused; tier badges and nested delegation cards render in the thread.

---

## 13. Interface polish and document handling  ✅ **BUILT, 2026-07-28**

> - **Palette.** Moved off the warm terracotta/cream scheme, which read as Anthropic's, to
>   cool slate neutrals with an indigo accent. Two constraints drove the choice: the accent
>   must not read as any of the *semantic* colours — green/amber/red are the broker's verdict
>   on every tool call, so an accent near them makes a badge look like a button, which rules
>   out teal and orange — and every tint is now a variable (`--*-soft`, `--*-line`,
>   `--on-accent`) so retheming is one file and no component knows a literal colour.
>   `--on-accent` exists because the accent inverts between modes: white on mid-indigo in
>   light, near-black on pale indigo in dark, and `#fff` would fail contrast in one of them.
>
> - **Narrow viewports.** Below 820px the sidebar becomes a drawer with a scrim, a top bar
>   carrying the current view's name, and Escape-to-close; below 640px view padding shrinks
>   and the run table drops its timestamp column. Two real bugs surfaced only by testing at
>   375px: `main` let the whole shell scroll sideways, which dragged the off-screen drawer
>   into view; and `.page` had `margin: 0 auto` inside a flex column, which makes an item
>   shrink to fit-content and *clip* rather than fill. Wide content now scrolls inside its
>   own container and the shell never scrolls horizontally.
>
> - **Document formats** — `src/projects/extract.ts`. `textutil` (macOS built-in) for
>   rtf/doc/docx/odt/html, and optional `pdftotext` for PDF. **No npm dependencies**: a
>   document parser is a large attack surface pointed straight at untrusted input, and this
>   project already removed `@huggingface/transformers` over exactly that trade. `execFile`,
>   never `exec` — no shell, so a filename containing `;` or `$()` is an argument and cannot
>   be anything else — with a timeout and an output ceiling per invocation. A format with no
>   converter is skipped with a status naming the command that fixes it, rather than failing
>   silently and leaving you wondering why a document you clearly added is unsearchable.
>
> - **Incremental indexing.** A size+mtime fingerprint per file; only changed files are
>   re-extracted and re-embedded, and files that vanished have their chunks dropped. The
>   deletion half is the one that matters: an index that keeps answering from a document you
>   removed is worse than no index, because nothing in the answer reveals it is stale.
>   `force` rebuilds everything, for when the *embedding model* changed rather than the
>   files — a timestamp cannot see that. 14 assertions in `test/ingest.test.mjs`.
>
> - **Tier override.** `conversations.tier` was a column nothing read. Now settable through
>   `PATCH /api/conversations/:id`, applied in `POST /messages`, with an Auto/Fast/Local/Cloud
>   picker beside the composer — so "use the good model for this whole thread" is sayable,
>   which matters because a regex sizer cannot know that *this particular* question is hard.

---

---

## 14. Ledger retention  ✅ **BUILT, 2026-07-28**

> The ledger only ever grew. Measured on a real profile: ~16KB per run, about 22MB a year at
> four scheduled jobs a day. SQLite is untroubled by that, but the Activity list and the
> digest both scan it, so the failure mode is gradual degradation rather than a clear break —
> the kind you notice a year late.
>
> Default retention is **90 days**, split three ways because the parts are not the same size:
> conversation traces are ~61% of the bytes, the audit log ~36%, and the run rows themselves
> only **~3%**. That last figure is the useful one: `RUN_RETENTION_DAYS=0` keeps the whole
> Activity index for almost nothing while still discarding the bulk. `RETENTION_DAYS` sets
> all three; `0` anywhere means keep forever.
>
> `store.pruneLedger()` runs on dashboard boot and daily, plus `npm run prune [--dry]
> [--vacuum]`. Two things it refuses to remove at any age, and both are correctness rather
> than policy:
>
>   1. **A run holding a pending confirmation.** Deleting it orphans a question still waiting
>      on the user — the confirmation would point at a run that no longer exists, and the
>      Approve button in a phone push would answer into a hole.
>   2. **A run that hasn't finished.** A row stuck open is a bug to investigate, not garbage
>      to collect, whatever its timestamp says.
>
> Conversations left with no runs are removed as well: a thread that opens onto nothing reads
> as data loss rather than as retention. Deleting does not shrink the file — SQLite reuses
> freed pages — so `VACUUM` is separate and opt-in rather than a surprise rewrite of the
> database on a schedule.
>
> **This changes a documented promise.** `store.ts` and the README both said the audit log was
> kept "forever"; both now say what is actually true, with the variable that restores the old
> behaviour. A doc that disagrees with the code is worse than either.
>
> 21 assertions in `test/prune.test.mjs`, weighted toward the two refusals.

---

## 18. Model-call timing — where a turn's time actually goes  ✅ **BUILT, 2026-11-07**

> **The gap this closes.** Asked where a chat turn's wall time went, the ledger could not
> say. `saveTrace` writes a run's whole trace at the end and stamps every row with the same
> `now()`, so per-step timing was never recorded; `actions.ts` is stamped after a tool
> returns, so it marks completion and cannot separate model time from tool time. The only
> instrument left was a synthetic benchmark against a warm server, which measures the
> hardware rather than the workload.
>
> - `src/timing.ts` — `record()`, the only writer, and the summarisers the report uses. It
>   never throws: a measurement that can break the thing it measures is worse than none.
>   Keeping the ledger out of `llm.ts`'s imports is the other reason it is a module.
> - `src/llm.ts` — timed inside `chat()`, the single chokepoint every completion funnels
>   through. A layer up would miss the retries and tier fallbacks `router.ts` performs by
>   calling it again, which is why a row is **one HTTP request, not one agent step**.
> - Attribution rides on `ChatOpts` (`runId`, `step`, `purpose`, `tier`) because `RouteOpts`
>   extends it, so no new parameter was needed on any layer in between. `tier` is stamped by
>   `router.ts`'s `send`, the first place that knows which tier is actually serving the call.
> - `llm_calls` table, aged on `AUDIT_RETENTION_DAYS` rather than a knob of its own, and
>   dropped with its run by `pruneLedger`. Durations and token counts only — the trace
>   already holds the content, and a second copy on a different clock is how a deleted
>   thread survives somewhere nobody prunes.
> - `npm run timing [days]` reports per-purpose and per-tier breakdowns, the calls-per-run
>   histogram, and the share of total time spent in the **last** call of a run — the ceiling
>   on what streaming a final answer could ever hide.
> - `LLM_TIMING` defaults **on**. Instrumentation nobody remembers to enable is off when the
>   question gets asked, which is the situation this section exists to end.
> - Not measurable here: time to first token. Completions are
>   `ChatCompletionCreateParamsNonStreaming` by construction, so there is no first token to
>   time. `bench/ttft.mjs` measures that against a live endpoint instead.
> - Tests: `test/timing.test.mjs`. `test/llm-messages.test.mjs` and
>   `test/router-retry.test.mjs` now point `SPINE_DB_PATH` at a scratch file — importing
>   `llm.ts` opens the ledger, and without that a test run would write into the real one.

---

## 15. Meetings — listen, transcribe, extract  ✅ **ALL FOUR PHASES BUILT, 2026-07-30**

> **Goal.** Sit a Mac in the room where a meeting is happening, transcribe it locally, show
> the words live, pull work items out afterwards, and answer questions about it a few seconds
> later. The work laptop is locked down and cannot run any of this; a second Mac hears the
> room acoustically, which means **no meeting bot, no system-audio driver, no software on the
> work machine at all** — and also means the work laptop's speakers must be on. Headphones
> and the whole thing captures only one side.
>
> ### The measurements, taken 2026-07-30 — these drove every decision below
>
> **Transcription** (M3 Pro, 18 GB, whisper.cpp 1.9.1, against a real 27-minute recording):
>
> | | Model | Result |
> |---|---|---|
> | Full recording | `large-v3-turbo` | 2m28s — **11x realtime** |
> | 5s chunk | `large-v3-turbo` | 1.72s |
> | 5s chunk | `base.en` | **0.35s** |
> | 30s chunk | `base.en` | 1.03s |
>
> Whisper always processes a 30-second window internally, so a 5s chunk costs nearly what a
> 30s chunk does. That is a floor, not something a smaller chunk size buys back — hence
> `MEETING_CHUNK_SECONDS` defaulting to 5 rather than 1.
>
> **The LLM** (Mac Mini M4, 32 GB, `Qwen3.6-35B-A3B-4bit-DWQ`; these figures were taken on
> the `Qwen3-Coder-30B-A3B-4bit-DWQ` it replaced):
>
> | | |
> |---|---|
> | Generation | 35 tok/s |
> | Prefill, cold | ~340 tok/s |
> | Prefill, append-only prefix | **flat ~1.1s regardless of length** |
> | Model swap | 7.8s |
> | 3B fast tier | 42 tok/s, 0.5s round trip |
>
> **Retrieval** (M3 Pro): embed one query 63ms; cosine over 50,000 chunks 101ms. ~165ms end
> to end, so the always-on lane costs nothing worth measuring.
>
> ### The finding that shapes the coaching feature
>
> Same model, same information, only the **order** of the prompt changed:
>
> | Transcript | Volatile context at the FRONT | Volatile context at the END |
> |---|---|---|
> | 900 tok | 2.7s | 2.6s |
> | 1,700 tok | 4.4s | **1.1s** |
> | ~9,000 tok (45-min meeting) | ~26s | **~1.1s** |
>
> A stable, append-only prefix lets MLX-LM reuse its KV cache and prefill only the delta.
> Freshly-recalled memories inserted at the front — which is exactly what `agent.ts:136` does
> today, correctly, for the general agent loop — invalidate everything after them.
>
> **So the meeting path must invert the normal layout**: stable prefix first (system prompt,
> tools, transcript-so-far), volatile retrieved context last, immediately before the query.
> Do not "fix" `agent.ts` to match; front-loading trusted context is right for ordinary runs.
>
> *Amended 2026-11-27 (PLAN-open-work H1):* the ordinary loop has since followed suit. Recalled
> context (memories, recipes, lessons, earlier threads, refused calls, the running summary) moved
> out of the system block to a message after the history, because a block that changed per turn
> cost the full ~30 s prefill on every turn. A placement eval (`bench/h1-context-eval.mjs`) found
> no loss: 20/21 after, 18/21 before. Standing context (profile, project and unit instructions)
> stays first.
>
> ### Phase 0 result — run before building, and it changed the plan
>
> Extraction over the real transcript: summary, topics and decisions were **good**, with
> every quote verified as real and correctly located; it even caught a `Java`→`Jira`
> transcription error unprompted.
>
> Work items were **5 out of 5 false positives**, every one stamped `confidence: high`. Each
> quote was real; each described something already *finished* — "we **came up with**
> guidelines", "we **went** git native", "we **created** templates". The model converts past
> accomplishments into future tasks and is completely confident doing it. **Its self-reported
> confidence carries no information** and must not be surfaced as if it does.
>
> A strict second pass — re-read the surrounding passage, ask "future commitment or already
> done?" — correctly rejected **3 of the 5** at ~2.3s each. Better, not sufficient.
>
> **Therefore work items must land in the confirmation queue, never straight into RAG.**
> Extraction proposes; the human disposes. Summary, topics and decisions may auto-save.
>
> **Amended 2026-11-27 (PLAN-open-work §15, R12).** The human gate stays; where it sits moved. A
> work item that passes the anchor and strict checks is now `review` on its meeting's "To-dos
> found" list, and only a person's "Add to tasks" there puts it on Tasks (`answerWorkItem` in
> `src/meetings/extract.ts`). Two routes had grown up instead: a project meeting's items went
> straight onto its task list with no person in between, and the rest became `memory_save`
> approvals, so approving one saved a memory rather than a task. Tasks filled up with the
> false positives this section measured. Work items no longer reach memory at all; approvals
> already queued before the change are left to be answered as they were.
>
> Caveat on the sample: the test recording is a *conference talk*, so the correct answer was
> near-zero work items. It measures over-extraction well and says nothing about recall.
> **Re-run Phase 0 against a real multi-person meeting before building Phase 2.**
>
> ### Machine split
>
> The 30B MoE needs ~17 GB resident, so a 16 GB Mini cannot host it and neither can the
> 18 GB MacBook. Transcription and inference must also not share a GPU or they stutter
> together at the worst moment.
>
> - **Mac Mini 16 GB — the ears.** Capture, Whisper, embeddings, dashboard. ~4 GB.
> - **Mac Mini 32 GB — the brain.** Unchanged.
> - **MacBook Pro 18 GB — the viewer.**
>
> ### Phase 1, built
>
> `src/senses/listen.ts` (ffmpeg avfoundation → chunked Whisper → segment events),
> `src/meetings/store.ts`, `src/meetings/session.ts`, `/api/meetings/*` including an SSE
> stream, a `MeetingsView`, `npm run listen`, and 34 assertions in `test/meetings.test.mjs`.
>
> Decisions worth not relitigating:
>
> 1. **`policy.audio` inverts the allowlist convention.** `devices: []` means **no**
>    microphone, not any. An empty allowlist is a fine default for reading public web pages
>    and a bad one for a microphone, where the cost of being wrong lands on people who never
>    agreed to be recorded. `announce` speaks a line on start for the same reason, but it is
>    opt-in (exactly `true`) rather than on by default: the common case is capturing your own
>    meeting on your own Mac, where there is nobody to tell and the line is just noise.
> 2. **The UI click is the consent; the tool call is not.** Starting capture from the
>    dashboard runs directly — a human pressing Record has already given the only consent the
>    queue collects, and routing it through an approval they must then go and grant is
>    theatre. A `meeting_start` *tool* has no human in it and must be queued.
> 3. **One microphone, one session.** `active` is a module-level singleton, so a second
>    concurrent capture is impossible in the data model rather than merely discouraged. This
>    is why meetings are a top-level section and not a Record button inside each project.
> 4. **Both transcription passes are kept.** Overwriting the live rows would be tidier and
>    would mean a failed final pass leaves *no* transcript. A rough transcript beats a clean
>    error.
> 5. **Filing is separate from capture, and happens after.** A finished meeting becomes a
>    `project_sources` row of kind `meeting` — a column that existed since projects were
>    built and had never had a second value. Its chunks go in the same `chunks` table, so
>    project recall picks it up with no second retrieval path. Verified: 33 chunks in 2.8s,
>    and a query about traceability returned the right passage.
> 6. **Name corrections are substitution, not a decoder prompt.** Measured: a glossary prompt
>    fixed `chat GPT`→`ChatGPT` and still produced **"PLOD"** for *Claude* in both passes.
> 7. **Audio is never *retained*.** Held in memory, bounded by `MEETING_MAX_MINUTES`; each
>    chunk touches disk only as a temp WAV unlinked in a `finally`, because `whisper-cli` has
>    no stdin mode. Point `TMPDIR` at a RAM disk if that distinction matters to you.
> 8. **Transcripts prune on their own 30-day window** while meeting rows outlive them.
> 9. **A meeting's index copy follows the meeting (2026-11-23).** Every change of project goes
>    through `fileMeeting`, which moves the copy rather than deleting and re-indexing it: past the
>    prune, the index holds the only words left of a kept transcript, and a re-index would find
>    nothing. Un-filing removes the copy, including that last one. Deleting a meeting removes its
>    copies from every project. Copies stranded by earlier moves are not swept automatically:
>    `npm run meetings:orphans` reports them, and only `-- --apply` changes anything.
>
> Also fixed here: `indexSource` would have walked `meeting:12` as a relative path, failed the
> allowlist, and overwritten a good status with a denial. It now skips non-`path` kinds.
>
> ### Verified live, 2026-07-30
>
> **Live microphone capture runs.** The ffmpeg-to-avfoundation path was the one link never
> exercised — everything downstream was proven against the real recording, but the microphone
> itself was left untested rather than record the room unprompted. `npm run listen record`
> closed it, with `policy.audio.enabled` true and `MacBook Pro Microphone` allowlisted.
>
> Note what that smoke test does and does not cover. It exercises ffmpeg → chunking → the
> live Whisper pass → segment events. It does **not** touch the meeting row lifecycle, the
> final pass, the SSE stream, or extraction — those are proven against the file-based path
> instead. A dashboard Record → Stop → extract run is the one remaining end-to-end gap, and
> it is now a small one: every piece in it has been exercised, just not in that order.
>
> ### Phase 2, built
>
> `src/meetings/extract.ts`, two new tables (`meeting_extractions`, `meeting_work_items`),
> `POST /api/meetings/:id/extract`, the extraction panel in `MeetingsView`, and 60 assertions
> in `test/meeting-extract.test.mjs`. Extraction runs detached after the final pass so it
> never holds the retained audio, and carries its own status: a meeting whose extraction fails
> is still `done`, because the words are the part that cannot be recovered.
>
> **Three gates, cheapest first.** Anchoring (free) rejects a quote that is not in the
> transcript — the model writing its own evidence — and runs before the expensive gate so a
> fabrication costs no inference. The strict second pass (~2.3s) asks the one question the
> first pass gets wrong. A human is the last gate, not the fallback.
>
> **Measured after building, both directions:**
>
> | Sample | Correct answer | Result |
> |---|---|---|
> | The 27-min conference talk | ≈ zero work items | **4 of 4 rejected**, each citing the deciding words |
> | Synthetic sprint review, 2 real commitments + 3 accomplishments | 2 | **2 of 2 queued** with owners; the accomplishments were never proposed |
>
> 1,978 words extracted in 53s — comfortably inside the ~1 minute per half hour estimate.
> Neither sample measures **recall**; that still needs a real multi-person meeting.
>
> Decisions worth not relitigating:
>
> 1. **Anchoring is loose on purpose, and asymmetrically so.** A model retyping a line drops
>    filler and repunctuates, so matching is on words alone, and a quote missing an exact
>    match still anchors if **eight consecutive words** of it appear. Eight is far more than
>    invention lands by accident and far less than a faithful retype needs.
> 2. **An unreadable verdict means rejection.** `parseVerdict` defaults to `neither`, never
>    `commitment`. A garbled reply is not permission to spend a human's attention.
> 3. **Unverified candidates are not queued.** If the strict pass could not run — the call
>    failed, or the per-meeting cap hit — the item is stored and shown, not proposed. Given a
>    measured 5-in-5 false-positive rate, an item nobody checked is noise with a timestamp.
> 4. **Rejected candidates stay on screen, greyed, with the reason.** Showing only survivors
>    would be tidier and would hide the number that justifies this whole design. It is also
>    the fastest way to notice the verifier starting to reject real work.
> 5. **Quotes prune with the transcript; everything else outlives it.** A summary describes a
>    meeting, a quote is a copy of it. Keeping quotes past the 30-day window would leave the
>    sharpest sentences on disk precisely because a model found them notable.
> 6. **Windows do not overlap.** An item split across a boundary is worth less than the same
>    item proposed twice with two different quotes; the merge dedupes either way.
> 7. **Decisions and work items are told apart in the prompt.** Without that line the model
>    listed every assignment as both. Auto-saving a decision is fine; auto-saving a task
>    wearing a decision's hat is the rule being routed around.
>
> Still worth trying: plain `Qwen3-30B-A3B-Instruct` via `MEETING_EXTRACT_BASE_URL`. The
> current `LOCAL_MODEL` is a *Coder* fine-tune doing conversation analysis — the wrong tool at
> identical cost, and the knob to compare them is now in place. All the numbers above are the
> Coder tune's, so that comparison has a baseline.
>
> ### Phase 3, built
>
> `src/meetings/context.ts`, a `context` event on the meeting stream, a sidecar beside the
> live transcript, `GET /api/meetings/:id/context`, and 18 assertions in
> `test/meeting-context.test.mjs`. Refreshes on a timer while capture runs; measured **22ms**
> end to end against a 15-chunk corpus, so the ~165ms budget holds with room to spare.
>
> Verified: a live meeting saying *"how do we link a requirement to the test cases that cover
> it"* surfaced, from an earlier meeting filed under the same project, the passage *"We managed
> many-to-many traceability. So one requirement can have many test cases."* That is the feature
> working.
>
> Decisions worth not relitigating:
>
> 1. **One embed, three cards.** `scoreChunks` and `recallScored` both take an optional
>    pre-computed vector. Embedding is 63ms and a cosine sweep is 101ms, so ranking three
>    corpora against one question pays for the embed once. A fourth card costs a sweep.
> 2. **Past meetings and project documents are one retrieval, partitioned after.** A filed
>    meeting is a `project_sources` row of kind `meeting` in the same `chunks` table. Slicing
>    to a top-k before partitioning would let a run of strong document hits starve the meetings
>    card of a transcript sitting just below the cut. `chunksForProject` joins `kind` in rather
>    than sniffing the `meeting:12` prefix, which would misfile a directory named `meeting:`.
> 3. **Two thresholds, because one does not work.** Measured noise floor with
>    `nomic-embed-text`: off-topic 0.41–0.45, generic software chatter 0.55, on-topic
>    0.60–0.74 — hence an absolute floor of **0.58**. That floor cannot separate same-domain
>    also-rans: a passage about screenshots scored **0.618** against a traceability question
>    purely for being in the same talk, against **0.708** for the right one. So a **relative
>    gap** (0.9 × best) runs as well. Both numbers belong to the embedding model, not the idea.
> 4. **An empty card renders as nothing.** No placeholder, no padding to k. A ranking always
>    returns something, so a card that always has content teaches you to stop reading it.
> 5. **No embedder means no cards at all.** The keyword fallback returns word-overlap *counts*,
>    not cosine similarities — an overlap of 3 sails past a threshold meant for [0,1]. Rather
>    than teach the filters two scales, the panel stays dark.
> 6. **Context events do not accumulate in the replay buffer.** Cards are current state, not a
>    log; a three-hour meeting refreshing every 15s would push 720 of them through a 500-event
>    buffer and evict the transcript a reconnecting browser needs.
> 7. **Retrieval only, and this is a hardware fact.** 165ms can run behind a live transcript;
>    35 tok/s cannot. The moment a "just summarise the cards" call lands here the feature stops
>    being always-on and becomes a queue of stale summaries.
>
> Caught by the tests, worth knowing: `Math.max` of anything and NaN is NaN, so one unscored
> hit made the relative gap NaN and silently emptied a card that also held a good one.
>
> ### Phase 4, built
>
> `src/meetings/coach.ts`, `POST /api/meetings/:id/coach`, a `coach` event, a ⌘/ hotkey and an
> answer panel at the top of the sidecar, and 20 assertions in `test/meeting-coach.test.mjs`.
> Prompt order is **system → transcript-so-far → retrieved context → the question**, per the
> finding above, and the tests assert that order directly because a tidy-up that "fixed" it to
> match `agent.ts` would break nothing any other test can see.
>
> **Re-measured 2026-07-30, and the original table needs qualifying.**
>
> The first attempt showed *no* difference between the orders. That run was wrong: it held the
> retrieved context constant between presses, which makes **both** orders append-only. In real
> use retrieval runs again on every press and the context text differs — which is the entire
> point, because a changed block at the front invalidates the transcript behind it.
>
> With the context varying per press, at ~2,631 tokens of transcript, averaging presses 2–3:
>
> | | Prefill (`max_tokens=8`) | End to end (`max_tokens=220`) |
> |---|---|---|
> | Context LAST (built) | **3,608ms** | 5,910ms |
> | Context FIRST | 9,238ms | 4,679ms |
>
> Two corrections to carry forward:
>
> 1. **The effect is real and large — 2.6× — but it lives in *prefill*.** End-to-end is noisy
>    because generation length varies per answer and swamps the difference at this transcript
>    size. Measure prefill when testing this, not wall clock. The prefill saving grows with
>    the transcript while generation does not, so on a 45-minute meeting the ordering becomes
>    the dominant term — which is what the original table was showing.
> 2. **"Flat ~1.1s regardless of length" did not reproduce.** Context-last measured 3.6s at
>    2,631 tokens, not 1.1s. The *ratio* holds; the absolute floor is higher than recorded.
>    Treat the 1.1s figure as unverified until someone re-runs it.
>
> Decisions worth not relitigating:
>
> 1. **The transcript is trimmed in blocks, never by a sliding window.** A sliding cap moves
>    the first byte of the prompt every few seconds and destroys exactly the property this is
>    built on. Blocks mean one expensive re-prefill per `MEETING_COACH_BLOCK` segments instead
>    of one per keypress, and the tests assert the prefix holds still between jumps.
> 2. **Single-flight.** Three presses in five seconds produce one answer, not three queued
>    ones arriving after the moment has passed. The second press is told the first is working.
> 3. **The previous answer stays on screen while the next generates.** Blanking it would clear
>    the panel for exactly the five seconds you are most likely to be reading it.
> 4. **Notes, not a script.** The prompt asks for 2–4 bullets leading with a number, a name or
>    a decision already made, and explicitly permits "nothing on this". Five seconds is a long
>    silence and reading off a second screen is visible on camera; the useful artefact is the
>    card you would have written beforehand, not a sentence to recite.
> 5. **The answer shows the question it answered.** The transcript is rough, and an answer to
>    a misheard question should be obvious at a glance rather than merely puzzling.
>
> ### The whisper (added 2026-11-29; built, off by default, never run on a real meeting)
>
> The sidecar offers one line without being asked: a **connection** ("This may relate to Tuesday's login
> review, where contractor seats came up") or a **move** ("You could ask whether this needs a workshop").
> `src/meetings/whisper.ts`, `src/meetings/signals.ts`, a `whisper` event, `GET /api/meetings/:id/whispers`,
> `POST /api/meetings/:id/whispers/:wid/mark`, and `test/meeting-whisper.test.mjs` and
> `test/meeting-signals.test.mjs`. The plan and what is left are `PLAN-open-work.md` section 18.
>
> 1. **Code decides when; the model writes one sentence or "nothing".** Nothing reads the transcript to ask
>    whether something is worth saying: at the prefill cost measured above that would hold the one model the
>    hotkey needs. Once a minute code embeds the last minute (one embedding) and looks for a candidate:
>    a past-meeting or document card at **0.68** or more that has not been raised in this meeting; **circling**,
>    the last minute still at cosine 0.7 with every sample of the 8 minutes before it and no words of decision;
>    **running out**, 5 minutes before the next thing on the calendar. All three numbers are guesses.
> 2. **The call goes to the `fast` tier**, a few hundred tokens, `sensitivity: "private"`. The coach's cached
>    prefix on `standard` is not touched, and while the coach or the chat is working the whisper skips its turn.
> 3. **Rare by construction.** One line at a time, four minutes between lines, six in a meeting. A source is
>    raised once; running out is said once; a circling line that was declined is not asked for again for ten
>    minutes. A reply over 40 words is dropped: a model that ignored the length ignored the rest too.
> 4. **A move comes from your list.** `meeting-moves.md` at the root (example committed, `npm run setup` copies
>    it) is put in the prompt as yours, so it is a control file no tool or command can write. With no moves the
>    model is not asked.
> 5. **Unseen first.** The dial (`whisper` in `src/modes.ts`, `.env` ceiling `MEETING_WHISPER_MODE`, default
>    `off`) has Watch, where lines are stored and shown only in the closeout, each marked useful or not. On
>    shows them live, and only after **ten meetings and fifty lines** have been recorded (decided 2026-11-29);
>    that count is checked in code, so a dial set early cannot skip it. Marks are the only feedback; nothing is
>    learned from them automatically.
> 6. **Running out is not the meeting's scheduled end.** The calendar cache keeps when events start, not when
>    they end, so the signal is the next event's start. Only the minutes reach the prompt, never a title.
> 7. **A line is never spoken, and never becomes a memory or a task.** When the transcript is pruned the line's
>    words go with it; the row and its mark stay, because they are the count.
>
> ### Standing constraint
>
> Meeting work is **local-only**. `CLOUD_ENABLED` plus `JUDGE_ESCALATION` means a
> deliberative-looking task can escalate to `gpt-4o`, and the temptation to allow it arrives
> exactly when you are mid-meeting and impatient. Pin it with a project policy overlay
> (`narrow-policy.ts`) before that moment, not after. Recording other people is also the one
> capability here whose risk lands on someone who is not the operator; consent law varies by
> state and employer policy is a separate question from the law.
>
> ### Audio sent by a client (the Mac app's own microphone)
>
> Capture used to mean ffmpeg on the machine running the server, so a laptop's microphone was out
> of reach. A client can now capture the sound itself and send it as 16 kHz mono s16le PCM. The
> server feeds it into the same `Listener` that ffmpeg feeds (`Listener.push` calls the same
> `intake` as ffmpeg's pipe), so chunking, the live pass, the duration ceiling, kept audio, the
> final pass, extraction, cards and the coach are unchanged. Nothing downstream knows the source.
>
> - **Transport: chunked POST, not a WebSocket.** `POST /api/meetings/remote {source, projectId?,
>   title?}` starts it (201 `{meetingId, nextSeq: 0}`). `POST /api/meetings/:id/chunks?seq=N`
>   carries one chunk as the raw body, a few seconds at a time, capped at 30 s
>   (`REMOTE_CHUNK_MAX_BYTES`). It fits `readBinary` and survives a Tailscale reconnect with no
>   session to re-establish. Stop is the existing `POST /api/meetings/stop`.
> - **Sequence numbers, applied strictly in order.** The expected number is applied. A lower one
>   is a retry whose answer was lost: acknowledged (`duplicate: true`) and not applied, so a retry
>   can never duplicate audio. A higher one is a gap: 409 with `next`, so the client resends from
>   there instead of leaving a hole that would shift every later timestamp. Every answer carries
>   `next`, and `GET /api/meetings/live` carries `nextSeq`, so a client that lost its place
>   resumes. A half sample (odd byte count) is refused before the number moves.
> - **The client buffers on disk while the server is unreachable**, and sends from `next` when it
>   is back. The server holds no audio for a client that is away.
> - **Policy: a named remote source, not a bypass of the device allowlist.** `policy.audio.
>   remoteSources` lists the clients allowed to send audio (`"mac"`, `"iphone"`). It needs `audio.enabled` and
>   it is empty by default, so allowlisting a microphone for the server never allows a client by
>   accident, and the reverse. A source that is not listed is a 403. The route answers to the
>   dashboard token like the rest of `/api/meetings`; as with the device route, the person
>   pressing Record in their own app has already given the only consent this mechanism collects.
> - **One recording at a time.** A remote start while anything records is a 409, and so is a
>   device start or an import while a remote meeting runs.
> - **A silent client ends itself.** After `MEETING_REMOTE_IDLE_SECONDS` (600) without a chunk the
>   meeting finishes through the normal final pass with what it has, so a closed lid or a dead VPN
>   cannot hold the one slot indefinitely. A client that was offline longer keeps its buffer and
>   can send it to `/api/meetings/import`.
>
> Tested in `test/meeting-remote.test.mjs`: policy denial, ordering, retry, gap, odd bytes, one at
> a time, stop, kept audio, and the idle limit. The Whisper pass and real capture are not exercised
> (live is off in the test); the Mac client is phase 5 of `PLAN-native-apps-and-ui-refresh.md`.

---

**Original phase 2/3 sketch, kept for reference:**
- **Projects** — per-project instructions plus documents indexed from allowlisted paths into
  scoped chunks. Two trust tiers, and they must not enter the prompt the same way: instructions
  are human-written and go in as a **system** message like `profile.md`; document chunks are file
  contents and go in `tagUntrusted`-wrapped as a **user** message, never system. Optional
  per-project policy *narrowing* — intersection only, never widening.
- **Subagents** — `agents/*.md` definitions and a `subagent` tool. Five constraints: it calls
  `runAgent` directly, never `runTask` (the parent already holds the serial queue, so that
  self-deadlocks); the child's tool set is an *intersection*, never a grant; child calls go
  through the same broker and policy; `executeCall` must take a root `budgetRunId` so per-run
  budgets count across the tree rather than resetting per child; and the child's summary comes
  back `tagUntrusted`.

---

## 16. Reversible truncation — `stash` + `read_more`  ✅ **BUILT**

> **Status: done.** Documented here after the fact — it shipped alongside §11–§13 but never
> had a section, so a new session met `src/stash.ts` and the `read_more` tool as surprises.
>
> **The problem it replaces.** Every tool returning bulk external text (a fetched page, a
> file, a search result) used to end in a hard `.slice(0, N)`. A 9,000-character file came
> back as 8,000 with no sign a ninth thousand ever existed — so a model handed the wrong
> 8,000 could not know it, and neither could you reading the trace. Silent truncation is the
> worst shape a limit can take: the caller is confidently told a partial answer. The cap
> itself is not going away — the `standard` tier is a local 30B whose *context*, not cost, is
> the binding constraint — so what changed is that the remainder is kept and the model is told
> in the result exactly how much was withheld and how to fetch it.
>
> **What shipped.**
> - `src/stash.ts` — `clip(ctx, text)` returns the exact string a tool should hand back. When
>   nothing was cut it is byte-for-byte the old `.slice()` output: the common case writes no
>   row and reads no differently. When text is cut, it keeps up to `STASH_MAX_CHARS` in a
>   `stash` table keyed by run id and a random 12-hex `ref`, and appends a footer naming the
>   ref and the exact `read_more` call to continue.
> - `read_more` **tool** (`src/tools/read-more.ts`) — hands back one window of a stashed
>   remainder. Reads no file, opens no page, touches no network: every byte it returns was
>   already fetched under a gate the broker applied during this same run.
>
> Decisions worth not relitigating:
>
> 1. **`clip` wraps the visible slice in `tagUntrusted` itself, and `read_more` re-tags the
>    same way.** Both halves are the same bytes from the same hostile source; the only way
>    they end up tagged differently is if one call site forgets, so neither call site is
>    trusted to remember.
> 2. **The footer sits *outside* the untrusted block** — it names a ref the model may act on,
>    so it must not read as content a page could have written. That is presentation, not the
>    defence: refs are random and looked up with the current run id bound into the query, so a
>    forged footer names a row in another run (or none) and returns nothing.
> 3. **`read_more` is allowed unconditionally, and that is stronger, not weaker.** It has no
>    target of its own; re-deriving the original path to re-gate it would mean a second copy
>    of each gate, and a gate written twice eventually disagrees with itself. What bounds the
>    tool is the shape of the stash, enforced in SQL: a row exists only because a gated call
>    already succeeded, the lookup binds the run id (so a subagent cannot reach its caller's
>    stash), and rows die when the run ends. The reachable bytes are exactly those already
>    granted, minus what was shown.
> 4. **Budgets still apply** — the broker counts every tool by name, so `perRun.default` covers
>    `read_more` like any other. That is the rail that matters for a model paging through a
>    200,000-character log one window at a time.
> 5. **`read_more` is stateless — no cursor.** The window is `(offset, offset + shown)` and a
>    repeated call returns the same bytes, which is what the loop's repeat guard in `agent.ts`
>    detects. A cursor that advanced on retry would turn that guard into a way to skip content
>    silently.

---

## 17. Dictation — voice into the composer  ✅ **BUILT**

> **Status: done.** Also undocumented until now. `src/senses/dictate.ts` lets you speak a
> message instead of typing it, and reuses the meeting capture path rather than inventing a
> second audio stack.
>
> **Two microphones, because the dashboard is opened from more than one machine.**
> - **Browser.** The page records with `MediaRecorder` and uploads the blob (`transcribeUpload`).
>   This dictates from whatever machine you are actually at, which is the point. `getUserMedia`
>   needs a secure context, so it works on `localhost` and over the Tailscale HTTPS URL and is
>   refused on a plain-http LAN address. The browser owns the permission prompt, so
>   `policy.audio` is **not** consulted — that gate is about *this machine's* microphone, and
>   this audio never touches it.
> - **Server.** Reuses ffmpeg + avfoundation + `policy.audio` (`startDictation`/`stopDictation`),
>   so it works however you are browsing but only hears the room the server is in. Refused while
>   a meeting is recording — one microphone, one session (§15).
>
> Decisions worth not relitigating:
>
> 1. **Everything converges on one WAV.** Both paths end at `transcribeFile`, the same function
>    meetings use. The browser path adds one step — `MediaRecorder` emits WebM/Opus on Chrome
>    and MP4/AAC on Safari and `whisper-cli` reads neither — so ffmpeg decodes whatever arrived
>    into the 16kHz mono WAV Whisper wants. ffmpeg is already a capture dependency, so this
>    installs nothing new.
> 2. **The accurate model, not the fast one.** Meetings use `base.en` live because a rough
>    transcript that keeps up beats a good one that lags. Dictation inverts that: the utterance
>    is seconds long, nothing waits on it, and the text becomes an *instruction to an agent that
>    can call tools*. At ~11x realtime a fifteen-second sentence costs ~1.4s — worth it to not
>    act on a misheard command. `DICTATION_MODEL` / `DICTATION_MAX_SECONDS` in config.
> 3. **`execFile`, never `exec`.** No shell, so a filename can only ever be an argument. `-t`
>    bounds the decode so a long or malformed upload costs a known amount of work.
> 4. **Audio is never *retained*.** Temp files (upload, decoded WAV, mic capture) are removed in
>    a `finally`, even when the decode throws — the same posture as meeting chunks.
> 5. **Silence is silence.** Under ~0.25s of audio returns empty text rather than letting
>    Whisper hallucinate a sentence into the quiet. A dead-man timeout releases a mic capture
>    whose release never arrived (a closed tab, a dropped connection).
> 6. **A prompt biases style, a substitution list corrects vocabulary.** The decoder prompt
>    carries `DICTATION_PROMPT` plus known-mangled names, and `applyCorrections` (shared with
>    meetings) runs on the output — the same names are misheard whether spoken to a meeting or
>    a composer. This is the `DICTATION_PROMPT` / `MEETING_CORRECTIONS` split the README records
>    as one working and one not.

---

## 10. Data model additions this spec introduces

- `conversations` table (§11): `id, project_id, title, created, updated, archived`; `runs` gains
  `conversation_id` (indexed) and a `queued` status.
- `kv` table (state watchers): `key TEXT PRIMARY KEY, value TEXT, updated TEXT`.
- `stash` table (§16): `ref TEXT PRIMARY KEY, run_id, ts, tool, source, untrusted, shown,
  content` — the withheld tail of an over-long tool result. Read only by the run that wrote
  it (the run id is a query parameter, not an omittable filter) and dropped on `finishRun`,
  with a boot-time sweep of any rows whose run never closed. Indexed `idx_stash_run`.
- `meetings` + `meeting_segments` tables (§15): a capture session and its transcript, the
  latter carrying a `pass` (`live` | `final`) so both survive. `project_sources.kind` gains
  its first non-`path` value, `meeting`.
- `meeting_extractions` + `meeting_work_items` (§15 Phase 2): what was made of a transcript.
  Work items keep their `verdict` — including the refusals — so the extraction's
  false-positive rate stays visible rather than being edited out of the record. Since
  2026-11-27 a survivor is `review` until a person adds it to Tasks (`filed`) or turns it down
  (`dismissed`); an older `queued` item holds the `confirmation_id` it raised, and approving that
  runs `memory_save`.
- `memories` gains heavier use (kinds: `reflection`, `preference`, `profile`); consider an index on
  `kind`.
- No schema change needed for push/auth/digest (use existing `actions`/`confirmations`).
