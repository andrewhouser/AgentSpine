# Models: roles, providers and what each may be sent

Three words, in this order:

- A **role** is a job the agent needs a model for: `fast`, `standard`, `deep` or `vision`
  (`src/tiers.ts`; the code still calls them tiers).
- A **provider** is one place that answers model calls: an address, a model, a key, and a
  **class**. `src/providers.ts` holds the rule; `src/router.ts` holds the walk.
- A **class** is `local` (this home's own hardware) or `cloud` (somebody else's). The privacy
  rule is stated on the class, never on a role's name.

The design record is [PLATFORM.md](PLATFORM.md) section 7. This page is what you set up and what
you can expect; the second half is one real setup (an M4 Mac Mini on the LAN) with every
measurement behind it, kept as the worked example.

## Roles

| role | what it is for | how it is reached |
|---|---|---|
| `standard` | everything with tools in it; the default | the default |
| `fast` | small fixed jobs: the escalation check, the check-in's mail sorting, the meeting whisper | code that asks for it, an agent file declaring `tier: fast` (none does since 2026-12-16), or an explicit override; never by a pattern |
| `deep` | the rare call that needs judgment | the cloud provider, when there is one; also a task sized `deep` |
| `vision` | reading an image | an attachment, never a sizing decision, and never a fallback (see below) |

The first three trade an answer's quality against its latency. `vision` is not on that scale:
it is reached because of what the input is, and nothing else can stand in for it.

## Providers

Today a provider is declared by a setting in `.env`. The class of the three model-host settings follows
the address they point at (since 2026-12-14, M1.15 B2); the cloud setting is always `cloud`:

| setting | provider | class | when it is not set |
|---|---|---|---|
| `LOCAL_LLM_URL` + `LOCAL_MODEL` | serves `standard` | by address (see below) | always exists: the address defaults to `http://127.0.0.1:8080/v1` and the model to `local` |
| `FAST_LLM_URL` + `FAST_MODEL` | serves `fast` | by address | `fast` resolves to `standard`; nothing is lost but speed |
| `VISION_LLM_URL` + `VISION_MODEL` | serves `vision` | by address | an attached image is refused with a plain message, not dropped |
| `OPENAI_API_KEY` + `CLOUD_LLM_URL` + `CLOUD_MODEL` | serves `deep` | `cloud`, even on loopback | cloud is off entirely; nothing can leave and nothing can be spent |

**By address** (`addressClass` in `src/providers.ts`) means `local` only for this home's own machines:

- an IP address in loopback (127/8, `::1`), the private ranges (10/8, 172.16/12, 192.168/16, `fc00::/7`),
  link-local (169.254/16, `fe80::/10`) or the CGNAT range Tailscale uses (100.64/10), IPv4-mapped IPv6
  included, and `localhost` / `*.localhost`;
- a bare name (`modelhost`) or a `.local`, `.lan`, `.home`, `.internal` or `.home.arpa` name, but only if,
  when the server started, it looked up (`dns.lookup`, so `/etc/hosts` and mDNS count) to addresses that
  are all of the above. A name that does not answer within two seconds, or answers with any public address,
  is `cloud`. The lookup is made once at start and holds until the next restart.
- Everything else is `cloud`: a public address, any other name (a public name is not looked up, so a name
  pointing at a LAN address through your own DNS is still `cloud`; use the IP address or a home name), and
  an address that does not parse (an empty `LOCAL_LLM_URL` sends to the OpenAI client's default, which is
  the cloud).

`CLOUD_LLM_URL` takes any OpenAI-spec endpoint, so the cloud provider can be OpenRouter or a
company gateway as well as OpenAI. A local provider can be any OpenAI-spec server: `mlx_lm.server`,
llama.cpp, Ollama, vLLM, LM Studio.

### The rail

The rule, in `mayCarry`:

> Private content goes only to a `local` provider, or to a `cloud` provider this home has
> accepted for that kind of content. If no provider for the role may carry it, the call is
> refused. It is never sent somewhere else instead.

- A `local` provider takes anything.
- Content from a project marked "never leaves" is refused by every provider that is not local,
  before acceptance is even asked, so no acceptance can unlock it.
- Nothing said about the content counts as private. The rail fails closed.
- A refusal (`RailRefusal`) is not retried and names every candidate and why it could not take the
  call. It happens when nothing serving the role is local: a home with only cloud providers, or a
  model-host setting whose address makes it `cloud`.
- `send` checks the rail again on every leg, so a fallback is never the way round it.

**Acceptance is coming** (M1.10, PLATFORM section 7): a record of "this home accepts provider X for
content of kind Y". Until it exists the answer is no for every cloud provider, so private content
stays local exactly as before.

**The accident that was.** Until 2026-12-14 the class came from the setting, so `LOCAL_LLM_URL` pointed
at a cloud address was treated as local and private content went there; the loader only warned. Now
that provider is `cloud`: normal requests still go to it (reported `via: "cloud"` and under the cloud cap),
and a private one goes to a local provider for its role if there is one, and is otherwise refused
unless a person accepts that provider for its kind on the Providers screen. The loader says so once
at boot (`providerWarnings`). If you see it, point the setting at the model host by its LAN address or
a home name, or move the address to `OPENAI_API_KEY` and `CLOUD_LLM_URL`.

### Testing one provider

Settings → Models has a test for each provider (`src/provider-test.ts`): host reachable, model available, answer
received. It is the one chat call that does not go through `route()`, because `route()` would fall through to the next
provider and pass on somebody else's answer. That is safe only because its text is a constant with nothing of yours in
it, so do not give it a parameter for the text. It takes the model host's slot like any other work, a cloud test is
under the cloud cap, and it never changes whether a provider is cooling or broken. The periodic check behind the
sidebar's "connected" line (`src/model-probe.ts`) is a different, cheaper question and still counts a 401 as reachable.

