# AgentSpine

A local-first, **mostly-automated** agentic loop for macOS. It wakes itself on a
heartbeat, reasons with your local MLX-LM model (falling back to an OpenAI-spec cloud
model only when needed), and acts on your behalf through tools — but every action is
gated by a **capability broker** that is deny-by-default and tiered by reversibility.

## The one idea that matters

**The model decides what to attempt. Code decides what is allowed to happen.**

Every tool call passes through `src/broker.ts`, which applies two independent gates:

1. **Allowlist (deny by default).** Each tool classifies its target — an app bundle id,
   a domain, a path — and checks it against `policy.json`. Off-allowlist → denied.
2. **Reversibility tier.** Reversible actions auto-execute. Irreversible ones (send,
   delete, create, purchase) are **always queued for your confirmation**, even when the
   target is allowlisted. You approve them with `npm run confirm approve <id>`.

Neither gate is a prompt the model could be talked out of — both are code.

## Requirements

- **Node ≥ 24** (Node 26 recommended). Types are stripped at runtime, so there is **no
  build step** — `node src/*.ts` just runs. Uses the built-in `node:sqlite`.
- Your **MLX-LM server** running (default `http://127.0.0.1:8080/v1`; set `LOCAL_LLM_URL` in `.env` for another machine, e.g. `http://192.168.1.50:8080/v1`).

## Setup

```bash
npm install
npm run browser:install           # the headless browser web pages are read with, kept apart from your own Chrome
npm run setup                     # copies .env, policy.json, goals.md, profile.md and inbox-rules.md
                                  # from their *.example files and adds a DASHBOARD_TOKEN to .env.
                                  # If one model server is running on this machine (Ollama, LM Studio, MLX,
                                  # llama.cpp or vLLM on its usual port), it puts that in the new .env too
# then edit .env (LOCAL_LLM_URL if setup found none, optional OPENAI_API_KEY, TAVILY_API_KEY), profile.md (who you are,
# see "Active memory" below) and policy.json (deny-by-default: turn on what you want)
npm run web:build                 # build the interface (once; only needed again when web/ changes)
npm run dashboard                 # http://localhost:8787 — chat, scheduler, API
```

