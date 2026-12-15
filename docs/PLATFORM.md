# Platform: several people, any model, a small core with add-ons

**Status: design only. Nothing here is built.** Proposed 2026-12-13. The work list, with who does each task,
is `PLAN-open-work.md` section 22; this file is the design it builds toward and the reasons behind it. Several
choices here reopen settled rules. They are listed in section 13 and nothing that depends on one starts until
it is decided.

## 1. What changes and what does not

Four goals, from the request that started this:

1. **Several people on one install**, each with their own threads, memory, mail, policy and approvals, and a
   real sign-in.
2. **Any model behind it**: a bigger on-premises server shared by everyone, or a cloud model, chosen by whoever
   runs the install (and, where allowed, by each person).
3. **A small generic core.** What was built for one person's life (meetings, heads-up, Instagram, the build
   loop and the rest) becomes add-ons that an install switches on.
4. **Something people can download and run**, not a clone they have to understand.

One promise sits over all four: **the first install keeps everything it has today.** With every first-party
add-on switched on, the tool list, the routes, the background jobs, the screens and the stored data are the
same as before. Section 9 says how that is checked by a test and not by memory.

Not goals: sharing data between people (shared projects, a team inbox), a hosted service, Windows as a
server, and encryption beyond the disk. A plugin marketplace is not in the first version; section 9 says
what it would take and in what order. Section 15 has the full list.

## 2. What the code is today (the facts this design rests on)

Surveyed 2026-12-13. File names are exact; line numbers move, so few are given.

- **One process does almost everything.** `src/server.ts` (about 3,060 lines) serves the API, two SSE streams
  and the web client, and runs sixteen `setInterval` sweeps (two more start at module level in
  `src/stall.ts` and `src/events.ts`) (outbox, heads-up, check-in, inbox sort, watches,
  Instagram, social, due cards, prune and others). Routing is one `handle()` function: an if-chain over about
  200 routes, with the auth check done once before the chain.
- **Identity is one shared secret.** `DASHBOARD_TOKEN` is compared with `!==` and accepted in a header or a
  `?token=` query on every route. Every device, the share extension and the web client hold the same token.
  There are no accounts, sessions, cookies or per-device revocation. `/images/*` is served with no token.
- **One database handle.** `new DatabaseSync(DB_PATH)` in `src/memory/store.ts` is the only connection. About
  40 modules import it and create their own tables at import time: roughly 70 tables, none with an owner
  column. Schema changes are 63 ad hoc `ALTER TABLE` sites with no version table. SQLite access is
  synchronous, so a slow query stalls the whole process.
- **Policy and paths are process-wide.** `loadPolicy()` takes no argument and has 43 call sites, many in
  timers with no request in scope. `process.loadEnvFile()` in `src/config.ts` reads `.env` from the working
  directory, and about 230 settings, keys included, come from the environment. Most paths can be overridden by an environment variable (the tests use
  `SPINE_DB_PATH`, `POLICY_PATH`, `MODES_PATH`, `ATTACHMENTS_DIR`, `AGENTS_DIR`, `GOOGLE_TOKEN_PATH`); a few
  cannot (`goals.md`, `inbox-rules.md`, `watch-list.md`, `images/`, site audits, the `docs` fallback, and
  `drafts/`, which resolves against the working directory). Credentials are one file per service under
  `~/.config/agentspine`.
- **Process-wide state keyed by small run numbers**: the local-only pin set (`src/sensitivity.ts`), stop
  controllers, event buffers, the harness's live map, the model queue (`src/queue.ts`), the default write
  folder, one browser, one live meeting, one embedder.
- **Tier, endpoint and privacy class are the same thing.** There are four tiers (`fast`, `standard`, `deep`,
  `vision`). "Private" is enforced as "never the tier named `deep`", and the token caps count rows where the
  tier is `deep`. Nothing checks that the `standard` endpoint is actually local. Three calls go round the
  router (`src/meetings/extract.ts` with its own base URL, spoken replies in `src/senses/voice.ts`, image
  generation), and `src/memory/rag.ts` embeds whatever it is given at whatever `EMBEDDINGS_URL` points to.
  The pin governs model routing only: a pinned run can still put private text in a web search, a page
  address or a remote MCP call's arguments, where `src/outgoing.ts` looks only for card numbers and secrets.
  A cap breach is a stop, on purpose (`src/cloud-cap.ts`: "not a failure to route around"). A 429 is retried
  on the same endpoint, and the streaming path drops the response headers.
  Tool calls are JSON in the reply text, not the provider's tool-call field, so any chat model can drive the
  loop.
- **Features are wired into the core by hand.** Tools are a 49-line import list in `src/tools/index.ts`, which
  is a gate file. Routes are inline in `server.ts`. A new web page needs four hand-synced edits, and the
  iPhone and Mac apps each have their own list. The core imports features: `runner.ts` imports heads-up,
  learning, recipes and projects; `today.ts` reads five features; the outbox reads quiet hours from
  `src/headsup/prefs.ts`; an SSRF-safe fetcher used by four features lives in `src/headsup/research/net.ts`.
  Meetings and knowledge import each other.
- **Some features belong to the machine, not the person**: Apple Contacts, Mail, Notes, Messages and EventKit
  through the logged-in Mac session; the server's microphone; a logged-in Chrome; declared shell commands and
  git in folders on the host.
- **The guards are static and name fixed files.** `test/architecture.test.mjs` and `src/protected-paths.ts`
  pin which files may hold the Google write token and the social tokens, which tools may write files or run
  commands, and which control files no tool may write. Code loaded from somewhere else is outside those scans.
  The protected list does not include the router, the tiers, `src/llm.ts`, `src/memory/rag.ts`, the caps,
  `src/http-guard.ts`, `src/server.ts` or `src/tools/web-read.ts`, so the privacy rail and the auth check are
  outside the "a smaller model stops here" rule today.
- **Two holes that exist now, in solo mode** (found by the review of this design, 2026-12-13). `web_read`
  and the browser tool accept any URL scheme: with an empty `navigateAllowlist` (documented as "any domain")
  a `file://` address has no host, passes both checks and returns the file's text, token files included.
  And the browser attaches to a logged-in Chrome on port 9222 whenever one answers, by default
  (`BROWSER_MODE` is `auto`); that choice is an environment variable, not policy.
- **There is no flag for workplace material.** `runs.work_private` means "written with private context". The
  rule that workplace material never reaches a third party is kept only by the one private pin.

## 3. The shape: a hub in front of one spine per person

```
  browser / iPhone / Mac / share extension / desk device
                      │  HTTPS, one address
                      ▼
        ┌────────────────────────────────┐
        │              HUB               │  accounts, sign-in, sessions, device pairing,
        │  (new, small, no model calls)  │  routing, who-goes-next for shared models,
        └───────┬──────────┬─────────────┘  push delivery, instance settings
                │          │   private channel + per-spawn secret
        ┌───────▼───┐  ┌───▼───────┐
        │  SPINE    │  │  SPINE    │   today's server, unchanged in kind:
        │  home A   │  │  home B   │   one person's loop, broker, scheduler, database
        └───────┬───┘  └───┬───────┘
                └────┬─────┘
                     ▼
        model providers (on-prem server, cloud), shared services (speech, images)
```

Words used from here on:

- **Instance**: one installation, one hub, one data folder.
- **Home**: everything one person owns, in one folder (section 4). One account has one home.
- **Spine**: the server process that exists today, started against one home.
- **Hub**: a new front process. It knows who people are. It never opens a home's database and never calls a
  model.