### Addresses that are not providers

The embeddings, speech and image services, and the meeting-extraction setting
(`MEETING_EXTRACT_BASE_URL`), are reached directly, not through the router. They get the same rail and
the same rule: `endpointClass` is `addressClass`, with their home names looked up at start alongside the
providers'. A host is no longer trusted for being some provider's (that let a cloud `FAST_LLM_URL` make its
host's embeddings "local"). Private text is not sent to a cloud one.

## The ordered list, and what happens at a limit

A role's providers are an ordered list (`orderFor`), walked by `walkProviders`. From today's
`.env` the order is what the router always tried: the role's own provider, then `standard`, then
`deep`, minus any the rail forbids for this request. `vision` has no fallbacks at all: sending an
image to a text-only server fails with an error about content parts that points everywhere but
the real cause, so the honest answer is that nothing else can see.

- **Private never falls to cloud.** A fallback only ever narrows what may leave. With no cloud key
  there is no cloud leg, and an empty slot is never sent to (2026-12-14): it is reported as
  "deep: not configured", so a failed `fast` call tries `standard` once, not twice.
- **A run that moves stays moved.** The next provider has no cached prefix, so a run that switched
  keeps going on the provider it moved to until it ends (`stayOn`). A thread's next run starts from the
  top again.
- **Each answer records who gave it** (`llm_calls.provider`), and the thread can say when the first
  choice did not answer ("Answered by B. A is at its limit until 3:10 pm").
- **Retried in place first.** An overloaded or briefly-down provider is retried on the same
  endpoint (`LLM_RETRIES`, default 2, with jittered backoff from `LLM_RETRY_BASE_MS`, default 400)
  before the walk moves down. A timeout is not retried: the same prompt gets the same window.
  A 4xx, or a reasoning model that returned no content, fails at once.

### At its limit, or broken

`src/limit-table.ts` says what a failed answer means, one table per kind of API (`openai`,
`anthropic`, `openai-compatible`, `local`), because the same status means different things. OpenAI's
429 is a rate limit when its code is `rate_limit_exceeded` and an unpaid bill when it is
`insufficient_quota`.

| outcome | what it covers | what happens |
|---|---|---|
| `rate_limit` | a 429 that is a rate limit | the provider **cools down** until the reset time its headers gave (believed for at most a day), or with none, for a wait that starts at 30 seconds and doubles to a ceiling of 10 minutes. Not retried in place: the next request would be refused the same way |
| `broken` | a rejected key, a model name the provider does not know, a quota or bill with no reset | skipped until a person clears it; the person is told once a day. It does not come back by itself, because nothing that happens alone fixes a key or a bill |
| `retry_here` | overloaded, briefly down, the network | retried on the same provider (above), no state left behind |
| no row matches | a plain 400, a context-length error | as before the table: `retryable` decides a retry, then the walk moves down. Unknown never defaults to broken |

When a cool-down ends, one request probes the provider; the first caller gets the probe and everyone
else stays off until it ends. A probe that is limited again restarts the cool-down; one that answers
clears it.

- **A local provider is never cooled or broken.** No local server documents a rate limit or a quota,
  and a local provider is the only place private work may go, so a false "broken" would refuse every
  private request until someone noticed. Its failures are retried, then fail the call, loudly.
- **The state is in memory, per process** (`src/provider-state.ts`). A restart forgets every
  cool-down and broken mark and re-learns on the first refusal.
- **Every row is from the providers' documentation** (`source: "docs"`), written 2026-12-13, not from
  an answer recorded on this install, because recording needs your keys. To replace a row with a
  fact: add the recorded answer to `test/fixtures/limit-answers.json` with `"source": "recorded"`, run
  `test/limit-table.test.mjs`, and change the row only if the recording disagrees.
- **The token caps are not a limit.** `CLOUD_TOKENS_PER_DAY`, `CLOUD_TOKENS_PER_MONTH` and
  `CLOUD_TOKENS_PER_RUN` count tokens, per provider, and stop the run when they are reached on the
  first provider actually tried. Local calls are free and never count. See `.env.example`.

## Model profiles

What a model may be sent, and how long it is given, is a table in code (`src/model-profiles.ts`),
matched by where the model is served and by its name. Before it, these were facts about one machine
spread through the code: the thinking switch went to every address that was not the cloud URL, a
temperature went to everything, and one set of timeouts served every model. A newer cloud model
can refuse sampling parameters outright.

| profile | matches | thinking switch (`chat_template_kwargs`) | temperature |
|---|---|---|---|
| `local` | any model on a local provider | sent (MLX reads it, other servers ignore it) | sent |
| `openai-chat` | a cloud model named `gpt-4o`, `gpt-4.1`, `gpt-4-*`, `gpt-4` or `gpt-3.5*` | not sent (OpenAI answers 400 to unknown body fields) | sent |
| `unmeasured-cloud` | any other cloud model | not sent | not sent: nothing optional in the request, so a model that refuses sampling still answers |

All three profiles carry the same numbers, from `.env` (these are the defaults):

| number | setting | default | meaning |
|---|---|---|---|
| generation speed budgeted | `LLM_BUDGET_TOK_PER_S` | 15 | deliberately pessimistic; a cap on waiting costs nothing when the reply is early |
| overhead | `LLM_TIMEOUT_OVERHEAD_MS` | 30000 | added for prefill, queueing and network |
| timeout floor | `LLM_TIMEOUT_MIN_MS` | 120000 | short structured calls keep this |
| timeout ceiling | `LLM_TIMEOUT_MAX_MS` | 600000 | a hung host falls through in bounded time |
| compaction point | `COMPACT_AT_TOKENS` | 30000 | older tool results become stubs once a run's messages reach about this; the ceiling when a provider declares its window (below) |

A completion's timeout is `max_tokens / budget + overhead`, held between the floor and the ceiling:
an agent step of 4096 tokens gets about 303 seconds. The flat 120s it replaced was shorter than
the generation it capped, and a step writing a whole page died with a bare "Request timed out."

Add a row when you measure a model; until then it runs unmeasured and conservative. The tool-description
mode (`TOOL_DOCS_MODE`) is not per model on purpose: it shapes the system block, which is fixed for
a thread so a run that moves provider does not rewrite its cached prefix.

What that prefix costs is held by `test/fixtures/context-budget.json` (M0.12), which
`test/context-budget.test.mjs` measures from the real tools in each mode and fails on any move, up or
down. Measured 2026-12-14, with every setting at its default, `profile.example.md` as the profile and
no MCP tools; tokens are bytes / 4, the estimate `src/compact.ts` uses, not a tokenizer:

| `TOOL_DOCS_MODE` | turn | tools listed | tool block | system prompt | whole system block |
|---|---|---|---|---|---|
| `all` (default) | chat | 87 | 40,855 B (~10.2k tok) | 47,080 B | 48,755 B (~12.2k tok) |
| `all` | job | 89 | 42,175 B (~10.5k tok) | 46,967 B | 48,926 B (~12.2k tok) |
| `core` | chat | 88 | 11,907 B (~3.0k tok) | 18,132 B | 19,809 B (~4.9k tok) |
| `core` | job | 90 | 12,124 B (~3.0k tok) | 16,916 B | 18,877 B (~4.7k tok) |

`core` cuts the system block by about 60%, which is what LP6 trades against a model that must ask
`tool_help` before using an unfamiliar tool. A live machine pays more than the table: its own
`profile.md`, MCP tools, the refused-calls block, and settings that lengthen a description
(`COMFY_URL` adds about 550 bytes to `generate_image`). The fixture is the source of truth; this
table is a dated copy.

### Timing the two modes on the host (M1.18)

Bytes are not seconds. `scripts/ab.mjs` times the real request for each mode on the model host. It
sends the same invented messages (`scripts/ab-workload.json`) in the order A, B, B, A, round after
round, then runs A against itself with the same schedule. The A/A gap is the noise floor, and a
difference only counts when it is larger. It reports the median time to first token and the
median total time per mode, with prompt tokens when the server reports them, and writes every row
to a JSON file. Run it on a quiet host: the dashboard's own calls to the same server add noise and
evict its cache.

```
# Check first: builds both variants, prints their sizes and the request count, sends nothing
node scripts/ab.mjs --a TOOL_DOCS_MODE=all --b TOOL_DOCS_MODE=core --dry-run

# The measurement. --url defaults to LOCAL_LLM_URL and --model to LOCAL_MODEL, both from .env
node scripts/ab.mjs --a TOOL_DOCS_MODE=all --b TOOL_DOCS_MODE=core --out ~/ab-tool-docs.json

# A shorter first look: one round, cold only (about 25 minutes)
node scripts/ab.mjs --a TOOL_DOCS_MODE=all --b TOOL_DOCS_MODE=core --rounds 1 --cache cold
```

The prompt cache is a choice, recorded on every row. The host reuses a kept prompt only when the new
request extends it exactly (`bench/h1-prefix.mjs`: 0.6 s to the first token against about 29 s). A
**cold** row puts a unique first line on the system block, so nothing kept can be reused. That is a
full prefill, what the first turn of every thread pays, and what `TOOL_DOCS_MODE` changes. A
**warm** row is the second turn of a thread: an unmeasured first request (the system block and a
short message), then the measured one, which is that request plus its reply plus the workload
message. The default, `--cache both`, measures both. Decide on cold. Warm should show little
difference between the modes; the report warns when warm is not clearly faster than cold, because
then the host did not reuse the prefix. The script cannot see what the host actually reused. It
records `cached_tokens` only when the server reports it.

The default run is 96 slots: 72 of them send `all`, because the A/A block is all A. With
`--cache cold` that is 97 requests and about 45 to 50 minutes on the Mini, most of it the 72
prefills of `all` at about 30 s each. `--cache both` adds a cold first turn and a cheap second turn
per slot, about an hour and a half. `--rounds 1` halves either. Any failed request stops the run
with no results file, and the results go to the temp folder unless `--out` says otherwise. A variant
can also be any other setting src/ reads (`--a KEY=VALUE`, repeatable; not the database, profile,
policy, settings or secrets paths) or a system block from a file (`--b-system file`). TTFT alone
does not settle LP6: `core` makes the model call `tool_help` before an unfamiliar tool, and
`node bench/tool-protocol.mjs lp6 --runs 2` measures that: 20 requests in each mode, followed through
`tool_help` to the first real call, scored on the right tool with usable arguments. It ends with a
verdict (switch, keep, or no answer) and lists every miss. No tool is run.

### Context windows

A provider may declare its context window (M1.19, 2026-12-14): `LOCAL_CONTEXT_WINDOW`, `FAST_CONTEXT_WINDOW`,
`VISION_CONTEXT_WINDOW`, `CLOUD_CONTEXT_WINDOW`, in tokens. Undeclared, the window is unknown and nothing changes:
every run compacts at `COMPACT_AT_TOKENS`, as before. Declared, a run on that provider compacts at

    min(COMPACT_AT_TOKENS, floor((window - reserve) * 0.75))

- **`reserve`** is the largest reply one step may ask for, `max(AGENT_STEP_MAX_TOKENS, LOCAL_DEEP_MAX_TOKENS)`,
  8,192 by default: the window holds the request and its reply.
- **0.75** is room for the estimate's error (characters / 4 is right for prose; JSON and code run nearer 3, a third
  more tokens than estimated) and for the two newest results, which are never stubbed whatever their size. A
  32,768-token window compacts at 18,432.