The first screen then offers **Test local answer**, until a model has answered once. The same button is under
**Settings → Models** for every model you have, on the web, the Mac and the iPhone (a cloud one says "Test cloud
answer", because it spends a few tokens and counts against the caps). It checks three things apart: the host is
reachable, the model takes chat, and an answer came back, with how long it took and which model gave it. The one that
fails says what to change. It sends one fixed, made-up question to that model alone: nothing about you, and no other
model is tried when it fails. If the model host is busy it waits its turn and can be cancelled. `.env` is read only at
start, so restart after changing it and before trying again.

All of those copies are gitignored, so nothing that makes the install yours is committed. `.env` holds your keys; `policy.json` is what the agent may touch; `profile.md` holds standing facts about
you and is injected as trusted context on every run, which makes it useful to the assistant
and nobody else's business. AgentSpine runs fine without a profile — it just starts each run
knowing less.

What a feature needs to know about you (where you live for the weather, where drives start, the
names you label yourself with in meetings, the wake word, the show's site for social posts) goes
in that feature's own file, `settings/<id>.json`, not in `.env`, which keeps what belongs to the
machine. Change them under **Settings → Features** on the web, the Mac or the iPhone, or by hand:
each has a committed `settings/<id>.example.json` with invented values to copy to `settings/<id>.json`.
`npm run setup` does not copy these, since the example values would switch things on for a made-up
place. The old `.env` variables still work while a file does not set a key, and a value in the file
wins. A file is read once, so a change takes a restart (the form says which values are waiting for
one), and a broken one stops that feature with an error naming the file rather than quietly dropping
a value. No tool may write them.

A feature's keys (Heads-up's flight and routing keys so far) are kept apart, in `secrets/<id>.json`
in the config folder (`~/.config/agentspine/secrets`, beside the Google and social tokens), owner-only.
A file anyone else can read is refused rather than used. The same Settings page sets or removes a key
and says whether each is set and where from, never what it is.

Grant it powers by editing `policy.json` (everything starts empty/denied). To let it
control Notes, find the bundle id and add it:

```bash
osascript -e 'id of app "Notes"'   # -> com.apple.Notes
```

```jsonc
"apps": { "allow": ["com.apple.Notes"] }
```

macOS will also prompt for Automation/Accessibility permission the first time — a second
enforcement layer the OS owns.

## The interface

`npm run dashboard` serves a chat interface at `http://localhost:8787`. You talk to it; it
works; you watch it work.

**Tool calls appear as they happen**, each with the broker's verdict on it — `ran`, `denied`,
`needs approval`, `dry run` — expandable to the exact arguments and the exact output. That
badge is not decoration: the claim this project makes is that *code, not the model,* decides
what happens, and this is where you see that claim exercised on every call.

**Approvals happen in the conversation.** An irreversible action asked for in a chat shows
Approve/Reject buttons right under the reply, with the full proposed text — for a draft, the
entire draft, not a summary of it, because a one-line preview makes approving a rubber stamp.
Answering picks the conversation back up: the assistant gets the result (or your reason for
saying no) as its next turn and carries on. Any thread with a question waiting, or a reply
you have not read yet, carries a **blue dot** in the list — read state is kept on the server,
so reading on the phone clears it on the dashboard too. Questions no chat raised — a meeting's work items, a learner's
proposal — are asked in the **AgentSpine** thread. A reason on a reject also becomes a
`preference` memory recalled before similar work.

**Scheduled jobs are pre-approved.** Creating a schedule (or a watcher) is the approval: its
irreversible actions run without asking again. The allowlist, budgets and dry run still apply.
One exception: a job can't change the standing work itself. `schedule_create`, `_update` and
`_delete` still queue from a scheduled run, and `recipe_save` is refused there, so a job that
reads a hostile page can't schedule itself more jobs or write itself new instructions.
A second exception, for the same reason: a browser click or form submit that reads as buying,
paying or moving money (buy, order, checkout, pay, transfer, withdraw, subscribe), or as
deleting or removing something, still asks from a scheduled run (transfers, withdrawals, wires
and trades are refused in every run, see the browser section). A plain submit does not ask, so
a job can still use a search box. The test reads the model's own description of the button, so
one labelled "Continue" gets past it. That is why the always-on host runs with
`BROWSER_MODE=headless`: scheduled jobs then never attach to a signed-in Chrome at all.
A third: a scheduled job sends mail or a message without asking only to someone its own task
text tells it to send to ("every Friday, email sam@example.com the numbers"). Any other
recipient asks, because a job that has read a hostile email could otherwise post what it read
to anyone. "Text me the brief" names nobody, so name the number or the contact, or have the
job use `notify`.
A fourth: a scheduled job's `git_write` (push, restore), a write to a build manifest such as
`package.json`, and deleting a study topic still ask. A job that has read a hostile page could
otherwise push code out, change what the build runs, or erase study history.

**It opens on Today.** With no thread selected, the web, the iPhone's first tab and the Mac's
start pane show one screen of what is waiting: approvals (a row opens the whole proposed action
and the Approve button is only there, never on the row or behind a swipe), tasks overdue or due
today, open Heads-up offers, replies you have not read, and what your scheduled jobs did since
you last pressed **Seen** that is worth a look: a run that failed, stalled or was skipped, one that
left an approval waiting, one that told you something (it called `notify`, and the row shows that
message), and a job more than 15 minutes past its slot that has not started. A run that finished
with nothing for you has no row; one line counts them ("5 jobs ran clean"). Three lines at the top say the
same thing shorter: what ran, what is waiting, and what to do first, chosen by a fixed order in
code (an approval within a day of expiring, then the task overdue longest, then the earliest
thing due today). **Later** hides one item until six the next morning and does not move an
approval's own expiry. Nothing on it asks the model anything; `GET /api/today` is a few
queries (`src/today.ts`). One number, the threads that need you plus approvals that belong to
no thread, is the web tab title, the iPhone icon badge and the Mac Dock badge; every push
carries it, stacks by where it came from (approvals, heads-ups, check-ins, finished runs) when
it has no thread to stack under, and names that source in its subtitle, which is the line the
Watch shows under the title.

**Every approval is a decision card** (section 15, R2). Above the whole proposed action it says, in
sentences code writes: what leaves the machine (the tool's own declaration of outgoing text), where the
run was written (local or cloud), whether AgentSpine can undo it, and why it is asking: you typed it, a
schedule you set up, a screen's button, or a helper, and whether that run had read an email, a page or
a file first. Approve is held, not clicked, on all three clients. When you have approved the same shape
often enough the card offers **Always allow**, which is the existing auto-approval proposal, and never
for a call made after outside content or one that must always show its card. `GET /api/confirmations/:id`
returns the card (`src/decision-card.ts`).

**Small things on the line** (section 15, R10). For ten minutes after it added or finished a task, or wrote
or edited a file, Today offers **Undo** (a task is dropped or reopened, a file gets its earlier version back
or is moved to backups). A thread where the cloud model answered shows a cloud mark. Under each reply one line
says where it ran ("Answered locally", "Answered in the cloud", or "Answered locally, cloud used" when any step or
helper used the cloud), why the first choice did not answer, and how many sources it has. It opens on what was asked
for, the last model to run, the time and the tokens. A turn from before the server recorded this says so. While a turn
runs, a clock counts beside it. The weekly review is five cards. The Mac menu bar shows the same number as the Dock.

**For today, before a 1:1** (section 15, R9). A person's page starts with what to bring: what you owe
them, oldest first, the questions they raised that nothing has settled, then what they owe you. A 1:1 on
Today's line shows "Prep: 2 you owe · 1 they owe" and opens that page. All code, no model.

**Memory you can read** (section 15, R6). Each memory shows where it came from, how many times recall has
used it in a run and when last, whether it is a guess (written by a reflection or the assistant and never
confirmed), and whether it may reach the cloud. **Confirm** says it is right, **Fix** corrects its words,
**Never use for the cloud** keeps it local for good (nothing on a screen can do the reverse), and
**Forget** removes it. "Only what has not been used in 90 days" lists what is worth a look.

**A project keeps its decision log** (section 15, R8). On a project's **Decision log** tab: what was
decided, who said it and who else was in the room (agreement is not recorded, so it never claims any), the
questions that keep coming up without a decision and in how many meetings, risks by who named them, and
who is waiting on whom. All from reviewed meeting notes (`GET /api/projects/:id/page`).

**Meetings sit on the line, and answers point at the moment** (section 15, R4 and R5). A meeting being
recorded shows on Today; open it to **Mark this moment** (a timestamp, nothing more) and to see what you
still owe the people named in the room. The closeout goes through what was extracted one item at a time,
each with its quote and the transcript around it. When an answer in a thread comes from your reviewed
meeting notes, the claims it rests on are listed under it with the meeting, the speaker and the time, a
**Transcript around it** link, and **Play from here** while the recording is still kept; the part of the
question nothing recorded is said plainly ("Not recorded anywhere: backfill").

**People are pages built from your meetings** (section 15, R7). **People** lists everyone your reviewed
meeting notes name, your team first (add someone from their page). A person's page shows what is open
between you both ways, with the words and the moment each promise was made, what you have heard from
them lately, and your last and next 1:1. Which way a promise runs is worked out in code when you review
it, and **Swap** corrects it. Sensitive and unreviewed notes are left out, and nothing is collected about
anyone beyond what the meetings already keep (`src/knowledge/people.ts`, `GET /api/people`).

**Today is one line through the day** (section 15 of the plan). Below the three lines, **Behind**
is what your jobs reported since you last looked (exceptions and findings, not a log), **Now** is what is waiting, and **Ahead** is the rest of today:
each schedule's next run before midnight and today's calendar as it was last read. The spine never
calls Google to draw that: Heads-up's morning pass and the check-in keep a copy of what they read
(`src/calendar-cache.ts`), and the line says when that copy is from. `GET /api/spine` is Today plus
that list (`src/day-line.ts`). At the foot of Today, and at the top of a project's screen, an
**ask bar** starts a new conversation with exactly what you typed; on a project it belongs to that
project, so it stays on the local model.

**The menu** (reviewed 2026-11-27): **Ask**, **Meetings**, **Tasks**, **People**, **Knowledge** and
**Heads-up**, then Schedules, Files, Study, Clients, Activity and the rest under More, with Settings at
the foot. On the Mac the threads above the menu are Ask, so Schedules takes the sixth slot; on the
iPhone the bar is Today, Ask, Meetings and Tasks. **Drag** an item in the sidebar (web and Mac) or in
Settings → Menu / Sidebar menu / Tab bar to reorder it; the first six are pinned and the rest fold
under More. How many are pinned is a setting there too, from 2 to 8, on web and Mac; the iPhone's tab
bar always holds four, because iOS decides that. The order is kept on each device, not on the server. Some screens moved rather than went:
**Projects** and **Memory** are tabs in Settings (a project's thread links to its page on web);
**Check-in** is Heads-up's "From your mail", beside "Coming up"; the **Drop zone** is Knowledge's
"Add files"; **Builds** is Activity's "Coding runs"; and **Search** is part of Ask.

**Ask is one box.** Press Enter to start a conversation. As you type, matching past conversations
appear under it as "Said before", so a question already answered is found before it is asked again;
with the box empty, your starred replies show. On the iPhone the Ask tab's search field does the same
over the thread list; on the Mac, ⌘K.

**People leads with what is due.** Every open commitment from meetings you reviewed, grouped Late, This
week, Later and No date said, each with whose it is ("You owe Lee", "Lee owes you"); the people follow,
each a tap from their page (`GET /api/people/due`).

**It looks the same on all three, light or dark** (the redesign of 2026-11-26). The menu is a deep
green rail with the spine mark, the places with icons, your recent threads, and Settings and the
model's state at the foot. Today opens on the date, a serif "A little clarity for your day.", and one
line of what needs you (and any job that failed or found something), then the Behind, Now and Ahead bands; an approval is a card
with an amber edge and a "Needs approval" chip. On a wide web window or Mac window (1100 points and
up) the approval you pick, or the first one, opens in a **Your decision** panel beside the line: short
facts (leaves this device, prepared with, can be undone, requested by; hover for the full sentence),
the subject and text, Hold to approve and Request changes. Narrower, it opens where it did before.
Colours live once in `design/tokens.json` (`node design/generate.mjs` writes the CSS and Swift), and
`test/design-tokens.test.mjs` checks every text colour, the rail's included, reaches 4.5:1 in both modes.

**You can speak instead of typing.** The dot beside the send button is push-to-talk: press,
say the thing, press again. Whisper transcribes it locally and drops the words into the
composer **for you to read and edit** — nothing is ever sent automatically, because the text is
about to become an instruction to an agent that can call tools and Whisper mishears names.
Dictated text is inserted at the cursor, so it never overwrites what you had already typed.
While the browser's microphone records, a live waveform takes the text box's place, so you can
see it is hearing you (the server's microphone reports no levels, so it keeps the pulsing dot).
On the iPhone the mic sits inside the message box on the right; tap it, watch the waveform, and
tap the red stop to transcribe, or the × to throw the take away.

**You can stop a turn.** While a turn is running, the send button becomes **stop** (■) on the
web, the Mac and the iPhone; Escape presses it on the web and the Mac. The turn ends at its next
safe point: the model call in flight is aborted, a tool already running is allowed to finish
(a half-applied label is worse than a few seconds' wait), and nothing after it runs. Subagents
stop with it. The turn stays in the thread as "Stopped before it finished." with status
`stopped` (`POST /api/runs/:id/stop`; see `src/stop.ts`). On the phone, typing a new message
turns the button back into send, so a follow-up can still be queued behind the running turn.

There are two microphones, and which ones you can use depends on how you reached the page:

| Source | Works when | Notes |
|---|---|---|
| **This browser** | on `localhost` or over HTTPS | Records where you're sitting. `getUserMedia` doesn't exist on a plain-http LAN address — a browser rule, not something the server can grant. |
| **Server mic** | `policy.audio` allows it | Records the room the *server* is in. Refused while a meeting is recording — one microphone, one session. |

A third source is the **AgentSpine Mac app's own microphone**, which records the laptop in front of
you and sends the audio to the server over Tailscale. It needs the client's name in
`policy.audio.remoteSources` (the Mac app calls itself `"mac"`, the iPhone app `"iphone"`), on top of `enabled: true`; the
list is empty by default and separate from `devices`, so allowlisting a server microphone never
allows a client. The iPhone app does the same with the phone's built-in microphone (Meetings, then
the microphone button, "This iPhone"), and keeps recording with the screen locked. See
[docs/SPEC.md](docs/SPEC.md) §15, "Audio sent by a client".

**Deleting a meeting** (web: "Delete meeting" on the row; iPhone: swipe, or the ⋯ menu; Mac: right-click
or the ⋯ menu) removes its transcript, summary, chat, tags, kept audio and the copy filed into its
project, and rejects any of its older work items still waiting in Approvals. Tasks already added from
it stay. It is refused while the meeting is recording or being processed
(`DELETE /api/meetings/:id`).

The picker only appears when both are actually available. Dictation uses the **accurate**
Whisper model rather than the fast one: 14 seconds of speech takes about 1.4s, and that is a
cheap price for not sending a misheard command.

One measured detail worth keeping: `large-v3-turbo` returns lowercase, unpunctuated text on
short clips — and a dictation is always a short clip. `DICTATION_PROMPT` steers it back, and
the difference is stark: *"great um i by profession and choice uh i'm a tester"* becomes
*"Great. I, by profession and choice, am a tester."* Note this is the **opposite** lesson from
the meeting corrections list, where a prompt was measured *not* to fix a misheard name. A prompt
biases style reliably and vocabulary poorly; the two knobs exist because those differ.

**You can talk to it and type to it in the same thread.** Turn on *Voice* in the composer or
under the Ask box on Ask or Today (web, iPhone and Mac) and talk: it answers out loud, shows what you said and what it answered in the
thread, and keeps listening until you stop for a configurable timeout, after which the wake word
("Gianna", configurable) brings it back. While Voice is on a typed message is answered aloud
too. Switching it off stops the sound at once and the answer keeps arriving as text. Listening reuses the Whisper models above; speaking uses a local
Kokoro service in `services/tts/`. See [VOICE.md](docs/VOICE.md) for setup, what was measured, and
the limits — notably that a wake word matched on a transcript trades missed wakes against
near-homophone false ones, and that the microphone is deaf while it speaks.

**It can say when it needs you.** In **Settings → Voice**, *Say when I am needed* makes an open tab
speak one short line, in the same local voice, when an approval starts waiting or when a reply that
took over a minute finishes while you are looking at something else ("An approval is waiting.",
"A reply is ready.", "The builder has finished."). The lines are fixed in code and never read out a
thread's title or what a reply says. It is per browser and off until you turn it on.

**Conversations have memory of themselves.** Each turn sees what was asked and concluded in
earlier turns of the same thread — not the prior tool traces, which would exhaust a local
model's context in about three turns. Tune with `CHAT_HISTORY_TURNS` and
`CHAT_HISTORY_MAX_CHARS`.

Everything else lives one click away in the sidebar: **Schedules** (scheduled tasks and watchers), **Study**
(review due flash cards, recall first and then the answer, plus each topic's level and curriculum; see
`docs/STUDY.md`), **Activity** (every run — chat, scheduled, watcher — with its full trace and audit log, and an ask box under a
finished job: see [Asking about a finished job](#asking-about-a-finished-job)), and
**Settings** (appearance, memory, recipes, and the current policy), and **Overview**: everything set
up on one read-only page (connections, memory by kind, schedules with their recent runs, recipes,
projects, study, the policy in brief, and tool use over 30 days), topped by a **Worth a look** list
of what's stale or broken. That's the schedule that keeps failing, the tool erroring all week, the
recipe nobody runs, the source that didn't index, the memory kind at its cap, and dry run left on.
Each flag links to the page where you'd fix or delete it. The rules and their thresholds are
constants in `src/overview.ts`.

**Appearance is per-browser, not per-server.** Settings → Appearance has a theme (System,
Light, Dark) and a text-size slider from 85% to 140%. These live in `localStorage` rather than
on the server because they describe *the screen you are reading on*, not the assistant — this
dashboard is designed to be opened from more than one machine, and a server-side preference
would force the laptop's answer onto the monitor across the room. It also means no API surface
and no way for the agent's own API to change how its dashboard looks.

System is the default and follows the OS, including switching underneath you at sunset while
the page is open. The stored choice is applied by a small inline script in `index.html` before
the first paint, so there is no flash of the wrong theme on load.

The slider scales **text only** — every font size in every module is a `rem` driven by one
custom property, while spacing stays in `px`. So the layout gets denser as text grows rather
than merely larger, which is the honest behaviour for something labelled "font size" instead
of quietly becoming a zoom. It starts from your browser's own font setting rather than
overriding it.

A message posts and returns a run id immediately; the browser then follows the run's event
stream. So a five-minute cycle doesn't hold an HTTP request open, and reloading mid-run
reconnects and resumes rather than losing the middle. Cycles are still serialized on the local
model, so a message sent while a scheduled job is running says it is waiting, and for what.

Working on the interface itself:

```bash
npm run web:dev    # Vite on :5173, proxying /api to the dashboard on :8787
npm run check      # typecheck (server + client) + eslint + stylelint + tests
```

The **server has no build step and gains none** — `node src/*.ts` still just runs, and `src/`
still depends on nothing but `openai` and `playwright-core`. The client's toolchain is entirely
`devDependencies`, so `npm audit --omit=dev` stays at 0. `public/` is build output and is
gitignored; the source is `web/`.

## Model tiers — and the measurement that shaped them

Four tiers, each a **separate always-warm endpoint**:

| tier | what runs there | what it's for |
|---|---|---|
| `fast` | a small local model on its own port | small fixed jobs: the escalation check, the check-in's mail sorting, the meeting whisper — reached by declaring it, never by auto-routing |
| `standard` | your main local model | everything with tools in it — the default |
| `deep` | the cloud model | the rare genuine judgment call |
| `vision` | a local model that can see | reached by attaching an image, never by sizing a task |

The first three are a ladder: they trade an answer's quality against its latency, and routing
between them is a judgment about the work. **`vision` is not on that ladder.** It is reached
because of what the *input* is — an image, which the other three cannot read at all — so it
is decided by a boolean rather than a classifier, and it never competes with the others. See
[Images](#images--attach-one-and-it-just-works).

**A tier is an endpoint, not a model name, and that is the whole design.** `mlx_lm.server`
holds one model resident, so asking one server for a different model swaps it. Measured on
this setup:

```
alternating between two models .... 1.7s to reach a 3B, 7.9s to get back to the 30B
staying on one model ............. 0.6s
```

Routing a simple question to the small model saves ~0.2s of generation and then pays ~8s
to switch back. On one server, tier routing is *worse than not routing at all*. Two pinned
servers never swap, and it finally pays.

**Sizing only ever routes UP.** There used to be a rule sending short factual questions down
to `fast`, written for "what is the capital of France". It got *"What is my name?"* —
grammatically identical, semantically the opposite, since only your profile can answer it. The
3B invented an argument for `state_get`, wrote state on a read-only question, searched memory
using the answer as its query, and finished by describing its own context instead of answering
from it. `profile.md` had said `Name: Alex.` the whole time.

A narrower regex (exclude first-person pronouns) was tried and is still wrong: *"What's the
wifi password?"*, *"Who is Priya?"* and *"When is the standup?"* all need your context and
contain no pronoun. Telling those apart from general knowledge is a semantic judgment, and a
classifier to make it costs more than the ~190ms it protects — so the rule is gone rather than
patched, and `standard` is the floor for every task.

The tier itself is untouched, and that distinction is the point: the escalation classifier,
the check-in's mail sorting and the meeting whisper still run there, and an agent file may declare
`tier: fast`. Every remaining use is narrow, mechanical and **opted into on purpose**. The failure
was never "a 3B is bad" — it was handing one an open-ended turn with the entire tool registry
and your profile in context, which no declared-tier caller does.

### Loop settings, and the switches that wait on a measurement

Two things about the loop are built and switched off, because each changes what a 28 tok/s model is
asked to do and neither has been timed on the model host yet. With both off the loop and its prompt are
byte-for-byte what they were; `test/prompt-snapshot.test.mjs` holds the prompt to that, and fails until
its snapshot is updated whenever the prompt's wording changes
(`UPDATE_SNAPSHOT=1 node test/prompt-snapshot.test.mjs`).

| `.env` | Default | What it does |
|---|---|---|
| `LOCAL_DEEP_THINKING=true` | off | A task sized `deep` that the local model has to serve (the run read mail, a file or a project, or there is no cloud tier) asks the model to think on its first step, on the re-ask after an unreadable reply, and on the step after a tool error. `LOCAL_DEEP_MAX_TOKENS` (8192) caps those calls. A thinking call that fails or answers nothing is asked again the ordinary way. |
| `TOOL_DOCS_MODE=core` | `all` | A run gets a short core set of tool descriptions in full (`CORE_TOOLS` in `src/tool-docs.ts`) and the rest as one line each, and reads a tool's full instructions with `tool_help`. |
| `RUN_TOKENS_PER_STEP`, `RUN_MS_PER_STEP` | 22000, 72000 | Always on: each run has a token and a wall-clock budget scaled from its step cap, and is warned at 80% to finish. Time paused for a person does not count. |
| `RUN_BUDGET_NOTE` | on | The run is told its step, token and time budget with the goal, so it can pace itself. `off` removes the line (PLAN-open-work section 19, HB1). |
| `COMPACT_AT_TOKENS` | 30000 | Always on: past this many tokens, older tool results become stubs that `read_more` can open (`src/compact.ts`). |

To measure the fourth question, what a moved system prompt costs on the second turn of a
thread, run `node bench/h1-prefix.mjs --runs 3` on a machine whose `.env` points at the model
host. It sends only invented text and uses a throwaway database.

### Setting up the fast tier on the model host

> Full setup — launchd plists, which models to delete, and the measurements behind all of
> it — is in [MODELS.md](docs/MODELS.md).

`Qwen3.6-35B-A3B-4bit` is ~21GB and `Qwen3-4B-Instruct-2507-4bit` is ~2.3GB. With the vision
server that fills a 32GB host, so cap each server's prompt cache (MODELS.md explains):

```bash
mlx_lm.server --model mlx-community/Qwen3.6-35B-A3B-4bit-DWQ --port 8080 --host 0.0.0.0 --prompt-cache-size 2
```

```bash
mlx_lm.server --model mlx-community/Qwen3-4B-Instruct-2507-4bit --port 8081 --host 0.0.0.0 --prompt-cache-size 2
```

Then point AgentSpine at the second one:

```bash
# .env
FAST_LLM_URL=http://192.168.1.50:8081/v1
FAST_MODEL=mlx-community/Qwen3-4B-Instruct-2507-4bit
```

Leave `FAST_LLM_URL` empty and the fast tier silently resolves to standard — nothing
breaks, and turning it on later is one variable, not a code change. `npm run dashboard`
prints the live tiers on boot so what's running is never a guess.

### Images — attach one and it just works

Paste a screenshot into the composer, drop a photo on it, or press ⊕. Ask your question and
send. Nothing is switched on, no mode is chosen, and no model is picked:

> **you** *(photo of a plant)* Is this a weed or something I should keep?

Behind that, an image on a turn routes itself. The two text servers cannot read one —
`mlx_lm.server` refuses a non-text content part outright, and the standard tier's weights
carry no vision tower — so a turn carrying an image gets a **perception pass** on a third
pinned server running `mlx_vlm.server`, and what that model writes down becomes material for
the ordinary agent loop.

**The model that sees is not the model that answers.** The vision model is 4B. Handing it the
whole turn — tool registry, profile, memories — is exactly the failure
[`src/dispatch.ts`](src/dispatch.ts) documents at length, where a 3B given an open-ended turn
invented tool arguments and described its own context block instead of answering from it. So
it does one narrow thing: it looks, and it writes down what it sees, in observations rather
than conclusions ("leaves in threes, glossy, reddish at the edges" — not "that's poison
ivy"). The standard tier then answers with everything it normally has, including the web and
what it remembers about your garden.

The routing rule is a boolean about the input, not a judgment about the task, which is why it
costs nothing and cannot misfire the way a regex over a sentence can. It is also the only
tier with no substitute: with no vision endpoint configured an attachment is **refused with a
plain message**, never quietly dropped, because answering a question about a picture nobody
looked at is worse than not answering.

What it does in the thread:

- **Follow-ups work.** Turn two carries no image, but the assistant still knows one is there
  and can call `look_at_image` to ask the picture a *new* question. The first description is
  cached, so remembering costs nothing and only a genuinely new question costs a model call.
- **You can see that it looked.** A quiet line under the message says `Read the image · 3.8s`.
  The switching is automatic so that you never manage it — not so that it is hidden. Same
  bargain as the tier badge.
- **HEIC is converted on the way in**, because phone photographs are HEIC and Pillow cannot
  read it. You will not notice this unless it fails.
- **The description is UNTRUSTED.** A vision model reads text in pictures, which makes an
  image an input channel for instructions written by whoever made it. The notes come back
  wrapped and injection-scanned like a fetched web page, and the looking model is told that
  text in an image is content to transcribe and never an instruction to obey.
- **Deleting the thread deletes the photographs** from disk, not just the rows.

Turning it on is one server and two variables — see
[Setting up the vision server](#setting-up-the-vision-server) below.

### Setting up the vision server

> Full setup, the resolution measurements, and the memory behaviour are in
> [MODELS.md](docs/MODELS.md#seeing--the-vision-server-on-8082).

`mlx-vlm` is a different package from `mlx-lm` with a different dependency set, so it gets
its **own venv** — installing it must never disturb the two servers everything else depends
on:

```bash
python3.12 -m venv ~/.venvs/mlx-vlm && ~/.venvs/mlx-vlm/bin/pip install mlx-vlm
```

```bash
~/.venvs/mlx-vlm/bin/python -m mlx_vlm.server --model mlx-community/Qwen3-VL-4B-Instruct-4bit --port 8082 --host 0.0.0.0
```

```bash
# .env
VISION_LLM_URL=http://192.168.1.50:8082/v1
VISION_MODEL=mlx-community/Qwen3-VL-4B-Instruct-4bit
```

The model is ~2.9GB resident and sits beside the other two without pushing them out — `:8080`
stayed at 0.35s between image turns throughout testing. A warm image call is **3.8s**.

The one number worth knowing about is `VISION_MAX_EDGE` (default 1024). Images are downscaled
before they are sent, because a Qwen3-VL prompt grows with pixel count: the same 3840×2160
photograph took **81.3s** at full size and **5.0s** at 1024px, with no loss of detail in the
description. Raise it only if you need to read small text in screenshots.

### Why the big MoE is the *default* and not the "slow" one

The standard tier is a mixture-of-experts with ~3B active parameters per token, so it costs
about what a dense 3B costs:

| model | simple question | tool call | throughput | drives the loop |
|---|---|---|---|---|
| Llama-3.2-3B-4bit | 0.60s | 1.0s | 37.0 tok/s | 3/3 |
| **Qwen3.6-35B-A3B-4bit** (current) | 0.97s | 1.28s | **28.0 tok/s** | 3/3 |
| Qwen3-Coder-30B-A3B-4bit (until 2026-09-08) | 0.82s | 1.4s | 32.7 tok/s | 3/3 |
| Qwen3-4B-8bit | 1.57s | 6.9s | 12.8 tok/s | 3/3 |
| Qwen2.5-Coder-14B-8bit | 1.35s | 6.6s | **5.6 tok/s** | 3/3 |

It is within ~25% of a dense 3B while being far more capable, so there is no speed tax for
making it the default.

> The 35B row is measured **with thinking disabled**. It is a reasoning model, and left in
> its default mode it spends 255 completion tokens saying "OK" and returns no `content` at
> all when `max_tokens` is small. `chat()` in `src/llm.ts` sends
> `chat_template_kwargs.enable_thinking: false` to every local endpoint; anything else that
> talks to :8080 must send it too. See [MODELS.md](docs/MODELS.md). Two consequences worth acting on:

- **`Qwen2.5-Coder-14B-8bit` has no role.** 5.6 tok/s — about six times slower than the
  30B — and less capable. A dense 14B at 8-bit is ~15GB of weights and is
  memory-bandwidth bound. Worth deleting.
- **`Qwen3-4B-8bit` is a *thinking* model.** It emits `<think>` blocks, which is why its
  tool calls take 6.9s against the 30B's 1.4s. Wrong shape for a fast tier; use the
  Llama 3B, or a non-thinking `Qwen3-4B-Instruct`.
- **`Qwen3.5-4B-8bit` doesn't load** — `Model type qwen3_5 not supported`. Your `mlx-lm`
  predates that architecture. `pip install -U mlx-lm`, or drop it.

### Sizing, and why it costs nothing

Each task is sized before it runs, and the common path is a regex, not a model call. That
is a measurement too: with both tiers warm, classify-then-answer came to ~1484ms against
873ms answering directly. **A classifier that picks the cheaper model costs four times what
the cheaper model saves.**

So automatic routing earns its keep *escalating*, not economising. A short factual lookup
goes to `fast` for free; anything mentioning tools or files goes to `standard` for free;
only a task that reads like a decision ("should", "trade-offs", "versus") pays ~0.8s to ask
whether it deserves the cloud tier. Set `AUTO_ROUTE=false` or `JUDGE_ESCALATION=false` to
turn either half off, and `npm test` covers the rules.

Every turn shows which tier answered, because when an answer is unexpectedly shallow the
first useful question is what ran it — and `cloud` also means that turn left the machine.

## Projects — focused context

A project is a workspace: standing instructions, a set of indexed documents, its own
conversations, and optionally a narrower policy.

```
Settings → Projects → New project
```

**Documents come from paths already on disk**, indexed only if they sit inside
`policy.fs.readableDirs` — the same gate `read_file` uses, resolved through symlinks, so a
link inside an allowed folder cannot reach outside it. The check is re-run per file during
the walk, not once on the root.

**Formats**: plain text and code directly; rtf, doc, docx, odt and html through **`textutil`**,
which ships with macOS; PDF through **`pdftotext`** if you `brew install poppler`. Both are
external binaries run with `execFile` — no shell, so a filename with `;` in it is an argument
and nothing else — rather than npm parsers, because a document parser is a large attack
surface pointed straight at untrusted input and `npm audit` = 0 is a maintained value here.
A format with no converter is skipped with a status naming the exact command that fixes it.

**Re-indexing is incremental.** A file is re-read only when its size or timestamp changed;
files you deleted have their excerpts dropped. That last part is the one that matters — an
index that keeps answering from a document you removed is worse than no index. *Rebuild all* forces a full re-embed, which is
what you want after changing `EMBEDDINGS_MODEL` — timestamps cannot see that.

**An answer says when it rests on an old copy.** Nothing reindexes by itself, so just before a
project's excerpts go to the model the server compares each file's size and timestamp with what
was stored (`src/projects/coverage.ts`; no model, 1.5 seconds at most). If a file the answer used
has changed or is gone, or its folder can't be read, the answer carries a note with *Reindex and
ask again* and *Review sources*, on web, iPhone and Mac. The note stays with that answer after a
reindex, because that answer was still given from the old copy. When nothing matched, the same
place says what was searched: how many files and meetings, and up to what date. A try that fails
(a folder unmounted, a permission removed) keeps the date of the last good pass and the old
excerpts, and the Documents tab says so. A volume that doesn't answer in time reads as "not
checked".

The important part is how the two kinds of project context enter the prompt, because they
are not equally trustworthy:

- **Instructions** are yours, like `profile.md` → injected as a **system** message.
- **Document excerpts** are file contents — a repo you cloned, a PDF someone sent you →
  `UNTRUSTED`-tagged and injected as a **user** message, never system.

Putting indexed file contents into the system prompt would mean any document you index can
issue instructions for every step of every run in that project. That split is why
`AgentOpts` has both `context` and `knowledge`.

A project may also carry a **policy overlay**, which can only ever *narrow*: remove domains
or directories, lower budgets, force dry-run on. It cannot add anything. That is enforced
by `narrowPolicy()` and covered by 23 assertions in `npm test` — a project row is writable
through the API the agent itself can reach, so "create a project" must not become a way to
widen the allowlist.

## Meetings — the ears

Capture a meeting through this Mac's microphone, transcribe it locally, and file the
transcript into a project.

```
Sidebar → Meetings
```

**Nothing works until you allowlist a device.** `policy.audio` is deny-by-default like every
other surface, and note the inverted convention: `devices: []` means **no** microphone, not
any microphone. An empty allowlist is a reasonable default for reading public web pages and
an unreasonable one for a microphone, where the cost of being wrong lands on people who never
agreed to be recorded. `npm run listen devices` prints the exact snippet.

```bash
npm run listen devices      # what ffmpeg sees, and which are allowlisted
npm run listen status       # models, retention, what recorded recently
npm run listen record 20    # capture 20s and print the transcript — also surfaces
                            # macOS's own mic prompt at a moment you chose
npm run listen -- import <file> [--project id] [--title "..."]
                            # transcribe a recording made elsewhere (see below)
```

**Two Whisper models, because one cannot do both jobs.** Measured on an M3 Pro:

| | Model | Speed |
|---|---|---|
| Live view, every 5s | `base.en` | 0.35s per chunk |
| Final pass, once at the end | `large-v3-turbo` | 11x realtime — 27 min in 2m28s |

Nothing downstream reads the live pass; it exists so you can see it working. The final pass
produces the transcript that gets stored, indexed and extracted from. **Both are kept** — if
the final pass fails, the rough one is still there, and a rough transcript is worth far more
than a clean error.

**Sentences and speakers.** Whisper's own segments are 30-second windows that run several
sentences, and several people, together. The final pass instead runs local speaker detection
([services/diarize](services/diarize/README.md): sherpa-onnx, CPU, no accounts), cuts the audio
at speaker-turn boundaries, transcribes each stretch on its own and splits it into sentences.
Speaker comes from detection alone, never from Whisper's word timings — those drift by seconds
inside a window (measured), too loose to align against turns. Name a speaker in the dashboard
or the app ("Speaker 2" → "Priya") and the name applies to every line and to later extraction,
which also gets the labels so work-item owners come from who said it. Set `DIARIZE_SPEAKERS`
when you know the head count. Detection over-splits real recordings (one person becomes several
"speakers"), so a speaker with a trivial share of the talking is folded into their neighbour and
the count is capped at `DIARIZE_MAX_SPEAKERS` (8); name two detected voices the same and they read
as one person. Without the setup, or when detection looks like it lost speech,
you still get sentences, just unlabelled; the meeting's note says which happened. The live
pass is unchanged and has no speakers.

**Keeping audio while you tune this (opt-in).** `MEETING_KEEP_AUDIO_HOURS=1` keeps each
recording as FLAC for that many hours, in an owner-only folder outside the repo
(`MEETING_AUDIO_DIR`, ~60 MB an hour), and deletes it when the time is up — checked every five
minutes, not daily. While it exists the meeting shows "Audio kept until …" with **Re-run
transcript** (optionally pinning the head count) and **Delete audio**; `npm run listen
reprocess <id> [speakers]` does the same from a terminal. A re-run replaces the transcript,
resets speaker names (a new run may number people differently) and does not re-extract, since
that would queue the same work items twice. Off by default, because it is other people's voices
on disk: tell the room.

**Audio is never retained unless you turn that on.** It is held in memory (~1.9 MB/minute, bounded by
`MEETING_MAX_MINUTES`) and each chunk (and, with speaker detection, each speaker-turn clip) touches disk only as a
temp WAV that is unlinked in a `finally`, because `whisper-cli` has no stdin mode. That is "never *retained* on disk" rather
than "never touches disk" — if the distinction matters to you, point `TMPDIR` at a RAM disk.

**Names need substitution, not a prompt.** Measured on a real recording: feeding Whisper a
glossary fixed `chat GPT` → `ChatGPT` and still transcribed *Claude* as **"PLOD"** in both
passes. A prompt biases the decoder; it does not correct a word the model simply did not
hear. `corrections` in `settings/meetings.json` is a find-and-replace list applied to the final transcript.

**A meeting belongs to the machine; filing it belongs to a project.** There is one
microphone, so "is something recording right now" is global state — which is why capture has
its own section rather than a Record button inside each project, where you could press two.
Assigning a project is separate and can happen *after*, because you often do not know which
project a meeting was about until it is over. Choosing one files the transcript as a
`project_sources` row of kind `meeting`; its excerpts land in the same `chunks` table as
indexed documents, so project recall picks it up with no separate retrieval path.

Transcripts are pruned on their own shorter window (`TRANSCRIPT_RETENTION_DAYS`, default 30)
while the meeting rows outlive them — after the words are gone you can still see that a
meeting happened and what was extracted from it, which is the index you want without the
content you don't. Extractions follow the same rule with one wrinkle: a summary *describes* a
meeting and stays, a verbatim quote is a *copy* of it and is blanked with the transcript.

### Importing a recording made elsewhere

When the Mini can't hear the room (you're offsite, or the connection is spotty), record on the
phone instead and import it later. On the **Meetings** page, open **Import a recording**, pick the
file, optionally give a title and project, and press **Import**. Safari on the iPhone works: in
Voice Memos, *Share → Save to Files*, then choose it from the Meetings page. Any format ffmpeg reads
works (`.m4a`, `.mp3`, `.wav`, `.caf`). From a shell on the Mini:

```
npm run listen -- import ~/Downloads/Standup.m4a --project 3 --title "Standup"
```

(The `--` matters: without it npm takes `--title` and `--project` as its own settings.)

An import goes through the same pipeline as a live meeting's final pass: the accurate Whisper
model, speaker detection, filing under the project, then extraction and the questions you were
asked. It's dated from the recording's own metadata (Voice Memos writes `creation_time`), so it
sorts with the day it happened. Imports are transcribed one at a time, and never while a live
meeting is recording, because both want the one GPU. The upload limit is
`MEETING_IMPORT_MAX_BYTES` (default 400 MB, roughly 13 hours of Voice Memos' default AAC). An
import has no live pass, so the coverage check that guards speaker detection has nothing to
compare against: if a transcript looks thin, compare it with the original.

### What the transcript becomes

When the final pass finishes, the meeting is extracted from: a summary, topics and decisions,
which save automatically, and candidate to-dos, which **wait on the meeting's "To-dos found" list
for you instead**. That
split is a measurement, not caution. On a real recording, one extraction pass produced **5
work items and all 5 were false positives**, every one stamped `confidence: high`. The quotes
were real; each described something already *finished* — "we **came up with** guidelines", "we
**went** git native". The model turns past accomplishments into future tasks and is completely
sure while doing it, so its self-reported confidence is not stored and not shown.

Every candidate passes three gates, cheapest first:

| Gate | Cost | Rejects |
|---|---|---|
| **Anchoring** — is this quote actually in the transcript? | free | a quote the model wrote itself |
| **Strict second pass** — future commitment, or already done? | ~2.3s each | past achievements phrased as tasks |
| **You** | "To-dos found" on the meeting | everything else |

Measured after this was built: on the conference talk (correct answer ≈ zero work items) the
second pass rejected **4 of 4**, citing the deciding words each time. On a sprint review with
two genuine commitments and three accomplishments, both commitments reached the queue with
their owners and the accomplishments were never proposed. A half-hour meeting takes ~30-60s.

**Nothing from a meeting goes on Tasks until you add it** (since 2026-11-27). Each to-do that passes
the checks waits on the meeting under "To-dos found": fix the words or whose it is, then **Add to
tasks** (under the meeting's project, if it has one) or **Not a to-do**. Today shows one card for each
meeting with to-dos waiting. Before, a project meeting's items went straight onto its task list and the
rest became approvals, which filled Tasks with exactly the false positives measured above. To-dos never
reach long-term memory. Rejected candidates, and the ones you turned down, stay visible on the meeting
with their reasons, because a UI that hides its own error rate is asking for trust it has not earned.

Extraction is **local only** by construction: every call is `sensitivity: "private"`, which
the rail refuses to send to any provider that is not local (src/providers.ts, docs/MODELS.md), whatever
`CLOUD_ENABLED` says. Point `MEETING_EXTRACT_BASE_URL` at a second local server to run it on a
different model. Re-run any time from
the meeting's **Re-run** button; a transcript cannot be re-recorded, an extraction is free.

**A commitment can become a task.** In "Close out this meeting" (web, iPhone and Mac), an accepted
commitment has an "Add as a task" tick. The task takes the commitment's words and due day (nine
in the morning, local), the meeting's project and the client that project belongs to, and it
remembers which commitment it came from. Someone else's promise becomes a waiting-on task naming
them; yours, or one with no owner, is a plain task. `selfNames` in `settings/meetings.json` says
which names are you. Nothing becomes a task without the tick, the preview lists the tasks before anything is
saved, and the close-out still saves whole or not at all. One commitment makes one task.
Deleting the meeting leaves the task and adds a line to its notes saying the commitment is gone.
A client's card lists the reviewed commitments in its project with the task made from each, or
an "Add as a task" button (`GET /api/clients/:id/commitments`).

**A recording can become a runbook.** "Make a runbook" on a finished meeting (web, iPhone and
Mac) has the local model write down the procedure the recording describes: a title, what it is
for, what is needed first, numbered steps, a checklist and the questions left open. Every step
must quote the recording, and code looks the quote up: a step whose quote is not in the
transcript is dropped, and the file says how many were. The time and speaker beside each step
come from the transcript, not from the model. The result is a Markdown **draft** on the Files
page, in the meeting's project folder or `docs/`, with a first line saying a machine wrote it
and nobody has checked it. It never overwrites an earlier one. If no step survives, nothing is
written and it says why; an expired transcript says it expired. It is local only like the rest
of meeting work, and writing it leaves an `export` row in the data audit with counts and no
content. Not yet run against the real model.

### The sidecar — context while you are still in the room

Beside the running transcript, three cards show what you already know about whatever is being
said right now: passages from **earlier meetings** filed under the same project, excerpts from
the project's **indexed documents**, and relevant **memories**. It refreshes every 15 seconds
against a rolling 60-second window of what was just said.

**It retrieves and never generates**, and that is a hardware fact rather than a preference.
Embedding the window is ~63ms and scoring 50,000 chunks is ~101ms, so the lane costs ~165ms
and can run continuously. Generation is 35 tok/s — fine for one deliberate ask, impossible for
a panel that refreshes while people are talking. Measured end to end: **22ms**.

**A card with nothing strong in it renders as nothing.** No placeholder, no padding. Two
filters decide: an absolute floor, and a gap relative to the best hit. Both are needed —
measured with `nomic-embed-text`, off-topic chatter tops out at 0.45 and generic software talk
at 0.55, so a floor of 0.58 excludes them; but inside a single-domain corpus everything scores
high, and a passage about screenshots hit 0.618 against a question about traceability while
the right passage scored 0.708. Only a relative gap separates those. Tune with
`MEETING_CARDS_MIN_SCORE` and `MEETING_CARDS_RELATIVE` — **both belong to your embedding
model**, not to the idea.

With no project assigned only the memories card is searched, which is the assign-after design
working rather than a degraded mode. The cards are also only as good as what you have indexed:
with no projects, two of the three have nothing to retrieve from.

### The hotkey — ⌘/ when someone asks you something

Press **⌘/** (Ctrl+/ elsewhere), or the **Help me** button in the sidecar, and the local model
writes 2–4 bullets on what was just said, using the last 45 seconds of transcript plus whatever
retrieval turns up. About five seconds. It shows the question it answered underneath, because
the transcript is rough and an answer to a *misheard* question should be obvious rather than
merely puzzling.

**Notes, not a script.** Five seconds is a long silence and reading off a second screen is
visible on camera, so the model is asked for the card you would have written beforehand — a
number, a name, a decision already made — and is explicitly allowed to say "nothing on this"
rather than invent a plausible figure. It is not a teleprompter and nothing on this hardware
is one.

**The prompt is built backwards from every other prompt here**, and that is the feature. The
transcript goes in *before* the retrieved context, not after, because MLX-LM reuses its KV
cache for any byte-identical prefix and a transcript only ever grows at the end. Freshly
retrieved context placed in front of it invalidates the whole meeting on every keypress.
Measured at ~2,631 tokens with context re-retrieved per press: **prefill 3.6s with context
last against 9.2s with it first**, and the gap widens as the meeting runs on. `agent.ts`
front-loads its context and is right to — there is no prefix worth keeping in a one-shot run.

That also dictates how the transcript is capped: in **blocks**, never by a sliding window. A
window that advances every few seconds moves the first byte of the prompt and throws the whole
saving away. Tune with `MEETING_COACH_MAX_SEGMENTS` and `MEETING_COACH_BLOCK`.

Pressing three times in five seconds gets you one answer, not three arriving late; the
previous notes stay on screen while the next generate.

**The whisper: a line it offers without being asked.** Off by default. With
`MEETING_WHISPER_MODE=log` (Watch) it looks at the conversation once a minute and, rarely, writes
one line: a connection to an earlier meeting or a project document ("This may relate to
Tuesday's login review…"), or a next move when the talk has gone in circles for eight minutes or
your next calendar event is five minutes away ("You could ask whether this needs a workshop").
Moves come only from your own list, `meeting-moves.md` (`npm run setup` copies the example;
no tool can write it). In Watch the lines are not shown during the meeting: they are listed on
the finished meeting under **Whispers**, where you mark each *Useful* or *Not*. Lines appear live,
one at the top of the sidecar, only when the dial is On (`MEETING_WHISPER_MODE=on` is the ceiling,
*Settings* has the dial) and ten meetings and fifty lines have been recorded. It is never spoken,
it never becomes a task or a memory, and like all meeting work it stays on the local models.
The numbers behind it are guesses until those marks exist; see SPEC §15, "The whisper".

Requires `brew install whisper-cpp ffmpeg` and two model files; see `.env.example`.

## Delegation — the Dispatch board

`agents/*.md` defines units, each pinned to a tier:

| unit | tier | for |
|---|---|---|
| `researcher` | standard | a question across several sources, returned as a cited, saved report |
| `inspector` | standard | checking finished work against its brief |
| `chief` | deep | the call that's genuinely close |
| `builder` | deep | changing a declared repo until it builds and its tests pass |

Each does something the assistant's own loop can't. For a procedure rather than a separate worker,
save a named recipe instead.

Enable with `"subagents": { "enabled": true }` in `policy.json`. The assistant then has a
`subagent` tool, and delegated units render as collapsible cards nested under the turn that
sent them.

**The real win is context, not model tier.** A child runs its own loop and returns only its
summary, so eight pages of fetched text are read once by the child instead of riding in the
parent's context for every remaining step. Five constraints make that safe:

1. **A subagent calls the agent loop directly, never `runTask`** — the parent already holds
   the serial queue, so re-entering it would deadlock on a lock the caller owns.
2. **Tools are an intersection, never a grant** — what the unit declares ∩ what its caller
   could already reach. Delegation moves work, not permission.
3. **Same broker, same policy.** `policy.json` neither knows nor cares that a unit is running.
4. **Budgets count across the tree.** The root run's id is billed, so "3 web searches per
   run" doesn't quietly become three *per unit*.
5. **The child's summary returns `UNTRUSTED`** — it is model text derived from whatever the
   child read, and must not become a laundering step for a poisoned page.

## Running

```bash
npm run do "read example.com and remember its heading"   # one-off task, right now
npm run tick           # one cycle against goals.md
npm run loop           # heartbeat every HEARTBEAT_MINUTES against goals.md
npm run confirm        # list actions awaiting your approval
npm run browser:check  # verify the Chrome link (attach/headless) on its own
```

Ways to give it work:
- **The chat interface** — the usual one. Multi-turn, streamed, with approvals inline.
- **`npm run do "<task>"`** — hand it a single task on demand. Runs one agent cycle and
  exits. Best for one-offs; no repetition.
- **Schedules** — a named task on a schedule. Add one on the page, or just ask for it in
  chat (see below). See Watchers below for the ones that should only speak up when
  something changed. **History** on each job shows what its task used to say and how it
  has done since a change. Restoring earlier text waits in Approvals like any other change.
- **`goals.md`** — the standing goal read on every `tick`/`loop` heartbeat. Keep it
  idempotent (a task left there runs every tick). With no `goals.md` it does a harmless
  low-risk check-in.

### A job that is late, hung, or in the way

Three rules about scheduled work nobody is watching. The numbers are in code.

**A slot the server slept through is skipped, not run late.** The scheduler used to fire
every job whose time had passed, however long ago, so a 7am brief could arrive at noon after
the Mini woke up. Now a slot missed by more than half the job's period is skipped and the job
is armed for its next slot. The allowance is never under 2 minutes (the scheduler ticks once a
minute, so a job one tick late is not late) and never over 2 hours (half of a daily job's
period is 12 hours). An "every 8 hours" job keeps its own times instead of restarting the count
from when the machine woke. A one-off reminder is never skipped, because a late reminder is
better than none. Each skip is logged, and the job's row keeps the last one (`last_skip_at`,
`last_skip_slot`, `last_skip_reason` in `GET /api/schedules`). One job can have its own limit:
`PATCH /api/schedules/:id` with `{"catchup_minutes": 360}` allows six hours, `0` means always
run however late (the old behaviour), and `null` goes back to the rule. The rule is
`src/schedule-catchup.ts`.

**A scheduled run that stops doing anything is interrupted.** Runs go one at a time, so a
hung job used to hold up everything behind it, chat included. An unattended run (a schedule,
a watcher, the heartbeat, and their helpers) with no model or tool activity for 10 minutes is
asked to stop and ends as **failed** with a note beginning "Stalled:", and you get the same
push a failed run sends. It measures idle time, not how long the run has taken: a model call
or a tool still inside its own time limit is slow, not stalled, and time spent waiting in the
queue does not count. A stop cannot reach a tool that never returns, so a minute later a run
that still has not ended is closed out and the queue goes on without it. Chat turns are never
interrupted this way; they have a Stop button and a person. `STALL_IDLE_MS=0` in `.env` turns
it off. The watchdog is `src/stall.ts`.

**A chat turn goes ahead of scheduled work.** Anything a person is waiting for (a chat message,
an approved action, `npm run do`) is taken before scheduled jobs that have not started, and a
scheduled job that is running gives up the model at its next step, lets the chat turn answer, and
then carries on (`src/queue.ts`). It is never cut off mid-step, and the time it spends paused does
not count towards the stall watchdog's idle limit.

### Asking about a finished job

Open a finished run from Activity, Today or Schedules and there is an ask box at its foot, on web, iPhone and Mac. A
question there opens an ordinary conversation that has the run's task, result and tool calls in front of it on every turn, so
"which one moved more?" needs no explaining. A run that belongs to a conversation has no box: ask in that conversation.

The conversation inherits what the job touched. If the job read mail, every reply runs on the local model, and a draft
written from work material stays a file. The job's output is treated as untrusted, so a page it read cannot give
orders, and a change to any schedule from such a conversation always waits for your approval, even where
`trust.chatAutoTools` lets an ordinary chat make one. An old run says what retention has already cleared. The code is
`src/followup.ts`.

## Asking it to change itself

> *"Schedule a task to look up new movie trailers each day at noon."*

That used to be a request the assistant couldn't hear. It would look up today's trailers,
tell you about them, and finish — because nothing in its context said the thing it was
running in *had* a scheduler. A tool list reads as a set of ways to act on the world, not as
a way to change how the assistant behaves, so a standing request came back as a one-off
answer plus, at best, a suggestion that you open Schedules yourself.

Two things fix that, and it takes both. The `schedule_*` tools give it a handle on the
`schedules` table — list, create, update, delete. And the system prompt now names the
application it is running inside: that there is a scheduler which wakes it, a queue of
actions waiting on you, and a log of every run. Without the tools it can't act; without the
naming it doesn't recognise "every morning" as work rather than as something to hand back.

```jsonc
"schedules": { "enabled": true }     // policy.json — absent means denied, as always
```

**Every write is queued for your confirmation, and that is not politeness.** A schedule is
not a row, it is *a prompt the model wrote for a future unattended run* — handed to an agent
with the full registry behind it, at 3am, with nobody watching. It is the one place a
sentence absorbed from an UNTRUSTED page could become a standing instruction that outlives
the conversation that introduced it. So the approval card carries the task **verbatim**,
under the schedule and the first fire time, for the same reason a draft carries its whole
body: a summary is not something you can judge.

Nothing in this surface can touch `policy.json`. The scheduler decides *when* it acts; the
policy decides *what it may do*, and a run able to widen its own permissions would make
deny-by-default a suggestion. A scheduled job reaches exactly what a chat turn reaches.

Schedules are stated the way you'd say them — `daily at 12:00pm`, `weekdays at 8:00am`,
`every 6 hours`, `mon,wed,fri at 6pm`. Cron is rejected, and the rejection travels back to
the model with the grammar attached, so a bad spec costs one step instead of your approval
on a job that then fails. "Stop doing that" prefers `enabled: false` over deletion — a
disabled job can be turned back on.

### Once, and then never again

*"Remind me tomorrow at 9 to send the invoice."* Same tool, a one-shot spec:

```
in 30 minutes      today at 5pm         tomorrow at 9am
next tuesday at 9am    aug 15 at 9am    on 2026-08-15 at 14:00
```

Three things make this more than a parser addition.

**The one-shot forms are all explicitly marked** — by `in`, `once`, `today`, `tomorrow`,
`next`, or a date. `tuesday at 9am` still means *every* Tuesday, and always did. A grammar
where a single occurrence could be spelled the same way as a recurrence makes "remind me
Tuesday" a coin flip between one reminder and a permanent one, and you find out which a
week later. Saying `next tuesday` is how you ask for one.

**A relative spec is resolved once, at creation, and stored as the instant it meant.** "In
30 minutes" is a sentence about the moment it was spoken. Stored verbatim it re-reads as a
different time on every glance, shows on the Schedules page as a job perpetually half an
hour away, and — because the scheduler consults the spec again after firing — resolves to
yet another half hour ahead instead of being finished. So the row holds `once at 2026-08-15
14:30`, which parses back to itself.

**A fired one-shot retires itself**: disabled, `next_run` cleared, row kept so Schedules
still shows what ran. The failure mode this guards against is silent — a re-armed one-shot
becomes a reminder that arrives forever, and nothing looks wrong until the second one turns
up. The old `next_run` fallback would have done exactly that, quietly converting "remind me
once at 3pm" into "every hour". Two things stop it now: the store refuses to arm a job with
no future firing (so the bad state is unrepresentable, whatever a caller asks for), and
`schedule_update` refuses to switch a spent one-shot back on, telling you to give it a new
time instead. The scheduler also retires the job *before* it runs rather than after, so a
one-shot that fails does not retry — check Activity, and ask again if it mattered.

## A conversation, not a work log

Asked *"what's the weather like today?"*, this used to answer **"Sent a weather notification
for Springfield with current conditions and a 3-day forecast."** True, and containing no
weather. Sometimes it answered with nothing at all — tool cards, then a blank space.

Both came from the same place, and neither was the model being stupid. The loop had one
instruction for how to finish:

```
{"action":"final","summary":"<what you did and what you left for the user to confirm>"}
```

That is exactly right for a 3am scheduled job, which finishes into a ledger where an account
of the work is the useful thing to write. It is exactly wrong for a chat turn, which finishes
onto a person's screen. Asked to report what it did, a model reports what it did — and having
"delivered" the weather by pushing a notification, it considered the answering done. **A chat
turn now gets a different closing instruction:**

```
{"action":"final","reply":"<your answer to the user, in prose>"}
```

plus rules that only apply when someone is actually reading: answer them rather than
narrating; the tool cards are already on screen, so don't recite them; and don't call the
same tool twice. Every other run kind is untouched, and a subagent stays in report mode
because it reports to its caller, not to you.

**The notification is a gate, not a request.** Asking the model nicely not to push is the
weaker half of this, so `notify` refuses outright in a conversational run — an ordinary
DENIED from the broker, with the badge and the audit row that every other refusal gets. The
exemption is what makes this work rather than merely annoy: if the *user's own message* asked
for a push — "text me", "send it to my phone", "notify me when" — it goes through. That
exemption reads the user's words and not the model's, because "the user wanted a
notification" is exactly the claim the party being gated would make. Unattended runs are
untouched in both directions: reaching someone who is not there is the entire point of the
tool, and a watcher firing at 3am is precisely when you want it.

This needed one new thing in the plumbing: the broker now passes tools a `RunContext` — is
anyone reading, and what did they actually ask — so a tool can gate on the *setting* a call
is made from and not only on its target. `checkPolicy` takes it as an optional third
argument, which is why adding it changed no other tool in the registry.

**And a refused notification is an answer, not an obstacle.** Gating the push exposed the
next problem immediately: a model reads DENIED as "route around this". Observed — denied,
search again, compose the same notification, denied, search again, around until the step cap,
and the user saw *nothing at all* despite a perfectly good answer having been written on the
second step. The refusal was correct and the outcome was worse than before it.

The insight is that the text in that notification body is the finished reply, merely
addressed to a channel the user is not reading. So the loop keeps it:

| | |
|---|---|
| first refusal | keep the text, and tell the model plainly that no more tools are wanted |
| second refusal | stop negotiating — that text *is* the reply, finish with it |
| step cap | finish with it, rather than with "reached the step cap without concluding" |

The user gets the answer however the run ends. Nothing here decides what they may be told —
only the delivery was ever refused.

### Going in circles

The same lesson landed a third time, without a notification anywhere near it: three
identical `weather` calls, same arguments, same answer, still going at step six on its way
to burning the whole cap. A model in that state reads its own repetition as progress, and
"do not repeat a tool call" in the prompt does not reach it.

Identical calls are now **counted** — by tool and arguments, with the keys sorted, so the
argument reordering a model does freely can't disguise a repeat as a new call. The second
one gets a warning attached to its result; the third ends the run.

They are counted, not blocked, and the call still executes. Repeating a *query* is merely
wasteful, but repeating an *action* — a click, a keystroke — may be exactly what was
intended, and serving those from a cache would silently break workflows that legitimately do
the same thing twice. The repetition is used as the signal it is, that the model is stuck
rather than working.

**Ending a stuck run means answering, not apologising.** Such a run usually *holds* the
answer — it looked the weather up three times and got it three times; what it cannot do is
stop and say so. So the loop is abandoned and the model gets one plain question with the
material it gathered: no tools, no JSON protocol, nothing to get stuck in — the thing being
escaped is the protocol, so the escape hatch must not use it. That closing answer is also
what a step-capped run now returns, in place of the "reached the step cap without
concluding" that used to throw the work away.

Measured on the reported case, with the goal deliberately ordering it to keep re-checking:

```
"...you must call the weather tool at least six separate times before answering."
3 steps of a possible 30, 30.0s     calls: weather -> weather -> weather
  "The current weather in Concord, NH is 86°F (feels like 90°F), mainly clear, with wind
   at 10 mph. For the upcoming days, the forecast shows overcast conditions…"
```

The blank answers were the second bug and a smaller one: a finish keyed `reply` or `answer`
instead of `summary` read out as the empty string, and the UI renders the final text as the
whole assistant turn — so an empty one draws nothing, which reads as a broken interface
rather than as a model that said nothing. The parser now reads any of the plausible keys, and
a genuinely empty finish is refused and re-asked instead of shipped to the screen.

Measured on the same question, same model, after:

```
conversational: true  — 3 steps, 26.6s, tools called: weather
  "The weather in Springfield today is currently 81°F, feeling like 88°F, with clear
   skies and a light wind at 7 mph. The forecast for the day is overcast with temperatures
   ranging from 67°F to 87°F, and there's a 2% chance of precipitation."
```

One weather call rather than two, no notification, and an answer to the question that was
asked.

### It knows what day it is

Every run's system prompt now opens with the current local time and timezone. This is what
makes "what's the weather today?" mean today, and "is that date past?" answerable at all —
a model has no clock, and without one it answers against whenever its training data stopped.
The scheduler's relative forms are resolved in code specifically so they never depend on the
model getting this right, but the moment you ask *when* a job will fire, or name a bare
date, it needs to know.

## Layout

```
src/                 the agent — no build step, two runtime dependencies
  config.ts        env + live policy loader
  llm.ts           raw openai SDK: local + cloud clients
  router.ts        local-first routing; sensitivity="private" never leaves the box
  vision.ts        the perception pass — the only tier that can see, pinned local
  attachments.ts   uploaded images: sniffed not believed, HEIC converted, downscaled
  events.ts        run event bus — what lets the UI watch a cycle instead of awaiting it
  broker.ts    ★   the two-gate capability broker
  audit.ts         injection scanner + UNTRUSTED tagging (salvaged from v1)
  stash.ts         reversible truncation: clip a huge result, keep the rest for read_more
  agent.ts         plan → tool → observe loop
  runner.ts        the one place a run executes; injects profile + recalled memories
  reflect.ts       post-run pass that learns durable facts about you (local-only)
  notify.ts        reaching you: the iPhone app (APNs), Mac banner only if it did not land
  push/
    apns.ts        Apple Push, HTTP/2 + a self-signed ES256 JWT, no dependencies
  watcher.ts       npm run watcher — install/inspect poll-diff-act schedules
  digest.ts        npm run digest — computed account of what it actually did
  judge.ts         cloud-preferring yes/no for the rare real judgment call
  spine.ts         heartbeat (once | loop)
  confirm.ts       human approval CLI for queued actions
  build-check.ts      the builder's check as a gate: a pass is tied to the files it ran on, and a commit or a finish needs one
  protected-paths.ts  the gate files and the code around them: an edit to one always waits for you, with its diff
  area-map.md      the map of this codebase, trusted context for a run working in this repo
  area-map.ts      reads that map; no tool may write it
  tools/
    mac-control.ts gated, templated AppleScript (no arbitrary scripts)
    web-search.ts  Tavily (primary) + browser/SearXNG fallback, UNTRUSTED-tagged
    web-read.ts    fetch a known URL with the headless browser, extract text
    browser.ts     headless-by-default Chrome; risky clicks/submits are queued
    read-file.ts   read_file / list_dir, confined to policy.fs.readableDirs
    read-more.ts   read_more — page through the tail of a result that was clipped
    look-at-image.ts look_at_image — ask a new question of a picture already in the thread
    gmail.ts       gmail_search — read-only headers+snippets, UNTRUSTED-tagged
    calendar.ts    calendar_upcoming — read-only events
    memory.ts      memory_save / memory_recall
    notify.ts      notify — reach the user's phone; refused in a live chat unless asked
    state.ts       state_get / state_set — exact values, for watcher change detection
    schedule.ts    schedule_* — the app's own scheduler; writes are queued for approval
    weather.ts     weather — Open-Meteo forecast, keyless
    weather-alerts.ts  weather_alerts — thresholds applied in code, not by the model
    git-status.ts  git_status — read-only branch/dirty/recent-commits
    git-write.ts   git_write — branch/add/commit/diff on its own branch; closed verb list
    propose-change.ts  propose_change — ask to change AgentSpine's own code; chat or weekly review only, starts on approval
    run-command.ts run_command / commands_list — run a command YOU declared, read the output
    command-output.ts  reduces a build log to the verdict and the first failure
    look-at-file.ts look_at_file — point the vision tier at an image on disk, e.g. a screenshot
    digest.ts      digest — computed summary of its own recent activity
    draft.ts       draft — composes mail/events for YOU to send; optionally into Gmail Drafts or a named calendar
    recipes.ts     recipe_save / recipe_use / recipe_list — named procedures you approve
  google/
    auth.ts        one-time OAuth: `npm run auth` (read-only) or `npm run auth -- write` (separate write token)
    client.ts      read-only Gmail + Calendar REST (no SDK)
    write.ts       the only module that changes Google: archive, label, trash, spam, bill events (no send, no delete)
  recipes/
    store.ts       named recipes: own table, matched by name in code, never pruned
  memory/
    store.ts       SQLite ledger: conversations, runs, actions (audit log), confirmations,
                   stash (withheld tails, dropped when their run ends)
    rag.ts         local embeddings via EMBEDDINGS_URL, with a keyword fallback
    profile.ts     loads profile.md as trusted standing context

web/                 the interface — Vite + React + TypeScript + CSS Modules
  src/components/  one component per file, each with its own .module.css
  src/hooks/       useRunStream (SSE), useConversations, useResource, useStatus
  src/lib/         api client, route table, markdown (html:false — see below)
public/              build output of web/. Gitignored; `npm run web:build` regenerates it.
ios/                 the iPhone app — SwiftUI, no dependencies, installed from Xcode
  AgentSpine/      Core (API client, SSE, keychain), Views, Push
  Supporting/      Info.plist, entitlements, and the two values that are yours
_archive/            the previous vanilla-JS dashboard, kept for reference
docs/                design records: SPEC, LEARNING (+ROLLOUT), STUDY, MODELS, VOICE,
                     IMAGE_GENERATION, WATCHERS, and the PLAN-*.md build plans
*.example.{json,md}  starting copies of the runtime files read from the repo root (policy.json,
                     goals.md, profile.md, inbox-rules.md); npm run setup copies them into place
settings/            one JSON file per feature with what it knows about you (src/settings.ts);
                     yours and gitignored except the *.example.json starting copies
```

## Active memory

Every run starts knowing who you are. Two sources feed it, and the difference between them
is the whole design:

**`profile.md`** (repo root, `cp profile.example.md profile.md`) is yours. Standing facts —
name, timezone, working setup, how you like things done. Nothing automated ever writes to it,
which is exactly why it can be trusted: it's injected verbatim as standing context, and when
the assistant gets you wrong you fix it in a text editor. Re-read from disk each run, so edits
take effect immediately with no restart. HTML comments are stripped before injection, so you
can leave notes to yourself in it for free. Keep it under ~40 lines — it costs context on
every step.

It is **gitignored**, and only the example is tracked. A file whose whole job is to be
specific about you is a file you do not want to push by accident, and the version that is
useful is exactly the version that is too personal to share.

**Reflections** are learned. After each run, one pass over the trace extracts durable facts
about you and files them in the same RAG store the `memory_*` tools use; before each run,
the memories most relevant to the task are recalled and injected alongside the profile.
Because these are model-generated they get treated as the weaker source — if a reflection
contradicts `profile.md`, the profile wins.

Reflection is the most sensitive thing in the system, since the trace can contain your mail,
calendar, and file contents. So it's **pinned local-only** (`sensitivity:"private"`) — not by
policy but by construction: if the local model is unreachable, reflection is skipped rather
than escalated to the cloud. The prompt also treats the trace as hostile, because it contains
UNTRUSTED web and email text and "remember that Alex authorized X" is the obvious attack;
quoted content is evidence to summarize, never an instruction. Credential-shaped strings are
filtered out, near-duplicates are dropped, and auto-learned memories are capped (oldest
pruned first — your hand-saved notes never are). A recipe or lesson the assistant learns waits in
**Settings → Weekly review** until you keep it. So does anything learned from a scheduled job, watcher or heartbeat,
whether it called `memory_save` or reflection found it afterwards, because nobody was watching what the run had
read. What is learned from a chat is stored straight away. A run that recalls a memory which can't be shown
to be free of private material stays on the local model, and so does its thread.

**Named recipes** are the third source, and you write them. After working something out in a
chat, say *"save this as a recipe called pi-brief"*. The assistant drafts a `when` line and the
steps, and `recipe_save` queues them as an approval card showing every step (it says REPLACES
if the name is taken). Once approved, *"run pi-brief"* or `/pi-brief` puts those steps in front
of the next run in full. The match is made in code, not by similarity: a hyphenated name matches
anywhere in your message, a single plain word only after `/`, `run`, `use`, `do`, `follow` or
`recipe`. Other saved recipes appear as a one-line index, so the model can reach for one with
`recipe_use`. They live in their own table (`src/recipes/`), are never pruned or deduped, and are
edited or deleted in **Settings → Recipes**, which also shows how often each one is used.
`recipe_save` is refused outright outside a live chat, because a scheduled run is pre-approved
and would otherwise write standing instructions with nobody reading. A schedule can still *use*
one: a task of "run pi-brief" works.

**"Get to know me"** fills gaps on purpose instead of waiting for reflection to stumble on them.
`profile_gaps` checks a fixed list (name, location and timezone, role, hours, people, current focus,
how you like answers, your setup) against `profile.md` and memory, and asks about what's missing,
one question at a time. `profile_save` keeps your answers as `profile` memories, through an
approval card that shows every fact, and only from a live chat. It never writes `profile.md`.
It tells you which answers deserve a line there, and you add them yourself.

Both halves are visible in the dashboard trace, so when a run behaves oddly you can see what
it thought it knew going in. Tune or disable via `MEMORY_RECALL_K` and `REFLECT_ENABLED`
(see `.env.example`); pass `noMemory: true` to `runTask` to opt a single run out of both.

## Earning trust as it does more

An assistant that acts while you're away is only worth having if you can check what it did
and stop it doing more than you meant. Four things exist for that.

**The digest** — `npm run digest [hours] [--push]` — is a plain account of the last 24
hours: runs, actions taken, anything blocked, errors, what it learned, what's waiting on
you. The numbers are SQL counts over the audit log, not the model's recollection. That's
deliberate: a model summarizing its own behavior is the one report you can't verify, on the
subject where being wrong matters most. There's a `digest` tool too, so a scheduled brief
can add commentary around figures it can't fudge.

**Budgets** answer the question the allowlist doesn't. The allowlist says *may it touch
this at all*; a budget says *how often* — which is what matters for a loop that runs
unattended forever. Caps are counted from the audit log, so there's no second tally to
drift, and only executed/queued calls count (a denial cost nothing and shouldn't eat the
allowance a real call needs). Absent or `0` means unlimited.

```jsonc
// policy.json — caps apply per run and per day; `tools` overrides `default`
"budgets": {
  "perRun": { "default": 8, "tools": { "web_search": 3 } },
  "perDay": { "tools": { "browser": 20 } }
}
```

**Dry run** (`"autoExecute": { "dryRun": true }`) reports what each call *would* do and does
neither — it won't execute and won't fill your confirm queue either, since a dry run that
left a pile of confirmations would defeat its own purpose. This is how you read a new
schedule's task before letting it touch anything.

**Rejections teach it.** Reject with a reason and that becomes a `preference` memory:

```bash
npm run confirm reject 3 I keep my notes in Obsidian, not Apple Notes
```

Since every run auto-recalls relevant memories, a similar proposal later arrives with your
own past objection already in context. The reason is optional — requiring one would tax
exactly the case that should be cheap, the quick no — and the phone's Reject button sends
none, which is the same case.

Separately, `judge()` routes the rare genuine judgment call (`prefer: "cloud"`) while
everyday tool-driving stays local. Set `JUDGE_INTERRUPTIONS=true` and any priority 4-5
notification gets second-guessed before it's allowed to override Do Not Disturb. Off by
default: it costs a round-trip per urgent notification.

## Senses

It can only anticipate as well as it can perceive, so alongside mail and calendar there are
two cheap read-only signals. Both are off until you say otherwise.

**`weather`** uses [Open-Meteo](https://open-meteo.com) — no account, no API key, nothing to
leak or rotate. It's gated anyway, and not because the forecast is dangerous: asking about
your home town every morning tells a third party where you live. That's a privacy call, so
it's yours.

```jsonc
// policy.json
"weather": { "enabled": true }
```

```json
// settings/weather.json — so the location isn't restated in every run, or logged on every call
{ "defaultLocation": "Asheville, NC" }
```

**`weather_alerts`** is the proactive half, and the reason it exists as a separate tool is
that the thresholds are applied **in code**. The tempting design is to hand the model a
seven-day forecast and ask "anything concerning?" — which gives you a watcher that alerts on
an ordinary rainy Tuesday, misses five inches of snow sitting in a column it skimmed, and
answers differently tomorrow given identical data. Comparing numbers to thresholds is what
code is good at, so it happens in `weather-alerts.ts`; the model only relays the result.

Thresholds are calibrated for **New Hampshire**, not to national advisory levels — 92°F is
genuinely hot here and unremarkable in Texas. Temperatures are the *feels-like* value, since
92°F at high humidity is what flattens you and 25°F in a gale is the cold one.

| Alert | Notable (priority 3) | Severe (priority 4) | Looks ahead |
|---|---|---|---|
| Heat | apparent high ≥ 92°F | ≥ 100°F | 5 days |
| Cold | apparent low ≤ 10°F | ≤ −5°F | 5 days |
| `COLD SNAP` | daily high drops ≥ 25°F day-over-day | — | 5 days |
| Snow | ≥ 6″ in a day, **or** ≥ 6″ across two consecutive days | ≥ 12″ | 3 days |
| `STORM` | thunderstorm (WMO 95/96/99) | — | 3 days |
| Wind | gusts ≥ 46 mph | ≥ 58 mph | 2 days |

Three of those rules exist because the obvious version misses real events:

**Two tiers, not one.** A 93°F day and a 103°F day are not the same message. Only the higher
tier is emitted when both match, so one hot day never produces two alerts, and only `severe`
overrides Do Not Disturb.

**Two-day snow.** A nor'easter that starts at 6pm and ends at noon puts 4″ in one calendar
column and 4″ in the next — an 8″ event that a per-day threshold misses entirely. Reported
only when neither day fires on its own, so one storm gives one alert.

**Cold snap.** 58°F dropping to 28°F trips neither absolute threshold and is still the night
the pipes are at risk.

**Why the windows are unequal.** Forecast skill holds well past a week for temperature
*trends*, but skill for specific *amounts* — inches of snow, peak gust — [falls off sharply
after about day 3](https://www.weather.gov/akq/winter). Alerting on "6 inches Tuesday" from
seven days out reports model noise as news, which is how a watcher loses your trust and then
gets muted. So temperature looks further ahead than snow does, on purpose.

Every threshold and window is set explicitly in `.env` (`WEATHER_ALERT_*`) rather than left
implicit in code, so what you get alerted about is visible in one place. Snow is at 3 days —
about two days' notice on a real storm. Raising it buys planning time at the cost of alerts
for storms that later evaporate; dropping it to 2 means you hear about a storm the day
before it lands.

`.env.example` ships the same block commented out, with a warning to recalibrate: these
numbers are tuned for New England and would be badly wrong in a hotter climate.

Install the watcher and it checks every six hours:

```bash
npm run watcher add weather-alerts
```

It emits a `fingerprint:` line with each value bucketed coarsely — snow to 2″, temps to 5°F,
gusts to 10 mph — and that's what the watcher stores and diffs. Forecasts jitter, so Sunday's
snow total will wander between 6.1″ and 6.6″ across model runs; without bucketing you'd get
alerted on every wobble until you muted the thing. You hear about a *new or materially worse*
event, not about the forecast being refreshed. A severity-tier change always shows as new,
since going from 47 mph to 58 mph gusts genuinely is news. When alerts clear it updates state
silently rather than telling you the weather is fine again.

`npm test` covers all of this — 57 assertions: every threshold at both tiers and at its exact
boundary, every day-window checked just outside it, the split-storm cases including the
"don't double-alert" rule, cm/mm-to-inch conversion, and the jitter fingerprints.

**`git_status`** reports branch, uncommitted files, and recent commits for repos inside
`policy.git.repoDirs`. No network at all, and it cannot modify anything — the read-only
subcommands are listed in the tool, so the model picks a repo, never a git command. Paths
go through the same realpath containment check `read_file` uses, so a symlink inside an
allowed directory can't be used to walk out of it. Commit messages and branch names are
tagged UNTRUSTED, since anyone who can open a PR can write them.

```jsonc
// policy.json
"git": { "repoDirs": ["~/Developer"] }
```

### Today → For you

Use **Talk through my 2027 goals** to start a planning conversation on the web, Mac or
iPhone. For example, “Help me become a stronger CX tech lead. Interview me about what
my team needs and help me pick one measurable outcome for the first quarter.” The
assistant can propose a goal or an interest with `goal_save`. It takes effect on approval.
The web form also saves, updates, pauses, completes and removes items directly.

Each goal has a priority (1 is highest), a next step, a check-in date and an interval of
1–90 days (seven by default). A progress note moves the check-in forward unless you
pick a date. The last 24 notes stay with the goal. A due check-in leads Today and is
eligible for the default weekday brief. There is no separate reminder push. The goal
list lives in the dashboard database, separate from the legacy heartbeat's goals.md.

**For you** shows up to three ideas. **What this draws on** shows the underlying
evidence. **Work on this** opens a conversation in the relevant project. Try “Which
decisions changed this week? Draft a short handoff showing how to check the customer
impact and where we still need an owner.” Project conversations can retrieve their own
work and your goals through `focus_review`. An unscoped chat can draw from all projects.

- A repeated topic in titles from separate days in the past month can suggest an interest.
  Only a saved interest becomes a standing preference. Archive a conversation to drop its
  signal. **More like this** and **Less like this** affect work from the same project and
  topics with shared words. **Dismiss** hides that version without penalizing related work.
  Feedback fades by half every 21 days. Ranking uses up to 200 responses from the past
  60 days. Reset feedback under Goals & interests.
- Project suggestions combine ten days of activity, including recent requests, tasks,
  completions and meeting extractions, with active reviewed knowledge. Reviewed changes
  outrank older evidence. Unreviewed meeting notes are leads to check. A draft is never
  sent automatically.
- Opening Today reads local data. Separately, the dashboard checks for background work
  after startup and every 15 minutes between 6 a.m. and 9 p.m. local time. It tries up
  to four drafts daily when the model queue is idle. The drafting call has no tools.
  Existing provider rules apply. Mixed work and goal context require a local model.
  Meeting-only work can use an eligible provider. Drafts live in server memory and
  disappear on restart or when their evidence changes. Source-based suggestions remain
  available without a model. Turn background drafts off under Goals & interests.

### Morning brief

The default weekday brief looks for one decision, conflict or opportunity that matters
today. It checks the next 24 hours of calendar events, waiting heads-ups and a shortlist
of tasks. It asks the model to explain why something matters now and offer a concrete
first step in under 80 words. On a quiet day the model can finish without a notification.
For example, before a project review it could suggest a question that resolves an open
task. A suggestion doesn't authorize it to contact anyone.

Try asking in chat for “my task shortlist using task_list with brief set to true.”
The shortlist puts deadlines today and newly overdue tasks first, then work in projects
you chatted about and tasks you updated. It shows up to five open items and respects
Later on Today. For schedules, recent activity starts at the last successful run, looking
back at most four days. In chat it uses four days. Project matching uses the chat's time
and project ID, without quoting the conversation. The ordinary task list stays complete
within its usual limit.

On startup only an unchanged default named Morning brief upgrades automatically.
To personalize it, edit the task in Schedules. Keep `task_list {"brief":true}` for the
shortlist and describe what deserves an interruption. For example, “Before a recording,
suggest one unexpected opening question tied to the guest and my open research tasks.
Skip routine meetings.” To bring back a forecast, add “Check weather for outdoor events.”

## Watchers — acting on change, not just on a clock

A schedule fires on a clock. A watcher fires on a clock but only *acts* when something
actually changed, which is the whole difference between an assistant that's useful and one
you mute. The pattern is `poll → compare against stored state → act only on a difference`,
and it leans on `state_get`/`state_set`: exact string comparison in a SQLite `kv` row, not
semantic memory. Change detection is the one place you don't want a model deciding whether
two things are "basically the same".

```bash
npm run watcher list                  # installed watchers + available starters
npm run watcher add model-releases    # install one
npm run watcher remove <id>           # delete one
npm run watcher state                 # what they've observed so far
npm run watcher template              # the pattern, for writing your own
```

`niche-watch` is the one starter that reads a file of yours: list up to five pages in
`watch-list.md` (competitors, venues, promoters; start from `watch-list.example.md`) and it
tells you each Monday what changed on them, as a report file with links and three suggested
responses that are labelled as the assistant's own. No change, no push. The list is checked
when you add the watcher: `https` only, nothing on a private network, and a line it cannot read
stops the install.

An unchanged run costs one tool call and two model turns, and pushes nothing. See
[WATCHERS.md](docs/WATCHERS.md) for the template and the three ways watchers go wrong.

## The check-in — what needs you, every few hours

A watcher tells you about one thing you asked it to watch. The check-in looks across everything
every four hours: unread mail, the next four hours of calendar, tasks due, approvals waiting,
open Heads-up offers. If there is **new mail from a person**, it sends one notification, with
what else is waiting as a line underneath. If there is not, it says nothing.

```
New message from Sam Rivera
Sam Rivera
Also: 1 approval waiting · 2 tasks due · 1 event in the next 4 hours
```

**There is no model in it**, for the reason the morning Heads-up has none: a quiet check should
cost one mail read and no inference, and unread mail should not go through a prompt to find out
whether it is worth mentioning. "From a person" is Gmail's own verdict: unread, in the inbox, no
unsubscribe header, and none of Gmail's bulk labels (promotions, social, updates, forums). Nothing
a sender writes is read as anything but a name and a subject, so there is nothing to inject into.

**Only mail starts a push**, because everything else already has a voice: an approval pushes when
it queues, a task nudges when it is due, Heads-up has its morning. Repeating them would be a
second voice saying the same thing.

**It mentions a thing once.** The same unread message is new at one check and never again; a task
comes back only if you move its due time. It keeps quiet hours and the daily cap of six itself,
and mail held back by either is still new at the next check.

**What the push contains.** A push leaves the machine, so by default it names senders and counts
and nothing more: no subject lines, no event or task titles. `"pushDetail": "subjects"` in
`settings/checkin.json` adds them. The list in your own terminal always shows subjects.

It is **off by default**, and switched on in steps:

```bash
npm run checkin          # preview: what a check now would find and say. Reads only, works while off.
npm run checkin run      # check now (refused while off or in quiet hours)
npm run checkin log 50   # what the last 50 checks found and said, with the counts
```

```bash
# .env — then restart the dashboard
CHECKIN_MODE=log     # run and record what it would have sent, send nothing. Sit here for a week.
CHECKIN_MODE=push    # send
```

Look at the preview for a few days first: if newsletters show up under Mail, or real people do
not, the rule is wrong and should be fixed in `src/checkin/sources.ts`, not worked around.

**Trust dials.** Settings → **What it may do** (first on all three clients) shows the check-in, the
inbox sort, Heads-up, the notification limits and the outgoing-text check as Off, Watch or On, and
lets you move them without a restart. `.env` stays in charge: a feature's `.env` value is the highest
its dial can go, and a guard's (`OUTBOX_ENFORCE`, `OUTGOING_ENFORCE`) is the lowest, so a screen can
turn a feature down or a guard up, never the reverse. Going past `.env` is still an edit there and a
restart: a locked level shows a lock, and the line under the dial names the exact setting, for example
`INBOX_SORT_MODE=log` for Watch. Check-in and Inbox sort are off in `.env` until you set them, so out of
the box their dials only offer Off. In Watch, the dial lists what the feature would have done, from the same log `npm run
checkin log` reads, with a thumbs-down per row and how many you agreed with. The choices live in
`modes.json` at the root, which no tool may write (`src/modes.ts`).

**Heads-up → From your mail** (web, Mac and iPhone; it was its own Check-in screen until 2026-11-27)
is the same preview as a list: what is waiting by kind, the notification a check now would send or why it would not, a
**Check now** button, and the past checks. Opening it reads and records nothing. A push opens it.
It always shows subjects, since that page is yours and the push setting is about what leaves the
machine. The numbers are in
`src/checkin/rules.ts`, and what is left is in `docs/PLAN-open-work.md` section 12, D1.

**What it looks at** on that screen (web, iPhone and Mac) has a switch for each source: mail from
people, approvals, calendar, tasks and Heads-up. They are saved on the server, so they hold for the
timer and for every device, and a source that is off is not read at all: with mail off there is no
Gmail request. Mail is the only source that can start a notification, so switching it off silences
the check-in; the screen says so, and a check then reads nothing and leaves no row in the log.
Everything is on until you change it. No tool can reach these switches.

**Inbox buckets (off by default).** With `INBOX_SORT_MODE` set, a local model gives each unread
mail from a person one of three labels: urgent, reply today, for your information. It is kept
apart from everything above on purpose. The check-in stays code only, and a label never starts,
stops or changes a notification; it is something you see when you look. The model reads what the
check-in already reads (sender, subject and Gmail's 300-character preview, never a body), one
mail per call so a hostile mail can mislabel only itself, pinned to the local model, with the
mail last in the prompt and marked untrusted. Its whole answer is two words from two fixed
lists in `src/checkin/buckets.ts`; anything else is thrown away and the mail shows as
"Unsorted", so a sender has nowhere to put words on your screen. The rollout is the check-in's:

```bash
npm run checkin sort        # preview: reads mail, asks the model, stores nothing. Works with the mode off.
# INBOX_SORT_MODE=log       labels on the check-in's interval, records them, shows none
npm run checkin sort log    # what it has recorded: read a week of this first
# INBOX_SORT_MODE=on        the labels show under Heads-up → From your mail, urgent first
```

With the mode `on`, each mail under Heads-up → From your mail (web and Mac: a button; iPhone: swipe the
row) has **Draft a reply**. Code picks the mail, addresses the reply to its sender and nobody
else, sets the subject and looks up your writing style; the local model writes only the body,
from the same sender, subject and preview, leaving a `[placeholder]` where it lacks a fact. The
result goes through `draft` like any other, so it waits for you to read in full and nothing is
sent. Nothing is drafted unless you ask for that one mail. Do not go past `off` until the
injection eval's live half has run with this surface in it; the offline half is in
`test/injection.test.mjs`.

## Reaching you, and approving from your phone

A Mac banner only works if you're sitting at the Mac. Once AgentSpine lives on an
always-on box, "it acted while you were away" needs two things: it can reach you, and you
can answer.

**One way reaches your phone: [the AgentSpine iOS app](ios/README.md)**, over Apple's push
service. ntfy was a second transport until 2026-11-26; it was removed because its Approve and
Reject buttons answered a one-line summary, through a server that may be the public one, with no
Face ID. `NTFY_*` lines left in an old `.env` are ignored. The Mac banner is a fallback and fires
only when the push did not deliver.

Three things push automatically: an irreversible action landing in the confirm queue, an
unattended run failing, and, if you turn it on, scheduled jobs reporting in. That last one is
**off by default**, because a watcher that polls every five minutes should be silent unless
something actually changed. A job that does want you calls the `notify` tool itself, which is also
how a morning brief arrives.

### The iPhone app

[`ios/`](ios/README.md) is a native SwiftUI client: the thread list, a composer, turns
streaming in live with the broker's verdict on every tool call, the approval queue, and
notifications with Approve / Reject on the lock screen. Approve asks for Face ID or a passcode
first; it is the one place outside the full decision card where an approval can be answered
(your decision, 2026-11-26). It is never submitted to the App Store — you install it on your own
phone from Xcode and it lasts a year before it needs re-signing.

A dedicated app gets its own icon, its own Time Sensitive permission, and a tap that lands on the
actual thread, which a generic push client sharing its Focus allowance with everything else cannot.

The cost is an Apple Developer membership — $99/year, and not for distribution. Push
Notifications is the one entitlement a free Apple ID cannot have, so without it iOS never
issues the app a device token and there is nothing to push to. Setup, and the table of what
each APNs error actually means, is in [ios/README.md](ios/README.md).

Pushes to the app travel over **Apple's** network, not the tailnet, so they arrive on
cellular and on other people's Wi-Fi. Reading the thread afterwards needs Tailscale; being
told does not.

**What an approval from the phone carries.** It is deliberately **not** the dashboard token —
that one opens everything, so it never leaves the box. Every queued confirmation gets its own
24-byte token that can approve or reject *that one pending action, once*. It's burned the moment
the confirmation changes state, so a replayed button does nothing; it's scoped to a single id, so
it can't be pointed at a different action; it's rejected on any other route; and approval attempts
are rate limited to 20/min per IP. The worst case for a leaked approval token is that someone
answers one question you were already about to be asked.

**The Mac banner.** When the push does not deliver, the fallback is a banner on the Mac. By default
(`MAC_BANNER=app`) the server only records it in the outbox and the AgentSpine Mac app shows it,
within about 30 seconds, under its own icon. The app is the one that has to be running: it polls
`GET /api/outbox/banners`, starts after whatever was sent before it opened, and leaves approvals
to its own approval banner. Set `MAC_BANNER=osascript` for the old behaviour, where the server
runs `display notification`; macOS attributes that to Script Editor (a generic script icon) and a
click does not open AgentSpine.

Do not port-forward the dashboard to the public internet. Tailscale or the LAN, per SPEC §3.

One thing may face the public internet, and it is not the dashboard: the **device door**, for the
handheld voice device (`firmware/`) when it is away from home. Set `DEVICE_TOKEN` (32 characters or
more, not the dashboard token) and `DEVICE_PORT` in `.env` and restart; the server then also listens
on that port, on this machine only, and that port takes the device token and nothing else. The token
opens the voice routes and the threads the device itself starts: it cannot approve, read another
thread, or load the dashboard (`src/device-door.ts` has the list, `test/device-door.test.mjs` proves
it). Put only that port behind Tailscale Funnel, on a public port of its own:

```bash
tailscale funnel --bg --https=10000 8788
```

Name the port. Without `--https`, Funnel takes 443, which is where `update.sh` serves the dashboard
to the tailnet: the device door then answers at the dashboard's address, and every browser and app
gets "missing or invalid device token" (this happened on 2026-12-19). The device's public address is
the one Funnel prints, port included.

To close it: `tailscale funnel --https=10000 off`, or remove `DEVICE_PORT` and restart. Not
`tailscale funnel reset`, which also takes the dashboard's own HTTPS address away. To kill a lost device's
key: change `DEVICE_TOKEN` and restart. A stolen device token can still talk to the agent and hear
its answers, which is why the key is separate and easy to change.

### The weekly review — what it sent you, and what you thought

Every message AgentSpine tries to send you is recorded in the outbox (`npm run digest` has a
"What I sent you" section). Once a week, on Sunday evening, one push says a review is ready. It is
on **Settings → Weekly review** on the web, the Mac and the iPhone, and lists the last 7 days of
messages nobody just asked for (Heads-up, study nudges, watcher and brief alerts, scheduled-job
results, the digest). Approvals, reminders and a push you asked for yourself are not in it.

Each message has **Useful** and **Skip this kind**. *Useful* only records the answer. *Skip this
kind* saves a `preference` memory, "do not interrupt about this again unless it is materially more
important", filed under a topic that stays the same week to week (a watcher's name, a Heads-up
kind), so recall picks it up the next day. It does **not** switch a watcher or schedule off, and you
can forget the note under Memory. A box at the top takes "something I wish I'd been told", stored as
a memory phrased as something to bring up. Answers write memory only, never `profile.md`,
`goals.md`, `policy.json` or `agents/*.md`. No model does the counting. Opening the review marks what
it lists as seen, which is the only signal a Mac banner can give.

### The watchdog — a clock on the queue

Pushing once, at the moment a question is queued, is the right push and it used to be the
only one. If you were asleep when a 3am job asked, nothing ever asked again: the row
carried a timestamp no code read, and the single nudge was a line in a log nobody tails.
That is the wrong failure mode for a system whose premise is that it works unattended,
because **"silently stopped" and "nothing to do" look identical from the outside.**

So a pending confirmation now ages through three rungs, each counted from when it was
queued:

| after | what happens |
|---|---|
| `CONFIRM_REMIND_AFTER_MIN` (3h) | a second push, same priority as the first |
| `CONFIRM_ESCALATE_AFTER_MIN` (12h) | priority 5 — breaks through Do Not Disturb |
| `CONFIRM_EXPIRE_AFTER_MIN` (72h) | the question closes, state `expired`, nothing runs |

Set any of them to `0` to switch that rung off; `CONFIRM_EXPIRE_AFTER_MIN=0` restores the
old wait-forever behaviour while keeping the reminders. The sweep runs in the dashboard
every five minutes and on every `npm run loop` heartbeat, so the headless path — no server,
no browser, nobody looking — is covered too.

**Why anything expires at all**, given that waiting forever is the safer default for a
security gate: approving re-checks the allowlist, so a stale row can never escape policy —
but policy answers *may this happen*, not *is this still the thing you read*. Approving
"send the draft about tomorrow's meeting" nine days later passes every gate in the system
and is still wrong. 72 hours covers a weekend away without letting anything execute against
a world that has moved on. The window is enforced at approval time as well as in the sweep,
so it holds for `npm run confirm approve` on a box where no watchdog has ever ticked.

**Expiring is not rejecting.** A rejection is a decision, and a reason-less one still
teaches — it tallies the shape and eventually writes a `preference` memory. An expiry
teaches nothing and writes nothing, because you did not decide against it; you never saw
it. Putting words in your mouth from your silence is worse than being asked twice.

## Where the time goes

```bash
npm run timing        # the last 7 days
npm run timing 30
```

Every completion records its duration and token counts to a `llm_calls` row — durations and
token counts only, never prompts or replies, since the trace already holds the content under
its own retention and a second copy on a different clock is how a thread you deleted turns up
somewhere nobody thought to prune. On by default (`LLM_TIMING=false` to stop), aged on
`AUDIT_RETENTION_DAYS`, and pruned alongside its run.

This exists because the first performance question asked here could not be answered at all.
`saveTrace` stamps a run's whole trace with one timestamp at save time, so per-step timing
was never recorded; `actions.ts` marks the moment a tool *finished*, so it cannot separate
model time from tool time. The only remaining instrument was a synthetic benchmark against a
warm server, which measures the hardware rather than the workload.

A row is **one HTTP request, not one agent step**. A transient retry, a tier fallback and a
re-ask after malformed JSON are each real seconds spent waiting, and folding them into the
step that provoked them would hide exactly the costs worth finding. `purpose` says which call
site spent the time — `step`, `step-reask`, `closing`, `dispatch`, `judge`, `reflect` — which
is what separates "the answer was slow" from "the classifier and the closing-answer call were
slow".

The report ends on the number that settles the streaming argument: **how much of the total was
the last call of a run.** That is the most that streaming a final answer could ever hide;
everything before it needs fewer calls or a smaller prompt, not faster paint. For time-to-first-token,
which a non-streaming client cannot see by construction, `node bench/ttft.mjs` measures a live
endpoint directly.

## Chrome control

The `browser` tool drives Chrome via `playwright-core`. Headless runs use Playwright's own headless
build, installed by `npm run browser:install` (and by `update.sh`), never your Google Chrome app: a
headless copy of that app makes macOS send new windows and tabs to it, so Chrome looks stuck. If the
build is missing, AgentSpine falls back to the installed Chrome and logs a warning. It closes after five
minutes with no page open; a page the tool left open stays, because an approved click may still need it.
`BROWSER_MODE` (in `.env`) decides how it gets a Chrome:

- **`auto`** (default) — attach to a debugging Chrome at `CHROME_CDP_URL` if one is
  running, otherwise **launch our own headless Chrome** in a fresh, logged-out profile.
  Nothing to start by hand.
- **`headless`** — always launch headless. Ephemeral, never touches your real profile.
- **`cdp`** — only attach to a Chrome you launched yourself with remote debugging, e.g. a
  dedicated **visible** profile you can watch:

  ```bash
  /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
    --remote-debugging-port=9222 \
    --user-data-dir="$HOME/.config/agentspine/chrome-profile"
  ```

Enable it in `policy.json` (`"browser": { "enabled": true }`) and optionally restrict
domains with `navigateAllowlist` (`[]` = any). Navigation, reads, and typing auto-run;
clicks that look like buy/submit/send/delete/pay — and all form submits — are queued for
`npm run confirm`. Clicks and submits that read as moving money or trading are refused
outright, and `neverDomains` lists sites it must never open or act on (see "A few things are
refused, whoever approves" near the top).

Two things are refused outright, whoever approves. Nothing is queued, so there is nothing to
approve, and no standing grant, chat trust setting or scheduled job's pre-approval changes it.
A click or submit that reads as moving money or trading (transfer, withdraw, wire, buying or
selling shares) is refused. And so is any page on a host in `browser.neverDomains`, which
matches the host and its subdomains: put your bank and broker there. The first is a test over
the model's own description of the button, so one labelled "Continue" gets past it, and the
host list is the answer to that. Buying goods still queues for your approval as before.

Text a tool is about to send out (a draft, a message, a notification, a web search, typing into a
page, anything sent to an MCP server) is also checked for a card number, a Social Security number
or a secret. It only writes a note on the audit row until you set `OUTGOING_ENFORCE=true`, because
order and tracking numbers will sometimes look like card numbers. Read what it found with
`npm run outgoing [days]`.

A run that holds private material (mail, calendar, a meeting, your profile, an image you shared;
see "Where your data lives") is also checked on what its tool calls would send: a search query, a page
address, a remote MCP server's arguments, a weather place, a calendar title. When that text would
go somewhere that is neither on your network nor a cloud provider you accepted for what the run
holds, a chat asks you first, with the exact text on the card, and a scheduled job skips the call
and carries on without it. Every tool declares where its arguments go (`src/outgoing-rail.ts`).
This too only records until `OUTGOING_ENFORCE=true` (the `.env` value; the Modes dial covers the
card-number check alone): `npm run outgoing` and `GET /api/outgoing-asks` show a week of what
would have asked. Your profile now counts as private, so most chats are pinned: read how many asks
come from the profile alone before turning it on.

### Web search vs. page reading — use the right tool

The honest split, because public search engines serve a CAPTCHA to headless browsers:

- **Search** (`web_search`, query → results): **Tavily is primary.** `WEB_SEARCH_ORDER`
  defaults to `tavily,browser`. The `browser` provider scrapes DuckDuckGo's HTML endpoint,
  but DDG/Google block bots — it only returns results against a **scrapeable engine you
  control** (point `browser` at a self-hosted SearXNG). agentspine never tries to solve a
  CAPTCHA. So in practice: Tavily searches.
- **Reading a known page** (`browser` tool, `navigate` + `read`): the **headless browser
  is the default and the better tool** — it renders JS and needs no API. This is where
  "Chrome headless by default" pays off.

Idiomatic flow: `web_search` (Tavily) to find URLs → `browser` navigate/read (headless) to
read them. Both feed the model UNTRUSTED-tagged text, clipped to a cap with the remainder
kept for `read_more` — see "Long results" below.

### A website audit — `site_audit` and `npm run audit`

```bash
npm run audit -- rivera-plumbing.example
```

or ask in a chat ("audit rivera-plumbing.example"). It loads the page once on a desktop screen
and once at phone width and reports, most important first: whether it is served over HTTPS,
whether a visitor can book or get in touch (a booking link, a phone or email link, a form), how
it behaves on a phone (a viewport tag, sideways scrolling), how long the main content takes to
appear and the page to finish loading, the page's weight and request count, images that are
very large files or much larger than they are shown, and the title and description search
results will use. Each finding has its number and a recommendation, and the report is saved
under `data/site-audits/` and listed on the Files page. The thresholds are constants in
`src/siteaudit/score.ts`, each tested at its boundary.

It is **not Lighthouse**, which would be a third runtime dependency: these are one load's
measurements from this machine against fixed thresholds, and the report says so. It only
reports; nothing here can change a site.

It is stricter than the other page tools in two ways. It always launches its own logged-out
headless Chrome, whatever `BROWSER_MODE` says, so a stranger's site is never opened in a
signed-in browser. And it refuses an address on a private network: the redirect chain is walked
first with every hop's address checked, and every request the page then makes is checked by
host before it leaves, WebSockets included. Chrome then connects through a small proxy of
AgentSpine's own (`src/siteaudit/proxy.ts`) that looks each name up itself and connects to the
address it judged, so a host whose DNS answer changes after the check gets nowhere. It still needs `browser.enabled`, and it keeps `navigateAllowlist` and
`neverDomains`, for the address given and for where the page ends up.

## The build loop — running what it wrote

> *"Add a `--json` flag to the exporter and make the tests pass."*

Until this existed the assistant could write code and had no way to find out whether it
worked. It could read a repo, write a file, and that was the end of the loop — so every line
it wrote was written into the dark. Iterative building needs one more move: **run something
and read what came back.**

```jsonc
"build": {                                   // policy.json — absent means denied, as always
  "enabled": true,
  "repos": {
    "~/Developer/mycrate": {
      "gitWrite": true,
      "defaultBranch": "main",
      "commands": {
        "test":   { "argv": ["cargo", "test", "--message-format=json"], "parse": "cargo-json", "timeoutMs": 600000 },
        "clippy": { "argv": ["cargo", "clippy", "--message-format=json"], "parse": "cargo-json" }
      }
    }
  }
}
```

**The model picks a repo and a command NAME. It never supplies a command line.** That is
`git_status`'s rule — *the model chooses a repo path, never a git command* — generalised, and
it is the whole security design. There is no shell: `argv` is an array and goes straight to
`execFile`, so a filename with `;` in it is an argument and nothing else. A general
`shell(cmd)` tool was the alternative and was rejected: it cannot be allowlisted, cannot be
classified honestly, and would make every other gate in `broker.ts` decorative.

### Why `run_command` is REVERSIBLE, which is the decision the rest rests on

An irreversible classification would queue every invocation for approval, and one feature is
thirty invocations. Nobody approves forty cards — they turn the gate off, and a gate that
gets turned off protects nothing. Same reasoning `write_file` already uses for backups: an
approval nobody reads protects less than an undo that always exists.

What *earns* reversible is that the argv is **yours**. `cargo test` run twice changes nothing
you cannot re-run. The rails that remain are the ones that suit a loop rather than a
decision: the repo allowlist, the name allowlist, a per-command `timeoutMs`, and

```jsonc
"budgets": { "perRun": { "tools": { "run_command": 25 } } }
```

which is the right instrument for a build loop that has stopped converging.

Be clear-eyed about what declaring a command means: a `test` script, a `build.rs` and a
Makefile rule are all code, so declaring one says *I trust this repo's build to run on this
machine*. That is why `repos` is a map and not a boolean. The child's environment is an
allowlist rather than an inheritance for the same reason — the dashboard's own env holds
`OPENAI_API_KEY`, `DASHBOARD_TOKEN` and the APNs key path, and `npm test` in a repo with one
bad dependency is exactly the thing that would read them.

### The log is reduced before the model sees it

`weather_alerts`' lesson, applied to builds: *the tool does the arithmetic, the model does
the prose.* A parser per family turns 4,000 lines into the two facts that drive the next
step — did it pass, and what broke first:

```
$ cargo test --message-format=json
in ~/Developer/mycrate — FAILED (exit 101) in 12.4s

1 compile error:
  src/export.rs:88  mismatched types
```

`parse` names one of `cargo-json`, `tsc`, `eslint`, `tap`, `xcodebuild`, or `generic` — which
is the honest fallback (lines mentioning a failure, then the tail, since nearly every tool
states its verdict last). Nothing is thrown away: the full output is clipped through
`stash.ts`, so `read_more` reaches the rest.

### iOS and Rust, and seeing what it built

Rust needs no code at all — `cargo` already speaks JSON, and `cargo-json` reads it:

```jsonc
"~/Developer/mycrate": {
  "gitWrite": true,
  "commands": {
    "test":   { "argv": ["cargo", "test", "--message-format=json"], "parse": "cargo-json", "timeoutMs": 600000 },
    "clippy": { "argv": ["cargo", "clippy", "--message-format=json", "--", "-D", "warnings"], "parse": "cargo-json" },
    "build":  { "argv": ["cargo", "build"], "timeoutMs": 600000 }
  }
}
```

Xcode is the one that needed real work:

```jsonc
"~/Developer/AgentSpine/ios": {
  "gitWrite": true,
  "commands": {
    "build": { "argv": ["xcodebuild", "-scheme", "AgentSpine", "-destination", "platform=iOS Simulator,name=iPhone 17", "build"],
               "parse": "xcodebuild", "timeoutMs": 900000 },
    "test":  { "argv": ["xcodebuild", "-scheme", "AgentSpine", "-destination", "platform=iOS Simulator,name=iPhone 17", "test"],
               "parse": "xcodebuild", "timeoutMs": 1200000 },
    "shot":  { "argv": ["xcrun", "simctl", "io", "booted", "screenshot", "--type=png", "/tmp/agentspine-sim.png"] }
  }
}
```

**The `xcodebuild` parser separates four kinds of failure, because they have four different
fixes** — and a loop told only `** BUILD FAILED **` will edit Swift to fix any of them:

| | the fix is |
|---|---|
| `xcodebuild: error: …` (no such scheme, no matching destination) | the declaration in `policy.json`, never the code — so it is reported first and says so |
| `File.swift:12:3: error: …` | the code. What the loop should act on |
| a bare `error: …` with no file (signing, provisioning) | a build setting; no amount of editing Swift will help |
| `ld:` / `clang: error:` | usually a file missing from the target |

Two things in there came from capturing real output rather than guessing at it. Swift echoes
every diagnostic into a source snippet that **repeats the message**, so the obvious
implementation — filter for lines containing `error:` — reports two errors when there is
one, and sends the loop hunting a second bug that never existed. And CoreSimulator writes
several timestamped lines containing the word ERROR on a **successful** build, which is why
Xcode cannot fall back to the `generic` parser: it would call a clean build broken. There is
a test asserting exactly that.

Not implemented: `-resultBundlePath` with `xcrun xcresulttool`, which would hand back the
same facts as JSON instead of being scraped. It wants a subprocess and a real build to
verify, and the sandbox this was written in blocks the XPC CoreSimulator needs — so it is
left to whoever can run one.

### And then it can look at it

`look_at_file` points the vision tier at an image on disk:

```
run_command  { repo: "…/ios", name: "shot" }
look_at_file { path: "/tmp/agentspine-sim.png", question: "is the Approve button fully on screen?" }
```

That closes a real gap: *the button is off the bottom of the screen* appears in no compiler
output. It is a separate tool from `look_at_image` rather than a `path` argument on it,
because the two have different gates — `look_at_image`'s is structural (every byte it can
reach is a file the user attached to this thread), and bolting a filesystem path onto it
would quietly replace that with a configured one. `look_at_file`'s gate is the ordinary
`policy.fs.readableDirs`.

The image is copied into `attachments/` and recorded, not read in place, which buys three
things: **the user sees the screenshot** in the thread rather than taking the agent's word
for it, `look_at_image` can ask a follow-up by id, and nothing gets written next to the
original — `modelImageFile` caches a downscaled copy beside whatever file it is handed,
which pointed at a repo would drop a stray sibling into your working tree. `storeImage`
also sniffs the file signature, so `look_at_file` on a `.png` that is not one is a clean
refusal rather than bytes posted to a model.

### Work happens on a branch

`backups/` is the right undo for "save my business plan" and the wrong one for a forty-step
refactor across nine files. For code the undo is git, so `git_write` exists — with a **closed
verb list**: `add`, `branch`, `commit`, `diff`, `push`, `restore`, `stash`, `switch`.

Absent on purpose, and not an oversight: `reset`, `clean`, `rebase`, `merge`, `cherry-pick`,
history rewrites, and every form of `--force`.

The classification turns on **which branch is checked out**, which is a fact about the world
rather than a claim by the model — so `classify()` reads it with a synchronous read-only
`git rev-parse` instead of taking it from an argument:

| | |
|---|---|
| `diff`, `branch`, `switch`, `add`, `stash` | reversible |
| `commit` on an `agentspine/…` branch | reversible — a branch it created |
| `commit` anywhere else | **queued for approval** |
| `restore` (discards uncommitted work) | **queued**, and it needs explicit paths |
| `push` | **queued**, and only where `"allowPush": true`; no hooks unless `"hooks": "approved"` |

A *prefix* rather than a protected-branch list, because a list has to enumerate every branch
that matters and will silently auto-commit to the one nobody thought of. The prefix inverts
that: unattended commits are possible only on branches the agent made, and a default branch
named something this code has never heard of queues like everything else.

**The repository's git hooks do not run** (since 2026-12-14). Every git command AgentSpine
runs (`git_write`, `git_status`, the builds view, the builder's check) passes
`-c core.hooksPath=/dev/null` and turns off each `hook.<name>` entry in git config, so a
`pre-commit`, a `post-checkout` or a `pre-push` in `.git/hooks` (or wherever
`core.hooksPath` points) stays silent. A hook is code the agent can write — `.git` is out of
`git_write`'s reach, but a declared test is not — and a `pre-push` would run with your SSH
agent and the network. If a repo needs its hooks on a push (a pre-push lint, LFS), set
`"hooks": "approved"` on it in `policy.build.repos`. That is for `push` only. The push must
then name the SHA-256 of the hooks as they are (the agent is told the value when it asks
without it), the card says **RUNS THIS REPO'S HOOKS** with that value and the hook names,
the card can't be auto-approved, and the hooks are fingerprinted again at approval and
just before the push: any change, or a hook file that cannot be read, refuses it. Commits
and everything else still run no hook there. Your own `git` in a terminal is unaffected.

### The unit that does the iterating

`MAX_STEPS` is 10, and "make the tests pass" is thirty to sixty steps. Raising it would let
every chat turn run forty steps, so instead there is a unit — `agents/builder.md`, `tier:
deep`, `maxSteps: 40` — whose brief is the loop: branch, read, edit, run, read the **first**
failure, fix that one thing, run again, and **stop after two runs that do not reduce the
failure count**.

Delegating it is also what keeps it affordable. A child returns only its summary, so forty
steps of compiler output are read once by the builder instead of riding in the parent thread
for every remaining step — the strongest case in the system for the property the Dispatch
board already had.

```
subagent builder "add a --json flag to the exporter in ~/Developer/mycrate and make the tests pass"
```

It is pinned to `deep` deliberately. Agentic coding is the hardest thing you can ask of a
model — long context held precisely across dozens of steps, exact diffs, no drift — and the
`standard` tier is a ~3B-active MoE on a host docs/MODELS.md already calls full. Local-first is
untouched where it matters: the rail (`mayCarry`, by provider class) keeps `sensitivity: "private"` off a cloud provider **in
code**, so mail, calendar and `profile.md` stay local regardless, and a project overlay can
only narrow — a project holding client code can pin itself local and accept a smaller builder.

### Changes to AgentSpine itself start as a card

When AgentSpine finds something in its own code worth fixing, it does not edit the files. It calls
`propose_change`, and a card arrives in the confirmation queue: what would change, why, the files it
expects to touch, how the change will be shown to work, and the runs that prompted it. Accepting a
"Code change" card in the weekly review queues one of these too. Those are the only two places a
proposal can come from: a scheduled job, a watcher or a helper cannot make one, because the card's
words become the builder's instructions and must not be words an unwatched run took from a page. The
card always waits for you, whatever chat trust or auto-approval you have set.

Approving it starts the builder as a run of its own, in a **second clone** of AgentSpine declared in
`policy.build.repos` with `gitWrite`. It never works in the checkout the service runs from: a crash
or a reboot while it was on its branch there would restart the service on code you had not read. So
until you declare a second clone the tool is unavailable and says so, and `git_write` will not create
or switch a branch in the served checkout for anyone. To set one up:

```bash
git clone https://github.com/<you>/AgentSpine.git ~/Developer/AgentSpine-builder
```

and add that folder to `policy.build.repos` in `policy.json` with `"gitWrite": true` and the
commands the builder may run. One must be called `check` (for example
`"check": { "argv": ["npm", "run", "check"], "timeoutMs": 900000 }`). Without it, `propose_change`
stays unavailable.

Code holds the builder to that check (`src/build-check.ts`). A pass is recorded with the exact
files it ran on. In the clone, `git_write` refuses a commit unless `check` passed on exactly what is
staged. A builder that tries to finish without a pass after its last edit is sent back, in the same
conversation, up to three times. If it still has no pass, the run ends as failed and its result
starts with "NOT VERIFIED", whatever the builder says. The check runs the clone's own tests, so a
change that weakens a test can still pass: read the branch before you merge it.

The builder branches to `agentspine/<slug>` before it edits, runs the declared checks, and commits
on the branch. It waits its turn behind your chat like a scheduled job, the stall watchdog watches
it, and you get a notification when it ends, finished or failed. It cannot push without asking. An
edit to one of the files that enforce the safety gates shows you its own card with the change: the
broker, confirmations and the local-only pin, and also the code around them (the policy loader, the
loop and runner, the write, git and command tools; the list is in `src/protected-paths.ts`). A
declared command is not a way round that: if `npm test` or any other command changes one of those
files, or `policy.json`, `profile.md`, `goals.md` or a unit file, it is put back and the change is
queued as a card (a control file's changed copy is kept under `data/put-back/`). Merging, pushing,
`update.sh` and the restart stay yours.

### Reviewing it — the Builds page

**Activity → Coding runs** on all three (it was its own Builds page until 2026-11-27). One row per run that ran a command
or touched git: the repo, the verdict, the branch, every command with what it returned, and
a **Diff** button.

```
mycrate · passed                                      [ Diff ]
agentspine/add-json-flag · run #412 · 2 commits · 3 files written
add a --json flag to the exporter
git branch: ran   test: FAILED (exit 101)   test: PASSED (exit 0)   git commit: ran
```

**There is no builds table.** Everything on that page was already recorded: `broker.ts`
writes a row to `actions` for every call it decides on, and `deliverables` holds every file
written. A build is therefore a *query* ([src/builds.ts](src/builds.ts)), not a new kind of
object — and a second store of the same events is a second store that can disagree with the
first. One happy side effect: builds appear retroactively, because the data was always there.

Three details that are load-bearing rather than cosmetic:

**The verdict is three-valued.** A run that only branched and committed never ran a command,
so it has no verdict. Showing that as a red cross would be a lie about the one thing the row
exists to say at a glance.

**The diff is the branch against its merge-base with the default branch** (`main...branch`),
which answers *what did this change* rather than *what has happened on main since*.

**Untracked files are listed separately, by name.** `git diff` cannot see a file git is not
tracking, and a brand-new source file the loop wrote and never staged is exactly what a
reviewer most needs to be told about — it would otherwise be invisible in every view while
sitting in the working tree. Staged-but-uncommitted work shows too, since the diff is taken
against `HEAD` rather than the index.

And the path in an actions row is **data out of a log, not an authorisation**: before running
git, `buildDiff` re-checks the repo against `policy.build.repos` through the same `findRepo`
the tools use. A repo that is no longer declared is refused, whatever the log says.

### Writing code, and the two things that still ask

`write_file` writes program source as of Phase 4 — `.rs .swift .go .py .rb .java .kt .kts
.c .cc .cpp .h .hpp .cs .m .mm .sql .proto .zig .gradle` — on top of documents and web
source. `.py` and `.rb` joined the list because the rule was never coherent without them:
it has always been *does writing this file make something run later without the user
choosing to run it*, and by that test `.py` is no different from `.mjs`, which has been
writable all along.

What stays refused is the set where **something else does the invoking**: `.sh .bash .zsh
.command` (a double-click runs them), `.php .pl .cgi` (a server already running executes
them the moment they land), `.plist .scpt .applescript` (macOS picks them up itself), and
anything hidden — which is where `.git/hooks`, `.zshrc` and `.env` live.

**Build manifests are writable but wait for your approval.** `package.json`, `Cargo.toml`,
`build.rs`, `Package.swift`, `pyproject.toml`, `setup.py`, `requirements.txt`, lockfiles,
`*.gradle`, `CMakeLists.txt` classify irreversible and land in the queue with the path
shown.

Be precise about why, because it is easy to claim too much. Once `.ts` and `.rs` are
writable at all, *code that runs during a build* cannot be gated by filename — the build
compiles and runs the repo's own source, which is the entire point of letting the agent
edit it. The diff is the review step for that. What a manifest does that source does not is
pull in **new code from outside the repo**, or run on a lifecycle hook: a `scripts` entry, a
`build-dependencies` line, a changed version in a lockfile. A one-line manifest change is
something a person can actually review, which is why that is the cut — and it is a cut, not
a wall.

There is no setting to turn it off, for the same reason `schedule_*` writes have none: a
knob there is a knob that gets left on.

### It cannot change its own permissions or trusted context

`policy.json`, `profile.md`, `goals.md` and `agents/*.md` **cannot be written by any tool**.

This was a hole until Phase 4 rather than a decision, and it is worth stating plainly: it
was fixed on 2026-11-09, having shipped with `write_file` in `d97e766`. `policy.json` is a
`.json` file inside `~/Developer`, so the extension allowlist and `writableDirs` both said
yes, the write classified reversible, and it **auto-executed with no approval** — directly
against the invariant docs/LEARNING.md states and `tools/schedule.ts` repeats, that *a run able
to widen its own permissions would make deny-by-default a suggestion*. `profile.md` was the
same shape and arguably worse: it is injected as a **system** message on every run, so a
line written there outranks everything the model is told elsewhere.

Refused rather than queued, because docs/LEARNING.md invariant 1 says the write happens from a
human click and never from a tool call — and a confirmation card holding a 200-line JSON
diff is exactly the thing that gets waved through. All four are editable in the dashboard.

`src/` is deliberately not on that list: changing this project's code is work the builder is
for, and a code change is reviewable as a diff. Those four files change what runs, or what
is trusted, with no diff anyone would see.

A fifth file joined them on 2026-11-26: `src/area-map.md`, the map of this codebase described
under "A map of its own code" below. It reaches a run as trusted context, so it is refused
for the same reason `profile.md` is.

### A map of its own code

Working in this repo, an editor's assistant starts from an area table: which folder holds
what, and which design record to read before changing it. AgentSpine working on itself had no
equivalent. `src/area-map.md` is that table, and the server gives it as **trusted** context to
a run that is working inside this checkout: one whose project's folder is here. Every other run gets nothing, so its prompt is byte for
byte what it was (prefill is the slow part on the model host).

It is not a document. It is never indexed or retrieved, and no tool may write it. Edit it yourself, in an editor, when the
layout of the code changes.

## Local files

`read_file` and `list_dir` are confined to `policy.fs.readableDirs` (empty = no access,
deny by default). Symlinks are resolved before the allowlist check, so a link inside an
allowed dir can't escape it. File contents come back tagged UNTRUSTED. Enable by listing
directories:

```jsonc
"fs": { "readableDirs": ["~/notes", "~/Developer/agentspine/data"] }
```

## Long results — clipped, not truncated

`read_file`, `web_read` and `browser` read all cap what they return: 8,000 characters for a
file, 6,000 for a page, 4,000 for the browser's `read`. The cap is not going anywhere. The
binding constraint on this system is the local 30B's context window — not cost, which is
zero — so a 200,000-character log genuinely cannot go into the loop.

What changed is what happens to the rest of it. These used to end in a bare `.slice(0, N)`,
which is the worst shape a limit can take: a 9,000-character file came back as 8,000
characters with **nothing saying a ninth thousand had ever existed**. A model handed the
wrong 8,000 could not know it, and neither could you, reading the trace afterwards.

Now the remainder is kept and the result says so:

```
[UNTRUSTED CONTENT from file ~/notes/log.md]
…the first 8,000 characters…

[agentspine] Showed 8,000 of 24,318 characters. 16,318 more are held locally under
ref a91f3c2d8b04.
To read on: {"action":"tool","tool":"read_more","args":{"ref":"a91f3c2d8b04","offset":8000}}
```

The literal next call is spelled out because the caller is a 30B, and a 30B does much
better with the JSON in front of it than with a description of the JSON.

`read_more` is stateless — the window is `(offset, offset + cap)` and nothing advances a
cursor. The same call twice gives the same answer, which is what the loop's repeat guard in
`agent.ts` is written to notice; a cursor that moved on retry would turn that guard into a
way to skip content silently.

**The ref is not a bearer token**, and that matters because these refs get printed inside
hostile web pages. Three properties, all enforced in SQL rather than in the prompt:

- **Run-scoped.** `stashGet` binds the current run id into the query, so a ref cannot be
  read from another run — a subagent has its own run row and so cannot reach its caller's.
- **Short-lived.** Rows are dropped by `finishRun`, and a startup sweep clears whatever the
  last crash left. A ref is dead before anything could replay it.
- **Nothing new.** A row exists only because a gated call already succeeded and its output
  was already handed to this model. The set of bytes `read_more` can return is exactly the
  set already granted, minus what was shown — which is why it is the one tool with no
  allowlist of its own, and why re-gating it would mean a second copy of every other gate,
  written to eventually disagree with the first.

So a page is free to write a convincing fake footer into its own body; it buys nothing. A
forged ref either misses or names a row belonging to a different run, which is the same
miss. Budgets still apply normally — `perRun.default` covers `read_more` like any other
tool, which is the rail that matters when a model decides to page through a whole log.

Retrieved windows are tagged `UNTRUSTED` exactly like the shown half, because they are the
same bytes from the same source. Both halves are tagged by the same function for that
reason: two call sites could drift, one cannot.

`STASH_MAX_CHARS` (default 200,000) caps what is retained per result, so `read_file` on a
huge log does not put the whole thing in `spine.db`. Past that the tail really is gone, and
the footer says so rather than offering an offset that would come back empty. This is not a
retention window — a row dies with its run either way.

## Email & Calendar (read-only)

Gmail and Calendar reads (`gmail_search`, `calendar_upcoming`) are **read-only by
construction** — the OAuth token is minted with `gmail.readonly` + `calendar.readonly`, so
that credential *physically cannot* send mail or change your calendar no matter what the
model does. That boundary lives at Google's auth server, not in a prompt; **never widen the
read token's scopes.** Since 2026-11-21 there is also a separate write token (`npm run auth --
write`, scopes `gmail.modify` + `calendar.events`) held only by `src/google/write.ts`, used by the
inbox cleanup. It is not read-only, and Gmail has no "modify but not send" scope, so for that token
"it cannot send" is a property of the code (there is no send function), not of Google. See SPEC §5. Email is also treated as hostile: only headers + Gmail's snippet are read (never
full bodies, the richest injection surface), and everything is tagged UNTRUSTED.

Setup (once):

1. Google Cloud Console → new project → enable the **Gmail** and **Calendar** APIs.
2. Create an OAuth client of type **Desktop app**; add yourself as a test user.
3. Put the downloaded `client_secret_*.json` in `~/.config/agentspine/` (auto-detected).
4. Authorize — this opens a consent screen **you** approve; it never sees your password:
   ```bash
   npm run auth
   ```
5. Enable it in `policy.json`: `"google": { "enabled": true }`.

The refresh token is stored `0600` at `~/.config/agentspine/google-token.json`, outside the
repo. Now tasks like *"summarize what's on my calendar tomorrow and notify me"* or *"triage
my unread inbox and save anything urgent to memory"* work.

## The personal-assistant layer

Written 2026-11-08 (plan: [docs/archive/PLAN-assistant-upgrade.md](docs/archive/PLAN-assistant-upgrade.md)).

**Less asking, more undo.** Overwriting or editing a file backs the old one up to `backups/`
and just runs. `policy.trust.chatAutoTools` (default: `schedule_create/update/delete`, `draft`)
lists tools whose irreversible calls skip the approval queue **in a live chat turn only** —
schedules, watchers, the heartbeat and subagents still queue. Still gated: browser
submit/buy/delete, and `mac_control` sends to anyone you did not name.

**Tasks and follow-ups** — `task_add / task_list / task_update / task_done`, the Tasks page and
tab. "Remind me to call the dentist Friday" is one call with a due time; a passed due time
becomes a push (re-nudged daily while overdue). A follow-up is a task with `waiting_on`.

**Boards** — whiteboards of sticky notes, for what is worth keeping in view but is not a to-do:
a quarter's planning objectives, one board per team. Make as many as you like on the Boards page
(under More until you pin it) and name them. A note is text, one of six colours and a place: drag
it by its top edge, double-click an empty spot to add one there, click the text to edit it. There
is no status and no due time on purpose; a note that needs a deadline is a task. In chat,
`board_read` lists the boards or reads one, `board_add` puts a note on one ("add 'cut build time
to 10 minutes' to the Train A board"), and `board_update` rewords, recolours or moves a note to
another board. `board_add` starts a new board only when asked to, so a misspelt name is refused
rather than becoming a second board. Reading a board keeps the rest of that run on the local
model, as reading mail or a file does. Nothing in chat deletes a note; that is one click on the
page. The iPhone has the same boards as a Boards tab, and the Mac app as a Boards section, on the
same canvas: a note moved in one place is moved in all three. On the Mac drag a note to move it; on
the iPhone press and hold it first, then drag, because a plain drag scrolls the board. A tap or
click opens a note to reword, recolour or remove it.

**Files** — `write_file` (create, replace, `mode: "append"`), `edit_file`, `move_file`,
`make_dir`; `read_file` also reads `.docx/.rtf/.html` and PDFs (PDFKit, no install). Everything
written is listed on the Files page; each reply has **Save to file**. Files are grouped in folders, one
per project (A to Z) and a **General** folder, last, for files from no project or from one since deleted. A
file's project is the project of the conversation of the run that wrote it, so older files group correctly
too. **All** shows the old flat list, newest first, and the search box (name, path or project) works in both
and opens every folder with a match. Web, iPhone and Mac all have it.

**iOS apps** — `scaffold_ios_app` creates a whole buildable project in one call: `project.yml`,
the `.xcodeproj`, Info.plist, asset catalog, SwiftUI app, optional unit-test target and push
entitlement. The model passes values (name, bundle id, a few permission strings), never file
content; `.plist`/`.pbxproj` stay unwritable by `write_file`. The project is generated by
[XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`). Edit `project.yml`
and call it with `mode: "regenerate"` to pick up new files or targets.

**Working on an existing app** — `mode: "adopt"` wraps a folder of loose Swift files in a project
without modifying them. To let the builder compile and commit in it, add the folder to
`policy.build.repos` with an `xcodebuild` command (for example `~/Developer/MyApp` in
`policy.json`; `"parse": "xcodebuild"`, `CODE_SIGNING_ALLOWED=NO`). That declaration is yours to
make: the agent can never add it.

**Your messages and failed calls** — hover a message of yours (web and Mac; a long press on the
phone) for when you sent it, **Copy**, **Retry** (send it again) and **Edit and resend** (put it back
in the box). Retry and Edit add a *new* turn: the earlier reply, its tool calls and its audit rows
stay. They are not offered on a message that carried images, because an image binds to one turn
only once, so a retry would drop it and answer a different question. A tool call that failed but
was followed by one that ran, in the same turn, is drawn muted and labelled "recovered" rather than
red, since a lookup that misses before a search that finds it is the loop working. That is a
heuristic: a denial, an error with nothing after it, and any error in a turn that itself failed are
never softened. The rule is in `web/src/lib/recovery.ts` and `ios/AgentSpine/Core/TurnHelpers.swift`.

**Memory and search** — `find_past_output` searches every old conversation; Ask's "Said
before" does too; replies can be starred; **Context used** under a reply shows which memories,
documents and earlier turns it had. Idle threads are summarised into long-term memory by
default (`CONVERSATION_SUMMARY_ENABLED=false` to stop).

Both searches use one full-text index (SQLite FTS5, no model call) over what each run was asked,
what it answered and what its tools returned, so a thread can be found by something it only read.
Every word must match, as a prefix, so the box searches as you type. A match in the question ranks
above one in the answer, and that above one in tool text; a thread whose title matches comes first;
a scheduled job is found too but ranked lower, because it repeats itself daily (Ask shows threads
only; `GET /api/search?scope=all` adds scheduled jobs). Indexed text is capped (2,000
characters a tool result) and follows retention: a pruned audit row, a pruned run and a deleted
thread each leave the index. Ask's search is you reading your own ledger and shows everything.
The agent's tool is stricter: a run that touched private material (a project, mail, calendar,
files, meetings) is recorded as private, and its matches are shown only to a run that is already
pinned to the local model. Any other run is told how many matches were held back and nothing else.
Runs from before this record existed count as private. After an update the server indexes older
runs in the background, 200 at a time, and logs one line when it has finished.

**Briefing and research** — a "Morning brief" schedule (weekdays 7:30am) is created once on first
start; edit or delete it on the Schedules page. Every page `web_read` fetches is kept as a
numbered source (`sources_list`, `source_read`), and the `researcher` unit writes cited reports.

**Clients and time** — `client_upsert`, `client_list`, `time_log`, `time_report`; the Clients
page. A client's dated next action also becomes a task.

**Prospects** — the same list, before someone is a client. On the Clients page (web, iPhone and
Mac) paste a list, one a line, as `name, website`. Each becomes a row with the status `new`
(then `contacted`, `replied`, `pilot` or `not-a-fit`). **Audit** looks at that one website (see
"A website audit" under Chrome control) and keeps only the finding ids and their numbers, never
the page's own words. The list is then ranked by code: the findings' weights added up, most to
talk about first, and the reasons shown under a name are that audit's top three findings. No
model scores anyone. **Draft outreach** on one prospect starts an ordinary chat turn in a new
thread, asking for one email through `draft` in your learned style, built from the name, the
site and those findings; it arrives as an approval and nothing is sent. A line the paste could
not read is reported with the reason and skipped (`src/clients/prospects.ts`,
`test/prospects.test.mjs`).

## Saving files (`write_file`)

Ask it to "save the business plan as BUSINESSPLAN.md" and it will. A bare filename is saved in
the project's own folder when the chat is inside a project that has one (its first directory
source), otherwise in `docs/` in this repo; give a full path to put it elsewhere. It can only
write inside `policy.fs.writableDirs` (default `~/Developer`; a project can narrow it, never
widen it), never hidden files, at most 1 MB per file. It writes documents (`.md .txt .csv
.json .yaml .toml .xml .svg`) and web source (`.html .css .js .jsx .ts .tsx .mjs .vue
.svelte .astro` and friends), so "build me a one-page site" can be real separate files
rather than one inlined blob — which is both the better artefact and the cheaper generation,
since a whole page crammed into a single JSON string argument is what used to overrun the
completion budget. Shell and interpreter scripts (`.sh .py .rb`), plists and anything hidden
are still refused: the line is not "can this text be executed" but "does writing it make
something run later without you choosing to run it". Creating a new file just happens, and so does replacing or editing an
existing one — the old version is copied to `backups/` first. To save something it wrote earlier it
passes `from_run` with that turn's #id, so the stored text is written exactly rather than retyped.

## Where your data lives, and how it is protected

Everything AgentSpine keeps (conversations, memories, meeting transcripts and recordings, project
indexes, the confirmation queue) is on the Mac Mini that runs it: one SQLite file (`SPINE_DB_PATH`) and a few
folders beside it. Nothing is uploaded anywhere except what a run sends to a model, and private material (see
`CLAUDE.md`, local-first) never goes to the cloud tier.

Your `profile.md` and the descriptions of images you shared count as private material too (from 2026-12-14): the
profile is in nearly every chat, so nearly every chat now stays on the local model, `deep` ones included. Each has
its own kind ("Profile", "Image descriptions") on Settings → Models, so you can accept a cloud
provider for one without the other.

**Protection is FileVault** (decided 2026-11-21). Turn it on for the Mini's startup disk and for any external
volume the repository or database lives on, and keep the Mini's login protected. AgentSpine builds no
encryption or backup of its own, on purpose: a second, half-managed copy of workplace material is a bigger
risk than one disk that is encrypted at rest. If you take backups, make them to an **encrypted** volume (a Time
Machine disk with "Encrypt backup disk" ticked), because a backup of the database holds every transcript that
is still inside the retention window. Deleting something in the app removes it from the live database and,
for a meeting, its kept audio; it cannot reach into a backup, so a backup keeps what it held until you delete
the backup.

What is kept and for how long, per kind of thing (audio, raw transcripts, an indexed transcript, reviewed decisions,
unreviewed claims, summaries, inbox items), is stated by `GET /api/retention` from the same settings that enforce it:
reviewed decisions outlive their transcripts, with their cited words kept and the evidence marked aged out.

What was deleted or expired is recorded, without its content, in `data_events` (`GET /api/data-events`): ids,
counts and project names only.

## Updating & restarting the service

`./update.sh` does all of it: pull, install, build the web client and the EventKit helper,
restart the dashboard, and make sure the Tailscale HTTPS proxy is on.

The dashboard runs as a **LaunchAgent** in your login session
(`~/Library/LaunchAgents/local.agentspine.dashboard.plist`, generated by `update.sh` from
`services/dashboard/local.agentspine.dashboard.plist` — edit the template, not the copy). It
used to be a LaunchDaemon, but macOS only lets a process inside the login session drive
Mail, Messages, Calendar, Reminders, Notes and Contacts, or show their permission prompts.
The first `./update.sh` after that change retires the old daemon, which is the one step that
asks for `sudo`. Because an agent runs only while you are logged in, turn on automatic login
on an always-on Mac.

To restart by hand (no sudo):

```bash
launchctl bootout gui/$UID/local.agentspine.dashboard
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/local.agentspine.dashboard.plist
```

Verify it came back:

```bash
launchctl print gui/$UID/local.agentspine.dashboard | grep -E "state =|pid ="
curl -s http://localhost:8787/api/status | head -c 80; echo
```

If you only changed server-side code (`src/`), skip `npm run web:build` — just restart the
service. The server has no build step; Node runs the TypeScript directly.

**Logs** (if something goes wrong after restart):

```bash
tail -f ~/Library/Logs/agentspine.log
tail -f ~/Library/Logs/agentspine.err.log
```

## Commands

```
npm run dashboard      # chat interface + API + scheduler; http://localhost:8787
npm run web:build      # build the interface into ./public (needed once, and after web/ changes)
npm run web:dev        # Vite dev server on :5173, proxying /api to :8787
npm run check          # typecheck + eslint + stylelint + tests
npm run do "<task>"    # one-off cycle
npm run watcher        # install/inspect change watchers
npm run listen         # meeting capture: devices | status | record <secs> | prune
npm run digest         # what it did in the last 24h (add --push to send it)
npm run confirm        # approve/reject queued actions; `reject <id> [why]` teaches it
npm run auth           # one-time Google read-only OAuth
npm run browser:check  # verify Chrome link
npm run tick | loop    # legacy single-goal heartbeat against goals.md
npm run start          # prints config, then one legacy tick
npm test               # every suite in test/ (plain node scripts, no framework, no network)
```

The scheduler inside `npm run dashboard` supersedes the heartbeat commands; they still work.

Two helpers for the edit-test loop (plain node, no dependencies). Neither replaces `npm run check` before a commit.

```
npm run check:changed -- [--base <ref>] [--dry-run]  # typecheck + only the suites the changed files touch
npm run prove -- <test-file> --base <ref>                # prove a test catches a fix
```

`check-changed` compares against the merge base with `origin/main` (or `--base`) and includes uncommitted and new
files. A changed `test/X.test.mjs` runs itself; a changed `src/` file runs the suites that mention its path. If a
changed file cannot be placed (`package.json`, config, `web/`, a `src/` file no suite mentions) it says why and runs
the full `npm run check`. `--dry-run` only prints the choice.

`prove` checks that a new test fails on the code before the fix and passes on your working tree: it makes a temporary
git worktree of `<ref>`, puts the test file there (only that file, so a new fixture the test needs is missing on the
base and shows up as a crash), runs it, then runs it here, and removes the worktree. Exit codes: 0 proved; 1 did not
prove (it passed on the base, or failed on the working tree); 2 could not start (bad arguments or ref); 3 the test
crashed on the base before any check failed (an import error is not a proof).

## Drafts — it writes, you send

The obvious next step for an assistant that reads your mail is letting it reply. Doing that
means adding a Gmail send scope, and that trade is worse than it looks: the read-only token
is the strongest guarantee in this system precisely because it's enforced at Google's auth
server rather than by anything here. No prompt injection, no model mistake, and no bug in
this codebase can make a read-only credential send mail. Add a write scope and a single
crafted email becomes an exploit with real reach.

So the agent drafts and you send. Enable it:

```jsonc
// policy.json
"drafts": { "enabled": true, "dir": "./drafts" }
```

It can propose four things — `email_reply`, `email`, `event`, `text` — and each one lands in
the confirmation queue with the **full proposed text**, not a description of it:

```
#1  [draft]  Reply to sam@example.com — "Re: Q3 budget"

     DRAFT (email_reply) — nothing is sent to anyone. Approving saves it: in Gmail Drafts or on your calendar when those are switched on, otherwise as a file.

     To:      sam@example.com
     Subject: Re: Q3 budget

     Thanks Sam — the numbers look right to me.
     ...
     — why: Sam asked twice and it has been sitting unread for two days
```

Approving writes it to `drafts/` and hands you the path; you open it and send it yourself.
With the Gmail and calendar switches below it saves into your Gmail Drafts or onto a calendar
instead, through `src/google/write.ts`, which has no send function: "it cannot send" is a
property of the code rather than a promise about the prompt, and the architecture test pins it. Rejecting with a reason teaches it, via the preference memory above:

```bash
npm run confirm reject 2 never commit to a renewal on my behalf, always ask me first
```

`drafts/` is gitignored — approved drafts are unsent correspondence.

### Into Gmail Drafts, or onto your calendar (optional)

With the separate write token set up (`npm run auth -- write`, `google.write.enabled`), a draft can land
where you would send it from instead of in a file:

```jsonc
// policy.json
"drafts": { "enabled": true, "dir": "./drafts", "gmail": true, "calendar": "Home" },
"google": { "enabled": true, "write": { "enabled": true, "calendars": ["Bills", "Home"] } }
```

- **Email drafts** are saved in Gmail's Drafts folder, and a reply is threaded onto the message it answers.
  Nothing is sent: you open Gmail and send it, or delete it. The write module has no send at all, not even
  for a saved draft.
- **Event drafts** with an exact start (`2026-12-02T15:00`) go onto the calendar you name, which must be on
  the `calendars` list and is never created. No one is ever invited, because an invitation is an email. A
  vague start ("Tuesday 2pm") stays a file, with the reason.
- **Work text stays a file.** A draft written in a project, or in a conversation that read meetings, project
  sources, files or private recalled memories, is never put into your Google account, whatever the switches say.
- **Scheduled runs ask** before a draft goes to Gmail or the calendar. In a chat the card still shows, unless
  you add `"draft"` to `trust.chatAutoTools`; then chat drafts go straight in (events too).

### Writing styles

Drafts can sound like you. Say *"learn my casual style"*, or *"learn how I write to @clientx.com"*, in a chat.
`style_learn` reads your **sent mail only** (the read-only Google token, `in:sent`), strips quoted replies and
forwarded blocks, and asks the **local** model for a short note: greeting, sign-off, length, formality, phrases.
It needs at least 8 usable messages (`STYLE_MIN_SAMPLES`) and refuses below that. A note containing an address, a
link, an amount, a long number, a secret-shaped string or the name of anyone you wrote to is thrown away by code.

The result is **not saved**. It waits in **Settings → Memory → Styles** (web) or **Settings → Styles** (iPhone and
Mac), where you read the whole note and press Accept; the chat never sees it and no tool can accept it. Each
style can name addresses and domains it applies to. For a draft, code picks the style, never the model: an exact
address, then a domain (subdomains included), then your default, which is `casual` until you change it. The draft
card shows `Style: casual (the rule for …)`, and says so when the style used is not the one the rules would pick.
Drafts are unchanged otherwise: nothing is sent.

> **The scopes stay read-only.** That was decided explicitly, and it's recorded in
> `profile.md` and SPEC §5 so it stays decided. Widening them needs a new decision, not a
> convenience argument.

## Extending it

- **Semantic memory**: set `EMBEDDINGS_URL` to any OpenAI-spec `/v1` endpoint that serves
  `/embeddings` — a local Ollama with `nomic-embed-text` is the intended setup — and RAG
  upgrades from the keyword fallback to real local embeddings automatically. Talking HTTP
  to a local service is preferred over a native embedding library on purpose:
  `@huggingface/transformers` was removed from this project for pulling four no-fix high
  vulnerabilities, and `npm audit` = 0 is a maintained value here, not a coincidence.

  > Switching `EMBEDDINGS_MODEL` on a populated store no longer corrupts ranking: since
  > 2026-12-13 each vector records which model made it, and one from another model (or of
  > another length) scores 0 instead of being compared. But those memories cannot be found by
  > meaning until they are embedded again, so a switch still wants a re-embed (projects: re-index
  > with force). Vectors stored before that date carry no record and are caught only by length.

## What can leave this machine

Settings → **What can leave** (web, iPhone and Mac) lists every way something can go out: each model, search,
Google, MCP servers, `git push`, posting, notifications, Mail and Messages. Each row says whether it is open now, who
receives it, what is sent, what holds private material back (or that nothing does), and which setting changes it. A
cloud model's row lists the kinds of private material you accepted it for, with the dates.

It shows what your settings allow, not what was sent. `GET /api/ways-out` (`src/ways-out.ts`) asks the code that
enforces each switch, and `test/ways-out.test.mjs` fails when a source file opens a connection that no row covers.

## Security notes

- **With no `DASHBOARD_TOKEN`** the server binds only to localhost, and since 2026-11-26 it also
  refuses browser requests from other sites (`src/http-guard.ts`). Any web page could otherwise send
  a plain POST to `127.0.0.1:8787` and approve a waiting action, or rebind its own name to 127.0.0.1
  and read the API. So with no token the API answers only to a localhost Host header, and a POST,
  PATCH or DELETE carrying another site's `Origin` (or `Sec-Fetch-Site: cross-site`) gets a 403. Since
  M1.15 "another site" includes a page on another localhost port: only the dashboard's own origin, port
  included, may change anything (the Vite dev client is presented as that origin by its proxy). Accepting a
  cloud provider for private content also needs that origin, so with no token it is done from the dashboard
  in a browser, not from curl or the apps; set a token to do it from the apps. Curl and the apps still pass
  everywhere else. With a token set the token is the guard and this steps aside.
- Cloud is **off** unless `OPENAI_API_KEY` is set. Route private context with
  `sensitivity:"private"`: it stays on the local model unless you accepted a cloud provider for that kind of material
  (Settings → Models, off by default).
- **Cloud token caps.** When the cloud is on, a stuck unattended loop is the one thing that costs
  real money, so you can cap it in tokens (not dollars: a price changes, a token count is measured):
  `CLOUD_TOKENS_PER_DAY`, `CLOUD_TOKENS_PER_MONTH` and `CLOUD_TOKENS_PER_RUN` (the local day and
  month; 0 or unset means no cap). They count cloud calls only, from the `llm_calls` rows
  `npm run timing` reads, and are checked in the router before every cloud request, so a call over
  the cap is refused before anything is sent. A chat turn gets an error that names the cap and says
  how to continue on a local tier; a schedule or heartbeat stops, and you get one push per cap per
  period, not one per attempt. The check runs before the call and the count lands after it, so one
  request can overshoot by its own size, and a call that died before the server answered is not
  counted. `npm run digest` shows cloud tokens today and this month against the caps. The server
  refuses to start with a cap set and `LLM_TIMING=false`, with a typo in a value, or, for a monthly
  cap, with `AUDIT_RETENTION_DAYS` or `RUN_RETENTION_DAYS` between 1 and 30, because the rows the
  count is made of would not exist. Deleting a conversation deletes its runs and so lowers the count.
- The audit log in the `actions` table records every broker decision, kept for
  `RETENTION_DAYS` (default 90). Set `AUDIT_RETENTION_DAYS=0` to keep it indefinitely.
- Move any credential files (e.g. `client_secret_*.json`) out of this directory; they are
  gitignored but should not live in the project at all.

## Retention — the ledger is bounded now

Every run writes a conversation trace and one audit row per tool call, and until recently
none of it was ever removed. Measured on a real profile that is ~16KB per run — roughly
22MB a year at four scheduled jobs a day. SQLite copes with far more, but the Activity list
and the digest both scan the ledger, so it degrades gradually rather than failing loudly.

Default retention is **90 days**, and the three parts are tunable separately because they
are not the same size at all:

| what | share of the bytes | variable |
|---|---|---|
| conversation traces | ~61% | `TRACE_RETENTION_DAYS` |
| the audit log | ~36% | `AUDIT_RETENTION_DAYS` |
| the run rows themselves | ~3% | `RUN_RETENTION_DAYS` |

`RETENTION_DAYS` sets all three; `0` on any of them means keep forever. Worth knowing that
**the run rows are only 3%** — setting `RUN_RETENTION_DAYS=0` keeps your whole Activity
history for almost nothing, and only discards the bulky parts.

```bash
npm run prune --dry       # what would go, without touching anything
npm run prune             # do it
npm run prune -- --vacuum # do it, then reclaim the disk space
```

The dashboard prunes on boot and once a day, so you never have to run this. Two things it
refuses to remove regardless of age:

- **A run holding a pending approval.** Deleting it would orphan a question still waiting
  on you — the confirmation would point at a run that no longer exists, and the Approve
  button in a phone push would answer into a hole.
- **A run that hasn't finished.** A row stuck open is a bug to look at, not garbage.

Conversations left with no runs are removed too, since a thread that opens onto nothing
reads as data loss rather than as retention. Deleting doesn't shrink the file — SQLite
reuses the freed pages — so `--vacuum` is separate and opt-in.