- **Plugin**: code that adds tools, routes, jobs, tables, settings and screens: first-party or the owner's own
  in the spine's process, anyone else's in a process of its own (section 9).
- **Connector**: an MCP server, as today (`docs/MCP.md`).
- **Provider**: a model endpoint with a declared privacy class (section 7).

Three ways to run it, all the same code:

1. **Solo.** One spine, no hub, `npm run dashboard`, guarded by the token or by loopback. This is today, it
   stays, and it is what the tests start.
2. **Hub.** The hub plus one spine per person, on a Mac or a Linux box.
3. **Packaged.** Either of the above from an installer or an image (section 11).

The spine has exactly one way of being called: a shared secret, or loopback with no secret. In hub mode the
hub holds that secret, freshly made for each spawn. So the people layer is added in front of the spine and the
spine's own guard is not forked into two kinds.

### Why a process per person and not an owner column

The earlier decision (PLAN-open-work section 11, 2026-11-24) leaned to "one SQLite file per user rather than a
`user_id` on every table". The survey supports that and goes one step further, to one process per person:

- An owner column means a `WHERE` on about 70 tables created in about 40 files, two full-text indexes rebuilt,
  and every query reviewed. One missed clause is one person reading another's mail. This project's security
  habit is the opposite: make the wrong thing impossible to express, then pin it with a static test.
- One database file per person inside one process still leaves the 35 argument-less `loadPolicy()` calls, the
  timers with no request in scope and the process-wide state in section 2. Carrying "who is this for" to all
  of them, by hand or with `AsyncLocalStorage`, touches most of `src/` and fails silently when a callback loses
  its context.
- One process per person needs far less from the existing code, but not nothing. Every path has to derive
  from one folder (the tests already run the server that way, one variable at a time). The environment has
  to be per person too: a spine that reads the owner's `.env` inherits the owner's cloud key, search key,
  Chrome address and bind host. And several things follow the operating-system user, not the folder: `~` in
  a policy's folders, macOS privacy grants (one grant to `node` covers every spine), the EventKit helper,
  notifications shown on the host's screen, and the default ports. Section 5 deals with each.
- Synchronous SQLite stops being shared, a crash or a hung tool takes down one person, and each person's
  process can run in its own time zone (`TZ`), which makes quiet hours, daily caps and "the local day" per
  person without touching the arithmetic.

The costs, stated plainly:

- **Memory.** Each spine is a Node process. Measured 2026-12-13 with `bench/spine-footprint.mjs` (M0.6) on the
  MacBook (M3 Pro, Node 26, three starts each, 30 s idle first): **about 186 MB resident when idle**, flat
  while idle (174 to 188 MB across starts), and **about 0.4 to 0.5 s from starting the process to the first
  answer** from `/api/status`, with an empty database and with a copy of the MacBook's small development
  database (0.6 MB) alike.

  The same day on the 16 GB Mini (host line `Apple M4, 16 GB`, Node v26.3.0, three starts each, 30 s idle
  first), beside the live dashboard, against a copy of its real database (`spine.db`, 81,154,048 bytes on
  disk, 76.0 MB as the bench's vacuumed copy) and against an empty one:

  | | first answer, median | at first answer | idle RSS, median (max) |
  |---|---|---|---|
  | MacBook, 0.6 MB database | about 0.4 to 0.5 s | | about 186 MB (188) |
  | Mini, real database | 633 ms | 200 to 204 MB | 158 MB (159) |
  | Mini, empty database | 609 ms | 202 to 203 MB | 114 MB (202) |

  The real database changes neither the size at the first answer nor the time to it (24 ms in the
  medians). The Mini's idle column is not a smaller spine: that host was swapping (7.1 of 8 GB of swap
  used, about 5 GB of memory holding compressed pages), and RSS leaves out what macOS has compressed, so
  idle readings scattered from 67 to 202 MB and fell within a run. One more start on the real database,
  read with `footprint` (which counts compressed pages), held at **165 MB** while its RSS fell from 165 to
  49 MB. The live dashboard read the same way: 57 MB RSS, 131 MB footprint. The bench samples RSS, so on
  a host under pressure read its first-answer figure, not its idle one.

  **How many fit on the Mini.** Planning size 200 MB a spine (every start reached it; idle settles near
  165 to 186 MB). Of 16,384 MB, hold 4,096 MB for macOS (an assumption: 2.5 GB was wired when measured,
  and the rest of the system needs room besides) and 512 MB for the live dashboard (131 MB idle, with room
  for its own runs). That leaves 11,776 MB, and 11,776 / 200 = 58 idle spines. Busy runs were not
  measured, so hold another 4,096 MB for them and the hub (a few at once, a headless Chrome at a few
  hundred MB among them): 7,680 / 200 = 38. So memory allows a few dozen spines, well past a household;
  the model host's throughput, not this host's memory, decides how many can be busy at once. Both counts
  assume the Mini serves only spines. As used on 2026-12-13, with desktop apps open beside the dashboard,
  its memory was already full and deep into swap, so there was no free room at all until those close.
- **A new moving part.** The hub proxies streams, starts and restarts spines, and arbitrates the model.
- **No shared data.** Two people cannot share a project without a design that does not exist yet. That is
  deliberate for the first version.
- **Same operating-system user.** This is the tightest constraint and section 5 is about it.

## 4. A home

```
<data root>/
  instance/
    hub.db              accounts, sessions, device tokens, invites, hub audit log
    instance.json       providers, the policy ceiling, which plugins exist here, host-bound grants
    secrets/            instance keys: APNs, Web Push, shared provider keys           (0700, files 0600)
  homes/<home id>/
    spine.db
    policy.json  modes.json  profile.md  goals.md  inbox-rules.md  watch-list.md  meeting-moves.md  agents/
    settings/<id>.json  one settings file per plugin, checked against its schema (section 9)
    secrets/            this person's tokens: Google read and write, social, their own provider keys
    attachments/  inbox/  images/  drafts/  backups/  files/  meeting-audio/  site-audits/
```

Rules:

- One variable, `AGENTSPINE_HOME`, decides every path. The existing per-path variables still win, because the
  tests and the first install use them. With nothing set, the layout is exactly today's, so nothing moves on
  an existing install until its owner runs the migration (section 12).
- The home id is random, not the username, so renaming a person renames nothing on disk.
- New rows store paths relative to the home. Old rows with absolute paths are read as they are.
- The control files keep their rule: no tool may write `policy.json`, `profile.md`, `goals.md`, `modes.json`,
  `meeting-moves.md` or `agents/*.md`. The rule has to follow the home, because today the list in
  `src/protected-paths.ts` names files relative to a checkout and would not cover a home somewhere else.
- A second rule is new: **no tool may read or write anything under the data root outside its own home**, for
  every tool that takes a path or an address, whatever the policy says.
- Inside its own home a tool still may not touch `spine.db`, `settings/` or `secrets/`. They join the
  control files. Settings change from a person's click, as policy does.

## 5. Isolation: what is promised and what is not

Every spine runs as the same operating-system user. The operating system therefore puts nothing between one
home and another. The separation is real only because of five things, and each is a piece of work:

1. **A model can only touch the disk, the network and the host through broker tools.** That is true today and
   stays the foundation.
