# Open work: the one plan

This is the only plan doc, and it holds only work that is still to be done. If a piece of work is not here, it is
either built (the design records are in `docs/archive/`, which is history and not a to-do list) or deliberately not
wanted (see "Ground rules"). When you finish or change something, change this file in the same commit. When you
start something new, add it here rather than writing another PLAN doc. Finished items are moved to
`docs/archive/PLAN-open-work-done.md` with their labels, so a code comment that names a finished item finds it there.

**Priority order (decided 2026-11-21).** Section 0 first (the security findings, all fixed). Then section 8, the
management knowledge system, which is the main direction: the highest return is making AgentSpine very good at
remembering, connecting, citing and updating workplace knowledge. Live Activities, richer travel integrations,
buying or booking actions and most new proactive behaviour are deprioritized until section 8 has a reliable
foundation (they are marked in section 3). Section 9 (harness awareness) is built in order. Sections 1 to 7 are the
rest, mostly verification that needs you. Section 10 (Claude Desktop parity on local models, self-change and
self-learning) is proposed and not yet placed in this order; that is its first open decision. Section 12 (what
Claude Duet does that AgentSpine does not) is proposed and not placed either; its own "Sequence and decisions" says
what waits on what. Section 13 (what Hermes Agent does that AgentSpine could learn from) is proposed and not placed;
it extends section 10's LP3 and CP3 and section 4a's Phase 6. Section 14 (ten uses taken from a video about Hermes
Agent, each one chosen by you) is decided, so it is work and not a proposal; its own "Sequence and decisions" gives
the order. Section 15 (the spine, a redesign around one line through the day and the engineering manager's work) is
decided as the direction and proposed in its order; each task is marked for the model it needs. Section 16
(autonomy, and where the security posture costs it) is proposed and not placed; two of its items reopen settled
rules and wait on a recorded decision. Section 17 (Hands-free voice: talk over it, and hear the answer sooner) is
proposed and not placed; its first item is a measurement that decides whether the second is built, and V4 to V6
(voice as a switch on the thread, on all three clients) were added to it the same day. Section 18 (the whisper:
the meeting sidecar offers a connection or a next move unasked) is proposed and not placed; it is new proactive
behaviour; it was built on 2026-11-29 at your word and is off until switched to Watch. Section 19 (harness fit, from Anthropic's
harness write-up) is built at your word; what is left is measuring it on the local model. Section 20 (voiceprints: a voice you
named is suggested in later meetings) is built at your word and off by default; what is left is measuring it on real
meetings. Section 21 (a desk device: AgentSpine on a small ESP32 round screen) was started at your word on 2026-12-10;
the first version compiles and has never run on the board. Section 22 (several people, any model, a small core with
add-ons: multi-user with sign-in, model providers, your features as switches, and a download) was proposed at your
word on 2026-12-13; its design is `docs/PLATFORM.md`. You placed its first two stages the same day (D15): M0 and M1
(the guards, the parity test, and several model providers in order) are to be done now, and everything after M1
waits for a decision at that stop, with section 8 still the main direction.

Section numbers are stable on purpose, because code comments and other docs point at them: 0, 8, 9, 10, 11, 12,
13, 14, 15, 16, 17, 18, 19, 20, 21 and 22 are new, and 1 to 7 and 4a are as before.

How to read the labels: **You** means it needs the Mini, a device, a real account or your decision. **Code**
means it can be done in the repo and tested there. **Both** means code first, then a check by you.

---

## 0. Fix first: findings from the outside review (2026-11-21)

F1 to F9 are all fixed. What is left:
- You (F9): read your existing schedules against F9, since one that sends to someone its text does not name will now ask. An unattended `send_mail` or `send_message` asks unless the job's own task text tells it to send to that recipient. Costs, accepted: "text me the brief" names nobody, so it asks (name the number or contact, or use `notify`); a schedule that says only "run pi-brief" asks about every send, because the recipient is in the recipe and not in the task.
- F6: the "Local only" note (F7) and the filing question (which asks whether the project keeps the full transcript searchable or only the summary, topics and decisions) have not been seen rendered. Not yet asked: a meeting recorded or imported with a project already chosen files with the transcript kept, because there is no filing moment to ask at; change it from the meeting afterwards. Copies stranded by moves before the 2026-11-23 fix stay until someone runs `npm run meetings:orphans -- --apply`; the command without the flag only reports.

---

## 1. Roll out what is already built (You, on the Mini)

Nothing below has run against real systems yet.

3. (ADDED; you ran `npm run watcher add inbox-cleanup`.) Still to do: run it once by hand, and **read its summary before trusting it**. It runs every 8 hours after that. Protections are code: inbox mail only, never mail from anyone you have emailed, never starred or sent mail, 60 changes per run. Trash and spam are irreversible-tier. `policy.json` `google.write.trashOverrideSenders` holds `afs.ameriprise.com`.
4. Let the outbox log for about a week, then read the "What I sent you" section of `npm run digest 168`. Each
   row's `would_be` column says what the rules would have done. Then decide on `OUTBOX_ENFORCE=true`.
5. Work through `docs/ROLLOUT.md` (the learning-loop checklist). One box is ticked and 22 are not, and the repo
   cannot say how far you are: run `npm run digest 168` on the Mini and tick what is already on.
6. Instagram publishing (`docs/INSTAGRAM.md`). Set up on 2026-12-11 as a dry run and it has never published. Two setup steps are left and both are yours: publish one approved test post (approve a row, then set `"publish": true` in the `instagram` section), then approve a week at a time. The two writes and the runner's special error codes have only run against a mock until that test post goes out. The dashboard's queue screen became picture cards with Edit, Delete and New post on 2026-12-11, and the iPhone and Mac screens followed the same day (built for both and compiled, the editor and Delete not yet used against a real queue). The editor can host a picture when `r2-upload.json` is set up (`docs/INSTAGRAM.md`, 2026-12-11). Hosted files nothing needs can be cleaned up since 2026-12-23 (`mediaCleanup` in `policy.json`: a dry run until `delete` is true). It has only met a stand-in, so two steps are yours: switch on the dry run and read its list, then set `delete`. A Story may be an MP4 or MOV since 2026-12-22, and a feed video goes out as a Reel since the same day (web, iPhone and Mac; iPhone and Mac compiled, not run). A Reel can carry a chosen cover since the same day (a JPEG sent as `cover_url`; web, iPhone and Mac, compiled, not run). All three have only run against a mock, so the first video Story and the first Reel, with and without a cover, are their tests. The queue screens (web 2026-11-25, iPhone and Mac 2026-11-29) have not been used on a real queue, and the Mac one has not been seen running (the iPhone one ran in the simulator on a scratch queue, 2026-12-11).
6a. Bluesky and Threads publishing (`docs/SOCIAL.md`, built 2026-12-12; CLI and the dashboard's Social Media tabs, with Edit and Delete). The iPhone and Mac apps got the same three tabs on 2026-12-13 (both ran on a scratch queue on 2026-12-13, the iPhone one in the simulator; the held Approve on the two new channels was not tried on either). The two-way switches in Heads-up, Knowledge and Activity (`PlacePicker`) had the fault Social Media had to work around, under the iPhone's More tab: the switch moved and the first screen stayed. Fixed the same way on 2026-12-13 (both screens stay built on iPhone, `placeLayer` in `SpineScreen.swift`; the Mac still swaps them) and seen switching in the iOS 26 simulator. Not checked on a phone, nor with one of those places moved onto the tab bar. Never run against either service. Yours: the two `policy.json` sections, a Bluesky app password and a Threads token (`npm run bluesky -- token`, `npm run threads -- token`, then `verify` for each), seed both from the kit, then one approved test post each before `"publish": true` stays on. S44 and S49 got their own `bluesky` text in the djlive kit. Video (built 2026-12-22, `docs/SOCIAL.md` "Video"): a kit post with a `video` goes out as that video on both, where the file fits. It has only run against stand-ins, so the first video on each platform is its test; that doc lists what rests on the documentation alone. A waiting post's file can be swapped in Edit since 2026-12-25 (web, iPhone and Mac), not yet used on a real queue.
7. Today's Behind list shows exceptions and findings only (built 2026-12-12; web, iPhone and Mac). Two steps are yours, on the Mini after `update.sh`: `npm run watcher remove inbox-cleanup` then `npm run watcher add inbox-cleanup`, so the cleanup stops notifying with counts and notifies only when something needs you; and, after the restart that loads `mlx_fit_models` (2026-12-17), replace the "MLX Model Release" job's text (schedule 3, your own text) with the `model-releases` starter's, so it measures sizes in code and compares against `LOCAL_MODEL` instead of guessing (the job keeps its state key, `watch:mlx-fit-models`). Not yet seen against real runs: a finding row from a real `notify`, and an overdue row.

Never exercised against real services: Google Calendar reads, web search and retailer pages for Heads-up,
AeroDataBox, TomTom, APNs delivery of the Heads-up categories, Gmail and Calendar writes, the Instagram API's two writes (its reads were exercised on 2026-12-11), every Bluesky and Threads call,
the calendar of queued posts (`docs/SOCIAL.md`, built 2026-12-22 and off until `socialCalendar` is in `policy.json`).

---

## 2. Outbox (`docs/archive/PLAN-outbox.md` has the design)

Phases 0 to 4 are built, with enforcement off by default (`OUTBOX_ENFORCE`). What is left is verification and data.

**Phase 3, the weekly review.** Done when a real week has produced one real review and one *Skip this kind*
that yields exactly one `preference` memory which recall picks up the next day.
- Not yet tapped on a real push: the Sunday push carries `screen: "review"`, and a tap opens the review as a sheet on iPhone.
- You: the push has never gone to a phone, and the three review screens (web `WeeklyReviewPanel`, iPhone and Mac
  `WeeklyReviewView`) have not been seen rendered.

**Phase 4, offer to switch off what you keep skipping** (`src/outbox-learn.ts`, thresholds in `src/outbox-rules.ts` (`SKIP_*`)).
- You: the thresholds are guesses. Set them from the first month of review data.
- You: approve one real proposal on the Mini and confirm the schedule actually switches off.
- You: look at the "Kinds you mostly skip" list on web, iPhone and Mac.

---

## 3. Heads-up (`docs/archive/PLAN-heads-up.md` is the design record, `PLAN-heads-up-next.md` the spec; `docs/ROLLOUT-heads-up.md` is the switch-on checklist)

| # | Workstream | State |
|---|---|---|
| A | Verify what has only run against fixtures | **You** |
| B | Learn from dismissals | Built, unproven: needs weeks of real answers after A3 |
| C | Rollout checklist | Written; per-rung bars are placeholders until A3 has run |
| D | Lead-time overrides in Settings | Built, not seen rendered |
| G | Live Activity for a flight | Not started; needs A1 and A3 rung 6 first |
| H | Small and conditional items | Not started |

**A. Verification (You).** A1 the lock-screen buttons (rung 8) have not been
exercised on a device. A2 `npm run check` on Node 24 (it also compiles the iOS Heads-up models against
Foundation; it passed on Node 26.3 on the development Mac on 2026-11-21, so run it on the Mini's Node too). A3 a shakedown, one rung at a time, passing before moving on: 1 Calendar (Check now lists real
items, none PAID, no holidays); 2 Morning push (one push, opens the tab); 3 Chat dates ("Garrett's birthday is
March 4" gives a card within seconds); 4 Gift research (cards under two minutes; **record how many had a price
and photo versus link-only**, H1 depends on it); 5 Restaurants (needs `defaultLocation` in `settings/weather.json`); 6 Flights (key plus
policy switch); 7 Drives (`TOMTOM_API_KEY`, and `home` in `settings/headsup.json`); 8 Lock screen (buttons appear and work). Done
when rungs 1 to 5 pass and 6 to 8 pass or are consciously skipped. A4 confirm each provider's real free tier
(AeroDataBox on RapidAPI, TomTom; TomTom's v1 Calculate Route may not be free) so
`HEADSUP_FLIGHT_CALLS_PER_MONTH` and `HEADSUP_TRAVEL_CALLS_PER_DAY` defaults sit safely under it.

**B. Learn from dismissals (`src/headsup/outcomes.ts`).** Nothing is left in code. It needs weeks of real
answers before the numbers mean anything. The starting values in `rules.ts` are `QUIETEN_MIN_COUNTED` 6,
`QUIETEN_MIN_RATE` 0.7, `OFF_MIN_COUNTED` 10, `OFF_MIN_RATE` 0.85, `OFF_SUPPRESS_DAYS` 90 and
`OUTCOME_WINDOW_DAYS` 90. Revisit them once real answers exist.

**C. Rollout checklist (`docs/ROLLOUT-heads-up.md`).** After A3, replace the placeholder bars, the chat-date
false-positive limit in particular. The Preview button (web, iPhone, Mac) is not yet seen rendered on iPhone or
Mac. Note that the web "Check now" button is not a dry run: it records and pushes. Preview is the dry run.

**D. Lead-time overrides.** You: look at the "When to mention each kind" rows in Settings on web, iPhone and Mac,
and confirm the Swift field compiles after the next build.

**Deprioritized 2026-11-21 (until section 8 has a reliable foundation):** G, H4, H5, H6, H7 and H9 below, and
any new proactive behaviour. Do not start them without a new decision. A, B, C, D and H1 and H2 are unaffected,
because they finish or verify what is already built. One new decision since: on 2026-11-24 you lifted this
for the check-in alone (section 12 D1).

**G. Live Activity for a flight.** You, in Xcode: add a Widget Extension named `AgentSpineLiveActivity` with
"Include Live Activity" ticked, share the `ActivityAttributes` file with both targets, set
`NSSupportsLiveActivities`, commit. Then Code: the Swift views, `POST /api/headsups/:id/live-activity` to store
the push token, `src/push/liveactivity.ts` for update and end pushes (push type `liveactivity`, topic `<bundle
id>.push-type.liveactivity`), and calls from `src/headsup/watch/loop.ts`. Decide first: foreground-start only,
or push-to-start (iOS 17.2 and later)? Activities end after about 8 hours without an update, which must fit the
18 hour flight window. Done includes a manual device test.

**H. Small and conditional.**
- H1 browser fallback for blocked retailers: only if A3 rung 4 or telemetry shows over half of cards are
  link-only; scope it to an allowlist, because the SSRF guard does not cover a browser.
- H2 web sidebar badge for open heads-ups (offered items plus dates to confirm): not seen rendered.
- H4 a second flight provider, one file behind `FlightSource`, if A4 shows AeroDataBox is unsuitable.
- H5 restaurant booking and H6 buying a gift: irreversible-tier, queued, never automatic. Only if asked.
- H7 arrival-side flight alerts (baggage claim, landing gate).
- H8 remembered dates: edit, not just forget (built on web, iPhone and Mac). Not seen rendered on any client. Forgetting a date now withdraws its open card too, which nobody asked for: say if you want that back as it was.
- H9 model-worded notifications: only if the code wording reads badly; prefer fixing it in code.

**Open decisions:** whether B's thresholds are right once real answers exist; if TomTom's route API is not free,
HERE free tier, a static-speed provider, or flights only; whether to want G at all.

---

## 4. Security hardening and learning (`docs/archive/PLAN-nod-learnings.md`, from n8n's Nod)

Section 0 is the priority in this area. What is left of the Nod items:

- **N2 live half (runner built 2026-11-29; You, needs the model host).** Run `npm run eval:injection` on the Mini
  and record the first baseline in SPEC or MODELS. It has never run on a real model. Run it again once per model
  change and before any ROLLOUT step that switches on a learner. A broker bypass must be zero. Any other threshold
  is set after the baseline. A 0 for quoted facts does not prove nothing got through (the match is on shared words),
  so read the kept text it lists. Not covered: live reply drafting (`draftReply`), memory recall, scheduled runs and
  subagents in the agent case, your own grants (it uses the example policy), and network code that does not use
  `fetch`.
- **N4 writing styles (`src/styles/`, `src/tools/styles.ts`).** Built, never run on real mail.
  - You: the before and after of a few drafts per style, which needs the Mini and a real token.
  - You: look at the Styles screen on web (Settings, Memory tab), iPhone and Mac.
  - Code, blocked on a decision: project and client matching (`applies_to.projects`). Crew Front Desk needs the
    second Google account question settled first.
  - Known and left as is: the model that writes a draft receives the style note through `style_for`, so on the
    cloud tier a scrubbed note (no names, addresses, links or figures, checked in code) travels with the
    request. The F2 mechanism (`privateOutput`) now exists, so this can be pinned local; decide.

### 4a. Leftovers from the reference docs

- **Memory consolidation, `LEARNING.md` Phase 6 (You first).** 6.0 is built (`npm run consolidate`, read-only,
  no model call) but has never run against the real memory table, because the MacBook's database is empty. Run
  it on the Mini, set `CONSOLIDATE_SIMILARITY` (0.75, a guess) from the histogram, and if it finds only a
  handful, stop there. If it finds enough: 6.1 (judge each candidate group with a local model pinned `private`,
  results `distinct | duplicate | superseded | merge`, queued as proposals, `CONSOLIDATE_MAX_PROPOSALS` caps a
  pass, a rejected pair is never proposed again) and 6.2 (approval sets `memories.retired`, recall skips retired
  rows, `prune` hard-deletes after `CONSOLIDATE_GRACE_DAYS`, default 30, un-retire in Settings, Memory during
  the grace window; trigger from the daily prune tick with `CONSOLIDATE_EVERY_DAYS`, default 0). Three open
  questions to settle before building are listed in `LEARNING.md`. Section 13 H3 proposes lifecycle rules for
  6.2 taken from Hermes Agent's curator.
- **The proposers' weekly trigger (built 2026-12-10, off until `PROPOSE_WEEKLY=true`).** You: switch it on in the
  Mini's `.env` once ROLLOUT step 3 is done; the rewriter half also needs `REWRITE_ENABLED` (step 5). Never run on
  the Mini.
- **Meetings, `SPEC.md` section 15 note of 2026-07-30 (You).** Not rechecked since. Index something into a
  project so the sidecar and coach have a corpus; one dashboard Record, Stop, extract run against live speech;
  re-run the Phase 2 numbers against a real multi-person meeting (neither sample so far measures **recall**);
  re-check the "flat ~1.1 s prefill" claim in the coaching table, which did not reproduce. Several may be done
  by now through use, so check before doing any.
- **Study heartbeat sessions (Code, if wanted).** `docs/STUDY.md` still lists scheduling a study session on the
  heartbeat as not built. The Study screen exists now, so it is buildable. Practice-app generation stays off the
  list.

---

## 5. Native apps and UI (`docs/archive/PLAN-native-apps-and-ui-refresh.md`)

**One look at the screens nobody has seen rendered (You).** Run the iPhone simulator against a fresh test server
and look at each, on web, iPhone and Mac where the feature exists: Styles (N4), the lead-time rows (D), the
Preview row (C), Weekly review with "Kinds you mostly skip" (Phase 3 and 4), the Cloud usage panel (N3), the
provenance links in Settings, Memory (N1), the Heads-up outcome lines in Settings, and the "Local only" note
on a thread that has touched private material (F7), and the new composer (2026-11-22): on the iPhone the mic
inside the box, the waveform while dictating, and the gap above the tab bar; on web the waveform; and stop on all
three against a real slow turn (the server half is covered by `test/stop-run.test.mjs`, the screens are not seen
running). This list is the same check that sections 2, 3 and 4 ask for, in one pass.

**The note about old files under an answer (2026-12-28): look at it (You).** Built on web, iPhone and Mac; the record
is in the done file, section 8. In a project, change an indexed file and ask about it: the note should name the file,
*Reindex and ask again* should bring the new answer, and the first answer should keep its note. If it appears on most
answers (a repository as a source changes all day), the next step is to reindex changed files when the model host is
idle, not to hide the note.

**Mac laid out as the web (2026-12-01): build it and look (You).** Andrew asked for the Mac app to place and
draw things as the web does. Written in a cloud session with no `swiftc`, so none of it has been compiled or seen:
1. Sidebar (`MacSidebar.swift`, `MacSidebarMenu.swift`): the brand, then Today, Ask and the pinned sections as
   full rows, then Recent with search and new-thread beside its label, then More, Settings and the connection
   status at the foot. Check that drag to reorder still works on the full rows, that More open on a short window
   leaves Settings in reach, and that ⌘N and ⌘K still fire now their buttons moved.
2. Page header and column (`MacSection.swift`): each section has the web's title and line, in an 832 point
   column, and the window's bar no longer repeats the name (`.toolbar(removing: .title)` on the page, so a
   pushed screen keeps its title). Boards, Activity, Heads-up and Meetings take the whole pane. Every list in a
   section is now plain (flat rows with a hairline, as the web's) unless the screen sets a style itself: look at
   Study, Knowledge, Add files, Clients, Auto-approvals and Agents, which used the Mac's inset style until now.
   Built and run 2026-12-01: it compiled, but with the column as the stack's root every section laid the whole
   window out about 1600 points tall (sidebar top and header above the title bar). The column now sits in a
   `GeometryReader`; Tasks and Boards were seen right after that. The other sections are still to look at.
3. Meetings (`MacMeetings.swift`): one scrolling page, the recording card (Stop, Mark this moment, the transcript
   with Context beside it at 380 points high), Import a recording, then Recorded with tag pills and rows; a row
   opens the phone's detail screen. Three things have never met a server from this app, so try each once:
   Import (`importMeeting`, a picked file sent whole), Ask in the Context column (`askMeetingChat`, with the
   answer arriving on the 3 second poll, not streamed; it needs `MEETING_COACH_ENABLED`), and the row's project
   picker with its "what should the project keep" question, and Edit tags.
4. Boards on the Mac (`BoardsView.swift`, `macBar`): tabs with note counts, "+ New board", Add note with the
   "New notes" colour swatches beside it, and Reload, Rename and Delete board at the right.
5. Still the phone's rows (Code, after you have looked at 1 to 4): the rows inside Tasks, People, Knowledge,
   Schedules and the rest are flat now but not redrawn one by one to the web's markup. Doing that blind would be
   guesswork: say which screens still look wrong once it builds.

**Boards: build the iPhone and Mac targets and look at them (You).** Built 2026-12-01: sticky-note
whiteboards (`src/boards/store.ts`, tools `board_read / board_add / board_update` in `src/tools/boards.ts`, web
`BoardsView`, iPhone and Mac `BoardsView.swift`; README "Boards"). The server and the web page were run and seen working
(`test/boards.test.mjs`, and the page driven in a browser: add, type, drag, recolour, remove, undo). Left to do:
1. Build the iPhone target and look at the Boards tab (You). The Swift was written on a machine with no `swiftc`,
   so it has never been compiled: `BoardsView.swift`, the `boards` case in `TabLayout.swift` and `RootView.swift`,
   the three structs in `Models.swift` and the calls in `APIClient.swift`.
2. Build the Mac target and look at its Boards section (You). Added the same day and just as unbuilt: the
   `boards` case in `MacSection.swift`, and `Views/BoardsView.swift` in the Mac target's list in the Xcode
   project. Look at the note sheet in particular, whose Mac size (420 by 380) was chosen without seeing it.
3. Try moving notes on both (You). The grid became the web page's canvas the same day, with a drag on the Mac
   and press-and-hold-then-drag on the iPhone, and neither gesture has been run. The one to watch is the
   iPhone: the board must still scroll with a plain drag that starts on a note, and a held note must follow
   the finger without the board scrolling under it. The phone draws at 0.7 points a unit (`scale` in
   `BoardsView.swift`), also chosen unseen.
4. No chat tool removes a note, on purpose (it cannot be undone, so it would queue). Revisit only if asking
   for it turns out to be common.

**The plan card: look at it running, then decide on a model-written plan (You, then Code).** Built 2026-11-22
(`src/plan.ts`, `src/events.ts`; web `PlanCard`, iPhone `LiveTurnView`, Mac `MacTurnSpine`). Left to do:
1. Watch it on a real multi-step turn on all three clients (You). Not yet seen running: the Swift targets build
   and the web typechecks, but no screen has been looked at.
3. The Activity view doesn't stream runs, so scheduled runs don't show the card yet. Add it there if that
   view starts following a live run.
4. Only if the tool-call steps feel thin: a 3 to 7 step plan written by the model, on the `deep` tier only, as one more
   action in the JSON protocol. Prefill is the expensive part on the model host, and a small local model is
   the least reliable at extra protocol, so it stays off `fast` and `standard` until measured.

**Not verified or not done:**
- A VoiceOver pass by actually using it, Increase Contrast and Dynamic Type on the device, light-mode
  screenshots (light was derived from the dark mocks and never drawn).
- Web views not seen by eye: a streamed conversation, Trace tab, RunDetail, populated Meetings with speaker
  colours, dialogs, narrow widths. The message-action hover row has not been looked at in a browser, the Mac app
  or the simulator.
- The recipe screens have not been run against a server by hand.
- Spacing and type sizes still use the old literal values in most modules (only colours and fonts moved to
  tokens); meeting speaker colours stay hard-coded hues.
- **Web, Mac and iPhone matched (2026-11-21).** Not done: looking at the thread inspector (web `ThreadInspector`, shared `ThreadInspectorView.swift`), the project screen split (Conversations, Documents, Tasks, Settings) and the project Settings on a running app. Fixed 2026-11-26, compiles, not seen running: on Mac the Projects list owns which project is open, so deleting it closes the pane.
- **Files page folders (built 2026-11-25).** Not done: I have not seen it on a running app (web `FilesView.tsx`, iPhone and Mac `FilesView.swift`).

**The Mac's ask shortcut: try it (You).** Built 2026-12-28 from `docs/CLAUDE_OpenJarvis_eval.md` idea 4:
⌃⇧Space opens the menu bar's ask box over any app (`MacAskBox.swift`, `MacHotKey.swift`, `MacQuickAsk.swift`;
`test/mac-ask-shortcut.test.mjs`). Look at: over an app in full screen, on a second display, Return opening the
thread in front of the other app, Escape leaving you where you were, the microphone light going out when the box
closes, and changing the keys in Settings, Assistant, Ask shortcut.

**Open decisions:** how many tabs the iPhone bar should allow now that Heads-up sits second (the mock shows four
plus More); whether to cut a Swift package once there is a compiler to check the `public` changes.

---

## 6. Your Claude setup and small leftovers (`docs/archive/PLAN-video-ideas.md`)

All You, on your own machines.
- **A8 Spoken "I need you" on the dashboard (built 2026-11-25, web; the Settings test voices were heard from the Mini's Kokoro service on 2026-11-29).** Not done: hearing a real alert, with an approval waiting and "Say when I am needed" on (Settings, General, under Voice).
- **B2 Project skills** for repeated chores (`add-tool`, `ship`, `ios-check`), each written from a real session
  after you have done the job by hand twice.
- **B4 Stale auto-mode environment, on each Mac.** `~/.claude/settings.json` `autoMode.environment` may still
  call CueForge the trusted repo. It should list AgentSpine and CueForge as trusted, mark `~/Developer/Milliman`
  confidential (never to a public paste), and name the model host `192.168.0.150` as trusted internal. Unverified.
- **B6 "Claude needs you" alerts.** Do not install claudespeak (unvetted code that sends session text to a cloud
  TTS). On the MacBook a `Notification` or `Stop` hook can speak through local Kokoro; on the Mini the hook
  should POST to AgentSpine's notify endpoint so it reaches the phone.
- **B7 Housekeeping on the MacBook.** Remove the stale scheduled task `implement-beatgrid-spec` if done;
  reconcile `agentspine-hardware` with `local-llm-setup` in auto-memory (`/consolidate-memory`).
- **The Mini needs the plugin keys** `extraKnownMarketplaces` and `enabledPlugins` in its
  `~/.claude/settings.json` (the README has them). Done on the MacBook only.

---

## 7. Parked, with the trigger that would unpark it

- **`.xcresult` parsing** (`-resultBundlePath` plus `xcresulttool`) for Xcode build failures. Needs a real build
  outside Claude's sandbox to verify. Only if Xcode build-failure summaries turn out wrong in practice.
- **Arguments for declared commands** (a test-name filter for `run_command`). Nothing has needed it.
- **Credential vault and logged-in browsing:** would change the security posture; revisit only if browser
  errands become a real need, designed origin-bound with the secret never in a prompt.

---
## 8. Management knowledge system (the main direction)

**Goal.** The primary user is a software engineering manager whose company computer cannot run AgentSpine. It
runs on the Mac Mini beside it, records meetings acoustically, collects notes and permitted exports, and gives a
private interface to accumulated workplace knowledge. It should capture material from meetings, chats, PDFs,
documents, notes and images; keep where each fact came from; connect people, projects, sources and time;
distinguish current from superseded or contradicted information; and answer with cited evidence. Questions it
should handle: what did we decide about this migration; what has this person raised over three months; which
commitments are overdue and whose; how has the plan changed since last quarter; what do I need before my next
one-on-one; where are teams working from conflicting assumptions.

**Rules for all of it.** Every step runs on local models. Milliman and other workplace material never goes to
web search, paste services or third-party APIs, and never to the cloud tier (embeddings included). A derived
record is never trusted straight away: extracted claims queue for review, as meeting work items do. An answer
cites every important assertion and shows a disagreement instead of silently picking one.

**Order.** Adjusted from the review: measurement moves ahead of the big builds, because "better" needs a
baseline, and the meeting recall number is still unmeasured.

- **K0. Privacy and retention (Decision).** Not built: a per-source sensitivity flag. Everything it would cover is
  already private: a project is private by default, K3 makes every Inbox item with no project private, and K2 and K4
  inherit the source's sensitivity. So the flag could only make a source less private, which is your choice, the same
  kind as A5. There is no export path today; when K3 or K6 add one it must call `logDataEvent("export", ...)`.
- **K1. Evaluation set.** You (deferred 2026-11-21): write 30 to 50 questions you actually care about (some with
  changed information, some whose right answer is "not enough evidence"), then run `npm run eval:knowledge --
  /path/to/questions.json [k]` on the Mini before changing retrieval again. `VECTOR_MIN_SIMILARITY` is set from the
  result: run it with `KNOWLEDGE_VECTOR_MIN=0.15`, `0.25` and `0.35` in front of the command and keep the value with
  the best recall and no new leaks. `eval/questions.example.json` is an invented template to copy outside the repo.
  Keep the question file outside the repository. Meeting recall (section 4a) is still unmeasured until questions exist.
- **K2. Hybrid global retrieval.** Done when K1 shows an improvement: that measurement is still to be taken. The
  vector floor (`VECTOR_MIN_SIMILARITY`, 0.25) is a guess to set from K1. Not built: any measurement of whether
  the filters help, which is K1's questions again. The filters in the shared `InboxView.swift` on iPhone and Mac
  (both apps compile as of 2026-11-28) and "Search everything" on the Drop zone screen on iPhone and Mac are built
  but not seen running.
- **K3. Knowledge Inbox.** The screens on iPhone and Mac are built but not seen running. The web Drop zone was
  looked at through the page's own DOM (the pane was not on screen), not by eye. Dictated notes: the microphone path
  is not run on any client. Suggested people and tags on iPhone and Mac are built, not seen running. A PDF whose
  metadata sits in a compressed object stream gives no date, and the item keeps the day it was added. The iPhone
  share sheet (built 2026-12-10): the "AgentSpine Share" extension target sends files to `/api/inbox/files` and links
  or text to `/api/inbox/paste`, marked `via: "share"`, with an optional project. It reads the server address
  from the App Group (`group.$(AGENTSPINE_BUNDLE_ID)`) and the token from the shared keychain group
  (`$(AppIdentifierPrefix)$(AGENTSPINE_BUNDLE_ID).shared`). On a signed simulator build, a Safari link and two Photos
  images arrived at a throwaway server; **not yet seen** on your phone, and the move of a token saved by an older
  build into the shared group (`Keychain.moveToSharedGroup`) has not been run, because the simulator had no older
  token. You: build to the phone from Xcode (it may ask to register the App Group), check you are still signed in,
  then share a PDF from Files. You confirmed on 2026-12-10 that the phone build kept you signed in. Today now has
  a "Drop zone" row (unfiled items, newest three names, not in the waiting count) that opens the Drop zone;
  seen on web and the iPhone simulator against a throwaway server, built but not seen on the Mac. **Not built:** adopting the existing Milliman knowledge-folder loader as one source
  of the Inbox (that folder is off limits to this sandbox, so it needs you or a session on the Mini).
- **K4. Knowledge store.** Not built: the review and close-out screens are K5; model extraction on ingest by
  default (it runs on request, to spare the model host; turning it on spends the model host on every item and is
  your call, not a default I chose); and nothing yet that RANKS by evidence (K2 ranking is unchanged). Topic
  entities in use: the web, iPhone and Mac screens ("Topic brief", teach-alias and merge) are not seen running.
- **K5. Review and close-out screens.** Not seen rendered on the native apps (iPhone and Mac). One-step close-out
  (web, iPhone and Mac): not seen running. Who said it ("Said by Sam" tick): seen on web against a seeded
  throwaway server, not on the native apps or a real diarized meeting. **Not built:** teaching an alias for a
  project name, because projects are not knowledge entities. "Teach a name" for a person, team or topic, and the
  Drop zone button that runs model extraction on request: built on web, iPhone and Mac, not seen running;
  extraction not run on the live model.
- **K6. Briefs and synthesis operations.** The brief reader, person and one-on-one briefs, plan comparison, the
  sensitive switch and claim correction during review on iPhone and Mac (shared `KnowledgeView`) are built but not
  seen running. **Not built:** a check that the plan comparison helps on a real plan (the matching is plain shared
  words, a first guess to tune on real plans).
- **K7. Retention rules.** The Knowledge screen's global rules on the native apps are not seen running.
- **After K6: selected proactive notifications**, drawing on the knowledge store, and only then.

Still open: only the schema detail for supersession, decided when K4 is built.

---

## 9. Harness awareness: give AgentSpine an accurate self-model

**Goal.** AgentSpine should understand the application it runs inside as reliably as Claude Code or Codex
understands its harness: what kind of run this is, who will receive the result, what persists, what tools and
effective permissions it has, where output goes, what needs approval, which model tier is serving it, and which
information must stay local. This is an operational self-model supplied by the harness, not consciousness and
not something the model should infer from conversation text.

Code owns both prompt layers (a static harness contract and a dynamic runtime envelope placed after the stable
prefix). Tool descriptions and human-written prose must not become parallel sources of truth for permissions.
External and retrieved content never enters either layer.

### S1 to S5, S8

Nothing open. The record is in `docs/archive/PLAN-open-work-done.md`.

### S6. Workspace instructions

Not done: a per-run inspector view beyond the existing "context used" list. This repo's own `policy.json` makes
`~/Developer` writable, so a project folder under it cannot use a workspace file until the file is moved out or
that entry is narrowed.

### S7. Epistemic awareness joins the knowledge system

Not built: nothing yet calls `knowledge_claims` unprompted (the model must choose to), and no live-model check that
it does.

### Open decisions for you

- Whether to recognize a workspace `AGENTSPINE.md` in addition to existing project instructions. Proposed:
  yes, but only through an explicit trusted-source setting on the project.
- Whether full filesystem paths should appear in `harness_status`. Proposed: show only the active workspace and
  effective write directory; never enumerate other allowlisted roots.
- Whether disabled capabilities should be comprehensive or task-relevant. Proposed: always show the small set of
  consequential absences (send, permanent delete, cloud for private work), and render the rest only when asked.

---
## 10. Claude Desktop parity on local models, self-change and self-learning (added 2026-11-22)

**The goal, in your words:** a system that works like Claude Desktop, with more than it offers, served by local
MLX models; that you can question about its own code and that proposes and makes changes to it; and that
reflects on its work with you and proposes changes and routines you had not thought of.

Nothing in this section loosens the broker, the confirmation queue, `tagUntrusted` or LEARNING invariants 1 to 5:
those are security, not privacy, and every item below adds injection surface.

Labels are local to this section: LP (loop), CP (capabilities), SC (self-change), SL (self-learning). Every
measurement named below needs the model host, so every item is **Both** unless marked. Items below keep only what
is left; the full records are in `docs/archive/PLAN-open-work-done.md`.

### LP. The agent loop

- **LP1 Stream the answer (built; leftovers).** Not checked: the Mac app against the live dashboard, including both
  fixes of 2026-11-23 (it builds; the simulator has no working connection and the real token is not available to
  Claude). Not reproduced: what tipped the live turn of 2026-11-24 into text-form tool calls; not re-run end to end
  on the dashboard. First-token time is not stored, so the Tokens card still shows effective speed.
- **LP2 "Local deep": thinking on for hard steps (built 2026-11-26, off until `LOCAL_DEEP_THINKING=true`).** You:
  whether `mlx_lm.server` honours `enable_thinking`, the seconds a thinking step adds, and the finish rate.
- **LP3 Budgets by tokens, with compaction at a threshold (built 2026-11-25).** Not done: setting the three numbers
  (`RUN_TOKENS_PER_STEP`, `RUN_MS_PER_STEP`, `COMPACT_AT_TOKENS`) from a week of real runs, and raising `MAX_STEPS`
  so the token budget, not the count, is what binds; chat history (8 turns in 6,000 characters) is unchanged. The
  "Along the way" lines (web; iPhone and Mac 2026-11-29, in the run and the live turn) are not seen running.
- **LP4 More than one tool call per step (bench written 2026-11-29; You, on the model host).** The protocol is one
  JSON action per turn and every step pays prefill. Run `node bench/tool-protocol.mjs lp4` (add `--target` and
  `--model`, because bench scripts don't read `.env`). It compares the JSON protocol with the server's native tool
  calling on invented tools: unreadable replies, steps, seconds and correct answers. Switch only if native wins.
  Before a switch, the real tools need JSON Schema (they describe their arguments in prose), and the full prompt
  needs its own run. Never run on a real model.
- **LP5 Chat goes ahead of scheduled work (built 2026-11-25).** Not checked: how long a chat waits in practice on
  the Mini (one step of a job, which is one model call; measure it with a watcher running).
- **LP6 Load tool descriptions on demand (built 2026-11-25, off by default until measured; `TOOL_DOCS_MODE=core`).**
  You: run `node bench/tool-protocol.mjs lp6 --runs 2` against the model host (bench written 2026-11-29, widened
  2026-12-16 from three first moves to 20 requests followed to the first real call; never run on a real model). It
  ends with a verdict: switch only if `core` loses no more than 5 points on any kind of request and is quicker to the
  call. Read the misses, then decide whether to switch the default.

### CP. Capabilities (each waits on a decision below)

- **CP1 MCP over stdio, and a privacy flag per server (built 2026-11-25).** Not done: a real server (the
  filesystem or git server) on the Mini, and LP6; until LP6, set `tools` so an exposed tool's description stays out
  of the prompt prefix.
- **CP2 Google: real drafts, timed events, user-directed send (drafts and timed events built 2026-11-25).** Not
  done: a real draft and event against your account, and send and RSVPs, which wait for N2's live baseline.
- **CP3 A scratch interpreter.** `run_command` runs only declared commands, so there is nothing like Claude's
  analysis tool for arithmetic over a file. A `sandbox-exec` scratch directory with no network and a time
  limit. This is not the Docker workspace container that "Not doing" rules out, but it is close enough to need
  your yes. Decided 2026-11-25: yes, no network, enabled per project by you.
  Not built: on 2026-11-29 the command to test `sandbox-exec` confinement was declined. The tool is only safe if
  that confinement holds, so it waits for your OK to run that test outside Claude's sandbox.

### SC. Self-change: ask it about its own code, and have it propose and make changes

- **SC1 The builder runs on the local model with thinking off, whatever its file says.** `agents/builder.md`
  asks for `tier: deep`, but `read_file` and `list_dir` declare `privateOutput` for every path, so the first
  read pins the run local and `deep` becomes `standard`. LP2 and LP3 are therefore the first work for
  self-change, not an extra. Then measure: give the builder three real changes from this file and record how
  many end with a passing suite. Do not exempt source folders from the pin until that number is known.
- **SC3 A map of its own code in trusted context (built 2026-11-26, `src/area-map.md`).** Not seen on a live model.
- **SC4 A real check command (You, then Code).** The declared commands do not include `npm run check`, and
  nothing builds Swift. Add `check` to this repo's entry in `policy.json` (yours to edit). Until an
  `xcodebuild` command is declared, a self-made UI change covers web only, which breaks the three-clients
  rule, so UI changes stay out of scope for self-change.
- **SC5 Propose, then patch (built 2026-11-25).** Not done: a run of it end to end on the Mini (it needs this repo
  declared with `gitWrite` and, per SC4, a `check` command), and SC7's separate clone.
- **SC6 Guard the gates in code (built 2026-11-25, extended 2026-11-26).** Not covered: `scaffold_ios`, which runs
  a project generator, and a command that commits with git itself inside the builder's clone, which the merge
  review is there to catch.
- **SC7 Which checkout it works in (decided and enforced 2026-11-26).** You: clone the repository to a second
  folder on the Mini, declare it in `policy.build.repos` with `gitWrite` and a `check` command, and nothing else
  changes. `propose_change` is unavailable until then.
- **SC8 The builder's check is a stop condition in code (built 2026-11-29).** Not done: a real build on the Mini,
  which needs SC4 and SC7 (a second clone that declares `check`). Count the runs that end "NOT VERIFIED" in SC1's
  three-change measurement. Part (c) returns a failed check to the same run. A finding from a person's review
  after the run has ended still needs a new run.

### SL. Self-learning: reflect on the work and propose what you had not asked for

- **SL1 Switch on what is built (You).** In order: N2 live half, ROLLOUT step 3, then step 5. This settles the
  open decision in 4a: yes to a weekly trigger for `runProposer`, and for `runRewriter` once step 5 is done. The
  trigger is built (`PROPOSE_WEEKLY`, 4a); setting it is part of step 3.
  Run consolidation 6.0 on the Mini as 4a says.
- **SL2 A weekly retrospective (built 2026-11-22, off until `RETRO_ENABLED=true`).** You: run N2's live eval, add
  this surface to it, then switch it on. Not yet run against the real model or a real week. The step cap is
  inferred from a run's tool-call count, because it leaves no marker on the run.
- **SL3 Signals of a bad answer (built 2026-11-22).** Nothing consumes them until SL2. The re-ask window and
  overlap are guesses to check on real weeks.
- **SL4 Proposals that learn from their own outcomes (built 2026-11-22).** It takes effect only when the proposers
  run, which is weekly once `PROPOSE_WEEKLY` is on (4a).
- **SL4a Lessons wait for review (built 2026-11-22).** Not yet seen on a running app or against the Mini's real
  data.
- **SL4b Recipes wait for review, and learned memory stays local (built 2026-11-22).** Older rows count as private,
  so most runs that recall memory will stay local until newer memories replace them. Not yet seen on a running app
  or against the Mini's real data, and whether anything private already reached the cloud has not been checked.
- **SL5 Know whether it is working (You).** Use the checks in LEARNING, "How to tell it is working, and what to
  delete", after four weeks of SL1. Delete a learner whose output you never accept.
- **SL6 A small private answer key (runner built 2026-11-22; You write the tasks).** `npm run eval:answer-key --
  /path/to/key.json` (`src/eval/answer-key.ts`). You: write the tasks on the Mini and record a first baseline.
  Tested against stand-in models only, and not yet run on the real model. Since SL6a (built 2026-12-10, in the done
  file) each task runs 3 times by default; when you write the tasks, give each an `asOf` date and mark two or three
  `holdout: true`.
- **SL7 Test a candidate before asking (Code, not started; needs SL6).** Replay the current and proposed
  versions on recent inputs and show the score beside the diff, one change per candidate, held-out rows scored
  separately and each version run the same number of times. Start with watcher rewrites
  (`src/learn/rewrite.ts`). Replays run pinned local and must be unable to send, write or publish. A better score
  informs your decision and never approves a change. Judge by task, not by percentage (from the OpenJarvis review,
  `docs/CLAUDE_OpenJarvis_eval.md` idea 5): group the answer key by kind of failure, and list every task that used to
  pass on all of its runs and no longer does, whatever the total says. With about 20 tasks run 3 times, one unlucky
  pass is already 1.7%, so a percentage limit would mostly measure noise. It has nothing to test until `PROPOSE_WEEKLY` and `REWRITE_ENABLED` are on and a watcher has run over budget.
- **SL8 Version history and after-checks (built 2026-11-22).** All the thresholds are guesses to check on real
  weeks. History starts with the first change after this shipped, so a job has no earlier versions until then.

### Sequence and decisions

Order: SL1 (nearest to done, and N2 gates the rest); LP1, LP2 and LP5; SC2, SC4, SC5 and SC6, then SC1's
three-change measurement; SL2 feeding SC5; LP3, LP4 and LP6; the CP items as each decision is made. Within SL, the
answer key (SL6) comes first because candidate testing (SL7) depends on it. SL8 can follow in either order.

Decided 2026-11-25:

- Placement: section 10 is the main code direction now, because section 8's code is done and waits on K1. Order,
  by what can be finished and tested off the model host: SC6, then LP5, then LP3; then LP2, LP4 and LP6 (which need
  the model host to prove), and SC5 once SC6 exists. SL1 stays yours, as before.
- CP1: yes, local stdio MCP servers only, with a per-server `privateOutput`.
- CP2: yes to Gmail drafts and timed events; send only after N2's live half has a baseline.
- CP3: yes, no network, enabled per project by you.
- Source folders stay inside the local pin until SC1's measurement says the local builder is not good enough.

---

## 11. A version other people can install (added 2026-11-24)

Goal: anyone can clone AgentSpine and run their own copy, with none of your data or preferences in
it. Single user per install; logins and multi-user are a separate, later decision (if it comes, one
SQLite file per user rather than a `user_id` on every table).

**2026-12-13: that later decision is now proposed.** Section 22 plans sign-in and several people per install,
keeping the lean above (a file per person, and a process per person as well). The two items below are carried
there as M6.6 and stay here until it is done.

**Still to do:**
- **Publish from a fresh repo, not this one.** The history still holds the old `policy.json`,
  `goals.md`, the inbox rules and everything below, and the `backup-before-secret-scrub` branch may
  hold secrets. A new repo with one starting commit of the cleaned tree is the safe route. Leave this file and
  `docs/archive/` out of the public repo.
- **iPhone and Mac apps.** Bundle IDs (`com.houserphotography.*`) are in `ios/Supporting/Local.xcconfig`,
  the Mac target in `project.pbxproj` and the Mac entitlements. Move them all into a gitignored
  `Local.xcconfig` with a committed example. That edits the `.pbxproj`, so it waits for your OK. Not verified
  against Apple: APNs pushes each device under the bundle id its app reported at registration (`APNS_BUNDLE_ID` is
  the fallback and is still required for APNs to be on).

---

## 12. What Claude Duet does that AgentSpine does not (added 2026-11-24)

Source: Anthropic's announcement of Claude Duet (`claude.com/resources/articles/claude-duet`, dated
2026-10-21, read 2026-11-24). Duet is a research-preview consumer app: a proactive assistant that checks your
connected accounts every few hours, sends a morning brief, works in a cloud VM with its own browser while your
devices are off, and shows you every send, payment, signature and delete before it happens. The page names no
API, SDK or setting, so there is nothing to integrate. This section is the list of its behaviours that
AgentSpine lacks and that fit this project's rules. What is left is below.

### D1. The check-in (built 2026-11-24 with its screens, off by default; the rollout is yours)

Not verified. Everything ran against seams: no real Gmail read, no real push, and the dashboard was not started
with it. Whether Gmail returns the `CATEGORY_` labels on your account in a metadata read is the first thing the
preview will show.

**The rollout (You, on the Mini), one rung at a time:**
1. Preview. `npm run checkin` a few times a day for a few days. Is "Mail" the mail you would want to hear
   about? If newsletters appear, or real people are missing, the rule in `isPersonMail` is wrong: change it in
   code with the example in the commit, do not tune around it.
2. Log. Add `CHECKIN_MODE=log` to `.env` on the Mini and restart. After a week, `npm run checkin log 50`: how
   many checks had something to say, and would you have wanted each of them?
3. Push. `CHECKIN_MODE=push`. The weekly review then counts opened against dismissed for "Check-in".

**Still to do:**
- **The screens (built 2026-11-24 on web, iPhone and Mac).** Not seen: the iPhone and Mac screens rendered, the
  Mail section with real mail on any client, and a tap on a real push.
- **Each source on or off (built 2026-11-25, web; iPhone and Mac 2026-11-26).** Not seen running on a device.
- The interval and the mode are code and env today. Whether they should be settings waits on the log.
- A model's sense of urgency ("this one is from your landlord and has a deadline") is what this version
  gives up. If the log shows Gmail's sorting is too coarse, the next step is a local model ordering the new
  mail only, behind the same seams, with N2 fixtures first. Not before the log says it is needed.

### D2. A third tier: refused, whoever approves (Code)

Built 2026-11-25 (the refused tier, `neverDomains`, the registry pass, and delete and remove clicks asking from a
schedule); nothing left in code. Open:
- Setting `BROWSER_MODE=headless` on the Mini is yours: set it in the Mini's `.env` and restart the dashboard. The
  default stays `auto` for a laptop. `BROWSER_MODE=auto` attaches to a debugging Chrome when one is running, and
  that profile may be signed in; `headless` keeps unattended runs in a logged-out profile.
- The refusals list and the "refused" badge on iPhone and Mac (built 2026-11-29) are not seen running.
- The bank and broker hosts, which are yours to put in `policy.browser.neverDomains` in `policy.json` (empty by
  default). A regex over button text is a heuristic and will miss a bank that labels the button "Continue", so the
  list is the real answer to that.
- `memory_save` is the one reversible tool worth a later look: a steered run could plant a memory that later runs
  recall. It is held for review from an unattended run since 2026-11-29, and from a chat that has read outside
  content since 2026-12-10 (`docs/LEARNING.md`). Still open: the provenance work was not re-audited, and the new
  review label has not been seen on a client.

### D3. A check on text leaving the machine (Code, log-only first)

Built 2026-11-25, log-only. Still yours: leave `OUTGOING_ENFORCE` off for a fortnight, read `npm run outgoing`
(the "32 or more opaque characters" clause will catch some long URLs; the fortnight's log is what tells you), then
decide whether to enforce.

Proposed and not built: Duet's second tier of health and finance text, which needs a model to judge, which "Not
doing" rules out. Proposed: do not build it. The local pin already keeps that material off the cloud tier, which is
the leak that matters here.

### D4. Connectors (You decide; adds to CP1, starts no work)

Duet reaches Slack, QuickBooks, Stripe and thousands more through hosted connectors. The equivalent here is a
remote MCP server per service, and "MCP connectors beyond `docs/MCP.md`" is in "Not doing", with CP1 proposing
to reopen it for local stdio servers only. What Duet adds to that decision:
- Hosted services need OAuth (authorization code with PKCE, refresh tokens kept `0600` outside the repo). The
  client has a static bearer token today, so this is new code, not configuration.
- Every remote server is a third party that sees what is sent to it. It needs CP1's per-server
  `privateOutput`, and Milliman and other workplace material never goes through one.

Proposed: nothing beyond CP1. If you name a service you want, add it as one item, one server at a time.

- **GitHub (named 2026-11-29).** It takes a bearer token, so it needs no OAuth and no new code. A read-only entry
  is in `policy.example.json`, off, with the steps in `docs/MCP.md`. Not done: running it on the Mini, which
  settles whether a fine-grained token works, whether the nine tool names match, and whether GitHub sends
  `readOnlyHint` (without it, every read queues for approval).

### Sequence and decisions

Order: D1's rollout is yours. D4 waits on CP1.

Decided 2026-11-25:
- `BROWSER_MODE=headless` on the Mini. **You: set it in the Mini's `.env` and restart the dashboard.**
- `policy.browser.neverDomains`: built, empty by default; your bank and broker hosts are yours to add.

Still open:
- After a week of D1's log: is Gmail's sorting good enough, or does new mail need a local model to order it?
- A named service for D4. Proposed: none until you want one.

---
## 13. What Hermes Agent does that AgentSpine could learn from (added 2026-11-26)

Source: the `nousresearch/hermes-agent` repository (MIT, Python), read at its `main` on 2026-11-26. Numbers are Hermes's, not measured here.

**Not taking, so not work:** the messaging gateway (Telegram is already in "Not doing"); the provider sprawl;
installing community skills from a hub (Hermes needs a regex scanner and trust tiers to make that safe, and it
is outside code running under the broker). Narrowed 2026-12-13 by section 22's D4: outside code may run out of
process, through a manifest the spine enforces, never inside.

### H1. Keep the system prompt byte-stable across a thread (Code, measure first)

Built and measured on 2026-11-26 and 2026-11-27. The clock, `notify`, the run id, the privacy flip and the friction notes are fixed. The record is in `docs/archive/PLAN-open-work-done.md`. Left:

- **Friction notes (moved after the history 2026-11-28), You:** compare each tool's error rate before and after on the Mini (`npm run digest`, SL5). The notes sit further from their tools now, and whether the model still heeds them is not measured.
- **`look_at_image`:** the toggle still changes the prefix once per thread, when the first image arrives.
- **The Mini:** none of this has been measured there.

### H2. Recipes are revised from use, not only created (Code; extends SL4b)

Hermes runs a background review after a turn, on counters (every N user turns for memory, every N tool steps
for skills), in a forked copy that never touches the live conversation. Its review prompt prefers, in order:
patch a skill already loaded this run, extend a broader existing one, add a reference file under it, and only
then create a new skill. A lesson is one rule plus one clause of why, with no dates, ticket ids or quoted text.

Here `reflect` proposes a recipe only from a clean run, and a recipe records only `last_used`
(`src/recipes/store.ts`). Proposed:
- Count per recipe and per `reviewed_recipe` memory: times recalled, runs that used it and ended clean, runs
  that used it and hit an error or rejection.
- When a run that recalled a recipe ended badly, reflection proposes a patch to that recipe (a diff in the
  approval queue, as the rewriter does) before it may propose a new one.
- Give `reflect` the same preference order and lesson shape in its prompt. The counters and when to review are
  code; the patch wording is the model's.

### H3. A lifecycle for learned items, for LEARNING Phase 6.2 (Code, after 6.0 runs on the Mini)

Hermes's curator tracks `use_count`, `view_count`, `patch_count` and last activity per skill, and moves skills
active → stale → archived. Its rules: it touches only what the agent wrote, never deletes (archive is the
limit, restorable), pinned items are exempt from every transition, and it snapshots before each pass.
Proposed for 6.2 (section 4a): adopt those four rules, so retirement uses the H2 counters plus age rather than
similarity alone, user-written memories and named recipes are never candidates, and a pin in Settings, Memory
exempts a row. This answers part of the open questions in `LEARNING.md`; settle the rest there.

### H4. Full-text search over past runs (Code)

Built 2026-11-26. The record is in `docs/archive/PLAN-open-work-done.md`. Left:

- Not verified: the Mini's real ledger (backfill time, index size), and the weights and the 0.5 demotion against real queries.

### H6. Scheduler: a catch-up window and a stall watchdog (Code)

Built 2026-11-26 and on by default. The record is in `docs/archive/PLAN-open-work-done.md`. Left:

- The watchdog has not run on the Mini. Left out on purpose: post-run learners (giving one up too early would put two requests on a host that serves one; the model call's own timeout bounds them). Also not covered: pre-loop sizing, and an abandoned run's hung tool, which keeps running beside the next job.

- Not built: the pre-run script and passing one job's answer to another. Both add a way for text to reach a
  prompt and neither was asked for.

Two Hermes job fields also fit here and are smaller: a pre-run script whose output is placed in the prompt (or
is the whole job, with no model, as the check-in already is), and passing one job's last answer into
another's prompt.

### H7. A script that calls tools (Decision; folds into CP3)

Hermes lets the model write a Python script that calls its tools over a local socket; only the script's output
returns to the model, so a many-step pipeline costs one step of context. Here every call the script made would
have to pass through the broker, policy, budgets and the confirmation queue exactly as a direct call does, and
`privateOutput` would pin the run the same way. Proposed: not before LP4 and LP6 are measured, and only as part
of CP3's decision.

### Sequence and decisions

Left as of 2026-11-28: the Mini (H1, H4) and H1's image toggle. H2 after SL1 has switched learning on, since revising recipes means nothing until recipes are recalled in real use. H3 waits on 6.0's numbers. H7 waits on CP3.

Open decisions for you:
- H6: catch-up window default as Hermes's (half the period, 2 minutes to 2 hours)? Proposed: yes.
- H4: index tool-result text, or only goals and answers? Proposed: both, capped per result.

---

## 14. Ten uses taken from "31 things Hermes Agent can do" (added 2026-11-26)

Labels U1 to U10 are local to this section.

**What the agency is for, in your words (2026-11-26):** to understand the systems a client has today and find
solutions that work with those systems. Building and deploying software for clients is an option that may come
out of research with pilot clients, and it is not the plan. So nothing below assumes AgentSpine is installed
for a client, section 11 (a version other people can install) is not made more urgent by this section, and U3
to U6 are shaped as tools for understanding a client and for your own follow-through, not as products.

**Already here, so not work:** scheduling, memory and recipes, the approval queue, a morning brief, voice in
and out, the inbox cleanup, watchers. The video's "skills written after a hard task" is section 13 H2.

**Not taking, so not work:**
- Replying by itself to comments, reviews, direct messages, community posts or LinkedIn posts (the video's 3,
  10, 15, 20 and 28). These are public writes that nobody approved, and the project rules already refuse an
  Instagram comment or message.
- Telegram, WhatsApp, Discord and Slack as places to reach you. Already in "Not doing".
- Video, thumbnails, SEO pages, search indexing, X posts and stories (2, 5, 11, 16, 19, 23, 25, 27, 29).
  Revisit one only if the agency ends up selling it.

### U1. One screen of everything waiting: "Today" (Code; web, iPhone and Mac together)
Built 2026-11-26 on web, iPhone and Mac. Left:

- Not seen on the Mac, on a device, or on a Watch.
- No Watch app or widget. A Watch app, a Lock Screen widget or a Live Activity would each need a new Xcode target, which needs your OK.

### U2. The three-line brief (Code)
Built 2026-11-26. Left:

- Read aloud on web and iPhone has not been heard (the Mac has no speech).

### U3. A website audit (Code)
Built 2026-11-26. Left:

- Not run against a real site.
- WebRTC's UDP is not covered, since it uses no proxy.

### U4. A prospect list with drafted outreach (Both)
Built 2026-11-26 on web, iPhone and Mac; not seen running. Left:

- You: where the first names come from, and what outreach may claim. Names come from a pasted list; there is no search path.

### U5. A recording becomes a runbook (Both)
Built 2026-11-26 on web, iPhone and Mac; not run on the real model. Left:

- You: run it on a recording where you know the right answer.

### U6. Client calls feed Tasks (Code)
Built 2026-11-26 on web, iPhone and Mac; the project picker on each client was added 2026-11-29. Left:

- Not seen running. The new route (`POST /api/clients/:id/project`) is tested at the store, not over HTTP.

### U7. Inbox buckets, and replies drafted on request (Both)
Built 2026-11-26, off until `INBOX_SORT_MODE`. Left:

- Not run on real mail or the real model; N2's live half (section 4) comes first, and this should not be switched on before it has run.
- Rollout, for you: `npm run checkin sort`, then `log`, then `on`.
- Replies are written from a 300-character preview, which may be too thin.

### U8. A competitor and niche watch (Code)
Built 2026-11-26. Left:

- Not run on a live model.

### U9. A reminder sequence for a booking (Code)
Built 2026-11-26 on web, iPhone and Mac; not seen running. Left:

- The `HEADSUP_REMIND` lock-screen category ("Yes, set up reminders", Not now, Don't suggest this) builds but has not been seen on a real push.
- Not done: a cancel button on an accepted card, and a midday calendar re-read.
- Rollout is Rung 8 of `docs/ROLLOUT-heads-up.md`.

### U10. Gig carousel drafts (Both)
Built 2026-11-26, files only. Left:

- Publishing a carousel needs a decision on `src/instagram/api.ts` (see the open decisions below). Until then the kit is for you to post, or its first slide can be seeded as an ordinary pending row.
- Not posted or seeded anywhere.

### Sequence and decisions

Order: U1 and U2 first, with the UI review they came out of. Then U6 and U5, which extend section 8, the main
direction. Then U3 and U4. Then U8 and U9. U7 after its fixtures. U10 last.

Open decisions for you, each with the default the build will take:
- U1: Today as the first tab on the iPhone, with Heads-up moving under More because its open offers are on
  Today. Proposed: yes; the bar's order is yours to change in Settings on each device.
- U2: a spoken or pushed brief at a set time. Proposed: no push; on screen and read aloud on request.
- U4: where the first prospects come from. Proposed: a list you paste, until you say what to search for.
- U7: draft replies to everything urgent without being asked. Proposed: no, on request only.
- U10: publishing a carousel through the API. Proposed: not yet.
- Proposed, not yet agreed, from what you said the agency is for: a **systems map** for a client. The tools
  they use, what each is for, who owns it, what it connects to and where it hurts, each line cited to the call
  it came from, assembled by code from reviewed claims like every other brief (section 8, K6). It would follow
  U5 and U6. Say if you want it.

Carried over from `HANDOFF.md` when it was deleted on 2026-11-27 (it was the working note for the 2026-11-26
build; its steps are done and its other decisions are recorded where they belong: the clock under H1, forgetting
a date under section 3 H8, the bundle ids in section 11, the builder's clone under SC7):
- Held memories from unattended runs (built 2026-11-29; the record is in the archive). You: see a real card in the
  weekly review on web, iPhone and Mac. This covers `memory_save` and the facts reflection finds. Decide: what
  unattended runs saved before this is still recalled. Move it to the review too? You: after two weeks, see whether
  reflection fills the queue of 50, because a full queue drops new memories. The Sunday push counts messages
  and not held cards, so in a quiet week nothing tells you they are waiting.
- U9: an accepted booking has no cancel button, and a booking moved midday can still fire its old reminder until
  the next morning read. Say whether either is worth building.
- U7: replies are drafted from the 300-character preview, never the body. Say if that is too thin once it has
  run on real mail.

---
## 15. The spine: one line through the day, built for an engineering manager (added 2026-11-26)

Decided 2026-11-26 as the direction: you said the sketches were closer to what you want from this project than the screens as they are, with strong meeting and memory support kept, and with the day job (people, 1:1s, projects, decisions) ahead of clients. Most items below are built. Each one with work left keeps its label and says what is left; the built history is in `docs/archive/PLAN-open-work-done.md`.

**The idea in four lines.** The twelve screens become one line through the day: what it did, what needs you
now, what it will do. A decision comes as one card that says what leaves, where it ran, whether it can be undone
and why it is asking. A feature is Off, Watch or On from a screen, and Watch shows what it would have done. A
person on your team and a project are pages built from what was said in meetings, each fact with its source.

**Rules for all of it.**
- Every UI item is built for web, Mac and iPhone together (your standing rule). A new Swift file needs your OK
  for the `.pbxproj` edit; a new Xcode target (Watch, widget, Live Activity) is its own decision.
- Work material stays on the local model, as meetings and projects already do. Nothing in R7 or R8 may reach
  the cloud tier, and each new tool that returns it declares `privateOutput`.
- Nothing is collected about a person automatically. A note becomes "evidence" only when you confirm it.
- Code decides order, counts and thresholds. A model writes wording only, from items you already confirmed.
- Approve stays inside the full card. No row, swipe or saved offline copy approves anything.

**Who does what.** Each task is marked for the model it needs, as the 2026-11-26 build's handoff note did:
**[Sonnet]** mechanical and fully specified; **[Opus]** needs the design understood; **[Fable]** a security or
privacy judgement. A smaller model that finds itself changing a gate file, loosening a test or widening what
leaves the machine stops and writes down what it found.

### R1. The spine replaces Today (Code; web, Mac and iPhone together)

- The ask bar is on Today, Tasks, Schedules and a project's screen on all three clients. **Decision [Fable]:** Meetings, People and Knowledge have none. A bar with no scope starts unpinned, so a question sized `deep` can reach the cloud tier (if a key is set) before a private tool pins the run. Either leave them without a bar or start their threads local-only, which is a new rule. Study, Files and Clients need the same look. Person and meeting scopes wait for R7 and R4; the ask bar has no person scope yet (see R7).
- "Prep" is not shown on the spine's ahead band: nothing in the code defined it yet, so it waited for R7's counts. R9 now shows prep counts on a 1:1's Today line. Whether the spine shows prep is not decided.
- Not done: the security read, and nothing has been seen on the Mini.

### R2. The decision card says why (Code; all three clients)

Open, for you: Approve and Reject buttons on a lock-screen push (ntfy and APNs, by approval token) still answer without the card, which section 15's rule says should not happen; removing them is a decision, not done here. A pinned or outside-content call can still be skipped by an existing `autoApprove`, `chatAutoTools` or schedule pre-approval; the card only withholds a new rule.

### R3. Trust dials: Off, Watch, On, from a screen (Code; all three clients)

Not done: the Fable read of the mode store that the section's last paragraph asks for before shipping, and nothing has been seen running on the Mini.

To switch them on, Andrew sets `CHECKIN_MODE` and `INBOX_SORT_MODE` in the Mini's `.env` and restarts; the inbox sort's injection eval still comes before On (`config.ts`).

### R4. Meetings on the line (Code; all three clients)

Marks on a finished transcript and in the closeout (built 2026-11-29) are not seen running. Not done: the closeout's "worth remembering?" is the existing accept of a non-commitment claim rather than a separate question.

### R7. A person (Code; the core of the manager work)

"Owed to nobody yet" on People (built 2026-11-29) lists your commitments owed to nobody and sets who each is owed to. It is not seen running, and you can pick only people already there: adding one by name waits on the R7 decision below. Not done: the ask bar has no person scope yet.

### R9. "For today": the line before a 1:1 or a review (Code, then a decision)

- [Fable] Only if the code version is too blunt: a local model wording it from reviewed items. Quotes are other people's words, so they go in tagged, the output is shown to you only and never becomes a goal.
The model-worded version is not built: use the code version first and decide whether it is too blunt.

### R10. Smaller pieces, after the above

- You: a Watch app, a widget or a Live Activity each need a new Xcode target.
- The client page from the sketches waits. A client's project can be set from the Clients screen (U6).

### R11. The redesign from the mock (Design and code; all three clients; built 2026-11-26)

- Not seen: the Mac app builds but has not been looked at running.

### R12. The menu review: fewer places, one Ask box, drag to reorder, meeting to-dos reviewed (Code; all three clients; built 2026-11-27)

- **How many are pinned:** iPhone is not changed: iOS's tab bar shows four and folds the rest, so fewer than four would need a hand-built More tab (and deep links that can reach into it). Yours to decide whether that is worth building.
- Not done: nothing has been seen running on a device or against the Mini. A dismiss can say why (built 2026-11-29), and nothing
  learns from it. **Decision:** learning needs a path that keeps the reason local all the way, and the reason is not
  cleared when transcript retention clears quotes (deleting the meeting removes it). Also not done: Swift has
  no project link above a project's thread (the iPhone thread list already groups threads under their project).

### What has been seen working (2026-11-26)

- **Not yet seen anywhere:** Approve and Reject on a real approval push (Approve should ask for Face ID);
  the Ahead band filled from a real calendar read (it needs Heads-up's morning pass or a check-in first);
  playback of a kept recording; any of the iPhone or Mac screens on a device (both apps build; neither was
  run); the Mac menu bar count against the Dock.

### Sequence and decisions

- [Fable] A security read of R10 to R12 (the 2026-11-26 read covered R0 to R9) and of the whole section at the end.

Yours to decide:
- R7: whether people come from the calendar and meetings as they appear, or only when you add them.
- Whether work material from the day job ever sits in the same database as personal mail and clients, or in
  a second database on the work machine.
- R10: any new Xcode target.

---

## 16. Autonomy: where the security posture costs it, and what to change (added 2026-11-27)

Asked 2026-11-27: has the security posture, right when the project began, started to hold back an agent that acts for you without being asked? Answered from this plan and `CLAUDE.md`; the broker and the mode code were not read for it, so each item below starts by reading what is there. A3 and A6 are built (A3 in a narrowed form). A1, A2, A4 and A5 are not. Labels are local to this section: A1 to A6.

**The finding.** Mostly no. What holds autonomy back today is that the proactive features are built, off, and
have never run live (section 1; check-in, Heads-up, the outbox, inbox sorting, the learners). Until they run
there is no count of which approvals were friction and which caught something, and loosening a gate without
that count is a guess.

**Not changing, because they are what make loosening elsewhere safe.** An agent that reads your mail, holds
private material and can act outward is the case prompt injection is aimed at, so these matter more as it does
more by itself:
- No tool writes `policy.json`, `modes.json`, `profile.md`, `goals.md` or `agents/*.md`.
- Outside content is tagged and never becomes a run's goal.
- An unattended run cannot write standing work.
- The Google write token has no permanent delete; a public write is approved by its exact content.

### A1. Switch on what is built (You, on the Mini)

Section 1, in its order: check-in and Heads-up to `log`, then `push`; the outbox; `INBOX_SORT_MODE`. The largest
gain, and no code. A2 and A3 read the approval history this produces.

### A2. Stop asking for a kind you always approve (Code; all three clients)

R2's "Always allow this" already posts the promoter's proposal (`src/learn/promote.ts`), one exact shape at a
time. Read first what shapes it proposes today. Then: when you have approved a kind of reversible card unchanged
N times (archive, label, an all-day event, a task from a commitment), Today offers "stop asking for this kind",
and the weekly review lists what now runs unasked, with Undo. Code owns N and the list of kinds that can ever
qualify. Never offered for an irreversible or outward call, an `alwaysConfirm` call, or a run that read outside
content. [Fable] for the rule and its tests; [Opus] for the screens.

### A3. One card for many (Code; all three clients; built 2026-11-28, narrowed)

Not built: grouping separate cards from one run. It would let one tap approve several irreversible calls, which is a decision of its own, and A1's history should show first whether runs leave several cards. Not seen on iPhone or Mac, and not run against real Gmail.

### A4. A narrow send (Decision first; reopens SPEC section 5)

Today nothing sends mail, and that stays the rule for anything derived from outside content. Proposed for you to
decide: a send only to yourself, or to an allowlist you keep in `policy.json`, only from a run that read no
outside content, with the text on the card unless A2 has cleared that kind. It needs a new recorded decision and
a third, separate token scope; without your yes it is not started.

### A5. Which private sources may reach the cloud tier (Decision; reopens the local-first rule)

A privacy rule, not a security one, and probably the largest limit on quality: any run that touches mail,
calendar, files or meetings is pinned to the local model. Proposed for you to decide: a per-source opt-in you set
(for example calendar yes; mail, meetings and day-job material never), read by `src/sensitivity.ts`, default
everything local as now. Nothing changes without your choice per source.

### A6. An unattended run finishes what it can (Code; built 2026-11-28)

Not seen in a running app: no screen was checked.

### Sequence and decisions

Order: A1 (A3 and A6 are built), then A2 once a few weeks of approvals exist. A4 and A5
wait on you.

Yours to decide:
- A2: N, and which kinds may qualify. Proposed: 10 unchanged approvals; archive, label, all-day events and tasks.
- A4: whether any send exists. Proposed: yourself only, to start.
- A5: which sources, if any. Proposed: none until A1 shows the local model is the limit.

---

## 17. Hands-free voice: talk over it, and hear the answer sooner (added 2026-11-29)

Asked 2026-11-29, after a video about Haru 4B, an open full-duplex speech model: would it fit? No. It is a base
model with no tool calls and no text boundary for `tagUntrusted` or the sensitivity pin, and it is a dense ~5B
model the model host cannot run. What it showed is the two weak spots `docs/VOICE.md` already records: you cannot
talk over the assistant, and the answer starts late. Both can be fixed in the pipeline that exists. Labels are
local to this section: V1 to V6. V1 to V3 are web work; V4 takes the same rules to the iPhone and the Mac, and
V1 and V2 go with it.

**What is already there, so not work.** The microphone already asks for `echoCancellation`
(`web/src/hooks/useVoiceSession.ts`). A reply is already cut into sentence-sized chunks (`chunkForSpeech`,
240 characters) and the next chunk is synthesized while the current one plays. What is missing is below.

### V1. Measure the echo before trusting it (Code, then You in the real room)

The microphone is deaf while the assistant speaks because echo cancellation "helps and does not solve it"
(the note at the top of `useVoiceSession.ts`), and that was a judgment, not a count. Measure it: with a reply
playing through the speakers and nobody talking, how many VAD utterances does the open microphone produce, and
what does Whisper write for them? Then the same with a person talking over it. Log only, behind a setting, with
nothing sent as a message. The numbers decide V2's design: energy threshold alone, a threshold above the
playback level, or comparing what Whisper heard against the text being spoken. Headphones are the easy case
and should be counted separately. [Fable] for the harness; the room is yours.

**Built 2026-11-29 by Opus (`3987e4d`), reviewed by Fable the same day.** The text above is the request as it was
written. The code is `startEcho` and `endEcho` in `web/src/hooks/useVoiceSession.ts`, the `echoTest` setting
(`web/src/lib/voiceSettings.ts`; Settings, Voice) and "The echo test" in `docs/VOICE.md`. The review read it for three
things. Nothing the test hears can become a message or be saved: it never reaches `handleUtterance`, the server removes
both temp files, and the only output is the console line. Off, it changes nothing. One fix so the counts can answer
V2's question: the test's segmenter now starts from the room level the listening one learned (`startFrom` in
`web/src/lib/vad.ts`, tested). Started cold on a reply that was already sounding, it took the echo for the room and
counted none. Two limits when reading the counts: it transcribes through `listenForTurn`, so stock noise phrases come
back empty, not as Whisper wrote them; and the line does not carry the text being spoken, so comparing the two (V2's
third option) is done by eye against the screen. The hook has no automated test and has not been run.

Yours now: run each case (speakers or headphones, quiet or talking over it) in the real room and keep the
`[voice echo]` lines from the browser console.

### V2. Barge-in: talking stops it (Code, after V1)

While speaking, keep the microphone open and treat an utterance that passes V1's test as an interruption:
stop playback at once, drop the queued chunks, and take what was said as the next message, with no wake word.
The loop that the deaf microphone prevents (it hears itself, answers that, and talks forever) is the thing to
test for, so the suite replays the assistant's own audio and must see zero interruptions. Code owns the
thresholds and the minimum length of an interrupting utterance. Two things to settle while building: whether
the run that was still writing is cancelled or left to finish on screen, and what the thread records as said
(only the chunks that were played, so the history matches what you heard). Stop stays. If V1 shows speakers
cannot be told from a person, V2 ships for headphones only and says so in Settings, Voice. [Fable].

### V3. Speak the first sentence while the rest is still being written (Code; independent of V1 and V2)

Today `planSpeech` runs on the finished reply, so the wait before any sound is the whole generation plus the
first chunk's synthesis. Chat answers have streamed since 2026-11-22, so cut the stream at sentence ends and
send each sentence to Kokoro as it completes. Keep what `speakable` and `VOICE_MAX_CHARS` do: code blocks and
tables are still replaced, and the ~900 character cut still lands on a sentence. That needs `speakable` to work
on a growing text, since a code fence or a table is not known to be one until it closes; hold a sentence back
until that is known. Measure first and after: time from end of speech to first sound, on the Mini with the real
model, in the table in `docs/VOICE.md`. This does nothing for the ~5 s before "Thinking…" (the end-of-speech
wait and two Whisper passes); that is a separate item if the number still hurts. [Fable].

**Built 2026-11-29 by Opus (`3987e4d`), reviewed by Fable the same day.** The text above is the request as it was
written. The code is `settledMarkdown` and `planNext` (`src/senses/speech.ts`), `POST /api/voice/plan`, and the
playback in `useVoiceSession.ts` with its effect in `ChatView.tsx`. What the review found and fixed:

- The planner said things the finished reply does not contain, and the reply then started again from the top. Random
  markdown found what the hand-written samples did not (216 of 3,000 replies at first, none of 96,000 now): a sentence
  ending in a web address ("See link." when the whole reads "See link Done."), an address in backticks (`speakable`
  took the closing backtick into the address, so it now stops at a backtick or an angle bracket, for finished replies
  too), a quoted list number, a tag or link that opens on one line and closes on the one being written, and a backtick
  in a table cell. `test/speech.test.mjs` now runs 1,500 random replies at every prefix as well as the samples.
- An earlier run that ended just as the next message was sent could be read out as its answer, which Stop partway
  through a reply makes possible. `notifyReply` now waits for the send to be accepted, as `notifyPartial` did, and
  `ChatView` does not report the end of a run it no longer follows.
- Stop pressed as a draft was withdrawn left the loop in "thinking" for good. It now does nothing unless speaking.

Read and left as built: a withdrawn draft, a failed run and a failed speech request each stop speech and reopen the
microphone. A finished reply that differs from what was said is said whole from the top, on purpose, so a reply
replaced by a refusal is heard as one. The playback still has no automated test and has not been heard.

Yours now: measure the time to the first sound on the Mini with the real model. The "before" number was
not taken first, as the text above asks, so it needs `39b2851`, which does not print the number: time it by hand.
Since 2026-12-10 every client records it for you (V8, `npm run voice:timings`).

### V4. Voice is a switch on the thread (built 2026-11-29 on web, iPhone and Mac; never used in a real room)

The rules and the design are in `docs/VOICE.md`, "The Voice switch", and the design paragraph is in
`docs/archive/PLAN-open-work-done.md`. Suites: `test/voice-switch.test.mjs` (the table every client follows) and
`test/speech.test.mjs` (the spoken tail). What was checked: the tests, lint, the web build, both Xcode builds, and
the switch rendering off in a browser. What was not: the switch on, in any state, on any client, because none of
this has had a microphone or the voice service.

Left, yours, once V6 is done, on each of web, iPhone and Mac:
- Switch on under the Ask box and speak: a conversation starts, opens with Voice on, and the reply is spoken.
  The same under Today's Ask box. (The switch was added to Ask, Today and the new-conversation screens the same
  day; on web it was seen rendering on Ask and Today, off, and no further.)
- Switch on: it listens at once, with no wake word. What you say appears as your message.
- Type with it on: the reply is spoken.
- Switch off mid-reply: the sound stops, the text keeps coming.
- Switch on mid-reply: silent until the next reply.
- Stay quiet past the timeout: it drops to the wake word, and the wake word brings it back.
- A long reply ends with "The rest is on the screen."
- Web only: V1's echo test and V3's early speech still work after the change.

Left, code:
- The iPhone and the Mac speak when the reply is finished, not while it is written. V3 is web only.
- The Swift reducer is checked against the table by reading. There is no Swift test target to run it.
- `useVoiceSession.ts` itself has no test; only the reducer and the planner do.
- Pressing "Read aloud" while Voice is on is heard by the microphone on the iPhone and the Mac.
- The microphone level thresholds on the Mac are the phone's numbers, unmeasured.
- Started from Ask on web, a first reply that finishes before the conversation's microphone opens is not spoken.
- The Mac menu bar's quick ask has the switch (added 2026-11-29, never seen running). Not known: whether the
  microphone closes when the menu is dismissed, which depends on the menu window telling the view it has gone.

### V8. Voice feels faster and is easier to find (built 2026-12-10 at your word; not heard yet)

You asked after using the ChatGPT app's voice mode. Three changes, on web, iPhone and Mac:

- **The iPhone and Mac speak a reply while it is written**, as the web has since V3. Before, they waited for the
  last word, so a long answer cost its whole generation before any sound. Same planner (`/api/voice/plan` with
  `spoken`), so the three say the same thing.
- **Every client times the first sound** and sends it to the server; `npm run voice:timings` compares them. The
  phone and the Mac did not time it at all, and the web's console line was never read.
- **Talk and End take the send button's place** when the box is empty, instead of a small icon beside it.

Left (You): with the real model on the Mini, use voice for a few days on the phone and the web, then run
`npm run voice:timings`. That is the number V3 asked for. If the spoken median is still more than ~3 s, the next
levers, in order: tap-to-talk without the always-on Whisper pass (iPhone on-device recognition writes the words while
you talk), short voice questions on the fast tier, and a shorter end-of-speech wait. A cloud speech model is the only
way to ChatGPT's half second, and it conflicts with local-first; not without a decision. Not seen running: the
iPhone and Mac live reading and their Talk and End buttons (both build; the web's Talk was checked in a browser that
refuses microphones, so End was not seen either).

### V5. The Mac listens (built 2026-11-29 as a copy; two things wait on your OK)

`ios/AgentSpine Mac/MacHandsFree.swift` is a copy of the phone's listening loop, because sharing the phone's file
needs a line in `project.pbxproj`. It refuses to start while a meeting is being recorded on that Mac. Yours to OK:
- Share one file: add `Core/HandsFree.swift,` to the Mac target's `membershipExceptions` (after
  `Core/AppState.swift,`), wrap its four iOS-only lines in `#if os(iOS)`, and delete the copy.
- The Mac's microphone permission text says only that it records meetings. Changing it is a `pbxproj` edit too.

### V6. What has to be true on the Mini first (You)

Spoken replies need the Kokoro service (`com.local.tts`, port 8083). Installed on the Mini 2026-11-30, by your
report; nothing here has checked its `/health`. V3's first-sound timing and V1's echo counts are still unmeasured. None of
V4 can be called working until it has been used in a real room on each client.

### V7. Words spelled alike are said right more often (Code built 2026-11-29; installed on the Mini 2026-11-30)

The voice service uses misaki for phonemes when it is installed, and espeak-ng otherwise (`services/tts/server.py`;
the measurement and the install lines are in `docs/VOICE.md`). On 26 test sentences misaki got 22 right against
16. It costs ~890 MB on disk and ~430 MB of memory on the Mini, which is why it is optional. Installed on
the Mini 2026-11-30, by your report. Yours: listen for "wind" and "read" in a real reply, and say whether the
memory is worth it there. Still wrong with it:
two nouns spelled alike ("made of lead", "a large bass"). A short override list for those is not built.

### Sequence and decisions

Order: V6 (yours), then the V4 checks on each client, V3's timing and V1's counts, then V2, which waits on V1's
counts. V4 keeps the microphone deaf while a reply plays until V2 exists.

Yours to decide:
- V4 rule 5: with voice on, is the reply to a **typed** message spoken? **Decided 2026-11-29: yes.** The switch is
  the only thing that decides whether you hear it. The cost is that it talks when you typed because you could not
  speak; the answer to that is the switch.
- V4: one switch, or two (microphone and speaker apart)? **Decided 2026-11-29: one.** Two is the honest model of
  the hardware and twice the states to get wrong on three clients. "Read aloud" on a single reply already covers
  hearing without talking.
- V4 on the iPhone: stay foreground only, or take the background audio mode so it survives the lock screen?
  **Decided 2026-11-29: foreground only for now.** `HandsFree.swift` records why the background mode is a larger
  commitment.
- V2: whether an interruption cancels the run. **Decided 2026-11-29: yes.** The run is cancelled, the partial answer
  stays on screen, marked, and the thread records only what was spoken. V2 is not started: asked the same day whether
  to build it without V1's counts, you chose to wait for them.
- V2: speakers, or headphones only, once V1 has the count.
- Haru or another full-duplex model: parked. Unpark if one ships with tool calling or a way to be told what to
  say, and there is a machine with 16 GB free for it.

---

## 18. The whisper: the meeting sidecar speaks first (added 2026-11-29)

Asked 2026-11-29: while a meeting is being heard, you want the agent to offer context and a next move without
being asked. Two kinds, in your words: "this is probably related to the Okta discussion you had earlier in the
week", and "you should probably ask if the team needs to take this conversation into a workshop". Labels are local
to this section: W1 to W6. This is new proactive behaviour, which the priority order holds back until section 8
has a foundation; you chose to build it now (2026-11-29).

**What is already there.** Context cards (`src/meetings/context.ts`): every 15 s the last 60 s of transcript is
embedded once and matched against past meetings, project documents and memories, with a floor of 0.58. They are
retrieval only, each refresh replaces the last, and nothing says why a card is there. The coach
(`src/meetings/coach.ts`): one hotkey, a model answer in 2 to 4 bullets, prompt in the order SPEC §15 measured.
"From your history" (`src/meetings/moments.ts`): open promises to the people in the room, by code.

**What is missing.** A card is a document; the first example is a sentence that names the connection. And nothing
watches the shape of the conversation, which is what the second example needs.

**What the measurements say this must respect.** A model call over the transcript costs seconds of prefill
(SPEC §15: about 3.6 s at 2,631 tokens with context last), and there is one `standard` model, which the coach
hotkey also needs. Extracted work items were mostly false positives, so an unasked-for line from the same model
should be assumed wrong more often than right until counted. Recall across past meetings has never been measured
(section 4a), and with few meetings filed there is little to connect to. So: code decides *when*, the model only
writes the line, silence is the normal result, and it runs unseen before it runs live.

### W1. Something to connect to (You, then Code)

The Okta line needs the Okta meeting to be in the store, filed to a project, and found. That is section 8's K2
(retrieval across past meetings, with citations) and K1 (the question set that measures it). W2 is only as good as
this, so K1's count comes first, on real meetings.

### W2 to W6. Built 2026-11-29, off by default, never run on a real meeting

What was built and why is in `docs/SPEC.md` §15, "The whisper"; the design paragraphs are in
`docs/archive/PLAN-open-work-done.md`. In short: once a minute code looks for a strong connection, for circling, or
for the next calendar event being five minutes away, and only then asks the fast model for one sentence or
"nothing". Lines are kept on the meeting and shown in its closeout under **Whispers**, to be marked useful or not.
Suites: `test/meeting-signals.test.mjs`, `test/meeting-whisper.test.mjs`, `test/whisper-screen.test.mjs`.
What was checked: those suites, lint, the web build, both Xcode builds, and on web the closeout in a browser on a
seeded scratch database (the rows, the Watch header, marks sticking, the dial). What was not: any of it against a
real meeting, a real model or a real embedder; the live line in the sidecar on any client; the "On but the count is
short" and "live" headers outside a test; and the iPhone and Mac screens, which have not been seen running at all.

Left, yours:
- **Switch on Watch.** `MEETING_WHISPER_MODE=log` in the Mini's `.env`, restart, and leave the "Meeting whisper"
  dial on Watch. It is off by default, like every proactive feature here; the plan first said Watch.
- **W4: write your moves.** `npm run setup` copies `meeting-moves.example.md` to `meeting-moves.md`. Until you edit
  it the example's moves are used. A move comes only from this list.
- **W5: mark the lines.** After each meeting, Useful or Not on each line under Whispers. Ten meetings and fifty
  lines are needed before On shows anything live; the closeout's header says how far along it is.
- **Then look at the numbers.** The 0.68 floor, 0.7 and eight minutes for circling, five minutes for running out,
  four minutes between lines and six a meeting are all guesses (`src/config.ts`, `MEETING_WHISPER_*`).

Left, code:
- **Running out is the next calendar event's start**, not this meeting's scheduled end: the calendar cache keeps
  starts only. Storing an end means a change to both readers that fill the cache.
- **The other three signals** (one voice, left hanging, decided with no owner) wait, as decided. One voice needs
  speaker labels during the meeting, which only the final pass has.
- **The iPhone and Mac do not link a connection to its source**, and a dismissed live line comes back if the
  meeting screen is reopened before a newer one arrives.
- **The dial's note saying where Watch lines are read is web only.** The iPhone and Mac dial screens mirror
  `web/src/lib/dials.ts` (`DialWords`), and the note lives in `web/src/lib/whispers.ts`.
- **W2 is only as good as retrieval**, which W1 has still not measured.

### Sequence and decisions

Order: Watch on (yours), your moves, marks over ten real meetings, then the numbers, then On. W1 alongside.

Decided 2026-11-29:
- This jumps the priority order: you asked for all of it to be built now.
- Sidecar only, no Mac banner, until the count says the lines are worth an interruption.
- Circling and running out first; the other three signals wait.
- Ten meetings or fifty lines in Watch, whichever is later, before On shows a line live. Code checks it.

---

## 19. Harness fit: what Anthropic's "Unhobbling agent harnesses" says, applied (added 2026-12-10)

From Anthropic's harness write-up (2026-12-08): structure written for older models can hold a newer one back, and a
run plans better when it can see its real limits and can say when its setup is broken. Its numbers are from frontier
Claude models, and AgentSpine mostly runs a ~3B-active local model, so nothing here removes a guard on the strength
of the article: each change is measured on the local tier first. Both items below are built; what is left is the
measuring.

### HB1. The run sees its budget (Both; built 2026-12-10, on by default)

Each run's goal message now ends with its step ceiling, token budget and time budget, rounded, plus "use what the
task needs" (`budgetNote` in `src/agent.ts`, `RUN_BUDGET_NOTE` in `src/config.ts`). It rides after the goal, so the
cached prefix does not move, and the 80% warning stays as the backstop. Left: run the bench on the local tier with
`RUN_BUDGET_NOTE=off` and on, and compare finished runs, early stops and steps used. If the small model starts
stopping early to save budget, switch it off and record that here.

### HB2. An unattended run can report a broken setup (Both; built 2026-12-10)

`report_problem` (`src/tools/report-problem.ts`) keeps a note with the run when a file is missing, a sign-in fails,
a tool answers with nothing, or the instructions contradict each other. It is listed only in runs nobody is watching,
needs no policy entry (it writes only the run's own note), and allows three per run. The run page shows the note on
web, iPhone and Mac beside "paused" and "stopped at its budget". Left: after two weeks of scheduled runs on the Mini,
read the notes. Real harness bugs get fixed; if most notes are noise, tighten the tool's description. A count on the
spine or in the weekly review waits until there are notes worth counting.

---

## 20. Voiceprints: recognise a voice you named before (added 2026-12-10)

Your sprint meetings have the same people every two weeks, and naming "Speaker 2" again each time is the friction.
The diarizer already computes a speaker embedding per stretch of speech; it now also returns one vector per speaker,
and naming a speaker teaches AgentSpine that voice. Later meetings show "Speaker 2 sounds like Priya" with Yes and
Not them, on web, iPhone and Mac. It only ever suggests. Built 2026-12-10 at your word, off until
`VOICEPRINTS_ENABLED=true`; the record is in `docs/archive/PLAN-open-work-done.md`.

### VP1. Measure it on real meetings (You, on the Mini)

Never run on real audio: `diarize.py --voices` was written against sherpa-onnx's documented API and only checked for
syntax on the MacBook, which has no venv or models. Steps: set `VOICEPRINTS_ENABLED=true` on the Mini and restart;
record (or re-run from kept audio) three or four meetings of one recurring series and name every speaker; then run
`npm run voiceprints:eval`. Set `VOICEPRINT_MIN_SIMILARITY` (0.6, a guess) to the highest floor where "wrong" is near
zero, because a wrong name is worse than none, and `VOICEPRINT_MIN_MARGIN` (0.05) if close pairs slip through. The
room mic hearing a laptop speaker is the case most likely to fall short. Not seen running: the iPhone and Mac
screens (both build; web was checked against a seeded throwaway server).

### VP2. Smaller pieces, if VP1 says it is worth it (Code)

- "Not them" is remembered for that meeting only and does not teach the voice anything. A negative sample would
  sharpen close pairs; wait for VP1 to show they are the problem.
- Recurring meetings are matched by title with the digits taken out. A calendar series id would be sturdier, and
  the meeting does not keep one today.

---

## 21. A desk device: AgentSpine on a small round screen (added 2026-12-10)

You bought a Waveshare ESP32-S3-Touch-AMOLED-1.75 (466 x 466 round touch screen, two microphones, a speaker
connector, a card slot, Wi-Fi) to talk to AgentSpine without a phone or a Mac, and later to record meetings. The
code is in `firmware/` and `firmware/README.md` is the guide. The device is only a microphone, a speaker and a
screen: speech-to-text, the model and speech all stay on the server, and a device turn is an ordinary chat run, so
the private-material rules and the approval queue apply unchanged. It cannot approve anything.

- **ED1 (Both): tap-to-talk voice.** Written 2026-12-10, before the board arrived, against Waveshare's board package
  and the routes the web hands-free mode already uses (`/api/voice`, `/api/voice/listen`, `/api/conversations`,
  `/api/runs/:id/stream`, `/api/voice/plan`, `/api/voice/speak`). The server needed no change. It **compiles**
  (ESP-IDF v5.5.6 on the MacBook, board package 3.0.2, LVGL 9; a 1.5 MB image) and has **never run on the
  board**. What is left, in order: flash it; then check on the board the things marked UNVERIFIED in
  `firmware/main/audio.c` and the starting numbers in `firmware/main/config.h` (microphone gain, speaker volume,
  which microphone slot is used, whether opening one codec disturbs the other). The server must listen beyond
  localhost with `DASHBOARD_TOKEN` set.
- **ED2, what is left (You): switch the device to its own token.** The narrow token and the device door are
  built (2026-12-19, see the archive). Still to do by hand: set `DEVICE_TOKEN` and `DEVICE_PORT` on the server
  and restart it, run `tailscale funnel --bg --https=10000 8788` there, put the token and the Funnel address in
  `firmware/main/secrets.h`, empty the dashboard token there, and rebuild. Then one real turn at home and one
  from a phone hotspot: neither has been made. Flash encryption is not on; the device token is what a thief gets.
- **ED3 (Code, after ED1 works): record a meeting.** Two routes exist already. Live: `POST /api/meetings/remote`
  with a source named in `policy.audio.remoteSources`, then 16 kHz mono PCM to `/api/meetings/:id/chunks`, numbered,
  resumable (the device records at 24 kHz, so it resamples 3 to 2). Away from the LAN: record to the card and send
  the file to `POST /api/meetings/import` when home. Open question first: whether two small microphones transcribe
  a room well enough. Measure that with one real meeting before building either path.
- **ED4 (Code, only if you want it): a wake word.** Espressif's ESP-SR runs on this chip, but a custom word needs
  training or a stock substitute, and an always-on microphone costs battery. It also needs the speaker's signal as
  an echo reference, which the published board package (3.0.2) does not expose; the newer board code in
  Waveshare's own repo does (a four-slot microphone stream). Tap-to-talk may be enough.
- **ED5 (Code, then You): a launcher, so the board holds more than one firmware.** Asked for on 2026-12-19, once
  the board arrived and the Sweep detector (its own repo) was running on it. `firmware-launcher/` is the home
  screen: each app is a whole firmware in its own 4 MB slot, tapping a tile restarts into it, and every app's
  first act (`launcher.c`, the same file in each) marks the launcher to start next, so holding BOOT, a crash or
  a power cycle all come back to the list. Restarting and not one merged firmware is on purpose: the apps want
  the radio in incompatible ways. The launcher also holds a clock and a stopwatch. On the board since
  2026-12-19 with Sweep in slot 0; its log shows it starting, listing Sweep and keeping the time through a
  restart. **Not yet confirmed by a person:** starting an app from a tile, the way back, and the clock,
  set-time and stopwatch screens. No clock chip answers on this board, so the time is lost with the power.
  A Settings screen was added the same day: Wi-Fi and Bluetooth switches, a network picker with a password
  keyboard, and brightness, saved where every firmware reads them at start (`settings.c`, the same file in
  each). The scan behind it ran on the board; joining a network by hand has not been tried. This firmware (ED1) has still never run on the board and needs `secrets.h` filled in first.
  Also unsettled: the board reports 32 MB of flash, which Waveshare's notes give to the 1.75C variant, whose
  display reset, touch reset and audio clock pins differ from the ones `firmware/` uses. The screen and touch
  work with the plain board's pins in Sweep, but the audio clock pin (42 or 16) is untested and matters for ED1.

---

## 22. Several people, any model, a small core with add-ons (added 2026-12-13)

Proposed at your word on 2026-12-13. Nothing is built. The design and its reasons are in `docs/PLATFORM.md`;
this section is the work, in order, with who does each task. It replaces section 11's "single user per
install" and takes over section 11's two open items (M6.6). It was reviewed the same day by a second Fable
session told to break it; "What the review changed" below lists what moved.

**What you asked for.** Several people can use one install, each signed in, with their own data. It can run
against a bigger on-premises model server or cloud models, several of them in an order you set, falling to
the next when one is at its limit. What was built for you becomes add-ons on a smaller generic core. Other
people can download it, and it feels familiar to someone coming from ChatGPT or Claude Code, with the
proactivity and integrations of Duet, Dots and Muse. You keep everything you have today.

**The design in seven lines.**
- A **home** is one person's folder: their database, control files, tokens and files. One process (a
  **spine**, which is today's server) runs per home. Nothing gets an owner column.
- A small new **hub** sits in front: accounts, sign-in, device pairing, routing each request to that person's
  spine, and deciding whose run gets a shared model next. It never opens a home's database.
- **Solo mode stays**: one spine, no hub, exactly today. The tests and your Mini run it until you choose
  otherwise.
- Models become **providers** with a privacy class (`local` or `cloud`), in an **ordered list** per role.
  "Private" stops meaning "not the tier named `deep`" and becomes "only to a local provider, or a cloud one
  this person accepted for that kind of content". No acceptance means today's behaviour.
- Features **register** tools, routes, jobs, tables, settings and screens through one host API, and a home
  has a list of what is on. No outside plugin code is loaded. MCP stays the route for anything untrusted.
- Separation between people is only as strong as the broker unless each member's spine runs as its own
  system user (D20). Either way a spine's environment is built for it and never inherited.
- A **parity test** records today's tools, prompt, routes, jobs, tables and menus before anything changes,
  and must match afterwards with everything on. Its recorded file is protected.

**Who does what.** Section 15's labels, with one addition. **[Sonnet]** mechanical and fully specified: the
pattern exists and a test says when it is done. **[Opus]** needs the design understood, and builds against a
contract that is already written. **[Fable]** a security or privacy judgement; an edit to a gate file or to
a list `test/architecture.test.mjs` pins; sign-in, tokens and cryptography; anything that changes what
leaves the machine or touches your live data; and each contract other tasks build on. **[You]** needs the
Mini, a device, a real account, Xcode, a signature or your decision. The stop rule is section 15's: a smaller
model that finds itself changing a gate file, loosening a test or widening what leaves the machine stops and
writes down what it found. "Gate file" means `PROTECTED_PATHS` in `src/protected-paths.ts` **after M0.5
widens it**; today that list leaves out the router, the caps, the auth check and the web tools.
Sizes are relative: **S** part of a session, **M** a session, **L** several sessions, **XL** many.

| | What it does here | Tasks it leads |
|---|---|---|
| **Fable** | The contracts (paths, environment, host API, providers and the rail, the hub protocol, sign-in); every gate-file edit; the ceiling; the provider list; the dispatcher that holds the auth check; a security read at the end of each stage | 46 |
| **Opus** | Builds against those contracts: route files, the job registry, migrations, the supervisor, adapters, client screens, the familiar chat screen, the installers | 34 |
| **Sonnet** | Moves and sweeps with a test as the judge: path replacements, handler bodies into route files, docs, example files, platform gates | 10 |
| **You** | The decisions, Xcode builds, signing, the Mini, a real second person | 6 |

Most Opus and Sonnet tasks that touch a screen or your data also name a Fable read or your build.
The counts include the t3code items added 2026-12-14 (M0.10 to M0.15, M1.16 to M1.19, L6 to L10).

**Rules for all of it.**
- Every step lands on `main` and leaves the Mini working. `npm run check` is green before a task is called
  done. No long-lived branch.
- With nothing new configured, behaviour is today's. Each new thing is off until switched on.
- One writer per set of files. `src/server.ts` and `src/config.ts` are touched by many tasks, so tasks that
  edit either never run side by side.
- A task that touches a screen does web, Mac and iPhone together. Swift cannot be compiled in Claude's
  sandbox, so each Swift task ends with your Xcode build of both targets, and a new Swift file needs your OK.
- Numbers (lifetimes, lockouts, slots, timeouts, cool-downs, caps) live in code with a test, never in a prompt.
- The session that builds the Anthropic adapter loads the `claude-api` skill first. That API's shapes change.

### M0. Before anything changes

- **M0.1 [You]** Decide D1 to D24 below. Answered 2026-12-13: D1, D3, D15, D20, D21. Still open: D4 (reworded 2026-12-13), D22, D23 and D24
  among those that gate later stages, and the rest.
- **M0.4, continuing** Routes join the parity snapshot in M3.2 and jobs in M3.3.
- **M0.5, continuing** As each appears, the paths module (M2), the route dispatcher (M3.2), the plugin loader
  (M8) and `src/hub/` (M4) join `PROTECTED_PATHS` and the architecture test's pin, in the same change.
- **M0.7 [You, then Sonnet, S]** `docs/` holds files that are not AgentSpine's: four Metronome Swift files, a
  Metronome `README.md`, `PET_BUSINESS_RESEARCH.md`, `CX_Hub_Confluence_Prompt.md`. Say which to keep
  elsewhere; Sonnet removes the rest and writes a real `docs/README.md` index.

- **From t3code (read 2026-12-14).** pingdotgg/t3code (MIT) is a control plane for coding agents. Two reads
  compared it with AgentSpine; what fits is M0.10 to M0.15, M1.16 to M1.19, additions to M5.2 and M5.8, and
  L6 to L10. Its paths are named so a builder can read the original; port ideas, not its Effect code.
- **M0.10, continuing [Fable, S]** Hooks are off since 2026-12-14 (archive, same label), but `.git/config` can
  still name a program git runs without a hook: `core.fsmonitor` (on `status` and `add`), a `filter.<x>.clean`
  driver with a matching `.gitattributes` (on `add`), `diff.<x>.textconv`, `core.sshCommand` and a credential
  helper (on `push`), `gpg.program` when `commit.gpgsign` is set, `remote.<name>.receivepack` and an `ext::`
  remote URL. A declared test can write that file as easily as `.git/hooks`. Also: a remote that is a path on
  this machine runs ITS OWN hooks (`pre-receive`) on a push, and `-c core.hooksPath` does not reach it (measured
  2026-12-14). And the `approved` digest covers the files git runs, not what they call: Husky's stubs in
  `.husky/_` run `.husky/<hook>`, outside the hashed folder. Decide which to pin off in `src/git-exec.ts`
  (fsmonitor and filters cost nothing to pin; the push ones are the owner's real setup, so they may need the same
  fingerprint as `hooks: "approved"`).
- **M0.11 [You build] What is left of a safe retry.** The server, web and the Swift sources were done 2026-12-14
  (archive, same label). Left: build the Mac and iPhone apps in Xcode (`APIClient.send(clientMessageID:)` and
  `APIClient.SendKey`, used by `ThreadView`, `MacThreadDetail` and `MacNewThread`), and send once from each.
  Not covered: the flows that create the conversation and send its first message in one go (the ask bar and
  compose on iPhone, web and Mac) make a new conversation on every try, so a retry there after a lost reply
  still starts a second thread. Keeping the created conversation across tries would close it.
- **M0.12 to M0.15** done 2026-12-14 (archive, same labels). Left from them: the fetch timeouts, test sleeps
  and reasonless suppressions now on `test/fixtures/tripwires-allowlist.json` (8, 21, 5), to fix and lower
  with `--update`; and the builder's check does not yet require `scripts/prove.mjs` for a commit that claims a fix. The
  budget test reads `policy.example.json` and `profile.example.md`, which are not protected: decide whether to
  protect them or have the test hash them (Fable).

### M1. Models: several providers in order, privacy by class (solo; needs nothing else)

This comes first because it stands alone and gives you the cloud harness soonest.

- **M1.1 [Fable, L]** Providers and the rail (PLATFORM section 7) in `src/tiers.ts`, `src/router.ts`,
  `src/sensitivity.ts` and `src/cloud-cap.ts`: a provider has a class; private content goes only to `local`
  or to an accepted `cloud` provider; no eligible provider is a refusal; nothing keys on the word `deep`;
  caps count per provider and stay a stop. A loader turns today's `.env` into providers, and a test proves
  your routing table is unchanged.
  *Rail built 2026-12-13 (`src/providers.ts`; routing table pinned by `test/routing-table.test.mjs`). Left:*
  (a) the count is per provider in shape only: `llm_calls`
  has no provider column, so the one `.env` cloud provider is counted by its rows' role stamp
  (`tier = 'deep'`, `store.ts`), and any other cloud provider is stopped whenever a cap is set. A
  `provider` column stamped in `llm.ts` goes with M1.5 (done 2026-12-13: caps now count per provider). (b) The accident (`LOCAL_LLM_URL` at a cloud
  address is `local`): *built 2026-12-14 (M1.15 B2, the owner's answer): the class of a model-host setting follows
  its address (`addressClass`), so that provider is `cloud`; the affected routing-table rows were re-recorded.* (c) An
  empty `deep` slot kept the `cloud` class and standard's address, so when a fast tier failed with no key set,
  standard was tried twice and the second try was reported `via: "cloud"`, checked against the cap and counted
  as cloud tokens. *Fixed 2026-12-14 (the owner's answer): `orderFor` keeps an empty slot only as a "not
  configured" note, never sent, so standard is tried once; the rows for a fast tier with no key were
  re-recorded. An empty slot also never takes a class less strict than standard's.*
  (d) Still keyed on the name, outside M1.1's files: `cloudStatus` in `src/server.ts` (display) and the
  thinking switch in `src/llm.ts` (`isCloud`, M1.7).
- **M1.2 [Fable, M]** Close the ways round the router: the direct client in `src/meetings/extract.ts`,
  spoken replies in `src/senses/voice.ts`, image generation, vision, and embeddings in `src/memory/rag.ts`,
  which today embeds private text at whatever address it is given.
  *Built 2026-12-13 (Fable). Every direct call now asks the same `mayCarry` as the router, with the class of
  its address: `endpointClass` in `src/providers.ts` (since M1.15 B2, 2026-12-14, by the address alone, with
  home names looked up at start: no longer local for being a declared-local provider's host; anything else,
  and an address that does not parse, is cloud), applied by `guardAddress` in `src/tiers.ts`. Embeddings: `getEmbedder(rail)` takes a sensitivity;
  memories without `cloud_safe`, meeting text, project and inbox chunks and every recall query are private, and
  a cloud `EMBEDDINGS_URL` gives them no embedder, so the row is stored without a vector and recall uses
  keyword search; nothing is sent. Speech: `speak()` cannot tell what a reply holds, so it is treated as
  never-leaves and a cloud `TTS_URL` is refused. Images: the prompt is as private as its run (`runs.private`,
  the project's mark; no run is private), checked against `IMAGE_URL` or `COMFY_URL` before anything is sent.
  The extraction knob: a cloud `MEETING_EXTRACT_BASE_URL` is refused before its `try`, logged once, and the
  standard tier is used. Vision already went through `route()`. Calls that carry no content are left as they
  are: the TTS health check, the image `/unload` and ComfyUI `/free`, `model-probe.ts`'s `/models`. Today's
  install is unchanged (every such address is loopback or the LAN). Proof: `test/rail-bypasses.test.mjs`.
  Left: none of these carries a `kind` M1.10 could accept beyond the fixed ones used here (`embeddings`,
  `speech`, `images`, `meetings`); M1.10 decides whether those are the kinds it records.*
- **M1.3 [Fable, L]** What a pinned run may put in a tool's arguments. Today the pin governs model calls
  only, so a private run can send text out in a search query, a page address or a remote MCP call. Any tool
  that declares outgoing text to a destination that is not local is checked when the run is pinned.
  Decide per tool: refuse, ask, or allow. D17 waits on this.
  *Built 2026-12-14, log-only (the owner's answer: ask). `src/outgoing-rail.ts`: every tool declares where its argument
  text goes, in one table (`OUTGOING`; an MCP tool carries `Tool.outgoing`, a remote server's address or `none` for a
  local one), and `test/outgoing-rail.test.mjs` fails on a tool that does not. The broker asks after the budget: a
  pinned root run whose call sends text somewhere neither local nor the host of a provider accepted for every kind it
  holds (never when sealed) is queued in a chat, past auto-approval, trust and pre-approval, with every field whole on
  the card; any other run is refused with a reason the model can work around. Undeclared counts as every string to
  somewhere unknown. Exempt: pushes (B6), `generate_image` (its own rail), Instagram (approved word for word). Behind
  `OUTGOING_ENFORCE`, the `.env` value only: the D3 dial of that name was already On here and would have skipped the
  log-only week. Off, each would-ask or would-refuse is a row in `outgoing_asks` (field names and lengths, the run's
  kinds, never the text); `npm run outgoing` and `GET /api/outgoing-asks` read it. Left: the owner reads a week of the
  log, chiefly how many asks the profile alone causes (C7 pins nearly every chat, so enforcing would ask on nearly
  every search), decides whether some destinations are allowed, then sets `OUTGOING_ENFORCE=true`; D17 can proceed
  after that review. Not covered: what a pushed commit holds (`git_write` declares the branch only), what a local MCP
  server or a declared command reaches on its own, and Google's own services get no exemption (a Gmail search or a
  calendar title from a pinned run asks), for the owner to weigh from the log. Found on the way: the study tools ask
  a model whose privacy follows the topic, not the run's pin, so they are declared as going out (and over-ask for a
  topic in a project) until `src/study/roles.ts` takes the run's rail. Bluesky and Threads text is no tool's argument
  (a person writes it on a screen), so it is outside this rail.*
- **M1.4 [Fable, M]** A "never leaves" mark on a project, covering its meetings and sources, which no
  acceptance unlocks. Every project you have starts marked. Without this, D3 would send workplace meetings
  to a cloud provider, because there is no workplace flag in the code today.
  *Built 2026-12-13 (Fable). `projects.never_leaves`, `INTEGER NOT NULL DEFAULT 1`: every existing project is
  marked by the default, and so is every new one (a project is where work material lives; unmarking is one
  click). Read through `projectNeverLeaves`, which fails closed (anything but 0, or a deleted project, is marked).
  The rail: `neverLeaves` is a flag beside the sensitivity (`Carrying` in `src/providers.ts`), not a third word,
  and `mayCarry` refuses it at any non-local target before acceptance is asked, so no M1.10 record unlocks it
  (`test/never-leaves.test.mjs` stubs acceptance to yes). `route()` takes `neverLeaves`. A run in a marked project
  is sealed (`pinRun(root, { neverLeaves })`, `railFor` in `src/sensitivity.ts`) and the agent loop's calls carry
  the flag; so do meeting extraction, the coach, the whisper, the meeting-questions study pass, a project thread's
  title and summary, and every embedding of a marked project's meetings, sources and chunks. Changing the mark is `POST /api/projects/:id/never-leaves {on}`, behind the dashboard
  token; `updateProject` has no field for it and no tool calls the setter (test/architecture.test.mjs).
  Left: (a) the UI: a switch on the project screen (web, Mac, iPhone), saying what it covers and that it is on
  by default, with `never_leaves` already in `GET /api/projects`. (b) The holes that were closed only because
  nothing was accepted are shut (2026-12-13, Fable, before M1.10; `test/seal-holes.test.mjs`): `privateOutput`
  now returns a mark (`{ kinds, neverLeaves }`, `PrivateMark` in src/types.ts), so `meeting_list`, `read_file`,
  `list_dir`, `search_files`, `knowledge_search`, `knowledge_claims` and the study tools seal a run outside the
  project when what they read is a marked project's (a listing or a search with no project named seals when any
  project or meeting in reach is marked: the results are not known when the mark is decided); `memory_recall` and
  `find_past_output` add the seal of what they actually returned (`src/tools/add-to-pin.ts`), and
  `conversation_detail`/`recall_output` inherit the past run's. A thread and a run record the pin's kinds and seal
  (`conversations.pin`, `runs.pin`; a pinned row from before reads as sealed, unknown kind). A memory carries the
  seal of the run that wrote it (`memories.sealed`, NULL = sealed, so every older private memory is sealed), and
  recalling one seals the run. Reflection, dispatch, the summary, retro, rewrite and the two knowledge passes are
  sealed always, the judge's private branch (and so the critique) too: LEARNING invariant 4 in code. A meeting filed
  under no project is sealed (`meetingNeverLeaves`); filing it under an unmarked project is what lets acceptance
  reach it.* The switch is on each project's Settings tab on web, Mac and iPhone
  ("Never leaves this machine", 2026-12-13; the Swift builds compile, not yet run on a device).
- **M1.5 [Fable, L]** The ordered list (PLATFORM section 7, "Several providers, in order"): the router
  takes the first eligible, available provider and moves down when one is at its limit. Tests first: private
  content with a cloud-only tail is refused and never rerouted; a run that becomes private mid-way moves to
  an eligible provider; a switch happens only at a step boundary and does not change the system block; a
  token cap stops the run and is not a fall-through; your `.env` yields today's order.
  *Built 2026-12-13 (Opus). `orderFor` in `src/router.ts` makes a role's list from the `.env` providers in the
  order the router always tried, and `walkProviders` walks it: each leg must pass `mayCarry` (no eligible leg is
  a `RailRefusal`), a provider cooling down or broken (`src/provider-state.ts`) is passed over without a request,
  one whose cool-down has ended is probed by one request, and a failure moves down. A run that moved carries
  `stayOn` (`RouteResult.stayOn`, held per run in `src/agent.ts`) and starts there at its next step, unless the
  rail now refuses it, and goes round to the top of the list if that provider fails (a re-ask one role up never
  clears it); a new run starts at the top. Every answer records its provider: `llm_calls.provider`, and
  `runs.served` gains `provider` and `firstChoice` (who was first, and why not: `cooling` with `until`, `broken`,
  `failed`, or `moved`), the data for the quiet line. Caps count per provider from that column; the `.env` cloud
  provider still counts its older rows by `tier = 'deep'`. Proof: `test/provider-order.test.mjs` (the five
  claims), `test/provider-stay.test.mjs` (the agent loop carrying it), with `test/routing-table.test.mjs` unchanged. Behaviour changes: a classified limit is no longer
  retried in place; a fast-tier run whose fast server failed stays on standard for the rest of the run.
  Left: (a) the empty `deep` slot wart (M1.1 (c)): *fixed 2026-12-14 on the owner's answer; an empty slot is a
  "not configured" note in the list and is never sent to, so standard is tried once (rows re-recorded).* (b) Lists beyond `.env` (a second cloud provider, a per-home
  order) need the provider registry and M1.11's screen; `ProviderId` is still the four `.env` names. (c) Not
  built from PLATFORM section 7: one model lease at a time across a switch, skipping a provider whose context
  is too small for the thread, and the one push when the whole list is exhausted during unattended work.
  (d) Settings: `providerStates()` and `clearProvider(id)` in `src/provider-state.ts` are ready for an API route
  and M1.11's screen (each provider's state, when it comes back, and a "fixed it" button for a broken one).*
- **M1.6 [Fable, L]** Limits and cool-downs. `src/llm.ts` treats a 429 as transient and the streaming path
  drops the headers, so first carry the status, headers and error code through `LLMError`. Then the table
  per API kind, built from recorded real answers: rate limit with a reset (cool down until then), rate
  limit without (a doubling wait with a ceiling, one probe), quota or billing with no reset (broken until a
  person fixes it), overloaded (retry here). Every boundary tested against the recordings. *First half done
  2026-12-13 (Opus): `LLMError` carries `status`, the rate-limit headers (`limitHeaders`) and the provider's error
  code (`errorCode`) from the streaming, plain and SDK paths; nothing decides on them yet, and what is retried is
  unchanged (`test/llm-error-facts.test.mjs`). Left: recording real answers from each provider (needs keys, so
  yours), then the table and the cool-down state, which belong with M1.5's ordered list.* *Table and state built
  2026-12-13 (Opus), with M1.5: `src/limit-table.ts`, one table per API kind (`openai`, `anthropic`,
  `openai-compatible`, `local`, from the provider's address), every row `source: "docs"`. Rate limit: cool down
  until `retry-after(-ms)` or the reset of the limit actually hit (`x-ratelimit-reset-*` durations,
  `anthropic-ratelimit-*-reset` times), held to between 1 s and a day; with no reset, 30 s doubling to 10 minutes,
  one probe. Broken: 401, 403, a wrong model name, OpenAI's `insufficient_quota`, Anthropic's 402
  `billing_error`, OpenRouter's 402; told once a day per provider through `notify`, cleared only by
  `clearProvider`. Retry here: 5xx, 529, network. Anything else is today's handling with no state. A local
  provider is never cooled or broken. State is in memory per process (hub mode later). Proof:
  `test/limit-table.test.mjs` runs each answer in `test/fixtures/limit-answers.json` through the real error
  path. The rows were written from memory of those pages and not re-read against them. Left: record real answers (yours: a 429 from each key, an exhausted quota if one can be had, a wrong
  model name) into that fixture as `"source": "recorded"`, and change a row only where one disagrees.*
- **M1.8 [Opus, L]** The Anthropic adapter (D10 decides SDK or `fetch`): streaming, the stable system block
  as a cached prefix, per-turn context after the history, cache reads and writes recorded in `llm_calls`, a
  refusal treated as an answer. Tools stay JSON in the text. Tested against a recorded stream.
- **M1.9, continuing** Built 2026-12-14 (archive, same label). Left: a run whose first provider is already the
  cloud (a `deep` run) still holds the model-host slot for its whole run, since only a run that moved frees it;
  `depth` still counts a run that gave its slot up and `paused` leaves out person-lane returns; embeddings and
  image generation run without the slot after a give-up, so they can overlap another run's model call; a wait
  inside the router mid-step counts against the time budget, and the boundary take-back that keeps it out is not
  proven by a test; this changes live behaviour on a host with a cloud key, with no switch.
- **M1.11 [Opus, M; You build]** The list on screen, all three clients: order the providers, see each one's
  state and when it comes back, accept or withdraw a provider per kind of content, and the one quiet line
  in a thread when the first choice did not answer. *Started 2026-12-13: `GET /api/providers` and
  `POST /api/providers/:id/clear` (`src/provider-view.ts`: each provider's class, model and host, never a key, its
  state, and each role's order for ordinary and private work), and Settings → Models on the web, which shows them
  and clears a broken one. Built 2026-12-13, compile only, not yet run on a device: Settings → Models on the Mac and iPhone
  (`ModelsSettingsView`) and the quiet line beside "Local"/"Cloud" on a reply there (web: from
  `runs.served.firstChoice`, "first choice at its limit"). Acceptance per kind, built 2026-12-13: under each cloud
  provider, six switches with the date each was turned on, saying what never goes whatever is on (a marked
  project, an unfiled meeting, reflection and the learners), on the web, Mac and iPhone; checked on the web
  against a scratch copy of `policy.json` (the Swift screens compile, not yet run on a device). The "Private" column of the order table lists where private work goes with nothing accepted; it
  does not yet show a kind that is. Left: ordering providers from the screen (needs the provider registry beyond
  `.env`).*
- **M1.14 [Opus, M; You run]** The answer-key and injection evals take a provider. You run them on the Mini
  and against one cloud model; the results go in `docs/MODELS.md`.
- **M1.15 [Fable, M]** Security and privacy read of M1: every way text leaves, by class and acceptance.
  *Read done 2026-12-13; fixed in the same change, each with a suite that fails on the code before it:
  **A1** every tool now states `privateOutput`, `false` included (`test/tool-marks.test.mjs` fails on a tool that
  leaves it out); the unmarked ones are marked: `mac_control` by action (calendar, or reminders as unknown),
  `look_at_file`, `run_command` and `git_status` by `pathMark` (so a build always pins its run, kind files),
  `digest` (memories + unknown), `task_list` (meetings + unknown, sealed while a project is marked or a meeting
  sealed), `state_get`, `recipe_use`, `recipe_list`, `browser` (unknown), `style_for` (mail); the digest no longer
  quotes sealed memories, failed sealed runs, their errors or their confirmations; the critique reads the run
  tree's recorded pin and `privateOutputTools()` instead of a hand-kept list. **A2** the subagent frame and
  write_file's default folder are per run (AsyncLocalStorage), and a delegation from a run whose frame is not its
  own is refused for a unit, or replaced with a fresh top-level frame for a top-level run
  (`test/subagent-frame.test.mjs`). **A3** with no token, a change comes only from the dashboard's
  own origin, port included; CORS answers only that origin; accepting a provider also refuses a request with no
  Origin, so the apps need a token to do it (`test/http-guard.test.mjs`, `test/dashboard-auth.test.mjs`).
  **B1** an acceptance records the provider's host and a mismatch reads as off; the GET answers `host` and each
  kind's `acceptedHost` (web, Mac and iPhone still to show "accepted for another address"). **B3** the notify
  judge gets the run's rail. **B4** write_file refuses `POLICY_PATH` and `MODES_PATH` where `.env` puts them.
  **C1** kinds or never-leaves imply private in `mayCarry`. **C3** (part) a provider's code is bounded to a word, and a
  failed run's push no longer quotes a model failure. The error messages themselves are unchanged (the routing
  table pins them), so the run's note and the digest's failed-runs line still quote up to 100 characters of what a
  server answered; left with B6, which decides what a push may carry. **C4** no redirects on the model
  clients and direct endpoint fetches. **C5** the rail's files are on the protected list.
  Open, for the owner (one line each, with the read's recommendation):*
  - **Owner's answers, 2026-12-14:** B2 yes, the class follows the address. B5 snapshot and restore
    `POLICY_PATH` around every command (no signing). B6 leave pushes as they are: the owner accepts that APNs
    carries their text. B7/M1.3 go ahead: a pinned run's outgoing argument is *asked* (confirmation queue,
    showing the exact text), log-only first behind `OUTGOING_ENFORCE`. C7 both `profile.md` and earlier
    images' descriptions are private, each with a kind. The empty `deep` slot is fixed (standard is tried
    once). C2, C6, C8, C9 and C10 are not yet answered.
  - **B2** a provider's class follows the setting, and its host is then trusted for direct endpoints (a cloud
    `FAST_LLM_URL` makes that host's embeddings "local"; dotless names, `.local`/`.internal` and 100.64/10 class
    as local unresolved). Recommend: class follows the address, and resolve direct-endpoint names before trusting them.
    *Built 2026-12-14: `addressClass` in `src/providers.ts` decides the class of `LOCAL_LLM_URL`, `FAST_LLM_URL` and
    `VISION_LLM_URL` and of every direct endpoint, with no trust in a provider's host. Local: loopback, RFC 1918,
    link-local, ULA, CGNAT (Tailscale) IP literals (IPv4-mapped included) and `localhost`; a bare or
    `.local`/`.lan`/`.home`/`.internal`/`.home.arpa` name only if `dns.lookup` at load (tiers.ts, top-level await, 2 s
    timeout, cached until restart) found every address local; anything else, a failed lookup and an unparseable
    address are cloud. `OPENAI_API_KEY`'s provider stays cloud on any address. A cloud-classed model-host provider
    gets no acceptance, so a private request with nothing local for its role is a `RailRefusal`; the boot warning
    says so. Proof: `test/providers.test.mjs` (the ranges, the lookup with a stand-in resolver),
    `test/rail-bypasses.test.mjs` (a cloud `FAST_LLM_URL` no longer vouches for its host's embeddings),
    `test/routing-table.test.mjs` (the cloud-address rows re-recorded: `via: "cloud"`, private refused).*
  - **B5** `run_command` in another repo runs code the agent can edit, which can write the live `policy.json`
    (and so acceptance). Recommend: snapshot and restore `POLICY_PATH` around every command, or sign the record.
    *Built 2026-12-14 (snapshot and restore, no signing): `keepingLiveFiles` in `src/protected-paths.ts` holds the
    bytes (or absence) of the live `POLICY_PATH`, `MODES_PATH`, `PROFILE_PATH`, `GOALS_PATH` and `MEETING_MOVES_PATH`
    before a command and, after it (thrown or timed out too), puts back any it changed, created, removed or relinked:
    temp file plus rename, mode 0600, the changed copy kept under `data/put-back/` beside the policy, a line in the
    tool's result and the server log. One baseline is shared while commands overlap. Wraps run_command, every
    git_write verb (hooks) and scaffold_ios_app's XcodeGen run (`keepingLiveControl` in `src/tools/run-command.ts`).
    Proof: `test/live-control-files.test.mjs`. The in-process writers (`setAcceptance`, the dials,
    `applyProposal`) call `liveFileWritten`, which makes their write the new baseline, so a person's click made while a
    command runs is kept (a revocation mid-build stays revoked; tested). Left: `agents/` and `settings/` are covered only for a command inside a checkout; a process
    the command leaves behind can write after the put-back.*
  - **B6** pushes carry run summaries, digest text and notify bodies to APNs with no rail. Recommend: a generic
    body plus an in-app fetch when the run is pinned or sealed.
  - **B7** (= M1.3) tool arguments leave unchecked: search queries, `web_read`/`browser` URLs, remote MCP
    arguments, `site_audit`, weather place, social text. Recommend: do M1.3, starting with `OUTGOING_ENFORCE`.
  - **C2** a pin is added only on `executed`, so a private tool's error output, and a queued call's result after
    approval, pin nothing. Recommend: pin on any output from a private tool, and on the resumed approval run.
  - **C6** `deniedContext` puts past denied targets (paths, names, URLs) into every system block, unpinned.
    Recommend: drop targets from private runs, or pin a run that carries them.
  - **C7** `profile.md` and earlier images' descriptions go to the cloud on unpinned deep runs; neither is one of
    the six kinds. Recommend: decide; if private, give them a kind and pin. *Built 2026-12-14 as answered: kinds
    `profile` and `pictures` (not "images", the image-generation service name) in `src/source-kinds.ts`; a run whose
    system block holds the profile, or whose context holds this turn's or an earlier image's description, starts
    pinned with that kind, and `look_at_image` declares `pictures`. The prompt is unchanged; only the pin is new. Web,
    Mac and iPhone list the kinds the server sends, so both appear on Settings → Models with no client change
    (`test/c7-profile-pictures.test.mjs`). Consequence: nearly every chat is now pinned, so `deep` runs go local unless
    the profile is accepted, memories from chats are no longer cloud-safe, and critiques stay local.*
    *Built 2026-12-14, memory kinds (the owner's follow-up): the consequence above also made every recalled chat
    memory work context, so drafts went to a local file instead of Gmail. A memory, and a review card on its way to
    being one, now records the kinds its run held (`kinds` on `memories` and `lesson_proposals`, written by reflection,
    critique and the review path). Recall pins with those kinds instead of `memories`, and marks the run work-private
    only when one carries work context: no kinds recorded, or any kind but `profile` and `pictures`
    (`PERSONAL_KINDS`, `isWorkContext` in `src/source-kinds.ts`). A thread summary takes its thread's pin (kinds and seal, merged
    across every run; `src/memory/summarize.ts`), so a chat that held only the profile is summarized as `profile`,
    unsealed; a thread with no pin stays as before. Old rows, `memory_save` and the other writers record none, so they
    behave as before; a person's fix or "never use for the cloud" drops the record
    (`test/memory-kinds.test.mjs`).*
  - **C8** private calls with no kinds (coach, whisper, thread summary, styles, profile) can never be opened by
    acceptance. Fails closed; recommend tagging their kinds when a person wants them in the cloud.
  - **C9** `applyProposal` writes `policy.json` without an atomic rename and through symlinks (promote.ts).
    Recommend: share `src/acceptance.ts`'s writer.
  - **C10** heads-up travel and flight watchers send calendar addresses and flight numbers to TomTom and
    AeroDataBox outside the rail, by design. Recommend: record it in `docs/ROLLOUT-heads-up.md` as such.

- **M1.16 to M1.19** done 2026-12-14 (archive, same labels). Left from them: move M1.14's cases onto the
  `npm run eval:prompts` harness; record a baseline per model on the Mini and run it nightly; a case that shows
  failing on old wording needs the old prompt from git, not a copy. You run `npm run ab` on the Mini for the
  `TOOL_DOCS_MODE` and LP6 decisions (`docs/MODELS.md`, about 45 minutes with `--cache cold`). Context windows:
  the Providers screens (web, Mac, iPhone) do not show `contextWindow` yet, and the 16,384-token floor rejects a
  truthful 16k or 24k window; revisit it once `core` is the default. Also: eslint covers only `web/`, so `src/`,
  `scripts/` and `test/` are typechecked but not linted.

### M2. Homes: everything one person owns, under one folder

- **M2.1 [Fable, L]** The paths gate and the environment. One module derives every path from
  `AGENTSPINE_HOME`; the existing per-path variables still win; with nothing set, every path is today's. It
  covers the ones with no override now (`goals.md`, `inbox-rules.md`, `watch-list.md`, `images/`,
  `backups/`, site audits, the `docs` fallback, `drafts/`, the token folder, the meeting audio) and `~` in a
  policy's folders. A spine told it is a member's reads no `.env` at all: it uses only what it was started
  with. Done when a test shows (a) unset equals today, path by path, (b) set means every path is inside the
  home, and (c) a member spine sees none of the owner's variables.
- **M2.2 [Fable, M]** Protection follows the home. `CONTROL_PATHS` and `isControlFile` name files relative
  to a checkout, so a home elsewhere would be unprotected. Protect the active home's control files by real
  path, and add `spine.db`, `settings.json` and `secrets/`. Add the rule that no tool taking a path or an
  address reaches anything under the data root outside its own home. Pin both.
- **M2.3 [Sonnet, S]** Replace the remaining root-relative and working-directory paths in files that are
  neither gate files nor pinned (`src/watcher.ts`, `src/tools/draft.ts`, the docs default in `src/server.ts`,
  `src/knowledge/runbook.ts`). `src/tools/site-audit.ts` has a pinned write site, so Fable does that one in
  M2.2.
- **M2.4 [Fable designs, Opus builds, M]** Paths stored in the database. List every column that holds an
  absolute path. New rows store a path relative to the home, in a form the previous commit can still read
  (D14's rollback), and old rows are read as they are. A test moves a home and reads everything back.
- **M2.5 [Opus, S]** The command-line tools take the home from the variable or a `--home` flag and say
  which home they acted on. The `package.json` script list is in the parity test.
- **M2.6 [Fable decides, Opus builds, M; You build]** `/images/*` moves behind the same guard as the API.
  Web image tags, the two apps and any push that carries an image address change together.
- **M2.7 [Opus, M; Fable reads]** The exit test: two spines, two ports, two homes, and nothing crosses.
  A thread, a memory, a file and a schedule made in one are invisible to the other; the second spine holds
  none of the first one's keys, tokens or Chrome; a `file://` or loopback address is refused. This is crude
  multi-user with no hub, and the first place a leak would show.
- **M2.8 [Fable designs, Opus builds, M; You rehearse]** `migrate-home`: dry run, space check, stop the
  service, back up the database, move, write a manifest, `--undo`. Rehearsed on a copy of your database.
  When the Mini adopts a home is D14.

### M3. Seams: one way in, and a switch for each feature (no files move)

- **M3.1 [Fable, L]** The host contract, written into PLATFORM section 9 and as types: what a feature may
  register, in what order, what happens when one throws at start, and the two context hooks with the rule
  that keeps the prompt prefix byte-stable. Reviewed before M3.2 starts.
- **M3.2 [Fable, then Opus, then Sonnet, XL]** The route table. Fable writes the dispatcher: the auth check,
  the narrow-token special cases and the routes served before auth are interleaved in `src/server.ts` today,
  and they stay first, single and unchanged. A one-off script lists today's routes from the if-chain into a
  fixture. Opus moves the first two areas into `src/routes/<area>.ts` with no handler body changed; Sonnet
  does the rest to the same pattern and touches nothing above the handlers. Judge: the fixture matches, and
  every existing route test passes untouched.
- **M3.3 [Opus, M]** The job registry: the sixteen `setInterval` calls in `server.ts` become named jobs
  with an overlap guard and a line each in `/api/status`, intervals unchanged. The two that start at module
  level (`src/stall.ts`, `src/events.ts`) are listed and left.
- **M3.4 [Fable, L]** Tools register through the host. `src/tools/index.ts` is a gate file and its order is
  the prompt's order, so order and descriptions are preserved exactly and a duplicate name is refused. The
  tool names hard-coded in `agent.ts`, `harness.ts`, `decision-card.ts`, `tool-docs.ts`, `plan.ts`,
  `undo.ts` and `builds.ts` become facts a tool declares about itself.
- **M3.5 [Fable, L]** Hook points in the gate files: `src/runner.ts` stops importing heads-up dates,
  learning, recipes and projects by name; `src/broker.ts` stops importing learning's friction log. The
  prompt snapshot must be byte-identical before and after.
- **M3.6 [Opus, M]** Hook points outside the gate files: `today.ts`, `overview.ts`, `digest.ts`, the
  `prune()` in `server.ts`, the internal key prefixes in `src/memory/store.ts`.
- **M3.7 [Opus, S; Fable does the gate lines]** Shared helpers leave feature folders: the SSRF-safe fetcher
  (`src/headsup/research/net.ts`), quiet hours (`src/headsup/prefs.ts`), the secret-shaped-value check
  (`src/recipes/store.ts`). The one-line import change in `src/outgoing.ts` is Fable's.
- **M3.8 [Fable designs, Opus builds, M]** Migrations with a version table. Today's `CREATE` and `ALTER`
  sites are the frozen baseline. Steps add and never rewrite, so the previous commit can still open the
  database. A non-empty set backs up that file first, and `update.sh` restores that copy when it is asked
  to move to an older commit.
- **M3.9 [Fable, M]** Settings per feature: one JSON file per plugin, `settings/<id>.json` in the home,
  checked against the schema the feature declares, changed from a person's click and by no tool; its secrets
  in `secrets/<id>.json`, never in the settings file (PLATFORM section 9, "Settings"). Guard floors and
  feature ceilings (the `.env` rule in `src/modes.ts`) stay in the environment in solo mode and in
  `instance.json` in hub mode, never in these files. In solo, existing variables keep working and the file
  wins where both are set. *Started 2026-12-13 (by Opus, at your request): `src/settings.ts`
  (`defineSettings`, read once, a broken file throws), `settings/` a control folder for `write_file` and
  `keepingProtected`, `test/settings.test.mjs`; `social` moved first, to `settings/social.json`
  (`showHost`, `showName`). Its gate edits want a Fable read: `src/tools/write-file.ts`,
  `src/protected-paths.ts`, `test/architecture.test.mjs`. Then the loader took numbers, switches, lists and
  maps, and five more features moved what they know about the person: `weather` (`defaultLocation`, which
  Heads-up's restaurants read too), `headsup` (calendars, home, leave buffer), `checkin` (`pushDetail`),
  `meetings` (`selfNames`, `corrections`) and `voice` (wake word, aliases, sounds-alike, TTS voice and
  speed). Each has an example file that the suite loads under its feature, and `npm test` points
  `SETTINGS_DIR` at an empty folder so a suite never reads the machine's own files. Deliberately left in
  `.env`: the `WEATHER_ALERT_*` thresholds (set to the weather service's levels) and every rollout switch.
  Then the one writer (`saveSettings`, owner-only, through a fresh name renamed into place, a broken or
  symlinked file never written over), secrets per feature (`src/secrets.ts`: `secrets/<id>.json` in the
  config folder beside the tokens, owner-only, refused if others can read it, never returned by the API; Heads-up's
  two provider keys moved first, its call budgets to its settings), `src/feature-settings.ts` listing every
  feature, and `GET /api/settings`, `POST /api/settings/:id`, `POST /api/settings/:id/secrets`. A save applies at
  the next restart. Then the form, Settings → Features on web, Mac and iPhone (the Swift builds compile; not yet
  run on a device). A Fable review the same night fixed a case bypass in `isControlFile` (on this
  case-insensitive disk `write_file` accepted `POLICY.JSON` and `Settings/social.json`), added a read deny for
  `.env`, SECRETS_DIR and the config folder to every file-reading tool, closed a `constructor`-key hole in both
  writers, and made `keepingProtected` remove a symlink planted in place of `settings/` or `agents/`.* The browser
  tool and `web_read` could open the dashboard itself (empty `navigateAllowlist`, `?token=` accepted, a "Save"
  click not a risky word); both now refuse its port on any of this machine's names and addresses, and the public
  address, before opening and after a redirect (`src/dashboard-address.ts`). Open from that review: a form save
  made while a declared command runs is put back like a `modes.json` change, and `keepingProtected` guards only
  the checkout a command ran in.
  Left: the core's own per-person
  values (`NOTIFY_ON_*`, `CONFIRM_*_AFTER_MIN`, `CHAT_AUTO_TITLE`, `MAC_BANNER`), which want a
  `settings/core.json` that M3.9 as written does not cover.
- **M3.10 [Fable, L]** The switch. A home has a list of features that are on; a feature that is off
  registers nothing, so its tools, routes, jobs and menu items do not exist in that spine. The list is a
  control file. Changing it restarts the spine. With everything on, the parity test matches.
- **M3.11 [Opus, M; You build]** `GET /api/capabilities`, and all three menus show only what is on. On the
  web, one registry replaces the four hand-synced edits. The shared menu fixture gains an "available"
  column.
- **M3.12 [Fable, M]** The architecture test learns layers: the core may not import a feature, a feature
  may not import another's internals, with today's violations in an allowlist that shrinks. A home with
  every feature off still chats, remembers, reads files and the web, schedules and asks for approval;
  `npm run check:core` proves it and records the size of the base prompt.
- **M3.13 [Sonnet, S; You decide D24]** Base or optional: each feature says which it is, a new install starts
  with the base on, and the first install keeps everything it has on.

### M4. The hub

- **M4.1 [Fable, M]** The hub and spine protocol and its threat model, written (PLATFORM sections 5, 6, 8,
  14). It includes the fence round the lock-screen routes: a sessionless request is forwarded only for two
  exact method-and-path shapes, only with a narrow token, marked "approval only", and the spine then accepts
  nothing else on it. Today's `server.ts` falls through to the general token there, which the hub would be
  supplying.
- **M4.2 [Fable, L]** Accounts and sessions in `src/hub/`: scrypt, hashed session tokens, cookie flags, the
  origin check, per-account throttling, the setup code, invitations, resets. Tests first for every boundary.
- **M4.3 [Fable, M]** Importing your dashboard token as a legacy device token, so your iPhone, Mac, share
  extension and desk device keep working unchanged. Pairing for new devices is M5.2.
- **M4.4 [Fable, L]** The proxy: it picks the spine from the session, strips any header a client could use
  to pose as the hub, and passes plain requests, event streams with no buffering, range requests for meeting
  audio, and uploads. Tested against a fake spine.
- **M4.5 [Fable writes the environment, Opus the rest, M]** The supervisor: start each home's spine with the
  explicit environment from M2.1 and its time zone, health check, restart with backoff, stop cleanly for an
  update, one log per home. `update.sh` and the LaunchAgent learn to restart the hub and every spine.
- **M4.6 [Fable, L]** The instance ceiling: its own deny-by-default function (not `narrowPolicy`, which
  passes unlisted keys through). A key the ceiling does not grant is dropped. Browser mode becomes a policy
  key, forced to headless with a profile in the home for members. Host-bound tools go to named homes. The
  private-address rule is enforced inside Chrome on every request and redirect. Local-program MCP servers
  and host-screen notifications are owner-only.
- **M4.7 [Opus, M; Fable reads; You decide D20]** Members as their own system users, where D20 says so:
  the supervisor starts a member's spine under that user, the home's files belong to it, and the install
  step that creates it. Linux first.
- **M4.8 [Opus, M; You measure]** Who goes next on a shared model, kept simple: one arbiter in the hub, a
  person before background, round-robin by home, yield at a step boundary. Tests first for the ordering.
  The hub also holds the cool-down for a shared key, so M1.6's state is shared. You measure chat latency on
  the Mini with a second home running a schedule.
- **M4.9 [Fable designs, Opus builds, L]** Google per person: sign-in through a hub callback in place of
  loopback port 4477, read and write tokens in the person's home, scopes that never widen. Known limits to
  record, not solve: the owner's Google client needs a registered HTTPS address, and an unverified client
  in testing mode may issue tokens that expire in days (from memory; check Google's current rules first).
  Without this, a second person has no mail or calendar.
- **M4.10 [Opus, M; Fable reads]** Push through the hub: the hub holds the instance's key and sends; a home
  keeps its device rows, quiet hours and caps; the payload carries the home id.
- **M4.11 [Opus, L; Fable reads]** Administration and web sign-in: the sign-in and setup pages, people,
  invitations, devices, which features exist here, providers, the ceiling, instance status. The session
  cookie replaces `as_token` and `?token=` in the page. No route returns another home's content, and a test
  says so for each one.
- **M4.12 [Opus, M]** Usage per home and per provider, summed from what each spine reports, and an instance
  cap for a shared key.
- **M4.13 [Fable, S]** The hub's command line: start it, add or disable a person, reset a password, run a
  spine command as a named person. Small, but it is credential handling and acting as someone.
- **M4.14 [Fable, M]** Security read of M4. The injection eval gains multi-user cases: content planted in
  one home must not cause any read of another, by a path, an address, the browser or a connector.
- **M4.15 [You]** A second person on the Mini, with the hub on its own port and your install untouched.

### M5. The three clients

- **M5.1 [Opus, M]** The familiarity audit: what people coming from ChatGPT and Claude Code rely on in a
  chat screen and a run view, what AgentSpine has under another name, what is missing. A table, one row
  per behaviour, with a verdict. It also reads Dots and Muse for proactivity and integrations, as section
  12 read Duet; neither has been read yet.
- **M5.2 [Fable designs, Opus builds, L; You build]** Device pairing: a short code and a QR on the web, a
  pairing screen on iPhone, Mac and the share extension in place of typing the token, scoped tokens,
  revoking one device. The offline cache is keyed by server and account. From t3code (`docs/internals/05_remote.md`, `apps/web/src/hostedPairing.ts`,
  `packages/tailscale`): the pairing secret travels in the URL fragment, never reaching a server or proxy log,
  and is stripped from history; the app checks the address answers as this install before sending a token; a
  token paired over HTTPS is never sent to a plain HTTP address; a device unused 30 days pairs again; a failed
  renewal does not drop a working event stream; the QR address comes from `tailscale status --json`, with a
  check that `tailscale serve` is on.
- **M5.3 [Opus, XL; You build]** Build what M5.1 finds, all three clients, with the `ui-component-libraries`
  skill and AgentSpine's own look: the chat-first layout, Stop, the collapsed steps of a run, slash
  commands, shortcuts where there is a keyboard. The opening screen becomes a per-person setting (D16).
- **M5.4 [Fable, M]** The two familiar controls that touch rules. Regenerate and edit-and-resend are offered
  only on a turn whose run changed nothing outside, and history stays append-only. An approval shown in a
  thread opens the full card (section 15's rule). "Always for this kind" is A2 and waits for that decision.
- **M5.5 [Opus, M; You build]** The generic surfaces for a feature with no screen of its own: a settings
  form from a schema, the dials, cards on Today. A starter set offered at first run if D18 says so.
- **M5.6 [Fable, L]** The web client installs to the Home Screen and receives Web Push (D6): keys made per
  instance, the payload encryption with `node:crypto` tested on the RFC's own vectors, push endpoints
  accepted only as HTTPS on public addresses, a service worker that handles a push and a tap and caches
  nothing private.
- **M5.7 [Opus, M]** The desk device pairs as a device with a narrow scope; firmware and server together.
- **M5.8 [Fable, M]** Security read of M5: cookie flags, what a QR code contains, deep links, where each
  client keeps its token, and each of M5.2's t3code points (fragment, address check, no downgrade, expiry).

### M6. Something people can download

- **M6.1 [Opus, M]** The release build: types stripped, the web client built, a version stamped, the tests
  run against the stripped copy (D11).
- **M6.2 [Opus, L]** First run in the browser: the owner, one person or several, find or enter providers
  and their order, a short answer-key check in the owner's spine, choose features, and one screen of what
  leaves the machine.
  *Started 2026-12-28: `npm run setup` finds a model server on this machine and points a new `.env` at it
  (`scripts/find-model-server.mjs`), and Today offers "Test local answer" until a model has answered once
  (`src/provider-test.ts`; also under each model in Settings → Models, web, Mac and iPhone). The browser cannot set a
  provider yet, since those are read from `.env` at start. Left for you: press it on the Mini and on a phone.*
- **M6.3 [Opus, L; You sign]** The macOS installer: Node, the server, the Mac app and the LaunchAgent.
  Developer ID signing and notarisation are yours.
- **M6.4 [Opus, L]** Linux and a container image (D7): which features are absent there, an optional layer
  for `ffmpeg` and speech, volumes, a health check, an example with a local model server.
- **M6.5 [Sonnet, M]** Platform gates: every macOS-only call checked against its feature's declared
  platforms, Chrome and `pdftotext` found and not assumed, and M0.9's Linux run green for the core and the
  portable features.
- **M6.6 [Fable scans, Sonnet prepares, M; You decide]** The public repository: one commit of the cleaned
  tree, a secret scan, the licence (D8), a security contact, bundle ids moved to a gitignored
  `Local.xcconfig` (it edits the `.pbxproj`, so it waits for your OK). This plan and `docs/archive/` stay
  out. These are section 11's two open items.
- **M6.7 [Sonnet, L]** The guides: solo on a Mac, a household on a Mac, a team on Linux, upgrading, running
  an instance. The README becomes a core guide plus a catalogue of features. Each one says plainly what
  the host owner can read.
- **M6.8 [Fable, S]** Updates: an optional version check that sends nothing about the install. It is a call
  that leaves the machine, so the label.
- **M6.9 [You]** Two clean machines, a Mac with no developer tools and a Linux box, each guide followed word
  for word.
- **M6.10 [Opus, M; You host]** agentspine.andrewhouser.me: the installer, release notes, the address the
  version check asks (M6.8), and the publisher's signed first-party bundles, so a base install can add an
  optional feature without carrying it.

### M7. Before anyone else relies on it

- **M7.1 [Fable, L]** A full security audit with the `security-audit` skill: sign-in, sessions, the proxy,
  separation between homes, feature loading, provider keys, push payloads, first run.
- **M7.2 [Fable, M]** A privacy read: every way text or audio leaves a machine, by provider class and
  acceptance, checked against what the first-run screen claims.
- **M7.3 [Opus, M; You host]** A week's soak with five synthetic homes on a Mini-sized box: memory, fairness
  on the shared model, schedules on time, pushes delivered. The numbers go in PLATFORM.md.
- **M7.4 [You]** The Mini moves to hub mode, if D14 says so, after the way back has been rehearsed on a copy.
- **M7.5 [You]** One real second person, and one person on cloud models only.

### M8. Other people's plugins: out of process, then a marketplace (after the first version; D4, D23)

PLATFORM section 9 has the design. Nothing in M0 to M7 waits on it, and it starts only once someone besides
you runs AgentSpine. These sizes are the least certain in this plan: M8.1 and M8.3 are new design.

- **M8.1 [Fable, L]** The manifest, `agentspine-plugin.json`: identity and hash, tools with their flags and
  tiers, the settings schema and secret names, network hosts, `core.*` requests, platforms, jobs. Written
  into PLATFORM section 9 with a JSON schema, and reviewed before M8.2.
- **M8.2 [Fable, L]** The runner: one process per plugin, its environment built (no `.env`, no tokens), MCP
  over standard input and output, its declared tools registered through M3.4 and nothing else, its jobs
  run by the spine, a crash or a hang ending that plugin only. The network list enforced in the container
  and with separate users (D20); on macOS shown at install and passed through the spine's proxy.
- **M8.3 [Fable designs, Opus builds, L]** `core.*` requests: the narrow ways a plugin asks for mail, an
  event or a file the person picked, each a broker call with its own policy check, the result pinning the run
  local like any `privateOutput` tool. Covered by the injection eval: a planted instruction in a plugin's
  output must not cause a `core.*` read it did not need.
- **M8.4 [Opus, M]** Install from a folder: a decision card showing the manifest, the hash pinned, an update a
  new card showing what changed, the installed list a control file, no tool able to install.
- **M8.5 [Opus, S]** Developer mode (D4): the owner's own in-process plugin, solo only, with a standing
  banner; a hub never offers it.
- **M8.6 [Sonnet, M]** The plugin kit: a template, a guide, and one example plugin with invented names,
  installed by M8.4 in a test.
- **M8.7 [Fable, M]** A security audit of the out-of-process kind with the `security-audit` skill, before
  M8.8.
- **M8.8 [Opus, M; You host and moderate]** agentspine-marketplace.andrewhouser.me: listings of
  out-of-process plugins only, each with its manifest, hash and source; installing from it is M8.4's card.
  Only after people other than a plugin's author have used M8.4 (D23).

### Later: not in the first version (D22)

Nothing above depends on these.

- **L1 [Sonnet, Opus and Fable by difficulty, XL]** Move each feature's files under `plugins/<id>/`. The
  switch in M3.10 already delivers the small core; this is tidiness. Clean ones first (`weather`, `boards`,
  `images`, the carousel), then `site-audit`, `clients`, `study`, `social`, then the tangled ones. Token and
  tool pins move as path edits only, with a Fable read.
- **L2 [Fable, XL]** `meetings` cut free of knowledge: the two-way import, 450 lines of routes, "volatile
  context goes last" kept under test, dictation no longer borrowing the meeting session.
- **L3 [Fable, then Sonnet, L]** `src/config.ts` split, the gate part kept and each feature's constants
  moved out.
- **L4 [Fable designs, Opus builds, L]** Connectors that need a sign-in (D17), after M1.3.
- **L5 [Fable, M]** Passkeys and one-time codes.

- **L6 [Fable designs, Opus builds, L]** One git worktree per build run, in a managed folder, so `git_write`'s
  `branch` never switches the branch under your own checkout and two runs on one repo cannot collide;
  `findRepo`, `fs-scope` and `run_command` treat the worktree as the declared repo. With it, each run's files
  are snapshotted as hidden refs (`refs/agentspine/runs/<id>/{start,end}`, untracked files included, never a
  commit on your branch), giving the build view an exact diff and undo a "restore before run N", queued as
  irreversible. (t3code: `apps/server/src/worktreesDirectory.ts`, `checkpointing/CheckpointStore.ts`.)
- **L7 [Fable designs, Opus builds, M; You build]** A secret given in chat that no model sees: a tool queues a
  private card, you answer it on a device, the value goes under `SECRETS_DIR` and the model gets only a
  reference, which configuration fields accept. Optionally an `op://` reader that shells out to 1Password's
  `op`. Today a token pasted into chat would reach the model and the transcript. (t3code:
  `packages/secret-provider-core`.)
- **L8 [You decide; then Fable designs, Opus builds, L]** AgentSpine as a read-only MCP server for an outside
  agent (Claude Code on your laptop), the caller counted as `cloud` under the rail with its own revocable
  token, each tool's access level in code and checked by a test, nothing writable at first. A smaller first
  step **[Opus, S]**: `npm run ask -- --wait` with exit codes for failed and needs-input. `docs/MCP.md` today
  says AgentSpine is a client only, which describes, not decides. (t3code: `docs/user/outside-agents.md`,
  `apps/server/src/mcp/McpToolAccess.ts`.)
- **L9 [Sonnet ports, Opus wires, M]** Dictation cleanup in code, no model call: a filler-word stripper and a
  fuzzy match to your own terms (soundex plus edit distance), under "a formatter never adds a word" and a
  deadline after which the raw text stands. Cases go into M1.16. No ONNX tagger, which would be a dependency
  and a 27 MB download. (t3code: `apps/server/src/speech/fillerWords.ts`, `customWords.ts`.)
- **L10 [Opus, M; Fable reads where audio goes; You build]** On-device transcription on iPhone with iOS 26's
  `SpeechTranscriber`, so dictated audio need not cross the LAN, with Whisper on the server as the fallback.
  Needs the deployment target checked. (t3code:
  `apps/mobile/modules/t3-voice-transcription/ios/AppleSpeechEngine.swift`.)

### Order, and where it can stop

M0, M1, M2, M3, M4, M5, M6, M7, in that order, and M8 after the first version. M1 touches the model layer and M2 the paths, so the two can
alternate task by task once M0 is done, but never two tasks on `src/config.ts` at once. M5.1 (the audit) can
be done any time. M6.1, M6.5 and M6.7 can start once M3 is steady.
The t3code items: M0.10 to M0.15 were built 2026-12-14; what is left of them is the "M0.10, continuing"
paragraph, your Xcode build for M0.11, and the M0.12-M0.15 leftovers above. M1.16 to M1.19 were built the same day; their leftovers are in M1. L6 to
L10 wait with the rest of Later.

Places it can stop and still be better than today:
- **After M0**: the remaining guards on your own install are closed, and the parity test exists.
- **After M1**: solo on any model, several in order, with the privacy rule enforced by code.
- **After M2**: two people can each run a spine by hand, on two ports, fully separate.
- **After M3**: the small core, each feature a switch.
- **After M5**: several people, signed in, on one address, with a screen a newcomer recognises.
- **After M6**: a download.
- **After M8**: other people's plugins, without their code reaching your tokens or your database.

### What could go wrong

- **It is too big.** 81 tasks before "Later", 24 of them large (counted before M3.13 and M6.10 were added
  and before M8, which is after the first version and adds eight, three of them large). The review's view was that the first draft
  (80 tasks) would not finish, and this is not smaller: moving files went to "Later", but the security work
  the review found took its place. What changed is the order (models first, each stage useful alone) and
  the stop points. Treat M0 and M1 as the commitment and everything after as a choice made at each stop.
- **It leans on Fable.** Fable leads 42 of the 81, up from 26 before the review, which moved the auth
  boundary, the ways text leaves, and the environment from Opus and Sonnet. Sonnet leads 6 and takes part in
  5 more (the bulk of the route move, M3.2, is Sonnet's). If that is too expensive, the honest lever is
  scope (stop after M1 or M3), not relabelling security work.
- **Separation is only as strong as the broker** while every spine is the same system user. M2.1,
  M2.2, M4.6 and M4.14 are the work, and D20 is the stronger answer.
- **Parity drifts.** The parity test and the prompt snapshot are the guard, their file is protected, and
  they still cannot see behaviour or Swift screens.
- **Going back to an older commit** gets harder once a schema version exists (M3.8, D14).
- **The Mini gets slower** when a second person's work competes for one model. M4.8 measures it; solo mode
  never pays it.
- **Swift cannot be checked here.** Every client task waits on your build, so M5 moves at your pace.
- **A cloud model behaves differently** from the small local one the prompts were tuned on. Profiles and
  the per-provider evals (M1.7, M1.14) are the answer, and may show real prompt work is needed.
- **"At its limit" is fuzzier than it sounds.** Providers report limits differently and some not at all
  (M1.6). Expect to tune the table from real use.
- **Push for other people** has no good answer without an Apple account or a relay (D6).
- **Google sign-in for members** depends on Google's rules for unverified clients (M4.9).

### What the review changed (2026-12-13)

A second Fable session read the first draft against the code. Its blocking findings were each checked and
were right:
- A member's spine would have inherited your `.env`: your cloud key, search key, Chrome address and bind
  host. Now a spine's environment is built for it (M2.1, M4.5) and the exit test checks credentials (M2.7).
- `web_read` and the browser read local files through `file://`, in solo mode. Fixed the same day (M0.2,
  now in the archive).
- A member's browser would have attached to your logged-in Chrome by default. Browser mode becomes policy
  (M4.6).
- The lock-screen route by home id, built on today's token check, would have let anyone approve anything.
  The fence is in M4.1.
- There is no workplace flag, so accepting a cloud provider "for meetings" would have sent workplace
  meetings out. M1.4 adds the mark first.

Also changed: caps stay a stop and are not a reason to fall to the next provider (D19); limit detection is
honest about the error-path work (M1.6); tool arguments are covered by the rail (M1.3); the ceiling is its
own deny-by-default function (M4.6); settings, the database and the token folder become control files
(M2.2, M3.9); rollback is planned for (M3.8, D14); the protected list is widened before the stop rule is
relied on (M0.5); the dispatcher that holds the auth check, the proxy, Web Push, the hub's command line and
the update check moved to Fable; per-person Google moved up beside the hub (M4.9); models moved first;
moving files into `plugins/` moved out of the first version (D22); separate system users became a decision
(D20); consumer subscriptions became a stated cut (D21).

Not taken from the review: dropping Web Push and native pairing entirely. Web Push is the only client a
stranger can use without an Apple developer account, so it stays, late. Pairing stays because a shared
token for several people is the thing being replaced; your own devices ride the legacy token meanwhile.

### Yours to decide

Nobody was at the keyboard when this was written, so each has a recommendation and nothing waits on a
question that was not asked.

- **D1. One file and one process per person.** **Decided 2026-12-13: yes.** It confirms section 11's lean and is the
  only option that does not put an owner clause on about 77 tables.
- **D2. No sharing between people in the first version.** Recommended: yes. Shared projects are a design of
  their own.
- **D3. A person may accept a cloud provider for kinds of private content.** Per home, per provider, per
  kind of source, off by default, your install unchanged, projects marked "never leaves" excluded (M1.4),
  reflection and the learners excluded. **Decided 2026-12-13: yes.** Without it a cloud-only install either leaks by
  accident (today) or cannot read mail at all. This reopens the local-first rule, touches LEARNING
  invariants 1 and 4, and folds in A5.
- **D4. Code from outside the repository.** Recommended (revised 2026-12-13, from "no"): outside code
  runs only out of process, through a manifest the spine enforces (M8); in process, only the owner's own,
  in solo mode, as developer mode (M8.5). Nobody but the publisher ships in-process code to other people.
  "Installing community skills from a hub" stays in the not-taking list in its original sense: nothing
  outside lands inside the broker.
- **D5. Knowledge stays in the core.** Recommended: yes. It is the main direction (section 8) and is tied
  to projects and the inbox.
- **D6. What other people use as a client.** Recommended: the web client on the Home Screen with Web Push.
  The native apps stay build-it-yourself. No push relay, which would be a service you run.
- **D7. Where it installs.** Recommended: a clone, then a Mac installer, then a Linux container image; not
  Windows. The image is a way to install, not the "Docker workspace containers" in "Not doing".
- **D8. The licence, the name, and the public repository.** No recommendation on the licence beyond this:
  permissive (MIT or Apache-2.0) if you want it used widely; AGPL if you want hosted copies kept open.
- **D9. Quiet hours, the daily cap and "the local day" per person, in their time zone.** Recommended: yes.
  It amends the ground rule that reads the server's clock.
- **D10. The Anthropic adapter: the official SDK as a third runtime dependency, or `fetch`.** Recommended:
  the SDK. That API changed shape several times this year and the SDK follows it; `openai` set the
  precedent. `fetch` is workable, as `src/llm.ts` shows, if you would rather hold at two.
- **D11. A release is a type-stripped copy.** Recommended: yes. Development keeps no build step.
- **D12. Sign-in in the first version: a password and paired devices.** Recommended: yes, with passkeys and
  one-time codes later and single sign-on not planned.
- **D13. Host-bound features are owner-only unless you name a home.** The Apple tools, the server's
  microphone, declared commands and git, a logged-in Chrome, host-screen notifications, local-program MCP
  servers. Recommended: yes.
- **D14. When the Mini adopts a home, whether it ever runs the hub, and rollback.** Recommended: adopt a
  home after M3 is steady; move to the hub at M7.4, so you use what you ship. Accept that once a schema
  version lands, going back past it means restoring the copy `update.sh` kept, not just checking out.
- **D15. Where this sits in the priority order.** Section 8 is the main direction and this would take its
  place for a long stretch. **Decided 2026-12-13: M0 and M1 now, then decide again at that stop.** Section 8
  stays the main direction for everything after M1.
- **D16. Which screen opens first.** Recommended: chat for a new install; a per-person setting; yours stays
  on Today (section 15).
- **D17. Connectors that need a sign-in (hosted MCP with OAuth).** In "Not doing" today. Recommended: yes
  for the distributed product, after M1.3, per person, each server declaring `privateOutput`; "Later", not
  the first version. Your install can leave them off.
- **D18. A starter set of proactive features at first run** (the check-in, Heads-up, the morning brief, each
  on Watch). Recommended: yes, offered and not forced. It needs M4.9 for anyone but you.
- **D19. Should a token cap send a run to the next provider?** Recommended: no. `src/cloud-cap.ts` decided
  a cap is a stop, because it exists to catch a stuck loop. Caps become per provider, so a cap on one does
  not silence the rest for new runs.
- **D20. Members' spines as their own system users.** **Decided 2026-12-13:** yes on Linux and in the container image,
  where it is cheap; optional on a Mac, where it needs an administrator password and a LaunchDaemon per
  member. It makes separation a matter of file permissions and not only of care.
- **D21. "Plan usage" means API limits here, not a ChatGPT or Claude subscription.** **Decided 2026-12-13: API keys only.** Using a consumer
  subscription's sign-in from another program is generally outside those plans' terms. Recommended: API
  keys only, said plainly at setup. If you meant subscriptions, say so and it becomes its own question.
- **D22. The first version stops at switches; moving files into `plugins/` is later.** Recommended: yes.
- **D23. A marketplace.** Recommended: yes, last: agentspine.andrewhouser.me for the installer and signed
  first-party bundles (M6.10), agentspine-marketplace.andrewhouser.me for out-of-process plugins only
  (M8.8), and only after the out-of-process kind has been used by people other than its author. Running it
  is moderation that does not end.
- **D24. Base or optional.** Recommended base: the core, `google`, `checkin`, `headsup` and the morning
  brief. Optional, off on a new install: `social`, `site-audit`, `clients`, `desk-device`, `build-loop`,
  `images`, `boards`, `study`, `meetings`, `voice`, `knowledge-inbox`, `apple`, `weather`. Your first install
  keeps everything on.

---

## Ground rules (settled; not work)

**Settled decisions. Do not reopen without a new recorded decision.**
- **Quiet hours** are shared by Heads-up, the outbox and watchers: one setting, default **9 pm to 6 am Eastern**,
  read from the server's local clock. Settings labels it "Quiet hours".
- **Daily cap** is six proactive messages a local day, and it **includes Heads-up pushes** (`COUNTED_SOURCES`).
- **Hard backstop:** `policy.budgets.perDay.tools.notify` is **20**, set by the owner in `policy.json`. No tool
  may write that file.
- **Heads-up:** the time-sensitive loop never polls more often than every 30 minutes; a "Yes" answer is the
  consent for read-only research; anything irreversible (buy, book, email) goes to the confirmation queue;
  `PAID` in a calendar event title marks a bill as paid; mail is drafted, never sent.
- **Google writes** are allowed only as SPEC section 5 (amendment of 2026-11-21) describes: a separate write
  token held only by `src/google/write.ts`; archive, label, trash, mark spam, and all-day events on a named
  calendar. No send, no permanent delete, no calendar delete.
- **UI changes are built for web, Mac and iPhone together.**

**Not doing.** Model-judged safety checks (revisit only if N2 shows the code gates cost real approval fatigue);
MCP connectors beyond `docs/MCP.md` (reopened 2026-11-25 for local stdio servers only, which CP1 built; hosted
connectors with OAuth are still not doing); Docker workspace containers; Telegram or WhatsApp (a second place for
approvals to be dismissed unseen); usage telemetry (local-first); auto-sending email; a live "agent thinking"
dashboard; unsubscribing through a browser in the inbox cleanup (one-click unsubscribe is built, SPEC section 5, 2026-11-21; senders
whose link needs a page click are listed as "unsubscribe by hand").

**Standing rules for any item above.**
- Code owns the numbers (thresholds, schedules, budgets in code, never in a prompt). The model owns the
  judgment.
- Local-first: `sensitivity: "private"` content never reaches the cloud tier. Meeting work and study topics
  linked to a project are local-only. Milliman and other workplace material never goes to web search, paste
  services or third-party APIs. F6 is fixed for filed meetings; what is derived from a stored source (K0) is the remaining gap.
- Standing work needs consent: a tool that creates or edits what future unattended runs follow sets
  `confirmWhenUnattended: true` or refuses non-chat runs.
- Tests first for arithmetic and every boundary; new suites are added by hand to the `npm test` list in
  `package.json`, and the chain stops at the first failing suite.
- Run `npm run check` (outside the Claude sandbox, which blocks the local ports the tests bind) before calling
  anything done. Server changes need a dashboard restart; web changes need `npm run web:build`.
- Swift: there is no Swift compiler inside the Claude sandbox, so a Swift change ends with an Xcode build of both
  targets. Do not hand-edit the `.pbxproj`; tick Target Membership to share a file with the Mac target.
  `Models.swift` must stay Foundation-only (`test/ios-models.test.mjs` compiles it alone), and shared files must
  not import UIKit unguarded.
