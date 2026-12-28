# OpenJarvis, evaluated for AgentSpine

Written by Claude on 2026-12-27. This is an evaluation, not a plan. Nothing here is scheduled work until you
pick it, and then it goes in `PLAN-open-work.md` like everything else.

Revised the same day after reading `CHATGPT_OpenJarvis_eval.md`. That review caught two mistakes here and changed
the top recommendation. See [What the second review changed](#what-the-second-review-changed).

## The short answer

**Borrow a few ideas. Don't adopt the code, and don't build on it.**

OpenJarvis is a research framework for running agents on local models. AgentSpine is a finished assistant for
one person. They overlap on local-first, scheduling, memory and learning, and in most of that overlap AgentSpine
is already further along, most clearly on approvals and privacy.

Four things are worth taking:

| | Idea | Why it matters here | Size |
|---|---|---|---|
| 1 | [Ask about a finished job](#1-ask-about-a-finished-job) | A scheduled run is a dead end today: you can read it, not question it | Medium |
| 2 | [Show when an answer rests on old files](#2-show-when-an-answer-rests-on-old-files) | **Do this first.** A project can answer from an outdated copy and nothing says so | Medium |
| 3 | [One page: what can leave this machine](#3-one-page-what-can-leave-this-machine) | The rules exist, but no screen adds them up | Small to medium |
| 4 | [A Mac shortcut that works from any app](#4-a-mac-shortcut-that-works-from-any-app) | The menu bar ask box needs a click to reach | Small to medium |

If you only do one, do the second. It decides whether an answer can be relied on, and it serves the knowledge
system, which is the main direction (`PLAN-open-work.md` section 8).

Two smaller items (a learning rule and a running clock) and one experiment (Apple's built-in model) follow those.

## What was checked, and what was not

- **OpenJarvis:** the project site, the docs, and the source at commit `ebe0e768` (2026-12-27). The interface was
  judged from its React source and frames from its own demo video. **It was not installed or run.**
- **AgentSpine:** the README, the docs and the source at `441cd5c`. The app was not run. Only the indexing in idea 2 was, on a temporary database. "AgentSpine lacks
  this" means a search of the source on web, iPhone and Mac did not find it.
- **Their numbers are theirs.** None were reproduced.
- Sizes are rough guesses from reading the code.

## What OpenJarvis is

A Python framework (Apache 2.0) from Stanford's Hazy Research and Scaling Intelligence Lab. It has a command
line, a local API server, a browser interface and a desktop app. It splits an agent into five parts: the model,
the engine that serves it, the agent loop, tools and memory, and learning.

Its research claim is the interesting part. According to the [paper](https://arxiv.org/abs/2605.17172):

- Swapping a cloud model for a 9B local one costs 25 to 39 points of accuracy on tasks such as GAIA.
- Tuning prompts alone wins back about 5 points.
- Letting a cloud model propose changes to the whole setup, and keeping only those that pass a test, gets within
  3.2 points of the best cloud result on average.

That supports a bet AgentSpine has already made: the code around a local model matters as much as the model.
It does not say how a setup like the Mini's would score.

## Capabilities compared

"Ahead" is a judgement for one person's daily assistant, not for a research lab.

| Area | OpenJarvis | AgentSpine | Ahead |
|---|---|---|---|
| Approvals | Per-tool confirmation. The proactive agent lets the model rate its own risk | Deny by default, tiers set in code, decision cards, hold to approve | AgentSpine |
| Privacy | Redacts secrets and personal data. Local or cloud is a setting | Private material pins the run, its helpers and its later turns to local, unless you accept a cloud provider for that kind of content | AgentSpine |
| Seeing your privacy setup | A command that reports every configured way data could leave | Rules enforced per call, no combined view | OpenJarvis |
| Meetings | Imports notes from Granola | Records, transcribes, extracts, reviews, plays back the moment | AgentSpine |
| Answers from your own data | Many sources in one index, with a multi-step search | Reviewed claims, conflicts shown, says when evidence is missing | AgentSpine on trust, OpenJarvis on breadth |
| Data connectors | About 30, including Slack, Notion, Oura and Strava | Google, Apple apps, files, the web, MCP | OpenJarvis |
| Messaging channels | About 30 | Its own apps, on purpose | Different goals |
| Scheduled agents | Templates, budgets, and you can question an agent about its work | Schedules, watchers, catch-up, stall watchdog, version history | AgentSpine, except the questioning |
| Learning | Cloud model edits the setup, a benchmark decides | Every change waits for you. Testing first is planned (SL7), not built | OpenJarvis on testing, AgentSpine on consent |
| Going in circles | Blocks a repeated call by its arguments | Also compares the answer, because a repeat can be progress | AgentSpine |
| Model engines | A dozen or more | Any server with an OpenAI-style API | OpenJarvis, but not needed |
| Benchmarks and energy | 30 or more benchmarks, power measured per chip part | Timing and tokens, a private answer key | OpenJarvis, for research |
| Phone | Through messaging apps | A native iPhone app | AgentSpine |

### The approval difference is worth knowing about

In OpenJarvis's proactive agent the model reads your mail and messages, proposes actions, and labels each one
`trivial`, `low`, `medium` or `high`. Anything it labels `trivial` runs without asking. The label comes straight
from the model's reply, and the code does not check it against the action
(`src/openjarvis/agents/proactive_agent.py`, "Route each proposed action"). Deleting an email and sending a text
are both on the list of actions it can propose.

So a hostile email that persuades the model to write `trivial` could get an action run. That is from reading the
code, not from trying it. It is exactly what AgentSpine's broker exists to prevent, and a good reason not to
import their agent code.

## The interface compared

OpenJarvis is laid out like a developer's console: Chat, Dashboard, Data Sources, Agents, Logs, Settings and
Get Started. AgentSpine opens on what needs you today. For a daily assistant AgentSpine's is the better shape,
and none of the ideas below change it.

| OpenJarvis does this | Verdict | Reason |
|---|---|---|
| "Interact" tab on each agent: its last run on top, a question box below | **Take** (idea 1) | The best idea in their interface |
| Each source shows how much is indexed, the date range, and when it last synced | **Take** (idea 2) | Shows when an answer rests on old files |
| Cmd+Shift+Space opens a floating ask box over any app | **Take** (idea 4) | Faster than the menu bar |
| Running clock while an agent works, and seconds on each tool call | **Take** (idea 6) | Local steps are slow, so a clock reassures |
| Search timeline that folds away when the answer starts | Already here | The step checklist does this, and the Trace tab has the detail |
| Line under each reply with model, tokens and speed | Mostly here, with a wording fix | A turn can show the model size asked for ("cloud") next to where it ran ("Local"), which reads as a contradiction. Say it once: "Answered locally, first choice unavailable" |
| Numbered citations in the text | Already here in a stronger form | Claims link to the speaker, the time and the audio |
| Approval bell with a small Approve button | Skip | Easy to approve without reading. The decision card is better |
| "Dollars saved" and energy panels beside the chat | Skip | Interesting once. Not something to act on |
| Agent setup with memory strategy, compression and temperature | Skip | Asks a person to make choices the code should make |
| Eight tabs per agent | Skip | Too many places to look |
| First questions suggested from what you connected | Later | Useful for new people, so it belongs with the installable version (M6) |

One caution if you look at their screens for inspiration: much of the text is 9 to 11 pixels. AgentSpine's text
slider and contrast test are better practice.

## What to take

### 1. Ask about a finished job

*Built 2026-12-28: `src/followup.ts`, README "Asking about a finished job".*

**Today.** Activity shows a scheduled run's result, tool calls and trace, and that is all. If a watcher says "two
competitors changed their pricing", asking "which one moved more?" means starting a new conversation and
explaining what you are looking at.

**The idea.** An ask box at the foot of a finished run. It opens an ordinary thread that starts with that run's
task, result and sources.

**What has to be right:**
- The new thread inherits the run's privacy pin, including what kinds of private content it read.
- It also inherits the fact that outside content was read, so approvals still ask as they should.
- The run's output goes in as untrusted text, after the history, so the prompt prefix stays stable.
- It is a normal chat. It cannot change the schedule without the usual approval.
- An old run whose trace has been pruned says so.
- Web, iPhone and Mac together.

**How to tell it works.** You use it. If two weeks pass without a question to a finished job, remove it.

### 2. Show when an answer rests on old files

**Built 2026-12-28** on web, iPhone and Mac (`src/projects/coverage.ts`). What follows is the case for it as it stood.

**Today.** A project's folders are indexed when you add them and when you press reindex. Nothing else does it. That
leads to two quiet problems, both reproduced on a temporary database at `441cd5c`:

- **An edited file.** A file said the launch was 4 May. It was changed to 19 June and nobody pressed reindex. The
  project still retrieved 4 May.
- **A missing folder.** The folder was then moved away and reindexed. The source showed "error: path not found" and 0
  files, but the project still retrieved 4 May. Its "last indexed" time also moved forward, although nothing had
  been read.

The project page shows the second problem. The answer shows neither. A third case is milder: if a file is skipped
because it can't be read, the page still shows the source in its healthy colour.

**The idea.** One line under an answer that used a source with a problem, and a button that fixes it. For example:
"2 files in Decisions changed since they were last read. Reindex and ask again."

**What has to be right:**
- Before a project answer, code compares each file's size and time with what was stored. This check needs no model.
  It should have a time limit, and say "not checked" if it runs out.
- Record the last attempt and the last success separately. Today one field, `last_indexed`, holds both.
- Store the result as fields, not as a sentence the screen has to interpret.
- Keep the warning with the old answer, even after a later reindex succeeds.
- Cover only the sources that question could search, so a project's chat never hints at another project.
- When nothing answers the question, say what was searched, such as how many meetings and up to what date.
- Web, iPhone and Mac together.

**Later, if the warning appears often:** reindex changed files automatically when the model host is idle.

**How to tell it works.** Repeat the two cases above. Each answer must show the gap, and the answer after a reindex
must give 19 June.

### 3. One page: what can leave this machine

**Today.** The protections are strong but spread out: cloud model, web search, Google, push notifications, MCP
servers, social posting, and voice, image and embedding servers that may or may not be local. Overview lists
connections, but not what each one receives.

**The idea.** A read-only page with a row for each way out: where it goes, what kind of thing is sent, whether it
is on, and what stops private material. `docs/PLATFORM.md` section 11 already plans this screen for first run.
This would build it sooner, for you, and first run would reuse it.

OpenJarvis's version has two good habits to copy. It reads settings and never private content, and it says
plainly that it reports what is possible, not what happened.

**What has to be right:**
- Rows come from the same code that enforces the rules. A separate list would drift and then mislead.
- A test fails when a new way out has no row. Without that, the page is worse than nothing.
- It lists the kinds of private content you have accepted a cloud provider for, since that loosens the local rule.
- Keys show as set or not set, never their value.

### 4. A Mac shortcut that works from any app

**Built 2026-12-28** (`MacAskBox.swift`). The keys are ⌃⇧Space, not Cmd+Shift+Space, which 1Password and VS Code
use. Settings, Assistant, Ask shortcut changes them or turns it off. The rest of this section is as first written.

**Today.** The Mac app has a menu bar ask box, but no shortcut that works while you are in another app. No such
shortcut was found in the Swift source.

**The idea.** A shortcut that opens a small ask box over whatever you are doing. Return sends it, Escape closes it.

**What has to be right:**
- You choose the keys, and it can be turned off. Cmd+Shift+Space may already belong to something else.
- It reuses the menu bar's ask box and its Voice switch.
- It does not read the screen or the selected text. That would be a separate decision.
- Mac only. The iPhone has no equivalent, so this is not a gap between the apps.

### 5. A rule for testing learned changes

This one is a design note for SL7 (test a candidate before asking), not a feature.

OpenJarvis groups its test tasks by the kind of failure. A change is kept only if the group it targets improves
**and** no other group gets worse by more than a set amount. That catches a change that fixes one thing and
quietly breaks another, which an overall score hides.

Take the rule, but not their number. The paper allows a 1% drop. With about 20 tasks run 3 times each, one
unlucky pass is already 1.7%, so a percentage would mostly measure noise. Count whole tasks instead: show you any
task that used to pass every time and now does not.

Keep two AgentSpine rules as they are: a better score informs your decision and never approves the change, and
traces never go to a cloud model. OpenJarvis's method depends on a cloud model reading them, so its headline
results would not carry over.

### 6. A running clock

While a turn runs, show the seconds since it started. This is a small change on each client.

Seconds per tool call would need a new column, because the `actions` table stores one time per call and not how
long it took. That is worth adding only if you find yourself asking where the time went, since `npm run timing`
already covers the model's share.

## Worth an experiment, not a commitment

**Apple's built-in model as a small helper.** OpenJarvis can run Apple's on-device model, which ships with macOS
and mostly uses the Neural Engine. In their test on an M1 Pro, one reply used about 70 times more energy there
than on the GPU, so it leaves the GPU almost idle. For AgentSpine the appeal is that tiny jobs, such as sorting
new mail, would not wait in line for the model host.

Reasons for caution:
- It holds about [4,000 tokens, and its version cannot be pinned](https://developer.apple.com/forums/thread/833642),
  so a macOS update can change its behaviour.
- `CLAUDE.md` says never to move inference onto the 16 GB Mini. This would need a recorded exception.
- It needs Apple Intelligence switched on, and a small Swift helper.
- The fast tier already does these jobs. This only helps if waiting is a real problem.

**First step if you want it:** check in `npm run timing` how long small jobs wait today. If they don't, stop there.

**Counting questions.** OpenJarvis can answer "who haven't I spoken to in a while?" by letting the model write
database queries over everything indexed. The question is a good one for a manager. The method is not a good fit
here. If you want it, add a few fixed counts in code, and wait until the K1 question set shows which ones you ask.

## What to leave alone

| Not taking | Why |
|---|---|
| Building on OpenJarvis, or merging with it | You would trade the broker, the privacy pin, meetings and three native clients for a general Python framework |
| Its agent code | The model sets its own approval level (above) |
| Community skills (it can import thousands) | Already settled: outside instructions and code don't run inside the broker |
| Messaging channels | Already in "Not doing" for Telegram and WhatsApp, for the same reason |
| Cloud model reading your traces | Breaks local-first |
| Usage analytics and the savings leaderboard | Off by default there, but the leaderboard asks for a name and email. Usage telemetry is in "Not doing" |
| Fine-tuning on your own traces | Heavy for this hardware, and it would put private material into model weights |
| Crypto mining through the model | It ships with this. No use here |
| More connectors for their own sake | Add one when you name a service, as section 12 D4 already says |

## Suggested order

1. **Old files behind an answer** (idea 2). It affects whether you can trust a project's answers today.
2. **Ask about a finished job** (idea 1). The most useful, and it needs care on privacy.
3. **The Mac shortcut** (idea 4), whenever the Mac app is next open in Xcode. Add the clock (idea 6) then too.
4. **What can leave this machine** (idea 3), before anyone else installs AgentSpine.
5. **The testing rule** (idea 5), written into SL7 when SL7 starts.

A lot of `PLAN-open-work.md` is built and waiting to be tried on the Mini. Nothing here is urgent enough to go
ahead of that, except possibly idea 2, because the gap it closes is live now.

## What the second review changed

`CHATGPT_OpenJarvis_eval.md` reviewed the same two projects separately. Its claims about AgentSpine were checked
against the source.

**Where both agree:** don't adopt OpenJarvis's runtime, keep the broker and approvals, skip the savings dashboard,
don't train on work traces, and make gaps in the evidence visible.

**What it got right that this document had missed or wrong:**
- Its top idea is the better version of idea 2. The first draft here called it a small display job because sources
  store when they were last indexed. That field also updates on a failure, so it can't be trusted as it stands.
- The two labels on a reply can contradict each other. The first draft called that line "already here".
- The first draft said private material always stays local. You can accept a cloud provider for kinds of content.

**Where it stops short:**
- It warns only when a refresh fails. The more ordinary case is a file that changed and was never refreshed.
- It doesn't mention that OpenJarvis's model sets its own approval level, which is the main safety reason not to
  import its agent code.
- It doesn't cover asking about a finished job, the page of what can leave the machine, or the Mac shortcut.
- Its "Prepare my next 1:1" test is mostly built: the People page and the one-on-one prep on Knowledge do it. It
  does say to skip the idea if so.

**Worth adding from it, later:** a "Test local answer" button in provider settings that checks the host, then the
model, then a real reply. Today's check counts even a rejected key as reachable. It fits first-run setup (M6.2).

## Questions for you

1. Which of the six do you want added to `PLAN-open-work.md`?
2. When a scheduled job tells you something, do you often want to ask a follow-up? If not, idea 1 drops down.
3. Do you work in other Mac apps while wanting to ask AgentSpine something? That decides idea 4.
4. Is there a service you wish it could read, such as Slack or Notion? None is recommended without a name from you.

## Sources

- OpenJarvis: [site](https://openjarvis.stanford.edu/), [code](https://github.com/open-jarvis/OpenJarvis),
  [paper](https://arxiv.org/abs/2605.17172) (abstract page only),
  [data boundary scan](https://github.com/open-jarvis/OpenJarvis/blob/main/docs/user-guide/data-boundary-scan.md),
  [guided spec search](https://github.com/open-jarvis/OpenJarvis/blob/main/docs/user-guide/llm-guided-spec-search.md)
- In its source: `agents/proactive_agent.py`, `learning/spec_search/gate/`, `agents/loop_guard.py`,
  `frontend/src/pages/AgentsPage.tsx`, `frontend/src/pages/DataSourcesPage.tsx`, `frontend/src-tauri/src/lib.rs`,
  and `CHANGELOG.md` for the Apple model measurements
- AgentSpine: `README.md`, `docs/PLAN-open-work.md`, `docs/PLATFORM.md`, `docs/MODELS.md`, `src/overview.ts`,
  `src/knowledge/answer.ts`, `src/projects/ingest.ts`, `src/projects/store.ts`, `src/acceptance.ts`, `src/model-probe.ts`, `web/src/components/RunDetail/RunDetail.tsx`, `ios/AgentSpine Mac/MacMenuBar.swift`