- **`COMPACT_AT_TOKENS` stays the ceiling.** A window says what fits, not what is worth resending on every step:
  more is more prefill on the model host and more of the run's budget (`RUN_TOKENS_PER_STEP`) each step. So a
  window only lowers the point. To let a big cloud window carry more, raise `COMPACT_AT_TOKENS` as well, and declare
  every local provider's window so the local ones still fit.
- **Which provider.** The one the step's request goes to first, picked as the walk picks it (`compactAtFor` in
  `src/router.ts`, sharing the walk's start): where the run moved (`stayOn`) if that provider may still carry the
  request and is available, else the first leg of its role's list, under the run's rail now, that is not cooling or
  broken. So a run that moved to the cloud and then read mail compacts for the local provider its next request goes
  to. Compaction only ever stubs, and only the run's own messages, so a move never reshapes the thread's prefix: a
  bigger window rewrites nothing, a smaller one compacts once.
- **Not foreseen:** a fallback inside one request, when the provider picked fails it. The next leg gets messages
  sized for the first; if they overflow its window, that is an ordinary failed call (the "no row matches" row
  above), and the walk goes on. A step that lands elsewhere moves the run, so its next step compacts for the new
  window.
- **Checked at load** (`parseContextWindow` in `src/compact.ts`): a value that is not a whole number, is over
  10,000,000, or leaves under 16,384 to compact at (the system block alone is about 12,200 tokens, in the table
  above) stops the boot with a message naming the setting. With the default reserve, the smallest window accepted
  is 30,038.