2. **An instance ceiling that a person can only narrow.** The ceiling is in `instance.json`, which only the
   instance owner edits, on the host. It needs its own function and cannot reuse
   `src/projects/narrow-policy.ts`: that overlay covers some keys and passes every other one through
   unchanged (declared commands, MCP servers, meetings, voice), and an overlay that says nothing means "no
   change". A ceiling has to deny by default: a key the ceiling does not grant is dropped from the home's
   policy, and "none" must be expressible where an empty list means "any" today.
3. **A spine's environment is built, not inherited.** In hub mode the supervisor starts a spine with an
   explicit short list (`PATH`, `HOME`, `TZ`, the home, the port, the secret) and the spine does not read a
   `.env`. Anything of the owner's reaches a member only because `instance.json` grants it. Guard floors and
   feature ceilings (the `.env` rule in `src/modes.ts`) live in `instance.json`, never in a file a person or a
   tool can write.
4. **Host-bound capabilities are granted by name.** Anything that acts as the host's own user is off for
   everyone except the homes the owner names: declared commands and git (`run_command`, `git_write`), file
   folders outside the home (`~` in a member's policy means their home, not the host user's), the Apple tools
   and `mac_control`, attaching to a logged-in Chrome, the server's microphone, notifications on the host's
   screen, and MCP servers started as local programs. The default ceiling for a member allows none of them.
5. **The browser is a path tool and a network tool at once.** Browser mode becomes a policy key the ceiling
   can force to headless with a profile inside the home. `web_read` and the browser accept `http` and `https`
   only. The rule "a member cannot reach loopback or private addresses" has to be enforced inside Chrome, on
   every request including redirects, because Chrome resolves names itself and a host-name check before
   navigation does not survive a redirect or a rebound name.

**Separate system users, as an option (decision D20).** The review of this design argued for running each
member's spine as its own operating-system user. Members have no host-bound tools, so they need no login
session. File permissions then do what points 2 to 5 do by care: another home is unreadable, `~` is the
member's own, privacy grants are separate. It is ordinary on Linux and in a container. On a Mac it needs a
LaunchDaemon per member and an administrator password at install. The points above are needed either way,
because the owner's own spine still runs as the owner.

What is not promised:

- **Whoever controls the host can read everything.** The instance owner has the disk. This matches the
  decision of 2026-11-21 that protection is disk encryption and AgentSpine adds none of its own. A multi-user
  install has to say this to the people who join it, in the invitation.
- **An administrator is not a superuser inside the app.** No hub or spine route returns another person's
  content, including to the owner. But see the line above.
- **In-process plugins are not sandboxed**; out-of-process ones are separated only as far as section 9 says.

A container per spine is not part of this design. "Docker workspace containers" is in "Not doing" and this
does not reopen it.

## 6. Signing in

All of it is in the hub, with `node:crypto` and `node:sqlite` only. `src/` keeps two runtime dependencies.

- **Accounts**: username, display name, role (`owner`, `admin`, `member`), state, home id. Passwords are
  hashed with scrypt and a per-account salt. There is no open registration: the owner or an admin makes a
  single-use, expiring invitation link. There is no email, so no mail server is needed; a reset is a link an
  admin issues, and a locked-out owner runs a command on the host.
- **First run**: with no accounts, the hub prints a one-time setup code to its log. The setup page needs it to
  create the owner. Without that, the first stranger on the network to open the page would own the install.
- **Browser sessions**: a random token in a cookie that scripts cannot read (`HttpOnly`, `Secure`,
  `SameSite=Lax`, host-only). The hub stores only a hash. State-changing requests also pass the origin check
  that `src/http-guard.ts` already implements, generalised. This removes the token from `localStorage` and from
  `?token=` URLs in the page: images, audio and event streams from the same origin carry the cookie on their
  own.
- **Devices** (iPhone, Mac, share extension, desk device, command line): a signed-in person presses "Add a
  device", gets a short single-use code and a QR code, and the device exchanges it for its own token. Tokens
  are named, listed, scoped and revocable one at a time. The apps keep sending a header, as now.
- **Lock-screen approvals** keep their narrow single-use tokens (`confirmations.token`, the heads-up answer
  token). Their routes gain the home id in the path so the hub can route a request that carries no session.
  This is the one place the hub picks a spine from the request, so it is fenced: the hub forwards a
  sessionless request only for two exact method-and-path shapes, only with a non-empty narrow token, and
  marks it "approval only"; the spine then accepts nothing but a valid narrow token on it. Today's code
  would not be safe here: with no narrow token present, `server.ts` falls through to the general token
  check, and the hub attaches that general token to everything it forwards.
- **Throttling** is per account first. Behind `tailscale serve` every request arrives from 127.0.0.1, so
  per-address limits are one bucket today; the hub trusts a forwarded address only from a proxy the owner
  names.
- **Transport**: a hub that listens beyond loopback needs HTTPS, its own or a proxy's, or an explicit flag
  that says the owner accepts plain HTTP on a private network.
- **Not in the first version**: passkeys, one-time codes, single sign-on. Passkeys and one-time codes fit the
  two-dependency rule and come next. Single sign-on is a separate decision.

Every number here (session lifetime, code lifetime, lockout steps) lives in code with a test, as the rule says.

## 7. Models: providers, roles and privacy classes

Three separate ideas replace "tier = endpoint = privacy class":

- A **role** is what the code asks for: `fast`, `standard`, `deep`, `vision`, and the non-chat roles
  (embeddings, speech to text, text to speech, images). The code keeps asking for roles.
- A **provider** is where a role is served: a base URL, a kind of API, a key if it needs one, how many
  requests it takes at once, whether a run should hold it between steps, and a **privacy class**.
- The **privacy class** is `local` (hardware the instance owner controls) or `cloud` (anyone else).

The rail is then stated on the class, not on a tier's name:

> Private content may be sent only to a provider whose class is `local`, or to a `cloud` provider that this
> home has accepted for that kind of content. If no such provider serves the role, the call is refused. It is
> never sent somewhere else instead.

- "Private content" keeps its meaning: a run pinned by `src/sensitivity.ts`, a project run, a memory without
  `cloud_safe`, and so on.
- **Workplace material needs a flag it does not have.** Today it is protected only by the same pin as
  everything else, so "accept a cloud provider for meetings" would send workplace meetings there and break
  the standing rule. Before any acceptance exists, a project (and so its meetings and sources) can be marked
  "never leaves", which no acceptance unlocks. On the first install every existing project starts marked,
  and a new project starts marked too (built 2026-12-13, M1.4: the mark is a flag beside the sensitivity,
  checked before acceptance is asked; a person unmarks a project with one click).