- `GET /api/providers` carries `contextWindow` on a provider that declares one. No screen shows it yet.

## Embeddings

Embeddings are not a role. They are reached directly, and they have their own rule.

- `EMBEDDINGS_URL` (empty by default) names any OpenAI-spec `/v1` server with `/embeddings`, with
  `EMBEDDINGS_MODEL` (default `nomic-embed-text`) and, if it needs one, `EMBEDDINGS_API_KEY`. Empty
  uses Transformers.js if it is installed, else keyword search.
- **Private text is embedded only by a local embedder** (M1.2). A memory not marked `cloud_safe`,
  meeting text, project and inbox chunks and every recall query get no embedder from an address that
  is not this home's. The caller then does what it does with no embedder: keyword search, or a row
  stored without a vector. Never sent.
- **Every vector carries its model's mark** (M1.12): a short hash of the model's name, stored with
  the vector. Changing `EMBEDDINGS_MODEL` used to leave every stored vector in place and compare
  them with the new model's queries, so ranking went quietly wrong. Now a vector made by another
  model scores 0 until it is embedded again, so a stale vector never outranks a fresh one.
  A vector stored before the mark has none and is still compared unless its length differs, so after a
  model change that keeps the length, re-embed those rows (projects: re-index with force).

## After changing a model, re-run the answer key

A new model, quantisation or server setting on any role changes how every run behaves, and the
tests in `test/` use stand-in models, so they cannot see it. Re-run the private answer key
(`npm run eval:answer-key -- /path/to/key.json`, `PLAN-open-work.md` SL6) on the model host and
compare it with the last baseline before trusting the change, at the same `--runs`. The report
names the configured model (`LOCAL_MODEL`), not what the server actually loaded, so a swap made
only on the model host without changing `.env` needs a note from you.

## Two rules for anything that talks to a model server

1. **Never hardcode a model id in a client.** Read it from config, so there is one place it can be
   wrong (see "A pinned server is only pinned if every client agrees" below).
2. **Send the thinking switch to a reasoning model.** A script, a curl or another machine talking to
   the standard server must carry `chat_template_kwargs.enable_thinking: false` too (see "`standard` is
   a reasoning model now" below). AgentSpine does it for you, per the model's profile.

---

# The worked example: an M4 Mac Mini on the LAN

Everything from here down is one real setup, and the measurements behind it. Yours will differ;
the arithmetic (what fits, what swaps, what a pinned server costs) is the part to reuse. Its
providers are: `standard` on :8080, `fast` on :8081 and `vision` on :8082, all `local`, and an
optional cloud provider for `deep`. The addresses below are invented (`10.0.0.9`); use yours.

> **Give the model host a static address.** On a DHCP lease the address can move, and each move
> turns every local call into a timeout with nothing in any log to say why.
>
> A hostname is not always the answer either: some routers give two Macs the same `Mac.lan`
> name, so an IP is the safer thing for the config to carry. If local calls ever start timing
> out, `arp -n 10.0.0.9` returning `(incomplete)` means the host is off or off the
> network, not that it moved.

Everything here runs on the **model host**, not on the machine running AgentSpine. The model host
is the machine behind the three `local` providers; AgentSpine never runs on it (see "A pinned server is
only pinned if every client agrees").

## What to run

Three pinned servers, each holding one model. Pinned, not shared, because a single server
holds one model resident and swapping costs more than a smaller model saves — see "Why separate
servers" below.

| port | model | size | role |
|---|---|---|---|
| 8080 | `mlx-community/Qwen3.6-35B-A3B-4bit-DWQ` | ~21GB | `standard` — the default. Provider `LOCAL_LLM_URL`, class `local` |
| 8081 | `mlx-community/Qwen3-4B-Instruct-2507-4bit` | ~2.3GB | `fast` (`FAST_LLM_URL`, `local`) — the escalation check, check-in sorting, the meeting whisper (Llama-3.2-3B until 2026-12-10; see "The fast tier" below) |
| 8082 | `mlx-community/Qwen3-VL-4B-Instruct-4bit` | ~2.9GB | `vision` (`VISION_LLM_URL`, `local`) — reads images attached to a message |

The first two run `mlx_lm.server`; the third runs **`mlx_vlm.server`**, which is a different
package in a different venv. See "Seeing" below for why it is a separate server rather than
another model name, and why it is not a rung on the same ladder as the other two.

~26GB of 32GB, against an `iogpu.wired_limit_mb` of **28672** — set at boot by
`/Library/LaunchDaemons/com.agentspine.wiredlimit.plist`, the only daemon setting it as of
2026-09-12.

**What a replacement for `standard` must be** lives in `MLX_FIT` (`src/config.ts`): MoE with 2.5-3.5B
active parameters and at most 20 GB of weights, measured as the sum of the repo's files (decimal GB, as
Hugging Face states it; the model in use measures 20.68 GB). The `model-releases` watcher runs
`mlx_fit_models` every 6 hours against `LOCAL_MODEL` and notifies when the newest mlx-community release
that fits changes. Active parameters are read from the `A<n>B` in the repo name; a name that does not
state them is not considered. A repo under 2 bits for each of the total parameters its name states is not
the model (a standalone MTP head measured 0.49 GB on 2026-12-17).

**There is less headroom than that arithmetic suggests.** Measured on the host with both
servers warm and nothing else running: 31GB used, under 1GB free, ~2.3GB already in swap.
MLX's allocations are *pageable*, not wired, so anything else wanting a few GB does not fail
— it silently pages the models out, and the next request pays the fault-in off SSD. Measured
on :8080 that costs **31–64s** against 0.21s warm. Treat this host as full; see
[IMAGE_GENERATION.md](IMAGE_GENERATION.md) for why image generation runs on the app host
instead.

**The fast tier is `Qwen3-4B-Instruct-2507-4bit` as of 2026-12-10.** It is the non-thinking
2507 release; the `Qwen3-4B-8bit` removed in July was the thinking one, which is why its tool
calls took 6.9s. Measured on this host against Llama-3.2-3B, with `bench/tool-protocol.mjs lp4`
(3 runs x 4 tasks) and `bench/ttft.mjs --tier fast` on a 12.1k-token system prompt:

| | LP4 correct (json / native) | unreadable replies (json) | s per task (json) | warm TTFT | first prose | decode, long prompt | footprint |
|---|---|---|---|---|---|---|---|
| Qwen3-4B-Instruct-2507-4bit | 12/12 / 12/12 | 6 of 39 | 3.0s | 368ms | 2.1s | 16.3 tok/s | 2.6GB |
| Llama-3.2-3B-Instruct-4bit | 3/12 / 0/12 | 27 of 48 | 5.2s | 251ms | 5.6s | 22.8 tok/s | 2.0GB |

Slower per token, faster per task: Llama spent 4.5s on the JSON wrapper before any prose and
needed more steps. One quirk: a bare one-tool request with native tools came back as an empty
message (19 tokens generated, no `content`, no `tool_calls`) on mlx-lm 0.31.3, although LP4's
native mode parsed every call. The loop uses the JSON protocol, so this does not bite today;
check it before switching to native calls.

**Cap the prompt cache on both text servers.** `mlx_lm.server` keeps up to 10 prompt KV caches
by default, and on mlx-lm 0.31.3 `--prompt-cache-bytes` is accepted but limits nothing, so the
cache grows until the host swaps. Measured 2026-12-10 with no cap: 8.4 of 9.2GB swap in use,
~17.5GB in the compressor, `footprint` 22GB for :8080. After adding `--prompt-cache-size 2` to
both text plists and reloading: 4.6GB swap and draining, 1.9GB compressed, :8080 at 20GB. Two
caches keep a thread's stable prefix warm (SPEC, "append-only prefix"); more only hold old
threads nobody returns to. `ps` RSS hides Metal memory: use `footprint <pid>` to see a server's
real size.

## `standard` is a reasoning model now — thinking must be turned off

`Qwen3.6-35B-A3B` replaced `Qwen3-Coder-30B-A3B` on 8080. It is a *reasoning* model: left to
itself it puts a chain of thought in `message.reasoning` and "Reply with exactly: OK" costs
**255 completion tokens** against the 30B's **2**. That is only slow. The failure that bites
is that AgentSpine's short structured calls — classification, titling, sizing — cap
`max_tokens`: the cap is consumed mid-thought and the reply arrives with **no `content` key
at all**. A caller written against the old 30B sees an intermittent *empty* answer, not an
error.

Every request to 8080 must therefore carry:

```json
{ "chat_template_kwargs": { "enable_thinking": false } }
```

AgentSpine sends this from `chat()` in `src/llm.ts` to every local endpoint (not to the
cloud tier — OpenAI 400s on unknown body fields). A chat template with no `enable_thinking`
switch, like Llama's on 8081, ignores the kwarg, so there is no need to send it selectively.
Anything else that talks to 8080 — a script, a curl, another machine — has to send it too.

Measured warm, with thinking off:

| | simple question | tool call | throughput |
|---|---|---|---|
| `Qwen3.6-35B-A3B-4bit-DWQ` (8080) | 0.97s | 1.28s | 28.0 tok/s |
| `Llama-3.2-3B-Instruct-4bit` (8081) | 0.60s | — | 37.0 tok/s |

So the tier argument below survives the swap: the 35B MoE is within ~25% of a dense 3B's
throughput, and `standard` stays the right default.

### The one place thinking may be turned back on ("local deep")

Built 2026-11-26, off by default (`LOCAL_DEEP_THINKING`), not yet measured on this host. A
task sized `deep` whose run is pinned local is served by this model with thinking off, the
same effort as an easy one. With the switch on, three calls of such a run send
`"enable_thinking": true` and a larger cap (`LOCAL_DEEP_MAX_TOKENS`, 8192): the first step,
the re-ask after an unreadable reply, and the step after a tool error. Everything else, and
every short structured call, still sends `false`.

What to measure before leaving it on: the seconds a `step-think` call adds over a `step` call
in `npm run timing`, and whether the builder and multi-part chat tasks finish more often. Two
things are handled in code and tested against a stand-in server (`test/local-deep.test.mjs`),
not against 8080: a reply that is all `reasoning` and no `content` (the cap ran out mid-thought)
is asked again with thinking off, and a `<think>…</think>` block that arrives inside the
content is removed before the reply is parsed or streamed to the screen.

## Running them by hand (to try it)

```bash
~/.venvs/mlx-lm/bin/mlx_lm.server --model mlx-community/Qwen3.6-35B-A3B-4bit-DWQ --port 8080 --host 0.0.0.0
```

```bash
~/.venvs/mlx-lm/bin/mlx_lm.server --model mlx-community/Qwen3-4B-Instruct-2507-4bit --port 8081 --host 0.0.0.0 --prompt-cache-size 2
```

(8081 was first started from a Python 3.9 path. The host's plist is the truth, so use the interpreter named in
`com.local.mlx-server-llama.plist`. Its label still says llama for history; the model is Qwen3-4B.)

Then on the AgentSpine machine:

```bash
# .env
LOCAL_LLM_URL=http://10.0.0.9:8080/v1
LOCAL_MODEL=mlx-community/Qwen3.6-35B-A3B-4bit-DWQ
FAST_LLM_URL=http://10.0.0.9:8081/v1
FAST_MODEL=mlx-community/Qwen3-4B-Instruct-2507-4bit
```

`npm run dashboard` prints the live tiers on boot, so what's actually running is never a
guess.

## Keeping them up (launchd)

These already exist on the model host as user LaunchAgents: two for the language tiers below, and a
third for the `vision` server on 8082 (its plist is described under "Seeing"). **The labels are `com.local.*`,
not `com.agentspine.*`.** An earlier draft of this doc prescribed the latter and they were never
created — so any `launchctl` command naming `com.agentspine.mlx-standard` fails with
`Unload failed: 5: Input/output error`, which only ever means *that plist path does not exist*.

| port | label | plist |
|---|---|---|
| 8080 | `com.local.mlx-server` | `~/Library/LaunchAgents/com.local.mlx-server.plist` |
| 8081 | `com.local.mlx-server-llama` | `~/Library/LaunchAgents/com.local.mlx-server-llama.plist` |

The 8080 job runs `mlx_lm.server` from a dedicated Python 3.12 venv, *not* Homebrew or the
system Python — see "Two Python stacks" below for why.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.local.mlx-server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/you/.venvs/mlx-lm/bin/mlx_lm.server</string>
    <string>--model</string>
    <string>mlx-community/Qwen3.6-35B-A3B-4bit-DWQ</string>
    <string>--host</string><string>0.0.0.0</string>
    <string>--prompt-cache-size</string><string>2</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>/Users/you/Library/Logs/mlx-server.log</string>
  <key>StandardErrorPath</key><string>/Users/you/Library/Logs/mlx-server-error.log</string>
</dict>
</plist>
```

8080 omits `--port` and takes the default; `com.local.mlx-server-llama.plist` is the same
shape with its own label, model, `--port 8081`, the same `--prompt-cache-size 2`, and log paths.

`KeepAlive{SuccessfulExit=false}` plus `ThrottleInterval` 60 means a model that *fails* to
load retries every 60 seconds forever rather than stopping. A bad edit here looks like
silence, not an error — always read the log after changing one.

To load or reload — `launchctl load -w` is the legacy form, and `kickstart -k` does **not**
pick up plist edits, because launchd caches the job definition in memory. Editing a plist
and kickstarting silently keeps running the old config. Use the full cycle:

```bash
launchctl bootout gui/$(id -u)/com.local.mlx-server
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.local.mlx-server.plist
```

```bash
tail -20 ~/Library/Logs/mlx-server-error.log
```

`/v1/models` lists the whole HuggingFace cache, not what is resident — every cached model shows
up on both ports. To find out what is actually loaded, send a one-token completion and read
the `model` field back; a resident model answers in under a second, a swap takes ~8s.

> **A LaunchAgent only runs while someone is logged in.** For a headless always-on Mini,
> either enable auto-login, or move these to `/Library/LaunchDaemons` with a `UserName` key
> — a daemon starts at boot with no session. Auto-login is simpler and, on a machine on your
> own LAN, usually the right trade.

Confirm both are answering:

```bash
curl -s http://10.0.0.9:8080/v1/models && curl -s http://10.0.0.9:8081/v1/models
```

## Seeing — the `vision` server on 8082

### Why it is a separate server and not a `model` field

Neither text server can read an image, and this is not a configuration problem to work around:

```
$ curl :8080/v1/chat/completions -d '{"messages":[{"role":"user","content":[{"type":"image_url",...}]}]}'
{"error": "Only 'text' content type is supported."}
```

`mlx_lm.server` refuses any non-text content part outright. And the standard tier could not
use one if it accepted it: the `Qwen3.6-35B-A3B-4bit-DWQ` conversion in the cache carries
**no vision tower**. Its `config.json` mentions `image_token_id` and `vision_start_token_id`,
which is misleading — the weight index has 1757 tensors and not one of them is under a
`visual.*` prefix. Every key is under `language_model.*`.

So images need a model that has eyes, in a server that speaks to it.

### Setting it up

`mlx-vlm` pulls a different dependency set than `mlx-lm` (a newer `transformers`, among
others). It gets its **own venv** so that installing it can never disturb the two servers the
whole system depends on — the same reasoning as the MFLUX venv:

```bash
python3.12 -m venv ~/.venvs/mlx-vlm
~/.venvs/mlx-vlm/bin/pip install mlx-vlm
```

```bash
HF_HUB_DISABLE_XET=1 ~/.venvs/mlx-vlm/bin/python -c \
  "from huggingface_hub import snapshot_download; snapshot_download('mlx-community/Qwen3-VL-4B-Instruct-4bit')"
```

> `HF_HUB_DISABLE_XET=1` is not optional here. The default Xet CDN path failed partway
> through this download with a middleware error; the plain path worked first time.

```bash
~/.venvs/mlx-vlm/bin/python -m mlx_vlm.server \
  --model mlx-community/Qwen3-VL-4B-Instruct-4bit --port 8082 --host 0.0.0.0
```

Then, on the app host:

```bash
# .env
VISION_LLM_URL=http://10.0.0.9:8082/v1
VISION_MODEL=mlx-community/Qwen3-VL-4B-Instruct-4bit
```

Leave `VISION_LLM_URL` empty and an attached image is **refused with a plain message**
rather than silently dropped. This differs from `FAST_LLM_URL` on purpose: a missing fast
tier costs a slower answer, while a missing vision tier would mean answering a question about
a picture nobody looked at.

`chat_template_kwargs` is accepted and ignored by this server, so the `enable_thinking:false`
that `llm.ts` sends to every local endpoint needs no special case.

### Resolution is the whole performance story

A Qwen3-VL prompt grows with the image's pixel count. Measured on this host, one 3840x2160
photograph, same question:

| longest edge | prompt tokens | wall time |
|---|---|---|
| 3840 (untouched) | — | **81.3s** |
| 1280 | 904 | 6.7s |
| 1024 | 600 | 5.0s |
| 768 | 360 | 3.6s |

The descriptions did not get vaguer as the image got smaller — the 768px pass named the lake.
So AgentSpine downscales to `VISION_MAX_EDGE` (default **1024**) with `sips` before sending,
caches the downscaled copy beside the original, and keeps the original for display. Without
this the feature is unusable and looks like a slow model rather than an oversized input.

Note that `sips -Z` **enlarges** an image that is already smaller than the target, so the
dimensions are checked first; skipping that check quietly quadruples the prompt tokens of
every small screenshot.

### Memory, and the fault-in

2.9GB resident, 3.4GB peak — it fits beside the other two. Measured behaviour with all three
up:

| | |
|---|---|
| warm vision call (1024px) | 3.8s, stable across calls |
| first call after a long idle | up to 19s |
| :8080 between vision calls | 0.35s — unchanged |
| swap growth across a session of image turns | none |

The first vision call after the server has sat idle pays a fault-in, because MLX allocations
are pageable and the 35B next door is 21GB. It is the same effect [IMAGE_GENERATION.md]
documents for MFLUX, but far smaller — 19s against 64s — because this model is 2.9GB rather
than a whole pipeline. Critically, it does **not** push the 35B out: :8080 answered in 0.35s
between image turns throughout.

### HEIC

Phone photographs are HEIC, and Pillow — which `mlx_vlm` decodes with — cannot read it
without `pillow-heif`. AgentSpine converts on upload with `sips` (~180ms), which macOS
already ships, so nothing downstream ever sees a HEIC. A host without `sips` refuses the
upload by name instead of failing inside the model server.


## Models to remove

Measured on this host, warm:

| model | simple question | tool call | throughput | verdict |
|---|---|---|---|---|
| `Llama-3.2-3B-Instruct-4bit` | 0.60s | 1.0s | 39.1 tok/s | replaced as the fast tier 2026-12-10 by Qwen3-4B-Instruct-2507; still cached |
| `Qwen3-Coder-30B-A3B-Instruct-4bit-DWQ` | 0.82s | 1.4s | 32.7 tok/s | superseded 2026-09-08 by the 35B; deleted 2026-12-30 |
| `Qwen2.5-Coder-14B-Instruct-8bit` | 1.35s | 6.6s | **5.6 tok/s** | ~~remove~~ — deleted **2026-09-12**; this doc wrongly claimed 2026-07-31, see below |
| `Qwen3-4B-8bit` | 1.57s | 6.9s | 12.8 tok/s | ~~remove~~ — deleted 2026-07-31 |
| `Qwen3.5-4B-8bit` | — | — | — | ~~broken~~ — deleted 2026-07-31 |

- **`Qwen2.5-Coder-14B-8bit`** is about six times slower than the 30B *and* less capable.
  A dense 14B at 8-bit is ~15GB of weights and memory-bandwidth bound; the 30B MoE only
  activates ~3B parameters per token. There is no task where the 14B is the right answer.
- **`Qwen3-4B-8bit`** is a *thinking* model — it emits `<think>` blocks, which is why its
  tool calls take 6.9s against the 30B's 1.4s. Fine for chat, wrong for a "fast" tier.
- **`Qwen3.5-4B-8bit`** failed with `Model type qwen3_5 not supported` — the `mlx-lm` on the
  system Python predated that architecture. That is now fixed by the 3.12 venv below, but the
  model was deleted rather than kept.

The two 4B models went on 2026-07-31. **The 14B did not** — this doc said it had, and it was
wrong for six weeks; see "A pinned server is only pinned if every client agrees" below. It was
actually deleted on 2026-09-12, reclaiming 15GB.

As of the 2026-09-12 snapshot the cache held exactly three models (the vision model on 8082 was
added after this and is not counted): `Llama-3.2-3B-Instruct-4bit` (1.7GB),
`Qwen3-Coder-30B-A3B-Instruct-4bit-DWQ` (16GB, the one-line revert), and
`Qwen3.6-35B-A3B-4bit-DWQ` (19GB, the `standard` tier) — 37GB total, verified 2026-09-12.

**The 30B was deleted on 2026-12-30**, reclaiming 16GB, so going back to it is no longer a
one-line revert: download it again first, then change `--model` in the 8080 plist and
`LOCAL_MODEL` on the AgentSpine host.

**`Qwen3.6-35B-A3B-4bit-DWQ` is the `standard` tier as of 2026-09-08.** The reasoning
behaviour that made it look unusable — a `message.reasoning` field, 255 completion tokens to
say "OK", and a missing `content` key when `max_tokens` is small — is switched off at the
chat template with `chat_template_kwargs.enable_thinking: false`, not worked around by
budgeting generously. See "thinking must be turned off" above.

Models live in `~/.cache/huggingface/hub`; remove with
`huggingface-cli delete-cache`, or delete the `models--mlx-community--<name>` directory.

## A pinned server is only pinned if every client agrees

**`--model` is a boot default, not a constraint.** `mlx_lm.server` loads whatever model a
*request* names, evicting the incumbent. So a client naming a different id silently re-points
the tier, and the plist keeps looking correct the whole time.

This is not hypothetical. Between 2026-08-13 and 2026-09-08, :8080 served
`Qwen2.5-Coder-14B-Instruct-8bit` — the 5.6 tok/s model this doc had already declared deleted
— continuously, because a stale second AgentSpine checkout was running on the model host with
a hardcoded `PRIMARY_MODEL` and calling `127.0.0.1:8080` every 15 minutes. The standard tier
ran at roughly a sixth of its throughput for 26 days. Nothing alerted, because the port kept
answering 200.

Two rules follow:

1. **Never hardcode a model id in a client.** Read it from config, so there is one place it
   can be wrong. This applies to anything new pointed at these servers — including the image
   service in [IMAGE_GENERATION.md](IMAGE_GENERATION.md).
2. **Never run AgentSpine on the model host.** That is what put a stale client on loopback.
   The stale `~/agentspine` copy is not a git checkout and is managed by nothing.

To check what a tier is *actually* serving rather than what it was launched with:

```bash
curl -s http://10.0.0.9:8080/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model":"mlx-community/Qwen3.6-35B-A3B-4bit-DWQ","messages":[{"role":"user","content":"hi"}],"max_tokens":1,"chat_template_kwargs":{"enable_thinking":false}}' \
  | python3 -c "import json,sys; print(json.load(sys.stdin).get('model'))"
```

Note that `GET /v1/models` will **not** tell you this — it lists the whole local HuggingFace
cache, not the resident model, so every port reports every model it could load.

## Two Python stacks

The two language servers (8080 and 8081) were once deliberately run on **different Python installs**, and the reason is still load-bearing; the table is the history:

| port | interpreter | mlx-lm |
|---|---|---|
| 8080 | `~/.venvs/mlx-lm/bin/python` — Homebrew Python 3.12.13 | 0.31.3 (mlx 0.32.0, transformers 5.14.1) |
| 8081 | ~~`~/Library/Python/3.9/bin` — Apple CommandLineTools Python 3.9.6~~ | 0.29.1 → **0.31.3** |

**8081 is no longer on 0.29.1.** As of 2026-09-08 both ports report
`system_fingerprint: 0.31.3-0.32.0`, so 8081 has been moved off Python 3.9 — the split below
is history, not current state. Confirm the plist's interpreter path on the host before
relying on either row.

Python 3.9 is a **hard dead-end for modern Qwen architectures**, and the failure is not
obvious. `Qwen3.6-35B-A3B` needs arch `qwen3_5_moe`, which first appears in mlx-lm 0.30.7;
every mlx-lm ≥ 0.30 requires `transformers>=5.0.0`; and transformers 5.x requires Python
≥ 3.10. So on 3.9, `pip install -U mlx-lm` silently resolves back to 0.29.1 and you are left
staring at `Model type qwen3_5_moe not supported` with an "up to date" install.

Do not upgrade the 3.9 site-packages to fix this — add models to the 3.12 venv instead, and
migrate 8081 to the same venv if it ever needs a post-3.9 architecture.

## Why separate servers (two language roles; vision is a third)

```
alternating between two models on one server .... 1.7s to reach the 3B, 7.9s to reach the 30B
staying on one model ........................... 0.6s
```

`mlx_lm.server` keeps one model resident. Routing a simple question to the small model
saves ~0.2s of generation and then pays ~8s to switch back — on one server, tier routing is
*worse than not routing*. Two pinned servers never swap.

And this is why sizing in `src/dispatch.ts` is a regex rather than a model call:

```
answer on standard, direct ..... 873ms
answer on fast, direct ......... 684ms
classifier round-trip .......... ~800ms
```

A classifier costs four times what the cheaper model saves. Automatic routing earns its
keep *escalating* to the cloud tier for genuine judgment calls — a quality decision worth
its latency — not economising on speed.

## If you skip all of this

Leave `FAST_LLM_URL` empty. The fast role resolves to standard, sizing becomes a no-op, and
everything works exactly as it does today. Nothing here has to be switched on. Leave
`VISION_LLM_URL` empty and attached images are refused; leave `OPENAI_API_KEY` empty and there is no
cloud provider, so the only list is `standard` and nothing can leave the machine.