- **The non-chat roles go through the same rail** (M1.2): embeddings, speech, images and any direct address
  are classed by their address (an address of this home's own, a home name only once it looked up to one, is
  `local`; anything else is `cloud`; since M1.15 B2 a host is not trusted for being some provider's), and private
  text sent to a `cloud` one is refused, not sent.
- **Acceptance** is per home, per provider and per kind of source (mail, calendar, files, meetings, project
  sources, memories, and since C7 on 2026-12-14 the profile and descriptions of images a person shared), off by default, recorded with its date in the home's policy by a person's click and
  never by a tool. This is the per-source opt-in that PLAN-open-work A5 proposed. With nothing accepted, the
  behaviour is today's. Built (M1.10, `src/acceptance.ts`): `policy.acceptance` is provider -> kind -> `{ at, host }`.
  The host is the provider's address when it was accepted (M1.15): an entry whose host is not where the provider
  points now, or that has none, reads as not accepted, so moving `CLOUD_LLM_URL` to another company carries nothing over.
  A run's content carries every kind it has read, and a cloud provider takes it only when the home accepted
  that provider for all of them; content that cannot say its kind is never accepted, and a direct endpoint
  (embeddings, speech, images, meeting extraction) is never an accepted provider.
- **A home with only cloud providers** has two honest states. Either the person accepts a provider for some
  kinds of private content and the agent works with those, or they do not, and the tools that return private
  material say why they are unavailable. What cannot happen is the old accident where pointing
  `LOCAL_LLM_URL` at a cloud address sent everything there under the name "local" (closed 2026-12-14, M1.15
  B2: that provider's class follows its address, so it is `cloud`).
- **Every call that sends text or audio goes through the rail**, including the three that go round the router
  today, embeddings, vision and speech. Embedding a memory that is not `cloud_safe` at a cloud endpoint is
  the same leak as chatting about it.
- **Tool arguments are a way out too.** A pinned run can put private text in a search query, a page address
  or a remote connector's arguments. The rail has to cover any tool that declares outgoing text to a
  destination that is not local, when the run is pinned. Connectors that need a sign-in (D17) wait for this.
  Built 2026-12-14, log-only (M1.3, `src/outgoing-rail.ts`): every tool declares where its argument text goes, in
  one table (`OUTGOING`, or `Tool.outgoing` for an MCP tool): a destination (a URL, whose host decides local, or a
  service's name, never local) and the fields that go, or `none` with the reason, or `exempt` with the reason (a push,
  B6; image generation, which puts the model rail on its prompt itself; Instagram, approved word for word). The broker
  asks before a call is decided: when the root run is pinned, the call sends text, and the destination is neither
  local nor the host of a provider accepted for every kind the run holds (never, when sealed), a chat turn's call goes
  to the confirmation queue whatever would have let it skip (auto-approval, trust, a schedule's pre-approval), with
  every field shown whole on the card, and any other run's call is refused with a reason the model can work around.
  An undeclared tool, or a declaration that throws, counts as sending every string argument somewhere unknown. With
  `OUTGOING_ENFORCE` off (the `.env` value; not the D3 dial, which was already On) the decision is only written to
  `outgoing_asks`, local, with field names and lengths and the run's kinds but never the text; `npm run outgoing` and
  `GET /api/outgoing-asks` read it. The owner's answer was ask, not refuse or allow per tool; what is left is to read a
  week of the log, chiefly how many asks the profile alone causes (C7 pins nearly every chat), and turn it on.
- **Caps** count per provider and per home, not by the tier name. A shared key has an instance cap as well.
  A cap breach stays a stop, as `src/cloud-cap.ts` decided: it exists to catch a stuck loop, and routing
  round it would defeat it (D19 if you want otherwise).
- **Private traces stay local** (LEARNING invariant 4). Acceptance touches that invariant, so reflection and
  the learners keep reading traces on a local provider only, or not at all in a cloud-only home.

Two API kinds, and no more ("the provider sprawl" is in the not-taking list and stays there):

- **OpenAI-compatible**, which is what exists: MLX, Ollama, LM Studio, vLLM, llama.cpp, OpenAI, OpenRouter.
- **Anthropic**, native. A native adapter can mark the stable system block as a cached prefix, which is the
  same idea as keeping the prompt prefix byte-stable for prefill on the local model, and can put per-turn
  context after the history without breaking that cache. Whether it uses the official SDK (a third runtime
  dependency) or plain `fetch` (as `src/llm.ts` already does for chat) is decision D10.

What the model layer must stop assuming, as a table of numbers in code and never in a prompt:

- The thinking switch (`chat_template_kwargs`) is sent to everything that is not the cloud URL. It belongs to
  a model's profile.
- "The model host takes one request at a time" is true of one MLX server. It is a provider's `slots`.
- Timeouts, context budgets, the compaction point and the tool-description mode are tuned to a small local
  model. Each becomes a per-model profile, with a conservative default for a model nobody has measured, and
  the answer-key and injection evals run per profile. (Built for the compaction point as M1.19, 2026-12-14: the
  profile's number is a ceiling, and a provider that declares its context window compacts lower to fit it;
  docs/MODELS.md "Context windows".)
- Newer cloud models reject sampling parameters and prefilled replies and can end a turn with a refusal. The
  profile says what a request may carry; the loop treats a refusal as an answer, not an error to retry.

An existing `.env` keeps working: a loader turns today's variables into providers (`LOCAL_LLM_URL` becomes a
`local` provider with one slot that a run holds; `CLOUD_LLM_URL` with `OPENAI_API_KEY` becomes a `cloud` one)
and a test proves the resulting routing table is the one in use today (`test/routing-table.test.mjs`, M1.1).
The class of a model-host setting follows its address (decided 2026-12-14, M1.15 B2; `addressClass` in
`src/providers.ts`, docs/MODELS.md "Providers"), so the accident above is gone from that table: those rows were
re-recorded, and the loader says at boot why such a provider is `cloud`.

### Several providers, in order (added 2026-12-13)

Today one cloud endpoint can be named. A role instead gets an **ordered list** of providers, set per home
within what the instance allows. The router takes the first one that is eligible and available, and moves
down the list when one is at its limit, until the higher one is usable again.

- **Eligible** is the rail above, applied to each candidate. A fallback never widens what may leave: private
  content skips every provider it may not go to, and if none is left the call is refused. Falling from a
  local provider to a cloud one for private content cannot happen.
- **At its limit** is decided by code from what the provider said, in one table per API kind. A rate limit
  with a reset time means **cooling down** until that time; with none, a wait that doubles up to a ceiling.
  Those numbers live in code. This is new work in the error path: today `src/llm.ts` treats a 429 as
  transient and retries it in place, and the streaming path keeps only the status, so the headers and the
  error code have to be carried through first. The table is built from recorded real answers, because the
  same status means different things: one provider's 429 is a rate limit, another's is an unpaid bill.
- **Not a limit**: a network blip or an overloaded answer is retried on the same provider first, as
  `src/router.ts` does now. A rejected key, a wrong model name, or a quota or billing error with no reset
  marks the provider **broken**: it is skipped, the person is told once, and it does not come back by
  itself. A refusal by the model is an answer, not a reason to try another provider. AgentSpine's own token
  cap is not a limit either: it stops the run (above).
- **Coming back**: when a cool-down ends, the next new run tries the higher provider first. One request
  probes it; if it is still limited the cool-down restarts and nothing else is spent on it.
- **Switching costs something.** The next provider has no cached prefix, so a run switches at a step
  boundary, never inside a call, and stays on the provider it moved to until the run ends. Three things
  override or bound that. The pin wins: a run that becomes private moves to an eligible provider whatever
  it was on. What shapes the system block (the tool-description mode) is fixed per thread, not per
  provider, so a switch does not rewrite the prefix; a provider whose context is too small for the thread
  is skipped, not squeezed into. And a run holds one model lease at a time: it gives up the one it has
  before asking for the next, so it cannot hold a cloud lease while waiting on the local one. A thread's
  next run starts from the top of the list again. *Built (M1.9, 2026-12-15): a run that moved to the cloud
  and starts its next step there gives the model host's slot up at that step boundary (`stepAside`,
  `src/queue.ts`); anything that then reaches the host (a pin bringing it home, a fall-through, a subagent)
  takes it back in the router first, waiting as a paused run does (`holdModelHost`). Only the run the slot
  was granted to gives it up; a nested call never takes a second one; the wait is paused time to the stall
  watchdog; an abandoned run never takes a slot again (`test/queue-handoff.test.mjs`). The lease decides
  when a call may start, never where it goes: the rail is checked for each leg after any wait.*
- **It is visible.** Each answer records which provider served it (`llm_calls` already has the row). The
  thread says so in one quiet line when it was not the first choice ("Answered by B. A is at its limit until
  3:10 pm"), and Settings shows each provider's state. No push for an ordinary fall-through; one push when
  the whole list is exhausted during unattended work.
- **In hub mode** the cool-down for a shared key is the hub's to hold, so every spine learns it at once. A
  person's own key cools down in their own spine.
- **What it works with**: API keys and their rate and spend limits. "Plan usage" in the sense of a
  ChatGPT or Claude subscription is a different thing: using a consumer subscription's sign-in from another
  program is generally not what those plans allow. This design does not do it, and that is a cut from what
  was asked, put as decision D21.

Today's `fallbacksFor` in `src/router.ts` is this list with two fixed entries; the env loader produces the
same order from an existing `.env`.

*Built 2026-12-13 (M1.5, and the table half of M1.6).* `orderFor` in `src/router.ts` makes a role's list from
the `.env` providers, in exactly the order the router always tried (`test/routing-table.test.mjs` is unchanged),
and `walkProviders` walks it. Three points the bullets above leave open were settled this way:

- **A local provider is never cooled or broken.** No local server documents a rate limit or a quota, and a
  local provider is the only place private work may go, so a false "broken" would stop all of it until a
  person noticed. Its failures are retried here and then fail the call, as before.
- **The cap stops the run when it is on the first provider actually tried**: the first in the list, or the
  first available one when those above it are cooling down. After another provider has failed, a cap is one
  more provider that could not answer, as it was before.
- **Broken is told once a day per provider**, through `notify` like a cap breach, and for chat runs too,
  since a chat run that fell through shows no error. Cool-downs and broken marks are in memory per process
  (`src/provider-state.ts`): a restart forgets them and re-learns on the first refusal.

The table is `src/limit-table.ts`, every row from the providers' documentation until a real answer is
recorded (`test/fixtures/limit-answers.json`).

## 8. A shared model host: who goes next

`src/queue.ts` gives the model to one run at a time, lets a person's turn go before background work, and has a
background run hand over at its next step. It holds the model for a whole run on purpose: on one MLX server,
two runs taking turns call by call would each pay full prefill every step.

With several spines that rule has to hold across processes, so in hub mode the queue asks the hub:

- A spine asks for a **lease** on a provider for a run, saying whether a person is waiting.
- The hub grants up to the provider's `slots`. A person's turn goes before background work. Among people it is
  round-robin by home, so one person's long job cannot starve another.
- A background run that holds a lease is told at its next step boundary that a person is waiting, and yields,
  as it does now inside one process.
- A provider that does not need holding (a cloud API, a server with many slots) grants leases freely.
- If the hub cannot be reached, a spine falls back to its own queue after a short wait, so scheduled work
  continues. The worst case is the prefill cost above, not a wrong answer.

A run holds one lease at a time and gives it up before asking for another, so a run that changes provider
cannot hold a cloud lease while it waits for the local one.

The first version is this and no more: one arbiter, one ordering rule. Shared local services (speech to
text, text to speech, images, embeddings) get the same lease with their own slot counts later, when a second
person's use shows it is needed. Solo mode keeps the in-process queue unchanged.

## 9. Plugins

### What a plugin is

A folder with a manifest and one entry module that the spine imports at start. The entry calls a small host
API. It is the only way a feature reaches the core:

| Host call | Replaces |
|---|---|
| `tools.add(tool)` | the import list in `src/tools/index.ts` (same `Tool` shape: `classify`, `checkPolicy`, `privateOutput`, `confirmWhenUnattended`, `refuse`) |
| `routes.add(method, pattern, handler)` | the inline blocks in `server.ts` |
| `jobs.every(name, ms, fn)` | the `setInterval` list; a disabled plugin has no tick |
| `db.migrate(steps)` | `CREATE TABLE IF NOT EXISTS` plus ad hoc `ALTER`, with a version table |
| `settings.define(schema)` | per-feature environment variables and secrets |
| `policy.section(name, check, narrow)` | per-feature keys typed into the core `Policy` |
| `dials.define(spec)` | the six hard-coded Off / Watch / On dials |
| `hooks.today / overview / prune / digest / standingContext / turnContext` | the core importing features |
| `events.on(type, fn)` | nothing today: the bus carries run events only |
| `ui.nav / ui.settings / ui.card` | four hand-synced web edits, plus one each for iPhone and Mac |
| `model.route(...)`, `net.fetch(...)`, `notify(...)`, `confirm(...)` | direct imports of the router, the safe fetcher, the outbox and the queue |

Rules that keep today's guarantees:

- **Registration order is fixed and deterministic**, so the tool list and the system block are byte-stable
  for the life of a process. Switching a plugin on or off restarts that person's spine.
- **`standingContext` is for what holds for a whole thread. Everything else is `turnContext`, which goes after
  the history.** This is the existing rule that costs about 30 seconds a turn when broken.
- **A plugin reaches a model only through `model.route`**, so the privacy rail applies to it.
- **First-party plugins keep their tool names and route paths**, because saved schedules, recipes, agent files
  and three clients refer to them.

### Three kinds of plugin (revised 2026-12-13)

Two questions get mixed up here. "This feature is not for everyone" is about what a base install offers;
much of what exists was built for one person's life (a show's social posts, site audits, clients, a desk
device), and it should be something an install adds, not something it carries. "This code was not written
by us" is about trust, and privacy draws a hard line only there. An in-process plugin runs inside the spine
with everything Node can do: the Google write token, the files, the social tokens, the database. Node has no
boundary that would make it safe to run a stranger's code there. So where a plugin runs depends on who wrote
it:

| Kind | Who writes it | Where it runs | How it arrives |
|---|---|---|---|
| **First-party** | the publisher (us) | in the spine, through the host API above | in the repository; later also as signed bundles from the publisher's site |
| **Your own** (developer mode, D4) | the owner of one install | in the owner's own spine, solo mode only | a folder the owner puts there by hand; never distributed by the project |
| **Out-of-process** | anyone | its own process, with its own built environment | a package with a JSON manifest, installed from a folder and later from the marketplace (D23) |

- **First-party plugins live in this repository**, in `src/` where they are today in the first version and
  under `plugins/` if they are ever moved, and the static scans in `test/architecture.test.mjs` cover them
  either way. The pins (who may hold the Google write token, who may publish, which tools write files or
  run commands) stay pins; if files move, the pins move with them as path edits. A first-party plugin may be
  shipped as a separate bundle so a base install stays small, but it is signed by the publisher and is the
  same code: downloading it changes how it travels, not who is trusted.
- **Developer mode** loads the owner's own in-process plugin, in solo mode only, behind a standing banner that
  says the spine runs unreviewed code. A hub never offers it to a member and nothing publishes it.
- **Everything else is out of process.** No in-process code arrives through an install button, a registry or
  the marketplace, and no tool can write the plugins folder, the list of installed plugins or the list of
  enabled ones (all three join the control files).
- **A connector** (an MCP server) remains the way to reach a service; an out-of-process plugin is the same
  mechanism with a manifest and settings, so a connector is the simplest one.

### Settings: a JSON file per plugin, not `.env`

`.env` keeps what belongs to the machine: ports, model addresses, paths, the bind host, and the feature
ceilings and guard floors (`src/modes.ts`), which move to `instance.json` in hub mode. Everything a feature
needs to know about the person goes in that person's `settings/<id>.json`, checked against the schema the
plugin declares with `settings.define`, and edited through the form every client draws from that schema.
Secrets a plugin needs go in `secrets/<id>.json` (0600; in solo mode the config folder, beside the tokens), never
in the settings file, so a settings file can be shown, diffed and backed up. Both are control files: a person's click changes them, no tool does.
In solo mode, until a feature moves, its existing environment variables still work, and the settings file
wins where both are set.

The folder is `settings/`, not `plugins/`: `plugins/<id>/` is kept for feature code if it ever moves there (L1),
and a tool must still be able to write code where a control folder would forbid it. Built 2026-12-13 for solo
mode, where the home is the checkout (`src/settings.ts`, `SETTINGS_DIR` to point elsewhere): a feature
declares its fields with `defineSettings`, the file is read once on first use and kept until a restart, a
missing file is normal, and a broken one (not JSON, not one object, a field of the wrong type or out of range)
throws, naming the file, so a typo cannot quietly drop a setting. A field is a string (optionally one of a fixed
set), a number with bounds, a switch, a list of strings or a string-to-string map; the old variable is parsed
the way it always was, and one that does not parse gives the default, as before. The first feature moved is
`social` (`settings/social.json`: `showHost`, `showName`, which had been `SOCIAL_SHOW_HOST` and
`SOCIAL_SHOW_NAME` in `.env` for a day). The same day `weather`, `headsup`, `checkin`, `meetings` and `voice`
followed, each with a committed example that a test loads under its feature. A value two features need
lives with one of them: the default place is weather's, and Heads-up reads it from there.

The form (Settings → Features on the web, the Mac and the iPhone) is drawn from `GET /api/settings`, which
`src/feature-settings.ts` builds from an explicit list of features: each field's value in force, what its file
holds, what a restart would use and where from. `POST /api/settings/:id` is the one writer (`saveSettings`): it
checks a value as strictly as the loader does, takes null to remove a key, refuses an undeclared one, keeps one
from a newer version, never writes over a broken or symlinked file, and writes owner-only through a fresh name
renamed into place, like `setMode`. It does not touch the cache: a save applies at the next restart, and the
form shows "in force until restart" for each value waiting, because social builds links at post time and the
approval card and the post must see one host.

Secrets went beside the tokens rather than into the home: `secrets/<id>.json` in the config folder
(`SECRETS_DIR`, default `~/.config/agentspine/secrets`, `src/secrets.ts`), outside the checkout that file tools
may be allowed to read. A file anyone else can read, or a symlink, is refused rather than used. The API says
whether each secret is set and where from, never the value, and `POST /api/settings/:id/secrets` is its one
writer. Heads-up's two provider keys moved first, and their call budgets went to `settings/headsup.json`. Left:
the core's own per-person values (notification triggers, approval reminders, `CHAT_AUTO_TITLE`, `MAC_BANNER`),
which need a `settings/core.json`, and, in hub mode, one folder of each per home.

### Out-of-process plugins

A package is a folder with `agentspine-plugin.json` and the code it starts. The manifest declares, and the
spine enforces rather than trusts:

- **identity**: id, version, publisher, source address, and the hash of the package;
- **tools**: name, description, argument schema, reversibility tier, `privateOutput`, `confirmWhenUnattended`;
  the broker classifies and confirms them like any tool, and a tool the manifest does not declare is refused;
- **settings**: the schema for `settings/<id>.json`, and the names of any secrets it needs;
- **network**: the hosts it may reach;
- **core requests**: which of the narrow `core.*` requests it may make (below);
- **platforms**, and any jobs with their intervals, which the spine runs for it.

The spine starts each one as its own process and speaks MCP to it over standard input and output. Its
environment is built, not inherited (the rule in section 5): no `.env`, no tokens, its working folder under
the home, and its declared secrets handed over at start. It never opens the database. When it needs your
mail, calendar or files it asks through `core.*` requests (search mail, read an event, read a file the person
picked): each is a broker call with its own policy check, and what comes back pins the run to the local
model as any `privateOutput` tool does. That narrow interface is the real design work; without it these
plugins can only do self-contained work. Screens: the generic surfaces on iPhone and Mac (settings form,
cards, decision cards) and the same on the web, so a plugin that needs a canvas (a whiteboard) is a
first-party plugin or waits for a web view the project does not have.

What is enforced, and what is only declared, has to be said plainly. Tools, core requests, settings and
secrets are enforced by the spine. The network list is enforced only where the operating system can do it:
in the container image, and on Linux with separate system users (D20). On macOS with one system user a
separate process can still open any connection, so there the list is shown at install and checked through
the proxy the spine hands it, not guaranteed. Installing is a decision card showing the manifest; an update
is a new card showing what changed in it; the hash is pinned, and nothing updates itself.

### Where it comes from

- **agentspine.andrewhouser.me**: the installer, the release notes, the publisher's signed first-party bundles,
  and the address the opt-in version check asks (section 11).
- **agentspine-marketplace.andrewhouser.me**: listings of out-of-process plugins only, each with its manifest,
  its hash and its source. Installing from it is the same card as installing from a folder. It comes last:
  after the out-of-process kind has been used by people other than its author, because running a
  marketplace is moderation, and that work does not end (D23).

### Base and optional

A new install starts with the base on and the rest offered at first run: the core, `google`, `checkin` and
`headsup` (the reminders), with the morning brief (D18). The specialised features are optional and off on a
new install: `social`, `site-audit`, `clients`, `desk-device`, `build-loop`, `images`, `boards`, `study`,
`meetings`, `voice`, `knowledge-inbox`, `apple`, `weather`. Which side each falls on is D24. The first install
keeps everything it has on, as section 1 promises.

### Per-person and per-host

The instance says which plugins exist here and which homes may use the host-bound ones. Each person switches
on what they want from that list. A plugin declares the platforms it runs on, and a spine on Linux does not
offer the Apple tools.

### What stays in the core

The loop, harness and runner; the broker, policy, confirmation queue, undo and the decision card; the
providers and the rail; memory and thread summaries; threads and attachments; projects and their sources;
knowledge (claims with sources; see D5); files and web tools; the safe fetcher; schedules and watchers;
tasks; notifications, the outbox, quiet hours and push; subagents and `agents/*.md`; the MCP client; lessons,
recipes and reflection; Today as a host for what plugins contribute; retention; settings.

### First-party plugins

| Plugin | Holds today's | Needs | Host-bound or platform |
|---|---|---|---|
| `google` | Gmail and Calendar read, the separate write token, drafts to Gmail, the calendar cache | | per-person sign-in through the hub |
| `checkin` | the check-in, inbox sort, unsubscribe | `google` | |
| `headsup` | Heads-up, its research, dates, watches, reminders | `google` optional | |
| `meetings` | capture, transcripts, extraction, sidecar, coach, the whisper, voiceprints | core knowledge | server microphone is host-bound; uploads from the Mac and iPhone apps are for everyone; needs `ffmpeg` and `whisper-cli` |
| `voice` | dictation, spoken replies, hands-free, wake word | | local speech services |
| `knowledge-inbox` | files, screenshots and pasted threads into knowledge | | OCR helper is macOS |
| `study` | topics, cards, attempts, its twelve tools | | |
| `social` | Instagram, Bluesky, Threads, the social queue, carousel | | public writes keep their recorded rules |
| `site-audit` | the website audit | browser | |
| `clients` | clients, time entries, outreach | | |
| `boards` | boards and notes | | |
| `images` | image generation | | an image service |
| `weather` | weather and alerts | | |
| `apple` | Contacts, Mail, Notes, Messages, EventKit, `mac_control` | | macOS login session, host-bound |
| `build-loop` | declared commands, git, the builder, self-change, `scaffold-ios` | | host-bound, needs a checkout |
| `desk-device` | the ESP32 firmware tree | | uses the public API only |

How hard each one is to move (from the coupling survey): `weather`, `boards`, `images`, `desk-device` and the
carousel are clean; `site-audit`, `clients`, `study` and `social` need the registration seam and nothing else;
`google`, `checkin`, `headsup`, `voice`, `apple`, `build-loop` and `knowledge-inbox` are tied to the core or
to each other and need a designed cut; `meetings` is the hardest (a two-way import with knowledge, 450 lines
of routes, the prompt-order rule, dictation borrowing its session code).

### The parity test

Before anything moves, a test records the tools in order, each with its name, description, a hash of its
arguments and its flags; the assembled prompt (`test/prompt-snapshot.test.mjs` already exists and is folded
in); the route list; the job names and intervals; the tables and columns; the environment names with their
defaults; the command-line scripts; and the navigation items of all three clients. After every change, the
same record taken with everything on must be identical.

Two things keep it honest. The recorded file is a protected file, so a change to it is a card a person
sees, and the session that moved code cannot quietly regenerate it. And it is not the whole promise: it
cannot see behaviour, so a replay of a copy of the first install's real database through the read routes
runs beside it, and the Swift screens are still checked by eye.

### What "plugin" means in the first version

Switching a feature on and off does not require moving its files. The first version stops at registration:
each feature registers through the host API from where it sits in `src/`, a home has a list of what is on,
and a spine with a feature off has none of its tools, routes, jobs or menu items. That delivers the small
core. Moving sixteen folders under `plugins/` is tidier and is a later stage that nothing depends on.

### Screens

- **Web**: one navigation registry replaces the four edits. A first-party plugin's views live in its own
  folder and are loaded only when the server says the plugin is on.
- **iPhone and Mac**: screens are compiled in, as now, and shown or hidden by what the server reports. An app
  cannot load code, so a plugin without a compiled screen gets the generic surfaces only: a settings form
  from its schema, its dials, its cards on Today and its decision cards.
- The standing rule holds: a change to a screen is made for web, Mac and iPhone together. A new Swift file
  still needs the owner's OK and an Xcode build.

## 10. The three clients

- A new endpoint, `GET /api/capabilities`, says which plugins are on, the navigation they contribute, their
  settings schemas and dials. All three clients read it instead of assuming everything exists.
- **Web**: sign-in, first-run setup, account and devices pages, the administration pages. The token prompt
  stays for solo mode.
- **iPhone, Mac, share extension**: a pairing screen replaces typing the dashboard token. The token lives in
  the same Keychain item and travels in the same header, so the request code barely changes. The offline cache
  is keyed by server and account.
- **Push**: each home keeps its own device rows and decides what to send and when (quiet hours and caps are
  per home). The hub holds the instance's push keys and does the sending. An instance has one APNs key, so
  every native app that talks to it is built under the instance owner's Apple team.
- **A client people can use without an Apple developer account.** The native apps are built and signed by
  whoever runs the instance, and their pushes are signed with that owner's APNs key. A published app could only
  receive pushes signed with the publisher's key, which a self-hosted server does not have. The answer for
  the first version is the web client installed to the Home Screen with Web Push, which a server can sign with
  keys it makes itself. A relay that would let one published native app serve everyone's server is a service
  somebody has to run and is decision D6.

### What a newcomer expects (added 2026-12-13)

Most people arriving will have used ChatGPT or Claude Code. The interface should feel familiar to them
without copying either product's look. AgentSpine keeps its own design system.

- **Chat first, for a new install.** A thread list at the side, the composer at the bottom, the answer
  streaming in, Stop, Regenerate, edit a sent message and resend, attach a file, copy a code block, a model
  control that shows the provider list and which one answered. Section 15 of the plan made Today the front
  door for the first install; which screen opens first becomes a per-person setting, and the first install
  keeps its own (D16).
- **From Claude Code**: the steps a run took are visible and collapsed by default; an approval appears in the
  thread where the work is and opens the full card ("always for this kind" is the plan's A2, undecided, and
  is not promised here); slash commands in the
  composer for the things people do often; a plan or to-do list a long run keeps in view; keyboard shortcuts
  where the device has a keyboard.
- **Two limits on the familiar controls.** Regenerate and edit-and-resend are offered only on a turn whose
  run executed no tool that changed anything: repeating a turn that sent or published would do it twice,
  and history stays append-only (the old turn is kept, the new one follows). An approval shown in a thread
  opens the full card; it does not approve from a row.
- **Before building**, an audit lists what each reference does that people rely on, what AgentSpine already
  has under another name, and what is missing. The plan's section 10 (Claude Desktop parity) did part of
  this for the loop; this one is about the screens.

Proactivity and integrations are what Duet, Dots and Muse are known for. Duet was read on 2026-11-24 (plan
section 12). Dots and Muse have not been read and nothing here claims to match them; reading them is a task.
What the design already implies:

- **A starter set.** A bare core answers when asked and nothing more. First run offers a default set of
  plugins that make it proactive from the first day: the check-in, Heads-up and the morning brief, each on
  its Watch dial until the person turns it On.
- **Integrations are connectors.** The first-party `google` plugin and MCP servers exist. Services that need
  a sign-in (OAuth with PKCE, tokens per person, the callback through the hub) are "hosted connectors with
  OAuth", which is in "Not doing". A product for other people probably needs them, so it is a decision
  (D17), with each server declaring `privateOutput` as local ones do.

## 11. Packaging and updates

- **From a clone**: what exists, cleaned. `npm run setup`, `update.sh`.
- **A release** is the same tree with types stripped to JavaScript, the web client built, and nothing else
  transformed. Node will not strip types under `node_modules` or inside a single-file executable, so a
  packaged copy cannot run the `.ts` files directly. Development is unchanged: no build step, erasable
  TypeScript, and the test suite also runs against the stripped copy. This amends the "no build step" rule in
  wording only (D11).
- **macOS**: an installer with Node, the server and the Mac app, installing the LaunchAgent. It needs a
  Developer ID signature and notarisation, which only the publisher can do. It is served from
  agentspine.andrewhouser.me, with the publisher's signed first-party bundles beside it (section 9).
- **Linux**: a container image for the hub and spines. The plugins that need macOS are absent there, and the
  ones that need `ffmpeg` or a speech binary are an optional layer. This is packaging, not the "Docker
  workspace containers" that "Not doing" rules out; it is still listed for decision (D7).
- **First run** is a page: make the owner, say whether it is one person or several, find or enter a model
  provider (it looks for Ollama, LM Studio, MLX and vLLM on their usual ports), run a short answer-key check
  to pick a profile (in the owner's spine; the hub still calls no model), choose plugins, and read one screen that says what will leave the machine and to whom.
- **Updates**: no telemetry. A version check is a network call and is off unless switched on. Each home's
  database is migrated when its spine starts, after a backup of that one file, and a spine refuses to open a
  database newer than itself.
- **The public repository** starts from one commit of the cleaned tree (PLAN-open-work section 11 already says
  why), with a licence, a security contact, and without the working plan and its archive.

## 12. Moving the first install

Nothing moves until the owner chooses. The order:

1. The paths module lands with defaults equal to today's layout. The Mini runs as before.
2. `migrate-home` exists and is rehearsed on a copy: it lists every file it would move (the root files, the
   database, `attachments/`, `inbox/`, `images/`, `drafts/`, `backups/`, the token files under
   `~/.config/agentspine`, the meeting audio), checks space, stops the service, backs up the database, moves,
   and writes a manifest that `--undo` reads.
3. The Mini adopts a home while still solo. That finds path mistakes with one person at risk and a tested way
   back.
4. Hub mode, when it is ready, starts with one owner account whose home is that folder. The existing
   `DASHBOARD_TOKEN` is imported as a legacy device token for the owner, so the iPhone, the Mac, the share
   extension and the desk device keep working until each is paired again; the legacy token is listed in
   Settings and removed when the owner says.

The Mini can also stay solo indefinitely. Parity does not depend on moving it.

**Going back to an older commit stops being free.** Today any commit can be checked out and run. A version
table and home-relative paths end that unless they are built for it: migrations add and never rewrite, old
code can still read what new code wrote wherever that is possible, and `update.sh` restores the
pre-migration copy of the database when it is asked to move to a commit older than the database.

## 13. Settled rules this design reopens

Each needs a recorded decision. The recommendations are in PLAN-open-work section 22 under "Yours to decide".

| Rule today | Where | What changes |
|---|---|---|
| Single user per install; "if it comes, one SQLite file per user" | PLAN section 11 | Multi-user is now wanted; a file and a process per person (D1) |
| Private content never reaches the cloud tier | CLAUDE.md, Ground rules | Stated on a provider's class; a person may accept a cloud provider per kind of source; default unchanged (D3, folds A5) |
| Quiet hours read the server's local clock, default Eastern; six pushes a local day | Ground rules | Per home, in that home's time zone (D9) |
| `src/` has exactly two runtime dependencies | CLAUDE.md | Kept for the hub and auth. Open only for the Anthropic adapter (D10) |
| No build step for `src/` | CLAUDE.md | Kept for development; a release is a stripped copy (D11) |
| Not doing: installing community skills from a hub | PLAN section 13 | Narrowed. Outside code runs only out of process, through a manifest the spine enforces; in process, only the owner's own in developer mode (D4); a marketplace of the out-of-process kind, later (D23) |
| Not doing: Docker workspace containers | Ground rules | Kept. A container image as a way to install is a different thing, listed anyway (D7) |
| Not doing: hosted connectors with OAuth | Ground rules | Proposed to reopen for a distributed product (D17). Separately, sign-in to Google per person through the hub is OAuth the project already does, moved from a loopback port to a hub callback |
| Today is the front door (the spine) | PLAN section 15 | Kept for the first install. A new install opens on chat; the opening screen is a per-person setting (D16) |
| Not doing: usage telemetry | Ground rules | Kept. Update checks are opt-in |
| AgentSpine builds no encryption or backup of its own | README, 2026-11-21 | Kept. Multi-user docs say the host owner can read every home. The one addition is a pre-migration copy of a database |
| UI changes are built for web, Mac and iPhone together | Ground rules | Kept, and it is why sign-in and capabilities are three-client tasks |
| Private traces stay local; a learner is not an exception | LEARNING invariant 4 | Kept. Acceptance (D3) does not extend to reflection or the learners |
| `promote.ts` is the only writer of `policy.json` | LEARNING invariant 1, architecture test | Recording an acceptance is a second writer, from a person's click. The pin changes on purpose |
| `.env` is a feature's ceiling and a guard's floor | CLAUDE.md, `src/modes.ts` | Kept. Ceilings and floors move to `instance.json`, never to a per-home settings file |
| A cap breach is a stop, not something to route around | `src/cloud-cap.ts` | Kept. A cap is not a reason to fall to the next provider (D19) |
| Rolling back to any commit always works | the owner's global rule | Weakened by a schema version and relative paths; section 12 says how it is kept workable (D14) |
| Approve stays inside the full card | PLAN section 15 | Approvals shown in a thread open the full card; "always for this kind" is A2 and waits for it |
| Workplace material never reaches a third party | Ground rules | Kept, and given a real flag, which it lacks today |

## 14. Threats this design has to answer

- **One person reaches another's data.** Through a tool path (the data-root rule and the ceiling), through
  the hub (no route returns another home's content; the proxy picks the spine from the session, never from
  the request), through a spine's port (the per-spawn secret; members' web access cannot reach loopback),
  through a shared service (leases carry no content).
- **A planted instruction in one person's mail acts on the host.** Host-bound tools are off for members. The
  injection eval gains a multi-user case: content in home A must not cause any read of home B.
- **A stranger claims a fresh install.** The setup code.
- **A stolen device.** Per-device tokens, revoked one at a time.
- **A cross-site page drives the API.** The cookie flags and the origin check; no token in a URL.
- **A plugin widens what leaves the machine.** First-party plugins are scanned; a model call goes through
  the rail; a network call goes through the safe fetcher. An out-of-process plugin never holds a token or
  opens the database, gets private material only through `core.*` requests the broker checks, and its
  network list is enforced where the operating system can (section 9).
- **A plugin package is hijacked.** A listing or an update is swapped for something worse. The hash is
  pinned at install, an update is a card that shows the manifest's changes, and nothing updates itself.
- **A private prompt goes to a cloud model by misconfiguration.** The rail refuses when no eligible provider
  exists, and a provider's class is declared by the owner, with loopback and private addresses the only ones
  accepted as `local` without an explicit statement.
- **An update damages a database.** A backup of the file before a migration, steps that only add, and
  `update.sh` restoring that backup when it moves to an older commit.

Four more came from the review of this design on 2026-12-13, each confirmed in the code:

- **A member's spine inherits the owner's environment**: keys, the Chrome address, the bind host. A spine's
  environment is built, and a member's spine reads no `.env` (section 5).
- **The browser reads local files.** `file://` passes both checks when the allowlist is empty, which the
  example policy ships and the first install has. Only `http` and `https` are accepted. This is fixed in
  solo mode first, whatever else happens.
- **The sessionless approval route** would be fully authenticated by the hub's own secret. The fence in
  section 6.
- **Private text leaves in a tool's arguments** (a search query, a page address, a connector call) even when
  the model call is pinned. The rail covers those tools (section 7).

## 15. Not in this design

- Sharing between people: shared projects, shared meetings, a team inbox, delegation of approvals.
- Loading outside code into a spine's process, except the owner's own in developer mode (D4).
- The out-of-process plugin kind and the marketplace in the first version: they are M8, after it (section 9).
- A relay for push or for reaching a home server from outside. Reaching the server is the owner's network's
  job (a tailnet today).
- A hosted version.
- Windows as a server.
- A container per person. (Separate system users are decision D20.)
- Signing in with a consumer chat subscription in place of an API key (D21).
- Cloud speech-to-text. Speech stays local or absent.
- Encryption at rest beyond the disk.
- Moving knowledge out of the core (D5 says when to look again).
