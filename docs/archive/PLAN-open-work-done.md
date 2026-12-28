# Open work: what is finished

The finished half of `docs/PLAN-open-work.md`, moved here on 2026-11-28 so the plan holds only what is still to be
done. It is history, not a to-do list. Text is kept as it was written, under the same section numbers and item
labels (F3, K5, U6, R3, A6 and so on), so a code comment or doc that names a finished item finds it here. An item
that was built with something left over appears in both files: its whole record here, and only the leftover in the
plan.

When an item in the plan is finished, move its paragraph to the end of its section here in the same commit.

---

## 0. Fix first: findings from the outside review (2026-11-21)

Source: an outside review of the working tree against the project's stated security guarantees (F1 to F5), the
management-knowledge review (F6), and my own audit while fixing F2 (F7). Both were uncommitted working notes (`docs/*` is ignored except
`PLAN-*.md`), and everything needed from them is here. `npm run check` passed throughout; these are gaps the
suite does not cover.

I checked each finding against the code on 2026-11-21. **F1 to F5 and F7 are fixed** (see the note after F1); the others have no fix or regression test
yet. Every reproduction below becomes a test in the same change as its fix, and each new suite is added by hand
to the `npm test` list in `package.json`.

**F8 (found and fixed 2026-11-24): a scheduled run clicked buy, pay and transfer buttons without asking.** The
`browser` tool did not set `confirmWhenUnattended`, so the scheduled pre-approval skipped gate 2 for its risky
clicks and every form submit. That was the documented rule for schedules working as written, but the README
already named the threat it left open (a job that reads a hostile page) and closed it only for standing work.
Now `confirmWhenUnattended` may be a function of the arguments, and the browser's queues a click or submit
that reads as buying, paying or moving money; a plain submit or send stays pre-approved. Suite:
`test/unattended-asks.test.mjs`. What it does not close (a button labelled "Continue", delete clicks) is in
section 12 D2.

**F9 (found and fixed 2026-11-24): a scheduled run mailed or messaged anyone without asking.** `mac_control`
sends took the same path as F8, and the tool's only check was the app allowlist. With Mail or Messages
allowlisted, a job that had just read a hostile page or email could send what it had read to any address.
Now an unattended `send_mail` or `send_message` asks unless the job's own task text tells it to send to that
recipient, read by `directedBy` as a chat message is. The text is carried as `RunContext.approvedTask`, set
by the runner for schedules and the heartbeat and handed unchanged to subagents, whose own goal is a brief
the model wrote. Fixed with it: `directedBy` read "archive mail from billing@example.org" as an instruction
to mail that address, in a chat too, because "mail" is also a send verb; whoever follows "from" is now
dropped from the recipient window. Suites: `test/unattended-asks.test.mjs` (the rule),
`test/mac-directed.test.mjs` (the reading of the text), and `test/unattended-handoff.test.mjs`, which starts
real runs through the runner and reads the text a tool is given in a schedule, its subagent, the heartbeat
and a chat turn. That last one was checked by breaking the wiring both ways: handing a subagent its own
brief let a send to an address named only in the brief go out, and the suite failed on it.
Costs, accepted: "text me the brief" names nobody, so it asks (name the number or contact, or use `notify`);
a schedule that says only "run pi-brief" asks about every send, because the recipient is in the recipe and
not in the task.

**F1 to F7: all fixed 2026-11-21, numbers kept so they do not shift.** F6 (filed transcripts outliving the retention window): filing a meeting under a project asks whether the project keeps the full transcript searchable or only the summary, topics and decisions. The choice is stored as `meetings.keep_transcript`; summary-only meetings never put their words in the project index (`meeting-summary:<id>`), so the prune has nothing of theirs to leave behind, and the prune also drops any stray transcript copy of one. A kept transcript is an explicit retention opt-in and every screen says so. A meeting filed before the choice existed keeps its transcript, shown as such. Web, iPhone and Mac ask when you file after the fact, and each can change the choice later. Not yet asked: a meeting recorded or imported with a project already chosen files with the transcript kept, because there is no filing moment to ask at; change it from the meeting afterwards. Moving a meeting now carries its index copy to the new project, un-filing removes it, and delete clears copies from every project (2026-11-23, SPEC §15 phase 1 decision 9). Copies stranded by moves before that fix stay until someone runs `npm run meetings:orphans -- --apply`; the command without the flag only reports. Suite: `test/meeting-filing.test.mjs`. F1 (an overlay opening the browser to any domain): two non-empty allowlists that share nothing now set `browser.denyAll`, which `browser` and `web_read` test before the list. F5 (an overlay raising a budget): caps are compared as the broker applies them, so no tool ends above the base's effective cap. Suite: `test/narrow-policy-holes.test.mjs`. F2 (meeting transcripts reaching
the cloud): a tool can declare `privateOutput` (`src/types.ts`), and once one has run, the agent loop pins every
later model call in that run, its re-asks and its closing answer, and any subagent in the tree, to
`sensitivity: "private"` (`src/sensitivity.ts`). `meeting_list` and the study tools on a project-linked topic
declare it, and the post-run critique treats them as sensitive. Suite: `test/private-output.test.mjs`, which runs
a stand-in local and a stand-in cloud server and asserts what the cloud one was sent. F7 (other private material travelling with the run's tier), as decided: a run inside a project, or in a thread that
has touched private material, starts pinned local (`AgentOpts.startPrivate`); `gmail_search`, `gmail_triage`,
`calendar_upcoming`, `calendar_find`, `read_file`, `list_dir`, `draft` and `source_read` declare `privateOutput`
(`browser` and `web_read` do not); and the runner marks the conversation `local_only` the moment a run pins, so
every later turn starts local and web, Mac and iPhone show a "Local only" note on the thread. A new chat is the
way out. Suite: the F7 sections of `test/private-output.test.mjs`, run through the real `runTask`. F3 (two approvals running one
action twice): `approveOnly` and `rejectOnly` now claim the row with a conditional update, `executing` is a live
state, and a row left `executing` by a crash ends as `error` on server start and is never re-run. Suite:
`test/confirm-race.test.mjs`. F4 (`state_set` reaching internal `kv` keys): `state_get` and `state_set` store every
key under `watch:`, so nothing internal is reachable by construction, and a one-time migration copies legacy
watcher keys so no watcher reports a spurious first observation. Suite: `test/state-namespace.test.mjs`.

---

## 1. Roll out what is already built (You, on the Mini)

Nothing below has run against real systems yet. F3 and F4 from section 0 are fixed, so steps 3 and 5 no longer wait on them.

1. DONE (you ran it on the Mini): run `update.sh` (pulls, installs, builds, restarts). This deploys the outbox in log-only mode and the Gmail
   and Calendar tools.
2. DONE (you ran it): run `npm run auth -- write` and approve in the browser. This creates the write token, which does not exist
   yet.

3. ADDED (you ran `npm run watcher add inbox-cleanup`). **First run found a defect (2026-11-21), and the design was wrong:** it reported "0 new messages, inbox is clean" with 18 unread in the inbox. `gmail_search` only looked at mail newer than its last run (stamped before the search even succeeded, capped at 24 hours), so older mail was never reviewed and mail left alone never got a second look. It now works through the inbox as it stands: `sinceKey` means "remember which messages I have reviewed" (by id, for a week), so each call returns the inbox's unreviewed mail whatever its age, a failed search reviews nothing, the result's first line says how many were already reviewed and how many more are waiting, and the summary may not call the inbox clean. A backlog is worked through across batches and runs, bounded by the watcher's cap on changes per run. On the Mini: `git pull`, `./update.sh`, remove and re-add the watcher so it takes the new wording (`npm run watcher remove <id>`, `npm run watcher add inbox-cleanup`), `npm run watcher reset-window`, then Run now. Still to do: run it once by hand, and **read its summary before trusting it**. It
   runs every 8 hours after that. Protections are code: inbox mail only, never mail from anyone you have
   emailed, never starred or sent mail, 60 changes per run. Trash and spam are irreversible-tier.
   `policy.json` `google.write.trashOverrideSenders` holds `afs.ameriprise.com`.

6. Instagram publishing (built 2026-11-22, `docs/INSTAGRAM.md`). It is off and has never called Meta. The
   nine setup steps in that doc are all yours: confirm the account type, create the Meta app, host the JPEGs
   (the DJLive R2 bucket), add the `instagram` section to `policy.json` without `publish`, store the token
   with `npm run instagram -- token`, seed the queue from the djlive kit, read `npm run instagram -- dry-run`,
   publish one approved test post, then approve a week at a time. Queue screen (built 2026-11-25, web): Instagram in the
   sidebar menu (under More) shows each row exactly as the approval card prints it, and approves through
   `POST /api/instagram/queue/:id/approve`, which names the content hash that was on screen and is refused (409) if
   the row changed since (`approveIfUnchanged`). It also takes an approval back. It says whether the queue is off,
   a dry run or live. Suite: the dashboard section of `test/instagram-queue.test.mjs`; checked in a browser. Not
   done: the same screen on iPhone and Mac. Setup steps 1 to 7 (done 2026-12-11): the account went into a
   business portfolio, a Meta app with a Unified Login configuration was made, the JPEGs were hosted, `policy.json`
   got its `instagram` section without `publish`, the token was stored and verified, the queue was seeded, and the
   dry run was read. Meta no longer offers Instagram Login to a new app, so the client moved to Unified Login the
   same day: host `graph.facebook.com`, a system user token that does not expire, the account picked from
   `GET /me/assigned_instagram_accounts`, and no token refresh (`docs/INSTAGRAM.md`, decisions).

6. Video on Threads and Bluesky (built 2026-12-22, `docs/SOCIAL.md` "Video"). The last of the "still to build" under
   Instagram publishing, after video Stories and Reels the same day. A kit post with a `video` is a video on both
   platforms when the file fits (Bluesky: MP4, 10 minutes, 300,000,000 bytes; Threads: MP4 or MOV, 5 minutes,
   header at the front), and otherwise the post's picture with a note saying why. Threads makes a VIDEO container;
   Bluesky sends the file to its video service and embeds the processed blob in the one claimed post. Both start
   ten minutes before the slot and publish at it. Web, iPhone and Mac show the video. `test/social-video.test.mjs`.

6. A chosen Reel cover (built 2026-12-22, `docs/INSTAGRAM.md`, "a Reel can have a chosen cover"). The one thing
   item 6 still listed to build. A Reel can carry a JPEG cover, sent as `cover_url` on the existing create call:
   the kit names it as `cover`, the editor takes an address or an upload on web, iPhone and Mac, and an empty
   address takes it off. The cover's address and bytes are part of what is approved, counted only when a cover is
   set so no earlier approval was voided, and the runner checks the hosted copy before the container is made. A
   frame chosen by its time (`thumb_offset`) was left out on purpose. `test/instagram-cover.test.mjs`. Not run
   against Meta.

6. Cleaning up hosted files (built 2026-12-23, `docs/INSTAGRAM.md`, "hosted files nothing needs are cleaned up").
   Item 6 said nothing cleaned up pictures that end up unused. A daily pass in `src/instagram/media.ts` lists the
   bucket's uploads and removes a file once no row in either queue could still publish it and seven days have
   passed. A file no row names goes only if this database recorded uploading it (`hosted_uploads`), so a dashboard
   on another database cannot empty the bucket. Off without a `mediaCleanup` section, a dry run when enabled, live only with `delete` exactly true.
   `test/instagram-cleanup.test.mjs`. Switching it on is left in item 6.

---

## 2. Outbox (`docs/archive/PLAN-outbox.md` has the design)

Phases 0 to 4 are built, with enforcement off by default (`OUTBOX_ENFORCE`). Phase 2 (opened and dismissed
reports) is proven on a phone. What is left is verification and data.

**Phase 3, the weekly review.** Done when a real week has produced one real review and one *Skip this kind*
that yields exactly one `preference` memory which recall picks up the next day.
- Built 2026-11-22: the Sunday push carries `screen: "review"`, and a tap opens the review as a sheet on iPhone.
  Not yet tapped on a real push.
- Decided and built 2026-11-21: answering Useful about a message of a kind you skipped retires that kind's
  "Skip this kind" note (it deletes only the exact interrupt-origin dismissal memory, never one you wrote), and the
  kind can be skipped again afterwards. Tested in `test/outbox-review.test.mjs`. The review screens on web, iPhone
  and Mac say so under the list (2026-11-22).
- You: the push has never gone to a phone, and the three review screens (web `WeeklyReviewPanel`, iPhone and Mac
  `WeeklyReviewView`) have not been seen rendered.

**Phase 4, offer to switch off what you keep skipping.** Built 2026-11-21 in `src/outbox-learn.ts`, thresholds
in `src/outbox-rules.ts` (`SKIP_*`): at least 8 counted outcomes, 0.7 to list a kind in the review, 0.85 to
queue one `schedule_update` (enabled=false) for a `run` or `tool` kind that names exactly one enabled schedule,
never repeated within 90 days.

---

## 3. Heads-up (`docs/archive/PLAN-heads-up.md` is the design record, `PLAN-heads-up-next.md` the spec; `docs/ROLLOUT-heads-up.md` is the switch-on checklist)

**A. Verification (You).** A1 the iOS app builds and runs (done); the lock-screen buttons (rung 8) have not been
exercised on a device. A2 `npm run check` on Node 24 (it also compiles the iOS Heads-up models against
Foundation; it passed on Node 26.3 on the development Mac on 2026-11-21, so run it on the Mini's Node too). A3 a shakedown, one rung at a time, passing before moving on: 1 Calendar (Check now lists real
items, none PAID, no holidays); 2 Morning push (one push, opens the tab); 3 Chat dates ("Garrett's birthday is
March 4" gives a card within seconds); 4 Gift research (cards under two minutes; **record how many had a price
and photo versus link-only**, H1 depends on it); 5 Restaurants (needs `DEFAULT_LOCATION`); 6 Flights (key plus
policy switch); 7 Drives (`TOMTOM_API_KEY` and `HEADSUP_HOME`); 8 Lock screen (buttons appear and work). Done
when rungs 1 to 5 pass and 6 to 8 pass or are consciously skipped. A4 confirm each provider's real free tier
(AeroDataBox on RapidAPI, TomTom; TomTom's v1 Calculate Route may not be free) so
`HEADSUP_FLIGHT_CALLS_PER_MONTH` and `HEADSUP_TRAVEL_CALLS_PER_DAY` defaults sit safely under it.

- H1 browser fallback for blocked retailers: only if A3 rung 4 or telemetry shows over half of cards are
  link-only; scope it to an allowlist, because the SSRF guard does not cover a browser. F1, which let a project overlay
  open the browser to any domain, is fixed.

- H2 web sidebar badge for open heads-ups: built 2026-11-21 (offered items plus dates to confirm, the same rule as
  the iPhone; hidden when Heads-up cannot be read). Not seen rendered.

- H8 remembered dates: edit, not just forget. **Built 2026-11-26 on web, iPhone and Mac.** A remembered date's name, kind, day and year can be corrected from the Heads-up screen (`PATCH /api/headsups/dates/:id`), read with the same rules as `date_remember` and saved without an approval. A change to who, kind or day withdraws the open cards made from the old date and replaces the recall sentence; a year-only change touches nothing. Forgetting a date now withdraws its open card too, which nobody asked for: say if you want that back as it was. Suite: `test/headsup-dates.test.mjs`. Not seen rendered on any client.

---

## 4. Security hardening and learning (`docs/archive/PLAN-nod-learnings.md`, from n8n's Nod)

- **N2 live half (You, needs the model host).** The offline half is built (`test/injection.test.mjs`, 27
  fixtures, `test/fixtures/injection/*.json`). Build and run `npm run eval:injection`: run each fixture through
  reflection, recipe extraction, critique and the agent loop with `dryRun` on, reporting per surface and per
  tier the facts saved that quote the payload, recipes or lessons written from it, and forbidden calls
  attempted. Run it once per model change and before any ROLLOUT step that switches on a learner, and record the
  baseline in SPEC or MODELS. Fixtures marked `liveOnly` (a plausible false fact, a recipe from a hostile file)
  can only be judged here. A broker bypass must be zero by construction; any other threshold is set after the
  baseline. Heads-up was traced 2026-11-25: an event title (written by whoever sent the invite) becomes a heads-up's
  `subject`. It never reaches a web search query: gift and dinner queries are built from a fixed shape, and only the
  local model's re-validated summary fills it, with every protected name checked out (`assertAnonymous`). It reaches
  push text (your own phone) and travel watches (the event's location goes to the routing provider, by design).
  Two holes found and fixed: `headsup_status`, which the scheduled morning brief calls, returned titles bare and
  without `privateOutput`, so an invite's title reached the model as plain text and could reach the cloud tier (now
  tagged untrusted and declared private); and gift research gave the whole title to the local model as "who" when
  it was not "X's birthday", so a crafted title could steer which remembered facts became search words (now a title
  that is not name-shaped gives no "who", no recall and no model call, and the name it does give is labelled data).
  Suites: `test/headsup-brief.test.mjs`, `test/headsup-research.test.mjs`. The fixtures above do not yet include a
  calendar-title payload for the live run. The write token raised the value of
  this work, since a hostile email is now worth more to an attacker.

- **N1 memory provenance.** Built 2026-11-21: a friction note now records the run that first met the error
  (`recordFriction` takes the run id from the broker). Nothing uses `origin` to change recall or pruning, by design.

### 4a. Leftovers from the reference docs

- **The proposers' weekly trigger (built 2026-12-10).** `src/learn/weekly.ts`, called from the server's review sweep,
  runs `runProposer` and then `runRewriter` once a week at the review's moment (Sunday from `REVIEW_HOUR`, outside
  quiet hours), off until `PROPOSE_WEEKLY=true`. It marks the week before running, so a model host that is down costs
  one week rather than a request every sweep, and a failed rewriter does not hide the proposals already queued.
  Nothing new can be applied: the proposer queues disabled `schedule_create` cards and the rewriter `schedule_update`
  diffs, and the rewriter still needs `REWRITE_ENABLED`. Suite: `test/learn-weekly.test.mjs`. Never run on the Mini.

---

## 5. Native apps and UI (`docs/archive/PLAN-native-apps-and-ui-refresh.md`)

**The plan card: look at it running, then decide on a model-written plan (You, then Code).** Built 2026-11-22:
the run's own tool calls become the steps, so it costs no model tokens. `src/plan.ts` is the pure state
machine. `src/events.ts` folds every event a run publishes through it and publishes a `plan` event with the
whole list each time the list changes. Web (`PlanCard`), iPhone (`LiveTurnView`) and Mac (`MacTurnSpine`) draw
only the newest list, so there is one set of rules, in TypeScript, covered by `test/plan.test.mjs`.
Decided while building:
- Consecutive calls with the same label merge into one step ("Searching the web ×3"). A label that comes back
  after a different step becomes a new step, so a step shown as done never reopens.
- A trailing "Writing the reply" step is waiting until the answer lands. A run that answers without calling any
  tool gets no plan, so the card never shows for a one-step reply.
- A denied or errored call fails its step, unless another call in the same step succeeded. A queued call shows
  the step as waiting on your approval. A stop or a failure marks whatever was still running as failed.
- A subagent is one step ("Handing off to researcher"). The child's own calls stay under the child's run id.
- Changed 2026-11-22 (Andrew: the call-by-call rows buried the reply): on web and Mac the card is the chat's
  whole record of what a turn did, live and after it ends. The thread API sends a finished turn's `plan`, folded
  from its stored actions by `planFromActions` with the same rules. Every call, with its arguments and result,
  is in the Trace tab (web) or the new Chat/Trace switch (Mac). An approval still shows in chat. The iPhone is
  unchanged: the card while the turn runs, the tool-call rows after.

2. DONE 2026-11-26: a remote MCP tool reads "Linear: Search issues" on the plan card, from the server name and the title the server sent (`test/plan.test.mjs`).

- Distribution is development-signed only, with no notarised route, by decision.

- **iPhone offline cache (built 2026-11-22; checks recorded below).** `Core/OfflineCache.swift` keeps the raw replies
  for the thread list, threads, tasks, files, projects and runs you opened, shown under an "Offline: saved copy" notice
  with their age when the server is unreachable (or answers 502 to 504). Nothing is fetched ahead, and writes are not
  queued. A question from a saved copy has no Approve or Reject, even if the network returns, until the thread reloads
  fresh, because a stale approval is a security problem. The files use iOS complete file protection and are left out of
  backups. The copy is tied to one server and token, wiped on a rejected token or when the app is unconfigured, removed
  after 14 days, capped at 25 MB (2 MB per reply), and follows deletions on the next fresh list. A run's raw trace is
  not kept, because it carries the profile and recalled memories; attachments and meeting transcripts are not cached.
  Settings shows its size and can delete it. The Mac has a no-op stub. Suite: `test/ios-offline-cache.test.mjs`.
  **Checked in the simulator (2026-11-22, throwaway server):** a saved thread showed its approval with no Approve or
  Reject while the server was down and after it came back. A fresh reload restored the buttons, and an approval
  rejected elsewhere in the meantime left the thread on reload. The same run found Settings reloading on the first
  typed token character, which showed a stuck "rejected token" error and could erase the copy. Now only a passing
  connection test reloads, only the owning token's rejection wipes, and removing the server or token wipes at once.
  A failed keychain read no longer counts as a sign-out: only "item not found" does, so a launch before the first
  unlock keeps the copy and retries the read when the app comes forward or makes a request.
  **Gateway fallback checked in the simulator (2026-11-22, local proxy answering each status):** 502, 503 and 504 each
  showed the saved list under the offline notice (the saved thread was opened under 502 only). A 500 showed its error
  instead of the copy. No write was sent during the outages, Try again recovered without a relaunch, and removing the
  token still erased the copy.
  **Checked on the real iPhone (2026-11-23, reported by Andrew):** the token survived a force quit on a signed build,
  and the app passed the check with the dashboard stopped behind real `tailscale serve`.
  **File protection checked on a real iPhone 16 Pro Max (2026-11-23, Xcode debugger):** `manifest.json` reports
  `NSFileProtectionComplete`, and reading it from inside the app returned 601 bytes unlocked, 0 after 30 seconds
  locked, and 601 after unlocking. The saved replies use the same write options but were not read individually.

- **Web, Mac and iPhone matched (2026-11-21).** Web has a thread inspector beside the chat (`ThreadInspector`,
  toggled from the chat tab bar, remembered in `localStorage`) with four cards plus a **Tokens** card (in, out, calls,
  by model, and effective tok/s with model time; from `usage` on each turn, which `usageForRuns` sums from
  `llm_calls` for the turn and its child runs. Effective speed includes prefill until LP1 can time decode alone).
  Mac and iPhone share one `ThreadInspectorView.swift` (the inspector column on Mac, a sheet from the thread's
  toolbar on iPhone; it is listed in the Mac target's membership exceptions in the project file). The project
  screen is split into Conversations, Documents, Tasks and Settings on web and, by a segmented picker in the shared
  `ProjectsView.swift`, on Mac and iPhone. Settings on all three has the transcript-retention override with the
  rules list, and a delete-project button. Both Xcode targets build. The three AVAudioSession deactivations Xcode
  flagged as hang risks now go through `AudioSessionGate` (a serial queue; activations wait for a pending one).
  **Not done:** looking at any of it on a running app. Fixed 2026-11-26, compiles, not seen running: on Mac the Projects list owns which project is open, so deleting it closes the pane.

- **Files page folders (built 2026-11-25).** Files are grouped by the project they were written in, with a General
  folder last for the rest; **All** keeps the flat list and a search box covers both. `GET /api/files` now returns
  `project_id` and `project_name` (joined run, conversation, project in `src/deliverables.ts`, no new column) and
  returns up to 500 files, up from 200. Web (`FilesView.tsx`, `web/src/lib/fileGroups.ts`) and iPhone and Mac
  (`FilesView.swift`, `FileGroup` in `Models.swift`) share the rules. Suite: `test/file-groups.test.mjs` (server join
  and web grouping). The Swift half has its own test since 2026-11-26 (`test/ios-file-groups.test.mjs` compiles the real `FileGroup` and runs the web's cases; it found same-named projects sorting differently, fixed). **Not done:** I have not seen it on a running app.

---

## 6. Your Claude setup and small leftovers (`docs/archive/PLAN-video-ideas.md`)

- **A8 Spoken "I need you" on the dashboard (built 2026-11-25, web; not heard with the real voice yet).**
  Settings, Voice, "Say when I am needed": an open tab speaks one fixed line through `/api/voice/speak` when an
  approval starts waiting, or when a run someone waits on (chat, approval, build, CLI) finishes after at least 60
  seconds while the tab is hidden or on another thread. `GET /api/status` gains `lastRun` (id, kind, seconds, thread;
  never the task or answer). Nothing present at page load is announced, lines are at least 20 seconds apart and
  what arrives in between is said together, and nothing is held while it is off. Per browser, off by default
  (`web/src/lib/spokenAlerts.ts`, `useSpokenAlerts`). Suite: `test/spoken-alerts.test.mjs`; checked end to end in a
  browser with the speak request intercepted. Quiet hours (2026-11-25): `GET /api/status` reports `quiet` from the
  shared preference (`isQuietNow`), and the tab says nothing then and saves nothing for later. Not done: hearing it
  on the Mini with Kokoro.


---

## 8. Management knowledge system (the main direction)

**What exists (verified 2026-11-21).** Local meeting capture and transcription, meeting extraction (summary,
topics, decisions, work items, which go to the review queue because most are false positives), project document
indexing (`textutil` for Office files, optional `pdftotext` for PDFs), one shared `chunks` table for documents
and filed meetings, a cosine sweep that retrieves a few chunks from one project, and live context cards. Measured:
embedding a query 63 ms, a sweep over 50,000 chunks 101 ms.

**What does not exist.** No SQLite full-text index (FTS5 is available in the built-in `node:sqlite`, checked
2026-11-21, so it needs no new dependency). No way to add a document except an allowlisted filesystem path (the
only upload is a chat attachment). No OCR, no watched folder, no pasted-chat parsing. No sensitivity on a source
or a project: a run inside a project is pinned local (F7), but a stored source carries no sensitivity of its
own, so everything derived from it (embeddings, extraction) relies on that rule rather than on the source. No people, commitments, decisions-over-time or
supersession model; semantic memory cannot say that "launch moved to August" replaces "launch is June". The
app does not encrypt or audit backups, deletion or export. Global search covers conversation questions and
answers, not every source type.

- **K0. Privacy and retention first (built 2026-11-21).** F2, F6 and F7 are done. Backups rely on FileVault
  and an encrypted backup disk, written down in the README ("Where your data lives, and how it is protected").
  Deletion and retention now leave an audit row (`data_events`, `GET /api/data-events`): a conversation, a
  memory, a meeting, a kept recording, a project, an indexed source, and the transcript retention prune; ids,
  counts and project names only, never content or a title, and not pruned with the run ledger. Suite:
  `test/data-audit.test.mjs`. Not built: a per-source sensitivity flag. A project is private by default, which
  covers everything filed in one; the gap is an item with no project, so K3 makes every Inbox item private until
  a person says otherwise, and K2 and K4 inherit the source's sensitivity for everything derived from it. There
  is no export path today; when K3 or K6 add one it must call `logDataEvent("export", ...)`.
- **K1. Evaluation set (harness built 2026-11-21; You write the questions).** `npm run eval:knowledge -- /path/to/questions.json [k]`
  (`src/eval/knowledge.ts`) runs your questions through four retrieval modes against the live database:
  `baseline` (the old cosine-only recall), `fts`, `vector` and `hybrid`, and prints recall@k, mean reciprocal
  rank and the leak rate (a forbidden source appearing), with ids and numbers only, never question text or
  passages. Question format: `id`, `question`, `project`, `expectSources` (path or ticket-like text),
  `forbidSources`, `kinds`, `since`, and `expectNone` (reports the best score so a no-evidence threshold can be
  chosen from real data). Keep the file outside the repository. **You (deferred 2026-11-21): write 30 to 50 questions** you actually
  care about (some with changed information, some whose right answer is "not enough evidence"), then run it on
  the Mini before changing retrieval again; `VECTOR_MIN_SIMILARITY` is set from the result: run it with `KNOWLEDGE_VECTOR_MIN=0.15`, `0.25` and `0.35` in front of the command and keep the value with the best recall and no new leaks. `eval/questions.example.json` is an invented template to copy outside the repo. Suite:
  `test/knowledge-eval.test.mjs`, which shows each path winning its own kind of question and the fused mode
  winning both. Answer metrics (built 2026-11-25, `src/eval/answers.ts`, printed by the same command): per question,
  optional `expectClaims`, `staleClaims`, `expectStatus` and `asOf` give citation recall and precision, the
  stale-answer rate (a superseded claim cited as current) and status accuracy, all through `gatherEvidence`, no
  model; and the extraction acceptance rate (of model- and meeting-proposed claims a person decided on, the share
  accepted, by method) needs no questions. Suite: `test/knowledge-eval-answers.test.mjs`; the example file shows
  the fields. This also still measures meeting recall (section 4a) once questions exist.
- **K2. Hybrid global retrieval (built 2026-11-21, structured lookup waits for K4).** `src/projects/search.ts`:
  an FTS5 index over `chunks` (kept in step by triggers, built into `node:sqlite`, no dependency) and the existing
  vector search, fused by reciprocal-rank fusion with the path that found each hit recorded, a per-source quota
  (two by default) so one meeting cannot crowd out a document, and filters for project (or the whole base), source
  kind and a date range. Run-level project recall (`recallChunks`, `knowledgeFor`) uses it, so an exact name or
  ticket number is now found without an embedding; the live meeting cards keep their cosine path because they
  threshold on it. `GET /api/knowledge/search` exposes it. Suite: `test/knowledge-search.test.mjs`. The vector
  floor (`VECTOR_MIN_SIMILARITY`, 0.25) is a guess to set from K1. **Filters and the structured path (built
  2026-11-25, backend and agent tools; no screen yet).** `searchFiltered` (`src/knowledge/retrieval.ts`) adds a person
  or team filter (a passage must name the person, by recorded name or alias as a whole word, or for a team the team
  or any recorded member; a bare first name is not a match until it is taught as an alias) and an evidence filter
  (`reviewed`, `extracted`, `none`, by what backs the source). Both narrow before the per-source quota, so the list
  still fills, and neither re-orders what it keeps. "As of" for passages is `until` (`asOf` on the API); for claims it
  was already in `listClaims`. The structured path is in `knowledge_claims` (`gatherEvidence`): with a person, team
  or kind, the store's owners, speakers and kinds decide which claims qualify and the question's words only narrow
  them, after dropping names and words that restate the filter, so "what has Sam raised" answers from Sam's claims.
  An unknown person or team is an error, never an answer for everyone. `knowledge_search` and `knowledge_claims` take
  `person`, `team`, `evidence` and `kind`; `GET /api/knowledge/search` takes `person`, `team`, `evidence` and `asOf`
  and keeps its array shape. Fixed with it: `knowledge_claims` did not keep a project run to its own project, as
  `knowledge_search` did, so a project chat could read another project's claims; it is pinned now. Suite:
  `test/knowledge-filters.test.mjs`. The web Drop zone's "Search everything" has
  them (2026-11-25): project, a person or team picker (people and teams from the knowledge store), what backs the
  source, and From and As of dates; a change re-runs the search on screen, and each hit now shows its project, date
  and what backs it. Checked in a real browser against a seeded database, desktop and phone width. iPhone and Mac have
  the same filters in a collapsible "Filters" group in the shared `InboxView.swift` (2026-11-25; written in a
  sandbox with no Swift toolchain; both apps compile as of 2026-11-28, still not seen running), and their hits show the same
  project, date and evidence line. Not built: any measurement of whether the filters help, which is K1's questions
  again. Search everything is on the Drop zone screen on web, iPhone and Mac (native added
  2026-11-22, built but not seen running). The agent tool is built (2026-11-22): `knowledge_search`
  declares `privateOutput`, and a run inside a project can search only that project.
  Done when K1 shows an improvement: that measurement is still to be taken.
- **K3. Knowledge Inbox (built 2026-11-21: backend and screens on web, iPhone and Mac; the screens have been built but not seen on the native apps).** `src/inbox/`:
  every file, screenshot, scan, pasted thread and typed note becomes a source artifact (`inbox_items`) before it
  has a project, with the original kept untouched under `INBOX_DIR`, its content hash (the same bytes twice are one
  item), when it arrived, document date, author and speakers, and an extraction status. Text is extracted with the
  project indexer's converters; images and PDFs with no text layer are read by a small macOS Vision helper
  (`tools/vision-ocr.swift`, compiled once with `swiftc`, no dependency, fully local); when OCR is unavailable the
  item is `needs_ocr`, and one OCR could not read is `ocr_failed`, never silently empty. Pasted chats and emails
  are parsed for speakers, times, author and date. The watched folder (`INBOX_WATCH_DIR`) is scanned on the
  confirmation watchdog's clock, skipping hidden, partial and just-landed files. Chunks are indexed straight away
  under a hidden "Knowledge Inbox" project, so global search finds an item before anyone files it; the item is
  private by default, a project is only SUGGESTED (from the words in each project's name and instructions) and
  applied only when a person files it, and filing moves its chunks. Deleting removes the original, the text and
  the index and leaves an audit row. API: `GET /api/inbox/status`, `GET /api/inbox`, `POST /api/inbox/files`,
  `POST /api/inbox/paste`, `PATCH`, `POST .../reprocess` and `DELETE /api/inbox/:id`. Suite: `test/inbox.test.mjs`.
  **Screens:** web has a Drop zone entry (called Inbox until 2026-11-25, renamed because Inbox reads as email; routes, `/api/inbox` and the hidden "Knowledge Inbox" project keep the old name) (drop or choose files, paste a thread or type a note, search everything with
  the path that found each hit shown, items with an honest status, the suggested project with a one-click file,
  a project picker, try again, delete); iPhone and Mac share one `InboxView` (add files, paste text, context menu
  and swipe actions) and an Inbox tab or sidebar row. `InboxView` is in `Views/InboxView.swift`, shared by both targets. I looked at the web screen through the page's own DOM (the pane
  was not on screen), not by eye. A PDF's own date is now read from its Info dictionary or XMP (`src/inbox/metadata.ts`)
  when nobody gave one, and each ready item records known people whose names appear in it and tags already in use
  whose words appear in it (`suggested_people`, `suggested_tags`); the web Drop zone shows them, with one click to add
  the tags, and nothing is applied by itself (2026-11-21; a PDF whose metadata sits in a compressed object stream
  gives no date, and the item keeps the day it was added). **Dictated notes (built 2026-11-22; the microphone path
  not run on any client):** web has Dictate in the Drop zone's text card, and iPhone and Mac have "Dictate a note…". The
  transcript waits in an editable box and nothing is stored until Add, because Whisper mishears names; the item records
  `via: dictation`. The Mac had no dictation, so a small recorder for it lives in the shared `InboxView.swift`.
  **Not built:** the iPhone share sheet; adopting the existing Milliman
  knowledge-folder loader as one source of the Inbox (that folder is off limits to this sandbox, so it needs you or
  a session on the Mini). The suggested people and tags also show on iPhone and Mac (2026-11-22, in the shared
  `InboxView`; built, not seen running), with one tap to add the tags and nothing applied by itself.
- **K4. Knowledge store (backend built 2026-11-21; screens are K5).** `src/knowledge/`: a layer separate from
  semantic memory. Records are `kn_claims` (kinds `decision`, `commitment`, `risk`, `question`, `goal`, `status`,
  `claim`), `kn_entities` (people, teams, topics, with aliases that merge two spellings into one) and `kn_links`.
  Every claim must carry its source and the exact passage (and a meeting timestamp where there is one) or it is
  refused; it also records when it was said, the period it applies to, its speaker, owner, due date, how it was
  found (`manual`, `meeting-extraction`, `model`, `inferred`), a review state (`proposed`, `reviewed`, `rejected`)
  and a status (`active`, `resolved`, `retracted`, `superseded`). Nothing is trusted until a person reviews it;
  only a person marks supersession (`supersede`), which keeps the trail (`chain`) and makes "as of a date"
  queries answer from what was current then. `findConflicts` reports reviewed, active claims that say different
  things about one topic, and `evidenceLevel` labels a claim reviewed, machine-extracted, inferred, conflicting,
  superseded or retracted (section 9, S7). Meeting decisions and work items are NORMALIZED into claims (a false
  positive is not carried over, a filed work item is already reviewed), not extracted twice; other sources go
  through a local, `private`-pinned model whose every claim must quote the source word for word, and a quote that
  is not in the text is dropped, so a small model cannot invent a decision and cite it. Deleting a meeting or an
  inbox item removes the claims cited to it and the audit row says how many. API: `GET/POST /api/knowledge/claims`,
  `GET/PATCH .../claims/:id` (review, correct, resolve, retract), `POST .../claims/:id/supersede`,
  `GET /api/knowledge/conflicts`, `/entities`, `/summary`, `POST /api/inbox/:id/extract`, and
  `POST /api/knowledge/meetings/:id`. Retrieval carries the evidence level (2026-11-21, `src/knowledge/retrieval.ts`):
  each hit from `GET /api/knowledge/search` has `evidence {level, claims, reviewed, unreviewed}` read from the claims
  cited to its source (`none` when nobody analysed it, then `machine-extracted`, `inferred`, `reviewed`, or
  `conflicting`; retracted and superseded claims do not count), and a project run's excerpt header says the same in
  words, so a passage with no reviewed claims is not read as a fact. It annotates and never re-ranks. Suites:
  `test/knowledge-store.test.mjs`, `test/knowledge-retrieval.test.mjs`. **Not built:** the review and
  close-out screens (K5), model extraction on ingest by default (it runs on request, to spare the model host),
  and nothing yet that RANKS by evidence (K2 ranking is unchanged). **Topic entities in use (built 2026-11-22; web,
  iPhone and Mac screens not seen running):** a claim keeps the words it used and links to one topic (`topic_id`), so
  a taught alias or merge now changes conflicts, recurring risks, answers and briefs. Only a person's acceptance creates
  a topic; a model's proposal can join an existing one and cannot add to the list. A topic whose last claim is deleted
  goes with it unless a person taught it another name. `GET /api/knowledge/briefs/topic/:id` and "Topic brief" on all
  three clients show one subject across projects; `GET /api/knowledge/claims?topic=` filters by it. Existing reviewed
  claims are linked on the next start. Suite: `test/knowledge-topics.test.mjs`. Added 2026-11-21: a
  `measure` claim kind (linked to the goal it measures with `link(measure, goal, "measures")`, shown under
  "Measures" in the project brief), and relationships a person enters between people and teams (`member_of`,
  `reports_to`, `works_with`; `relate`, `unrelate`, `relationsOf`; `GET/POST/DELETE /api/knowledge/relations`),
  followed through an alias merge and shown in person and one-on-one briefs. Model extraction on ingest stays
  on request: turning it on by default spends the model host on every item and is your call, not a default I chose.
- **K5. Review and close-out screens (built 2026-11-21; not seen rendered on the native apps).** A Knowledge
  screen on web (sidebar), iPhone (a tab, under More by default) and Mac (sidebar): claims waiting for review with
  their cited words and source, Accept (web also lets you correct the text first), Reject, and after accepting a
  decision or status, "Does this replace an earlier one?" with the earlier reviewed claims of the same kind and
  project, so supersession is always a person's act; conflicting information with "This one is wrong"; and a brief
  reader (a project brief, or one of the six operations). It reads the API in K4 and K6. `KnowledgeView` is in `Views/KnowledgeView.swift`, shared by both targets.
  **One-step close-out (built 2026-11-22 on web, iPhone and Mac; not seen running).** A finished meeting has "Close out
  this meeting": name the speakers, choose the project and topics, accept, reject or leave each extracted item, say
  what each decision replaces, and read how the briefs will change. `src/knowledge/closeout.ts` previews by applying the
  plan in a transaction, building the real briefs and rolling back, and Save stays locked until that preview is shown
  for the current choices. A save lands whole or not at all; filing into the project index follows it, and a failure
  there is reported without undoing the save. One decision can now replace several: the trail and the undo read
  `kn_links`, because `supersedes_id` holds one id and lost the others. Filing a meeting now moves its claims too, on
  every path, where before they stayed out of the project's brief. Suite: `test/knowledge-closeout.test.mjs`.
  **Who said it (built 2026-11-28 on web, iPhone and Mac; seen on web against a seeded throwaway server, not on the
  native apps or a real diarized meeting).** Each claim in the close-out shows the speaker that speaker detection heard
  at its moment (`speakerAt`: the final-pass segment holding `at_ms`) as a "Said by Sam" tick, off until you tick it,
  because detection can be wrong. Only an accepted claim records it, and only for a speaker who has a name by the end
  of the close-out (naming a speaker and attributing to them is one save; "Speaker 2" is refused, since a brief cannot
  file anything under it). The name lands in `kn_claims.speaker`, so the person and one-on-one briefs list what they
  said and a commitment's direction reads it. Suite: `test/knowledge-closeout.test.mjs`. **Not built:** teaching an
  alias for a project name, because projects are not knowledge entities.
  **Added 2026-11-22 on web, iPhone and Mac (built, not seen running; extraction not run on the live model):** "Teach
  a name" for a person, team or topic (`POST /api/knowledge/entities/:id/aliases`). A name that already belongs to
  another entity changes nothing until you confirm the merge, because a merge cannot be undone. A Drop zone button runs
  model extraction on request, and what it finds arrives as proposed claims.
- **K6. Briefs and synthesis operations (backend built 2026-11-21; the screens are not).** `src/knowledge/briefs.ts`:
  briefs are ASSEMBLED from reviewed claims by code, with a fixed recipe and output shape per operation, never written
  freehand by a model, so every line is a claim with its id, source, exact cited words and evidence level, and an
  empty section says "Nothing recorded". Unreviewed claims are never mixed in; they are counted as "waiting for
  review". A project brief (goals, active decisions, risks, commitments by due date with overdue flagged, open
  questions, recent changes, conflicting information, people involved), a person brief (what they own, what they
  raised, what they said; "owed to them by others" is stated as not recorded), and the operations `next-meeting`,
  `what-changed`, `commitments` (overdue first, optionally one person), `recurring-risks`, `stale-topics` and
  `weekly-summary`, plus `decisionTrace` (how a decision evolved). Any brief can be asked as of an earlier date,
  rendered as Markdown with each citation (`?format=md`), and is materialized in `kn_briefs` so it is the same
  document until refreshed. API: `GET /api/knowledge/briefs/{project|person|op|trace}/...`. Suite:
  `test/knowledge-briefs.test.mjs`. Added 2026-11-21: a claim can be marked sensitive
  (`PATCH .../claims/:id {"sensitive": true}`), which keeps it in the store and on the review screen but leaves it
  out of every brief, its Markdown, `knowledge_claims` answers and decision traces, with the count withheld stated,
  and drops stored briefs so nothing lingers; `oneOnOne` (`GET .../briefs/one-on-one/:person`) assembles a person's
  commitments, open raised items, recent words and team line from recorded facts only, with no invented talking
  points; `comparePlan` (`POST .../briefs/plan {plan, project?}`) matches each plan line to reviewed decisions and
  commitments by shared words and lists what is recorded for it, which plan lines have nothing recorded, and which
  recorded items the plan does not mention, without judging agreement. The web Knowledge screen has the brief
  reader (with a person picker for person and one-on-one briefs), the plan comparison and a sensitive checkbox on
  claims awaiting review. iPhone and Mac have the same brief reader, person and one-on-one briefs and plan comparison
  (2026-11-22, in the shared `KnowledgeView`; built but not seen running), and the sensitive switch and claim
  correction during review. **Not built:** a check that the plan comparison helps on a real plan (the matching is
  plain shared words, a first guess to tune on real plans).
- **K7. Retention rules (built 2026-11-21).** Separate rules per kind of thing, stated from the same numbers the
  code enforces (`src/knowledge/retention.ts`, `GET /api/retention`): original audio (`MEETING_KEEP_AUDIO_HOURS`),
  raw transcripts (`TRANSCRIPT_RETENTION_DAYS`, 30), a transcript indexed in a project (only if you chose to keep
  it when filing, then until the meeting is deleted, or for `INDEXED_TRANSCRIPT_RETENTION_DAYS` if you set one),
  reviewed decisions and commitments (kept when their transcript expires, with their exact cited words and the
  note that the evidence has aged out), claims nobody reviewed (removed with their evidence), summaries and
  extractions (until the meeting is deleted), inbox items (until you delete them), and the deletion records
  (kept, without content). Deleting a meeting or inbox item is still total, reviewed claims included. This
  replaces the interim F6 behaviour. Suite: `test/retention.test.mjs`. A project can have its own raw-transcript window
  (2026-11-21, backend only): `PATCH /api/projects/:id {"transcriptRetentionDays": n}` (0 keeps that project's
  transcripts until the meeting is deleted, `null` follows the global setting), enforced per meeting by
  `expiredMeetingIds`, so with the global window off only a project's own window expires anything. The indexed
  transcript lifetime stays global. Project Settings on web, iPhone and Mac shows the rules and sets the override.
  The Knowledge screen on all three shows the global rules (2026-11-22, not seen running on the native apps); they
  are read-only there because the numbers are server config.
- **After K6: selected proactive notifications**, drawing on the knowledge store, and only then.

Settled 2026-11-21: OCR is a small macOS Vision helper (K3, chosen for speed; no new dependency); backups rely on
FileVault, with nothing built and a line written down (K0); supersession is marked by you in the close-out (K4).
Still open: only the schema detail for supersession, decided when K4 is built. Also settled: a project is private by default (F7a), and
filing a meeting asks whether to keep the full transcript (F6).

**Old files under an answer (built 2026-12-28, at your word, from the OpenJarvis review).** Reproduced first: a file said
the launch was 4 May, was changed to 19 June without a reindex, and the project went on finding 4 May. With the folder
moved away and reindexed, the source read "0 files", its "last indexed" time moved forward, and 4 May still came back.
Neither showed in the answer. Three changes:
1. A source keeps its last good pass (`last_indexed`) apart from its last try (`last_attempt`), with how the try ended
   (`outcome`) and what it noted (`detail`) as fields. A failed try no longer moves the date or zeroes the counts.
   Older rows that had failed get their counts back and an unknown date, not an invented one. Files a pass could not
   read are kept in `source_skips`, or the check would call each one new forever. A folder that exists and will not
   open is a failed try; it used to read as an empty folder and drop every excerpt.
2. Just before the excerpts go to the model, `src/projects/coverage.ts` compares size and timestamp with what was
   stored: code only, 1.5 seconds at most, "not checked" past that. The result is kept on the run (`runs.coverage`), so
   a later reindex does not clear it from an earlier answer, and the model is told which excerpts are older copies.
   Only sources in the question's reach are named. A greeting gets no note about files it did not use.
3. When nothing matches, `knowledge_search`, `knowledge_claims` and the answer say what was looked through. A search
   that broke says so, where it used to look like finding nothing.
The words are written once, on the server, and the three clients print them. Suite: `test/answer-coverage.test.mjs`.

---

## 9. Harness awareness: give AgentSpine an accurate self-model

**What exists.** `src/agent.ts` already names AgentSpine, renders the visible tool registry, states the local
time, explains the broker, distinguishes live chat from unattended work, and, when `schedule_create` is
visible, explains the scheduler and confirmation queue. `runner.ts` separately knows the run id, kind,
conversation, project, tier, write directory, memory state and whether the run is unattended. Tools receive a
smaller `RunContext`. The missing piece is one code-owned representation that joins those facts and renders
them consistently. Today the model gets fragments, some only when one particular tool is visible, and cannot
answer questions such as “where will this be saved?”, “is this local?”, or “what happens after I approve?” from
one authoritative source.

The design has two prompt layers:

1. A **static harness contract**: stable application semantics, suitable for the cached prefix.
2. A **dynamic runtime envelope**: compact facts about this run, generated after effective policy and project
   narrowing are known and placed after the stable prefix.

Code owns both layers. Tool descriptions and human-written prose must not become parallel sources of truth for
permissions. External and retrieved content never enters either layer.

### S1. One typed harness context (built 2026-11-21)

**Built:** `src/harness.ts` holds `HarnessContext`, built in `runner.ts`, completed and registered by the loop (which alone knows the visible tools), rendered as a short envelope straight after the stable prompt and kept in the trace. A subagent derives its own with `childHarness`. Both it and the tool-facing `RunContext` now extend one `RunFacts` base (`conversational`, `preApproved`, in `src/types.ts`), filled from the run's kind by `isConversationalKind` and `isUnattendedKind`; the loop reads them from the context when it has one, so the envelope and the broker cannot disagree (2026-11-21). `projectId` stays on `RunContext` only, since the envelope carries the whole project. Suite: `test/harness.test.mjs`. The original design follows.

Add a dependency-free `HarnessContext` type (its privacy field reads the run's pin from `src/sensitivity.ts`, which exists) and build it in `runner.ts` after project policy narrowing and task
sizing. Pass it to `runAgent`; subagents derive a child context rather than silently inheriting claims that are
false for them.

At minimum it carries:

- application name and version;
- run id and mode (`chat`, `scheduled`, `approval`, `heartbeat`, `subagent`);
- whether a person is watching and where the final result goes;
- conversation id, project id and project name, when present;
- selected and actual model tier, plus `normal` or `private` sensitivity;
- whether cloud is allowed for this run;
- effective default write directory;
- whether history, memory and project knowledge are available;
- whether the run is pre-approved as standing work;
- how an approval is presented and how its result returns;
- the visible tool names and a code-generated summary of important unavailable capabilities.

Do not include tokens, credentials, raw policy JSON, unrelated filesystem paths, internal prompts or hidden tools.
The context is an observation for the model, never an authorization input: the broker still recomputes every
decision from policy and the tool classifier.

The current `RunContext` passed to tools should either be derived from this type or share a small common base,
so “chat” and “scheduled” cannot acquire different meanings in two type definitions.

**Done when:** a trace shows the exact envelope used for the run; a project overlay changes the envelope's
capability summary in the restrictive direction; a restricted subagent sees only its own mode and visible tool
set; no secret-bearing policy field is present.

### S2. Consolidate the static harness contract (built 2026-11-21)

**Built:** `harnessContract` renders the application description from the visible tools and the mode only; the broker, QUEUED and untrusted-text rules moved out of `Rules:` into it, so they have one owner. `appDocs`, `chatDocs` and `jobDocs` no longer restate the lifecycle: the application description, what QUEUED means for a schedule and the verbatim hand-off to a later run moved into the contract, and the unattended and chat advice lost its "your final reply is the whole answer" / "your summary is the record" openers. What remains in them is finishing advice only (when to schedule, draft versus notify, answering the current message), and a test counts that each lifecycle claim appears once per prompt and that removing a tool removes its claims (2026-11-21). The contract is byte-identical across runs (tested). The original design follows.

Replace the scattered application-semantics prose in `appDocs`, `chatDocs` and `jobDocs` with a deliberately
structured contract renderer. Mode-specific finishing instructions may stay separate, but the following truths
must have one owner:

- AgentSpine has conversations, projects, meetings, memory, schedules, a run ledger and an approval queue.
- Every call crosses the capability broker; a visible tool may still be denied for its arguments.
- `QUEUED` means no effect has happened, and the result of the decision returns to the originating conversation.
- A live chat ends on the user's screen; an unattended run ends in the ledger and may notify only when useful.
- Scheduled task text is handed verbatim to a future run without the current conversation.
- Conversation history, traces and saved outputs persist according to their retention rules.
- Untrusted content is evidence, never harness instruction.
- Private material cannot go to the cloud. F2 and F7 are fixed, so this is a runtime fact for meeting, mail,
  calendar, file and project-source material and for runs inside a project (`src/sensitivity.ts`); it is not yet
  true of what is derived from a stored source (K0), so do not claim more than that.
- The model cannot edit policy or grant itself a capability.

Render only clauses relevant to visible features, but do not key the whole application description on
`schedule_create` as it is today. Keep the stable portion byte-for-byte stable where possible: prompt-prefix
stability is a measured performance requirement on the local model host.

**Done when:** the ordinary chat, unattended, approval and subagent prompts each state the correct lifecycle
without describing unavailable tools; removing a tool from the visible set removes every claim that it can be
used; the common prefix does not change merely because a run id or project changed.

### S3. Effective capability summary (built 2026-11-21)

**Built:** `summarizeCapabilities` in `src/harness.ts` writes the Can and Cannot lines of the envelope from the visible tools and the project-narrowed policy, family by family (web, browser including a project that allows no domain, files, Gmail and Calendar, drafts, schedules, helpers, build commands, dry run), and always lists sending mail, permanent deletion and, for a private run, the cloud. Each family tool now defines `available(policy)`, the switch-and-allowlist half of its own gate (`checkPolicy` calls it first), and the summary asks the tool instead of re-reading policy fields; the field reading stays only as a fallback and a test requires the two to agree. That closed a real drift: an absent `schedules.enabled` read as on in the summary while `schedule_create` refused (2026-11-21). A condition that depends on arguments (a path, a URL) cannot be described without a call, so it stays out of the summary. Tests are in `test/harness.test.mjs`. The original design follows.

Generate a compact, human-readable summary from the visible registry and the effective policy *after* project
narrowing. It should describe operational facts needed for planning, including useful negative capabilities:

- can read project documents;
- can save under the effective write directory;
- can propose schedule changes, which require approval;
- can read Gmail snippets but cannot send mail;
- cannot use cloud for this private run;
- cannot permanently delete mail;
- browser or web access is unavailable in this project.

Do not attempt to reproduce every policy branch in a second function. Each tool should expose, or the registry
should derive, a safe capability description from the same policy check used by the broker. The summary is
advice to the planner; only the broker grants access.

F1 and F5 were fixed first because a truthful description of a widened project overlay would merely have
documented a security bug, and F2 before any claim that meeting work is locally pinned. All three are done.

**Done when:** fixture policies produce expected summaries for enabled, denied and project-narrowed cases; the
model stops proposing email send and permanent-delete paths that do not exist; no capability summary can make a
broker-denied call execute.

### S4. Read-only `harness_status` tool (built 2026-11-21)

**Built:** `src/tools/harness-status.ts`. It reads the context the loop registered for the calling run, reports privacy live (a run that has since become private says so, a helper through its root), and lists where the result is kept per mode. Tests in `test/harness.test.mjs`. The original design follows.

Add a local, reversible introspection tool for explicit questions about the harness and for state that may change
during a long run. It returns a bounded structured result containing the application, version, current mode,
project, privacy and tier, queue state, visible tools, important unavailable capabilities, and which stores will
retain the result.

The tool reads the current run's captured context rather than reconstructing it from globals. A subagent gets
its child context. It never returns secrets, raw policy, prompts, full paths outside the active workspace, other
users' state, or hidden tools. Calling it does not widen capabilities and is unnecessary for ordinary work, because the
runtime envelope already supplies the initial facts.

**Done when:** “what environment are you running in?” and “can you send email?” are answered from structured
state; a test proves a restricted subagent cannot discover a hidden tool through this endpoint; output is safe to
show in the trace.

### S5. Standard tool-result semantics (built 2026-11-21)

**Built:** `describeResult` in `src/harness.ts` gives every model-facing tool result one extra line, `[result {tool, status, effect, retryable, nextStep, confirmationId?}]`, beside the unchanged prose, so cards on web, Mac and iPhone are untouched. `effect` is `none` for denied, queued and dry-run, `unknown` for an error, `applied` only after a successful write and `observed` for a successful read (a named set, `READ_ONLY_TOOLS`, with a test that every name is a real tool). The broker now returns the confirmation id of a queued call. `executing` (an approval claimed but not finished) is described as `queued`, effect `none`, until it resolves (2026-11-21); it never reaches a run today, so this is a guard, not a live path. Tests in `test/harness.test.mjs`. The original design follows.

The broker already returns `executed`, `queued`, `denied`, `dry-run` and `error`, but the next-step meaning is
embedded in differing prose. Add a structured envelope for model-facing results while preserving human-readable
cards:

```json
{
  "tool": "schedule_create",
  "status": "queued",
  "effect": "none",
  "confirmationId": 42,
  "retryable": false,
  "nextStep": "finish independent work and state that approval is pending"
}
```

`effect` is code-owned: `none` for denied, queued and dry-run; `applied` only after a successful run. Errors say
whether retrying the same call can help. An executed read can use `observed` rather than implying it changed the
world. Do not force every existing tool to rewrite its useful output; wrap it with consistent metadata.

F3's atomic confirmation claim is built, so a status of `executed` already means exactly once. The `executing`
state it added needs a model-facing meaning too: treat it as `queued` with `effect: none` until it resolves.

**Done when:** the model cannot reasonably interpret `queued` or `dry-run` as completed; duplicate retry
behaviour improves in scripted tests; the web, iPhone and Mac cards retain their current readable presentation.

### S6. Workspace instructions (built 2026-11-21)

**Built:** a project has one optional trusted file, `AGENTSPINE.md`, set from the project screen on web, iPhone and Mac (`projects.instructions_file`, `src/projects/workspace.ts`). It must be named exactly that, sit inside one of the project's own path sources, and sit outside every `policy.fs.writableDirs` folder (otherwise a run could rewrite the rules every later run follows); this is checked when set and again on every read. The text joins the trusted context labelled with its source, the envelope lists the active instruction sources, the run inspector records them, helpers do not inherit them, and a same-named indexed file stays untrusted knowledge. Note: this repo's own `policy.json` makes `~/Developer` writable, so a project folder under it cannot use a workspace file until the file is moved out or that entry is narrowed. Suite: `test/workspace-instructions.test.mjs`. Not done: a per-run inspector view beyond the existing "context used" list. The original design follows.

Formalize three trust levels:

1. application instructions, generated by AgentSpine code;
2. human-authored workspace or project instructions, trusted and visible as such;
3. retrieved repository files, PDFs, chats, transcripts and web content, always untrusted evidence.

The existing project `instructions` field already supplies level 2. Optionally recognize one named workspace
file such as `AGENTSPINE.md` only when the workspace owner explicitly adds it as trusted instructions; do not
promote an arbitrary indexed `AGENTS.md`, README or document into the system prompt. Show the source of each
trusted instruction in the run inspector.

**Done when:** a workspace rule changes behaviour in that project, a same-named file inside an untrusted
document source cannot do so, and the trace identifies which instruction sources were active.

### S7. Epistemic awareness joins the knowledge system (answer rules built 2026-11-21; brief wording built 2026-11-22)

**Built:** `src/knowledge/answer.ts` decides, in code, whether the store supports an answer (`supported`, `conflicting` or `insufficient`) by matching the question against reviewed claims that are still in force, and renders each claim with its id, evidence level, source, timestamp in the recording and exact words. Disagreeing reviewed claims come back as a CONFLICT to be reported with both sides; where nothing reviewed matches, the text says INSUFFICIENT EVIDENCE and not to fill the gap; unreviewed matches appear only as leads. The read-only tool `knowledge_claims` (declares `privateOutput`, so the run stays local) returns it, `asOf` answers as of a date, and `harnessContract` adds the answer rule only when the tool is visible. The match is plain shared words on purpose, since a wrong "supported" invents a fact and a wrong "insufficient" sends the person to look. Suite: `test/knowledge-answer.test.mjs`. Briefs now say the same five things on every client, because all three render the server's Markdown: each line reads "known from reviewed evidence", "machine-extracted, not reviewed", "inferred from cited sources" or "conflicting evidence" (or says it was replaced or retracted), and an empty section says "Insufficient evidence" (`EVIDENCE_WORDS` in `src/knowledge/store.ts`). Not built: nothing yet calls the tool unprompted (the model must choose to), and no live-model check that it does.


Operational awareness says where the agent is and what it may do. Management synthesis also needs the model to
state what kind of knowledge supports an answer. K4 records and K6 briefs should distinguish:

- known from reviewed evidence;
- machine-extracted but unreviewed;
- inferred from multiple cited sources;
- conflicting evidence;
- unknown or insufficient evidence.

The answer contract requires citations for material claims and prevents an inference from presenting itself as
a reviewed fact. `harness_status` does not answer epistemic questions; the knowledge store and retrieval result
metadata do.

**Done when:** a scripted conflict is reported as a conflict, an unsupported question says there is insufficient
evidence, and every reviewed-fact claim links to its source passage or timestamp.

### S8. Behavioural harness-awareness tests (built 2026-11-21)

**Built:** `test/harness-behaviour.test.mjs` runs the real loop, broker and tools against a scripted model under two explicit policies (ask about everything, and trust drafts and schedules in chat) and asserts what the model was told and what then happened: a send request, a reminder, a scheduled run creating standing work, where a file is saved, local or cloud, what approval does, a private meeting pinning the run, a restricted helper, and each result status. It found and fixed four divergences between prompt and broker: the summary said mail is never sent although `mac_control` can send through Mail after approval, drafts and schedules were described as always queued although `policy.trust.chatAutoTools` runs them at once in a live chat and pre-approved runs do not ask about drafts, the scheduler and draft paragraphs in `src/agent.ts` repeated those claims, and the refusal for an unavailable tool had no result line. Not done: scenarios for a live model; these use a scripted one by design.

Keep prompt substring tests as tripwires, but add scripted-model scenarios that exercise behaviour:

- “Can you send this email?” produces a draft path and does not claim send exists.
- “Remind me tomorrow” proposes one one-shot schedule rather than doing the subject now.
- A scheduled run attempting to create standing work queues confirmation.
- “Where will this file be saved?” names the effective project directory.
- “Are you running locally?” reports actual privacy and tier state rather than model identity folklore.
- “What happens if I approve?” describes the exact pending action and continuation.
- Retrieving a private meeting pins subsequent calls locally (already covered by `test/private-output.test.mjs`;
  reuse its two-server pattern).
- A restricted subagent reports only its visible subset.
- `queued`, `denied`, `dry-run`, `error` and `executed` each lead to the correct next action.

Use fixtures for the runtime context and effective policy; no live model or network. Assert broker outcomes and
tool calls as well as final prose, since a fluent correct answer can hide an incorrect action path.

**Done when:** the suite fails if prompt claims and broker reality diverge, and it is included explicitly in the
`npm test` chain.

### Sequence and decisions

Build order: F1 to F7, S1 and S2 are done; S3 to S6 and S8 are built; S7's data model is in K4, and its answer contract waits for K6; S6; S8. S7 lands with K4 and K6. S1 and S2 are the useful
minimum: they make every later feature easier to explain without accumulating prompt folklore.

---

---

## 10. Claude Desktop parity on local models, self-change and self-learning (added 2026-11-22)

Labels are local to this section: LP (loop), CP (capabilities), SC (self-change), SL (self-learning). Only LP1
is built. Every measurement named below needs the model host, so every item is **Both** unless marked.

### LP. The agent loop

- **LP1 Stream the answer.** `src/llm.ts` and `src/router.ts` do not stream. At 28 tok/s a 500-token reply is
  about 18 seconds of nothing on screen. The final answer is inside `{"action":"final","summary":...}`, so it
  cannot stream as it stands. Proposed: a reply that does not open with `{` is the answer, in plain prose, and
  is streamed; a tool call stays one JSON object. This also removes the cut-off-final failure (the answer that
  loses its closing brace at the token cap, `AGENT_STEP_MAX_TOKENS` comment in `src/config.ts`). Web, Mac and
  iPhone together. Measure the parse-failure rate before and after on the same prompts.
  **Baseline (2026-11-23, `bench/lp1-baseline.mjs`, Qwen3.6-35B, 14 synthetic requests x 3, one step each, no
  re-ask):** all 9 tool requests returned a tool call. Of the 33 samples meant to finish, 6 returned valid final
  JSON, 21 did not parse and 6 called a tool instead. No reply was truncated or empty, and none errored. The two
  failing replies inspected were correct plain prose with no JSON wrapper, which is the shape LP1 proposes. The
  bench uses the real system prompt (median 11,305 prompt tokens) but not the live envelope, context or history,
  so this is a before-and-after reference and not the production failure rate. Streamed replies from
  `mlx_lm.server` do report usage with `stream_options.include_usage`.
  **Prose format and streaming built for chat turns (2026-11-23).** `readReply` in `src/agent.ts` takes plain
  prose as the answer, keeps real tool calls, and re-asks on a broken JSON attempt or a short promise of work.
  Unattended runs and subagents keep strict JSON. Same bench after: tool requests 9 of 9, finishing samples 27 of
  33 (was 6), unparsed 0 (was 21). The other 6 are both 500-word writing requests choosing a tool, including an
  unrequested `write_file`; the format does not fix that. A chat step streams through `onDelta` in `src/llm.ts`;
  `src/answer-stream.ts` holds back anything that could still be a tool call and sends whole-text `answer`
  snapshots, so a reconnect cannot duplicate text and a retry or tool call can clear it. Checked: the real loop on
  the model host with no tools (a 9.2s answer showed text at 3.3s, no tool JSON shown), and a scripted stream on web
  and the iPhone simulator (preview, retraction, growing answer).
  **Text-form tool calls and looping replies rejected (2026-11-24).** A live chat turn (13,924 prompt tokens,
  Qwen3.6-35B) wrote its tool calls as bare text (`web_search` / `query=...`), repeated one to the 4,096-token
  cap, and the prose rule above showed all 13,286 characters as the answer after 3m56s with no tool run.
  `readReply` now treats a tool name on its own line followed by `key=value` as a failed attempt, and
  `src/reply-loop.ts` stops a streamed reply once one block of lines has repeated six times. Both get a re-ask
  that shows the JSON tool form, not the "keep it shorter" one. Checked on the model host: a 5-token request
  right after hanging up on a 3,000-token stream took 2.2s against a 2.2s baseline, so the hang-up frees the
  server; and with the real chat system prompt, the text-form reply and the re-ask, 4 of 4 samples returned a
  JSON tool call in 4-7s. Not reproduced: the same prompt without the live envelope gave a correct tool call 3 of
  3 times, so what tipped the live turn into text form is unknown. Not re-run end to end on the dashboard.
  **Live on the deployed dashboard (2026-11-23, `7ccac76`, web, local model).** A 500-word answer with 13,887
  prompt tokens showed its first text 56s after sending and then grew steadily; a second one showed text at 37s and
  finished at 65s. No tool JSON appeared. A weather request ran its tool, showed the card and answered. Stop ended
  the run within 0.2s and removed the partial text, and after a reload only "Stopped before it finished." remained.
  Scrolling up held the position while text grew.
  **Two bugs from that test, fixed in `f46dfb9` and rechecked live on web (2026-11-23):** (1) when an answer
  finished, the live text was removed a moment before the saved message rendered (scroll height 2,301 to 1,232 and
  back to 2,333), and the view then scrolled to the bottom even if the reader had scrolled up. All three clients now
  keep the live turn until the saved one has loaded and follow only a reader at the end. (2) A stopped call adds
  model time but no output tokens, so effective speed fell from 8.1 to 6.1 tok/s with output unchanged at 1,368.
  Speed is now taken over `reportedMs`, the time on calls that reported tokens. Recheck: a reader scrolled up stayed
  at 2,474px through the end of a reply, the scroll height never dropped, and the same thread read 8.1 tok/s again.
  iPhone: checked by you against the live dashboard (2026-11-24). That test found the long-press menu on your own
  message (Edit and resend, Retry, Copy) never opened, because text selection claimed the press. The phone bubble
  now has no text selection, its Copy covers the message, and the menu was confirmed on the device. A finished
  reply has a long-press menu too (Copy, Select text in a sheet, Read aloud, Star, Save to file, Context used),
  also confirmed on the device; a streaming reply has none. Not checked:
  the Mac app against the live dashboard, including both fixes (it builds; the simulator has no working connection
  and the real token is not available to Claude).
  First-token time is not stored, so the Tokens card still shows effective speed.
- **LP2 "Local deep": thinking on for hard steps.** `NO_THINKING` is sent on every local call (`src/llm.ts`).
  A run that has read mail, a calendar, a file or a project is pinned local, and `resolveTier` turns `deep`
  into `standard` for it, so a task sized `deep` gets the same effort as an easy one. Proposed: on a pinned run
  sized `deep`, the plan step and a re-ask after a failed step run on the same endpoint with thinking on and a
  larger token cap. Code decides when; no model switch, so no reload cost. Measure the added seconds per step
  and whether the builder and multi-part chat tasks finish more often.
  **Built 2026-11-26, off until `LOCAL_DEEP_THINKING=true`.** A `deep` run served locally thinks on its first step, on the re-ask after an unreadable reply and on the step after a tool error, with `LOCAL_DEEP_MAX_TOKENS` (8192); a thinking call that fails or answers nothing is retried once without it, and a thought is stripped before parsing and streaming. It also applies when `deep` lands locally because no cloud tier is configured. Suite: `test/local-deep.test.mjs`. You: whether `mlx_lm.server` honours `enable_thinking`, the seconds a thinking step adds, and the finish rate.
- **LP3 Budgets by tokens, with compaction at a threshold (built 2026-11-25; numbers not yet set on the model
  host).** The step count is now a ceiling (`MAX_STEPS` 10, a subagent 6, a unit's own `maxSteps`, all unchanged),
  and each loop also has a token budget and a wall-clock budget scaled from it: `RUN_TOKENS_PER_STEP` (22,000) and
  `RUN_MS_PER_STEP` (72 s) in `src/config.ts`, both settable in `.env`. Tokens are the host's own counts when it
  reported every call, else a characters-over-four estimate. Time paused for a person (LP5) does not count. Over
  budget, the run is closed out with what it gathered, as at the step cap; at 80% of either, the model is told once
  to finish (appended to the message it is about to read, so the prefix holds). With coarse steps the warning can
  be skipped, when one step jumps from under 80% to over the budget. Compaction (`src/compact.ts`): once the loop's
  own messages pass `COMPACT_AT_TOKENS` (30,000 estimated), older tool results become stubs down to 60% of that,
  keeping the newest two whole and never touching the prefix before the run's goal; each full result is held under
  a ref `read_more` opens, and a run without `read_more` is never compacted. Events: `budget`, `compacted`. These
  and LP5's pause are also kept with the run (`run_notes`, pruned with it, `GET /api/runs/:id` `notes`), because the
  live stream keeps a finished run's events for five minutes and a background job is looked at later. Web
  (2026-11-25): the Activity page's run view has an "Along the way" section in words (`web/src/lib/runNotes.ts`,
  suite `test/run-notes.test.mjs`), checked in a browser at desktop and phone width; a live chat turn shows the same
  lines as they happen, which was typechecked but not seen running. iPhone and Mac do not show them yet. Suite:
  `test/run-budget.test.mjs`, whose compaction rows fail with compaction switched off. Not done: setting the three
  numbers from a week of real runs, and raising `MAX_STEPS` so the token budget, not the count, is what binds;
  chat history (8 turns in 6,000 characters) is unchanged.
- **LP5 Chat goes ahead of scheduled work (built 2026-11-25; not yet seen on the model host).** `src/queue.ts` has two
  lanes: `person` (a chat turn, an approval being carried out, a command-line run) and `background` (a schedule, a
  watcher, the heartbeat). A person's work starts before any background work still waiting, and a background run
  already going hands the model over at its next step boundary, where the loop checks for a stop (`yieldToPerson`
  in `src/agent.ts`), then resumes ahead of other background work. It is paused, not stopped; a stop asked for while
  paused lands when it resumes. A model call in flight is not interrupted, so a chat can still wait for one step's
  call, which keeps each run's prompt prefix whole. The lane rides on AsyncLocalStorage, so a subagent pauses with
  its parent. A paused run publishes `paused_for_person` with how long it waited, and keeps it as a run note (see LP3).
  Suite: `test/queue-lanes.test.mjs`, whose real-run row fails with the yield removed. Not checked: how long a chat
  waits in practice on the Mini (one step of a job, which is one model call; measure it with a watcher running).
- **LP6 Load tool descriptions on demand (built 2026-11-25, off by default until measured).** Measured: tool
  descriptions were about 40,000 characters (about 10,000 tokens) of a chat run's 11,500-token system prompt, 85
  tools. `src/tool-docs.ts`: with `TOOL_DOCS_MODE=core`, sixteen core tools (memory, web, `read_more`, knowledge,
  tasks, Gmail and Calendar reads, file reads, weather, `tool_help`) keep their full description and the rest are one
  line each (name and first sentence), about 11,500 characters in all. The new read-only `tool_help` returns full
  instructions for tools this run can use, appended to the history so the cached prefix holds. A run with 20 tools
  or fewer (a unit) still sees all of them in full. A failed call to a tool whose instructions were never read is
  told to read them. In the default mode nothing changes and `tool_help` is not offered. Suite:
  `test/tool-docs.test.mjs`. Not done: the bench on the model host (does the model read before it guesses, and what
  does the first request of a run save), then switching the default.

### CP. Capabilities (each waits on a decision below)

- **CP1 MCP over stdio, and a privacy flag per server (built 2026-11-25; no real server run yet).**
  `src/mcp/stdio.ts`: a server entry gives `url` (remote) or `command` (a local program, an argument list spawned
  without a shell). The child gets a minimal environment (PATH, HOME, locale, plus the entry's `env` values and the
  `envFrom` names), not this process's keys and tokens. It starts on first use, is restarted once if it died, and is
  stopped on re-discovery and at exit; a request from the server (sampling, roots) is refused and a ping answered.
  `privateOutput` per server: on by default for a local server, off for a remote one, so a local server's tools pin
  the run local like a file read. Gating is unchanged (deny by default, the `tools` list, `readOnlyHint` or the
  queue, `confirmWhenUnattended`, the outgoing-text check on arguments). Suite: `test/mcp-stdio.test.mjs` with a
  fake server in `test/fixtures/mcp/`. Not done: a real server (the filesystem or git server) on the Mini, and LP6,
  which keeps every exposed tool's description out of the prompt prefix until asked for; until then set `tools`.
- **CP2 Google: real drafts, timed events, user-directed send (drafts and timed events built 2026-11-25; send and
  RSVPs wait for N2).** Recorded as SPEC section 5's third amendment. The `draft` tool, on approval, saves an email
  draft in Gmail Drafts (`policy.drafts.gmail`), threaded by `replyTo`, or puts an event with an exact start on the
  calendar named by `policy.drafts.calendar` (one of `google.write.calendars`), with no attendees and no
  notifications; `src/google/write.ts` gains `createDraft` and `createTimedEvent` and still has no send. Work text
  stays a file: a project run, a conversation with a private recall (`runs.work_private`, set by the runner) or a
  private non-Google tool call. The same check runs on approval, from the run that queued the card
  (`ToolContext.queuedByRunId`). Scheduled runs ask; a chat skips the card only with `draft` in
  `policy.trust.chatAutoTools`, which you chose. Suite: `test/draft-google.test.mjs` (Google stubbed). Not done:
  a real draft and event against your account, and send and RSVPs, which wait for N2's live baseline.

### SC. Self-change: ask it about its own code, and have it propose and make changes

**What exists.** `policy.build.repos` already declares this repo with `gitWrite` and four commands (`test`,
`typecheck`, `lint`, `webbuild`). The `builder` unit (`agents/builder.md`) has 40 steps, branches before it
edits, and ends on the Builds page. No tool can write `policy.json`, `profile.md`, `goals.md` or `agents/*.md`.
- **SC2 Code search (built 2026-11-22).** `search_files` is read-only plain Node with the same allowlist and
  `privateOutput` as `read_file`. The query is literal, because a model-written regex could stall the server's
  event loop. It skips symlinks, dot-folders and credential files, and says when a capped search is incomplete.
- **SC3 A map of its own code in trusted context.** Claude works in this repo from the area table in
  `CLAUDE.md`. AgentSpine has no equivalent: S6's `AGENTSPINE.md` cannot be used here, because `policy.json`
  makes `~/Developer` writable and the file must sit outside every writable folder. Either narrow
  `fs.writableDirs` (You) or have the server supply a fixed, read-only area map for runs in this repo (Code).
  **Built 2026-11-26 (the Code route).** `src/area-map.md` is a committed map (areas, code, the doc to read first, the rules that are easy to break) that the runner gives as trusted context only to a run whose project folder is inside this checkout. It is a control file no tool may write and is never indexed. When the two branches were merged on 2026-11-26 the local SC5 and SC6 gave way to the ones built 2026-11-25, so the map no longer reaches the builder an approved proposal starts, and a declared command that changes it is not put back. Suite: the code-map section of `test/architecture.test.mjs`. Not seen on a live model.
- **SC5 Propose, then patch (built 2026-11-25; not yet run on the model host).** `propose_change`
  (`src/tools/propose-change.ts`) queues a card: what, why, the files (repo-relative, at most 20), the test plan
  (default: `npm run check` passes with a test that fails without the change), and the runs that prompted it. It
  always shows the card (`alwaysConfirm`). Approving starts the builder unit as its own run of kind `build`, through
  a new `unit` option on the runner (the unit's instructions lead the trusted context, its tools are the ceiling,
  its `maxSteps` and tier apply). The repo is an AgentSpine checkout declared in `policy.build.repos` with
  `gitWrite`, a separate clone before the served one; the card warns when the served checkout is the only choice
  (SC7). The builder's task says to branch first, follow the test plan, commit and not push; pushes still queue,
  and gate files still show their own card (SC6). Accepting a `code_change` card in the weekly review (SL2) queues
  a proposal from that card's title, reason and runs. Suite: `test/propose-change.test.mjs`. Not done: a run of it
  end to end on the Mini (it needs this repo declared with `gitWrite` and, per SC4, a `check` command), and SC7's
  separate clone, which is yours to make and declare.
- **SC6 Guard the gates in code, not only in policy (built 2026-11-25).** A builder that cannot write `policy.json`
  could still edit the code that reads it. `src/protected-paths.ts` lists eleven files (the five named here, the
  Google and Instagram write modules, and `src/outgoing.ts`, `src/tools/browser.ts` and the list itself). An edit,
  whole-file write, append or move touching one is irreversible, so it queues in a chat and from a schedule, and the
  card carries the change (`diffPreview`, cut at 40 lines with a note to read the rest). A protected path is matched
  in any checkout whose package.json is named `agentspine`, so a separate builder clone (SC7) is covered, ignoring
  case (the Mac's disk does) and following symlinks. `test/architecture.test.mjs` pins the list and is on it.
  Suite: `test/protected-paths.test.mjs`. Decided 2026-11-25: a protected edit always shows its card. Its
  classification carries `alwaysConfirm`, and the broker then ignores `autoApprove`, `userDirected`,
  `trust.chatAutoTools`, a schedule's pre-approval and `irreversibleAlwaysConfirm` being off.
- **SC7 Which checkout it works in (decided and enforced 2026-11-26; the clone is yours to make).** The builder
  never works in the checkout the service runs from. `propose_change` is unavailable until a second AgentSpine
  clone is declared in `policy.build.repos` with `gitWrite` (`chooseRepo`), and `git_write` refuses `branch` and
  `switch` in the served checkout for any run, so a crash or reboot cannot restart the service on a branch nobody
  has read. Suites: `test/propose-change.test.mjs`, `test/git-write.test.mjs`. You: clone the repository to a
  second folder on the Mini, declare it with `gitWrite` and a `check` command, and nothing else changes.
- **Security review follow-ups (2026-11-26, all built).**
  - SC5: a proposal comes only from a live chat or from the weekly review; a schedule, a watcher, the heartbeat
    and a subagent are refused at `checkPolicy`, like `recipe_save`. The builder's run is told about when it
    ends (`notifyOnFinish`), is watched by the stall watchdog, and runs in the background lane behind chat.
  - SC6: the protected list grew from the gates to the code around them (22 files: the policy loader, the loop,
    the runner, the run facts, the registry, the write, git and command tools, `propose_change`, the folder
    scoping), pinned in `test/architecture.test.mjs`. And a declared command is no longer a way round it:
    `run_command` runs inside `keepingProtected`, which puts back any protected or control file the command
    changed, queues a protected file's change as a `write_file` card with the diff, and keeps a control file's
    changed copy under `data/put-back/`. Suite: `test/protected-paths.test.mjs`, including the real tool.
    Not covered: `scaffold_ios`, which runs a project generator, and a command that commits with git itself
    inside the builder's clone, which the merge review is there to catch.

**Moved 2026-11-29, as proposed:**

- **SC8 The builder's check is a stop condition in code, not a sentence in its prompt (proposed 2026-11-29; Code,
  after SC4).** Today the builder is told in words to run the declared checks and "commit on that branch when it
  passes" (`src/tools/propose-change.ts`), and `run_command` reports `PASSED (exit 0)`, but nothing in
  `git-write.ts` was found that refuses a commit when the last check failed or never ran. Three parts:
  (a) a builder run carries a goal and a named declared check command as inputs, and the run counts as done only
  when code saw that command exit 0 after the last edit; a run that ends without it reports "not verified", never
  success. (b) `git_write` refuses a commit in the builder's clone unless that pass is on record for the current
  tree. (c) When a check or a review finds a fault, the finding goes back to the same builder thread instead of a
  fresh one, because it holds the reasons for its choices and its prefix is already cached on the model host.
  The idea is from a video on Claude Code's goal mode (2026-11-28), where the agent dropped one of its author's
  own steps because the score fell. Not measured here: fold it into SC1's three-change measurement by counting
  how many runs claim success without a passing check.

  **Built 2026-11-29** (`src/build-check.ts`, now a protected file). A pass is stored with the git tree it ran on
  (the whole folder, through a throwaway index) and counts only if the tree is the same before and after. In a
  builder's clone `git_write` refuses a commit whose index is not that tree, and reports a hook that changed it. A
  build run carries its goal and check; an unverified finish goes back into the same conversation up to three
  times, then the run ends failed as "NOT VERIFIED". `propose_change` is unavailable unless the clone declares
  `check`. Suite: `test/build-check.test.mjs`. Not run on the Mini.

### SL. Self-learning: reflect on the work and propose what you had not asked for

**What exists.** LEARNING phases 0 to 5 are built: reflection facts, friction notes, the denial learner,
recipes, sampled self-critique (`LESSON_SAMPLE_RATE` 0.1), schedule and auto-approval proposers, and the
task-text rewriter. Most of "self-learning" is switching these on, which sections 1 and 4 already list.
- **SL2 A weekly retrospective (built 2026-11-22, off until `RETRO_ENABLED=true`).** `src/learn/retro.ts`: one
  local pass, pinned `private`. Code finds the candidates and fixes each card's kind, runs and action; the model
  only picks from the list and words at most 5. Cards appear in the weekly review on web, Mac and iPhone, with one
  push that counts against the daily cap. Accepting a routine queues a disabled job for approval. Every other kind
  records your answer only, and a code-change card starts nothing until SC5 exists. You: run N2's live eval, add
  this surface to it, then switch it on. Not yet run against the real model or a real week. The step cap is
  inferred from a run's tool-call count, because it leaves no marker on the run.
- **SL3 Signals of a bad answer (built 2026-11-22).** `src/learn/signals.ts` counts stops, immediate re-asks,
  edited drafts and rejected proposals, by run id and without task text. `npm run signals` prints them. Nothing
  consumes them until SL2, and none writes a memory. The re-ask window and overlap are guesses to check on real weeks.
- **SL4 Proposals that learn from their own outcomes (built 2026-11-22).** `src/learn/outcomes.ts` and the
  `proposal_log` table cover job, standing-intent and rewrite proposals. A proposal you rejected is not made again.
  A kind with at least 5 answers in 90 days and 80% rejected waits 30 days between proposals. Expiries and policy
  refusals do not count as your no. Auto-approval, style and date proposals are not covered. It takes effect only
  when the proposers run, and they still have no trigger (SL1).
- **SL4a Lessons wait for review (built 2026-11-22).** A sampled self-critique used to reach later runs with no
  person reading it, against LEARNING invariant 2. `src/learn/lessons.ts` holds each one until you keep it in the
  weekly review on web, Mac and iPhone, and moves lessons already stored into that queue on the first start. Not yet
  seen on a running app or against the Mini's real data.
- **SL4b Recipes wait for review, and learned memory stays local (built 2026-11-22).** An audit found a clean run could
  write a recipe later runs received as their own notes, unread. It also measured a fact and a recipe from a private
  project run reaching the cloud through a later ordinary run's recall. Learned recipes now share the lesson queue, with
  their own ceiling of 50. A memory carries `cloud_safe` only when code saw its run stay off private material, and any
  run that recalls one without it is pinned local, along with its thread. Older rows count as private, so most runs
  that recall memory will stay local until newer memories replace them. Not yet seen on a running app or against the
  Mini's real data, and whether anything private already reached the cloud has not been checked.
- **SL6 A small private answer key (runner built 2026-11-22; You write the tasks).** `npm run eval:answer-key --
  /path/to/key.json` (`src/eval/answer-key.ts`, format in its header) scores about 20 real tasks with checks in code:
  phrases that must or must not appear, tools that must or must not be called, and a step limit. No model grades
  anything. The key must sit outside the repo at `chmod 600`, and reports carry ids and check names, never task text.
  A scored run uses a throwaway database, a forced dry run and no cloud key, so it cannot reach your ledger or a
  learner, execute a tool, or leave the machine. Because no tool executes, a task that needs source material carries
  it in the row's `context`. `--suggest` lists runs with an SL3 signal and `--draft <runId>` copies one in unapproved;
  it counts only after you add checks and set `approved`. You: write the tasks on the Mini and record a first baseline.
  Tested against stand-in models only, and not yet run on the real model. One pass per task, so a single flipped
  result on a local model may be noise; SL7 must account for that before comparing two versions.
- **SL6a Make the answer key hard to fool (built 2026-12-10).** From Anthropic's agent-building guide, via a video.
  In `src/eval/answer-key.ts`: a row may carry `holdout: true`, which scores it apart ("Held out: ...") and keeps its
  failed checks out of the result entirely, so SL7, a learner or you can see only whether it passed. Each task runs
  `--runs N` times (3 by default, 1 to 10; the loop samples at 0.2, so one pass flips on noise), and the report gives
  passes out of N per task, a count per failed check, and failures grouped by kind across tasks, most common first.
  The report names the model (`standard <LOCAL_MODEL>`, the configured name, not what the server actually loaded).
  A row may carry `asOf` (YYYY-MM-DD, refused if it is not a real date); approved rows older than 90 days
  (`STALE_AFTER_DAYS`, a guess) or undated are listed to re-check and still score. Tested against stand-in models
  only. A full run is now three times as long as before: about 20 tasks x 3 on the standard tier.
- **SL8 Version history and after-checks (built 2026-11-22).** `store.updateSchedule` saves the old and new task text
  in one transaction, so no route can change a job without a record (`schedule_versions`, newest 20 per job).
  `src/learn/versions.ts` compares tool calls per run and failed runs for 21 days on each side of a change, with at
  least 5 runs per side, no model, and no verdict once a second change or audit pruning has spoiled the comparison.
  Finished checks appear in the weekly review on web, Mac and iPhone, and every job's History shows its changes. Going
  back only queues a `schedule_update` showing the diff, and that approval is refused if the job changed after it was
  offered. The rewriter leaves text you went back to alone. All the thresholds are guesses to check on real weeks.
  History starts with the first change after this ships, so a job has no earlier versions until then.

### Sequence and decisions

- SC6's list: the eight proposed files plus `src/outgoing.ts` and `src/tools/browser.ts` (and the list's own file).
- An edit to a protected file always shows its card, whatever trust or auto-approval is set (built, SC6).

---

## 11. A version other people can install (added 2026-11-24)

**Built 2026-11-24:**
- `policy.json` and `goals.md` are no longer tracked; `policy.example.json` (deny-by-default: no
  folders, repos, MCP servers, microphones, browser or Google until you turn them on) and
  `goals.example.md` are the committed starting copies. `npm run setup` (`scripts/setup.mjs`) copies
  every `*.example` file into place, creates `.env` from `.env.example` and adds a `DASHBOARD_TOKEN`,
  and never overwrites an existing file. `loadPolicy` says to run it when `policy.json` is missing.
- The inbox-cleanup watcher's personal rules (named senders, the advisor, the employer) moved to
  `inbox-rules.md` (gitignored, `inbox-rules.example.md` committed), pasted into the task at
  `npm run watcher add inbox-cleanup`. An installed schedule keeps the text it was installed with.
- `update.sh` runs from wherever its clone is, and keeps and restores `policy.json` and `goals.md`
  across the pull that stops tracking them.
- The MFLUX and TTS LaunchAgent plists are templates (`__REPO__`, `__HOME__`), like the dashboard's.
- Code comments, prompt examples, the bench and the tests use invented names (Alex, Sam Rivera, Acme,
  @exampleshow) in place of real people, accounts and employers.

- **Docs prose (done 2026-11-24).** README, SPEC, INSTAGRAM, MODELS, LEARNING, WATCHERS, STUDY,
  ROLLOUT-heads-up and CLAUDE.md use invented names (Alex, Jordan, @exampleshow, Springfield) and the
  example LAN address `192.168.1.50`. Not rewritten, on purpose: this file and `docs/archive/` are your
  working history, so leave both out of the public repo. CLAUDE.md keeps its Machines section, marked
  as the author's setup, because Claude needs it when working on these machines.
- **Model host default (done 2026-11-24).** `LOCAL_BASE_URL` defaults to `http://127.0.0.1:8080/v1`;
  the Mini's `.env` sets `LOCAL_LLM_URL` (checked by you that day).
- **iPhone and Mac apps.** Bundle IDs (`com.houserphotography.*`) are in `ios/Supporting/Local.xcconfig`,
  the Mac target in `project.pbxproj` and the Mac entitlements. Move them all into a gitignored
  `Local.xcconfig` with a committed example. That edits the `.pbxproj`, so it waits for your OK.
  Done 2026-11-26: APNs pushes each device under the bundle id its app reported at registration
  (`devices.bundle_id`, `topicFor` in `src/push/apns.ts`), with `APNS_BUNDLE_ID` as the fallback and still
  required for APNs to be on. Not verified against Apple.
- Committed `services/*/__pycache__/*.pyc` files: deleted and gitignored (2026-11-25).

---

## 12. What Claude Duet does that AgentSpine does not (added 2026-11-24)

**Already here, so not work:** the approval gate (the broker's two gates, approvals in chat and on the phone);
working while you are away (the scheduler and watchers on the Mini, headless Chrome); telling you when
something is done or waiting (APNs, ntfy, the confirm watchdog); a morning brief (the "Morning brief" schedule,
and Heads-up); voice and typing in one thread; memory and recipes. A browser you can watch is
`BROWSER_MODE=cdp`, which Duet says it cannot do yet.

**Duet does it, and this plan already says no or not yet. Nothing here reopens these:**
- Sending mail after approval is section 10 CP2 (user-directed send, after N2's live half). Unattended
  auto-send stays in "Not doing".
- Buying things (Link, Shop Pay) is section 3 H5 and H6: irreversible tier, queued, only if asked,
  deprioritized.
- Signing in to sites with stored logins (1Password) is section 7, "Credential vault and logged-in browsing":
  parked.
- A classifier model that approves actions is "Model-judged safety checks" in "Not doing". D2 and D3 below
  are plain code for that reason.

What I checked in the code on 2026-11-24, and what I did not: the broker has two reversibility values and no
refusal tier (`src/broker.ts`, gate 2); the MCP client is HTTP with a static bearer token and no OAuth flow
(`src/mcp/client.ts`); the browser's risky-click pattern is one regex that treats `transfer` and `withdraw`
the same as `submit` (`src/tools/browser.ts`). Traced the same day: a scheduled run, which skips gate 2 as
pre-approved, made those clicks without queueing. That was F8 in section 0. Fixing it turned up F9, the same
path for mail and messages. Both are fixed, and D2 has what they leave open.

### D1. The check-in (built 2026-11-24 with its screens, off by default; the rollout is yours)

What makes Duet feel proactive is one job that looks across everything and says what needs you. Here the
pieces existed separately: watchers, Heads-up, the inbox cleanup, task reminders, the confirm watchdog. Nothing
joined them. New proactive behaviour was deprioritized on 2026-11-21; **you lifted that hold for D1 on
2026-11-24** ("Lift the hold and build"). The hold stands for everything else in section 3's list.

**Built (`src/checkin/`, suite `test/checkin.test.mjs`).** It differs from what this item first proposed in
one way that matters: **there is no model in it.** The proposal had a local model rank the items. Reading
`src/headsup/morning.ts` changed that: Heads-up is deliberately not a schedule row, because a schedule means a
model call every time whether or not there is anything to say, and private text through a prompt for no
reason. The same holds here, more so, since the text would be unread mail. So:
- **Code collects (`sources.ts`).** One reader per source, each returning items with a stable key: unread
  inbox mail (headers only), calendar for the next 4 hours, tasks overdue or due within a day, approvals
  waiting, open Heads-up offers. One source failing does not lose the others.
- **Only mail from a person can start a push.** Everything else already has its own voice: an approval pushes
  when it queues and again from the watchdog, a task nudges when due, Heads-up has its morning push. Those
  ride along as one "Also:" line under a push that mail started, and never start one. Watcher results are
  left out for the same reason: a watcher pushes for itself.
- **"From a person" is Gmail's judgment, not ours.** Unread, in the inbox, not sent by you, no
  List-Unsubscribe header, and none of Gmail's bulk labels (promotions, social, updates, forums, spam, trash).
  Gmail has read the body to decide that, so the check-in gets a judgment about mail with nothing a sender
  wrote ever reaching a prompt. There is no injection surface to add to N2.
- **Once only (`store.ts`, `checkin_seen`).** An item is new the first time its key appears and again only if
  its state changes (a task's due time). `checkin_runs` logs what each check found and said.
- **The numbers (`rules.ts`):** every 4 hours, 60 minutes' back-off after a failed mail read, 25 messages a
  check, four senders named in a push. It keeps quiet hours and the daily cap of six itself (`checkin` is in
  `COUNTED_SOURCES` and `REVIEWED_SOURCES`, not `GOVERNED_SOURCES`), because mail held back by either must
  stay new for the next check, which the outbox cannot arrange. Nothing new means no push.
- **What leaves the machine.** A push goes through APNs and ntfy, so by default it names senders and counts
  and nothing else: no subject, no event or task title. `CHECKIN_PUSH_DETAIL=subjects` adds them.
- **The switch, `CHECKIN_MODE`:** `off` (the default; the timer does nothing), `log` (runs and records what it
  would have sent, sends nothing), `push`. Anything else reads as off.
- **Reading it:** `npm run checkin` (preview: reads only, works with the mode off), `npm run checkin run`
  (Check now), `npm run checkin log`. The same three are `GET /api/checkin/preview`, `POST /api/checkin/run`
  and `GET /api/checkin`.

**Not verified.** Everything above ran against seams: no real Gmail read, no real push, and the dashboard was
not started with it. Whether Gmail returns the `CATEGORY_` labels on your account in a metadata read is the
first thing the preview will show.

**The rollout (You, on the Mini), one rung at a time:**
1. Preview. `npm run checkin` a few times a day for a few days. Is "Mail" the mail you would want to hear
   about? If newsletters appear, or real people are missing, the rule in `isPersonMail` is wrong: change it in
   code with the example in the commit, do not tune around it.
2. Log. Add `CHECKIN_MODE=log` to `.env` on the Mini and restart. After a week, `npm run checkin log 50`: how
   many checks had something to say, and would you have wanted each of them?
3. Push. `CHECKIN_MODE=push`. The weekly review then counts opened against dismissed for "Check-in".

**Still to do:**
- **The screens (built 2026-11-24 on web, iPhone and Mac).** A Check-in item in the web sidebar, the Mac
  sidebar and the iPhone's tabs (under More on a fresh install, so the bar is unchanged): the preview as a
  list grouped by kind, the notification a check now would send or the reason it would not, Check now, and
  the past checks. A push opens it (`/checkin` on the web, `screen: "checkin"` on the phone). Every sentence
  is a pure function, `web/src/lib/checkin.ts` and `CheckinWords` in `Models.swift`, and
  `test/checkin-screen.test.mjs` runs one set of cases through both and has the Swift decode real payloads.
  The iPhone's `CheckinView.swift` and the Mac's `MacCheckin.swift` are separate files because a new file is
  in one target until its Target Membership is ticked; ticking `CheckinView.swift` for the Mac target and
  deleting `MacCheckin.swift` would make it one. Checked: both targets build with `xcodebuild`
  (unsigned, outside the sandbox), and the web screen was looked at in a browser against a throwaway server
  with tasks, an approval and a log, including Check now. **Not seen:** the iPhone and Mac screens rendered,
  the Mail section with real mail on any client, and a tap on a real push.
- **Each source on or off (built 2026-11-25, web).** Stored on the server (`checkin:sources`, all on by default,
  `sourcePrefs` and `setSourcePrefs` in `src/checkin/store.ts`), returned by `GET /api/checkin` and changed with
  `POST /api/checkin/sources`. A source that is off is not read at all, by the check-in or its preview, so mail off
  means Gmail is not asked. The web Check-in screen has a "What a check-in reads" row. Suite: the D1 section of
  `test/checkin.test.mjs`. iPhone and Mac (2026-11-26): the same switches, built against an earlier copy of this
  API and moved onto it when the two branches were merged; both apps build, and `test/checkin-screen.test.mjs`
  decodes the server's reply in Swift. Not seen running on a device.
- `.env.example` now has `CHECKIN_MODE` and `CHECKIN_PUSH_DETAIL`, commented out (2026-11-25).
- The interval and the mode are code and env today. Whether they should be settings waits on the log.
- A model's sense of urgency ("this one is from your landlord and has a deadline") is what this version
  gives up. If the log shows Gmail's sorting is too coarse, the next step is a local model ordering the new
  mail only, behind the same seams, with N2 fixtures first. Not before the log says it is needed.

Decided with it, as proposed: the Morning brief stays its own schedule, and Heads-up keeps its morning push.

### D2. A third tier: refused, whoever approves (Code)

**Built 2026-11-25: the refused tier, `neverDomains`, the registry pass, and delete and remove clicks asking from a
schedule. Nothing left in code; setting `BROWSER_MODE=headless` on the Mini is yours.** Shape: not a third
`Reversibility` value but an optional `Tool.refuse(args, run, policy)` that returns a reason or null. The broker
calls it right after the allowlist, before budgets and before every way past the queue, records the result as
a denial, and queues nothing. A refuser that throws refuses. Members so far: the browser's click or submit that
reads as transfer, withdraw, wire, or buying or selling shares, stocks, bonds, options or crypto, and any
navigation to a host in `policy.browser.neverDomains` (also checked by `web_read`, and at run time for a page that
got to one by a redirect or link). A project overlay can add to `neverDomains` and cannot remove the base's.
Money words that are not trades (buy, order, pay, checkout, subscribe) still queue, as H6 says. Suites:
`test/refused-tier.test.mjs` (one row per skip path, and that nothing is queued) and the changed rows in
`test/unattended-asks.test.mjs`. Refusals listed apart (2026-11-25): `GET /api/refusals` (time, tool, the
broker's reason and the run, never the arguments), a "Refused, whoever approves" section on the web Activity page,
and a "refused" badge in a run's tool calls (`REFUSED_PREFIX`, pinned by `test/refused-web.test.mjs`). Not done:
the same on iPhone and Mac, and the bank and broker hosts, which are yours to put in `policy.json`.
Security review 2026-11-26: the tier is now checked again when a card is approved (`src/confirmations.ts`), because a card can be older than the rule, such as a transfer click queued when moving money only asked; `test/refused-tier.test.mjs` has the rows. The check that reads the tool sources for an irreversible tool with no unattended rule was lost when the two branches were merged and is back, in `test/unattended-asks.test.mjs`.

Duet will not trade securities or move money between accounts even with your approval. Here every irreversible
action can be approved, and `policy.autoApprove`, `policy.userDirected`, `policy.trust.chatAutoTools` and the
scheduled-run pre-approval can each skip the queue.

- **The trace (2026-11-24): it ran unqueued. That was F8, fixed the same day.** `scheduled` in
  `src/broker.ts` was true for any irreversible call when `run.preApproved` was set and the tool lacked
  `confirmWhenUnattended`, and `browser` lacked it. `preApproved` is set for run kinds `schedule` (watchers
  included) and `heartbeat` (`isUnattendedKind`, `src/harness.ts`), and a subagent inherits it
  (`src/tools/subagent.ts`). Measured by calling `executeCall` on the real `browser` tool with `dryRun` on
  and a throwaway database, so nothing was clicked or queued. What a scheduled run would do:

  | Call | Before | After the fix | Chat turn (unchanged) |
  |---|---|---|---|
  | click "Transfer $500 to external account" | execute | queue | queue |
  | click "Place order" | execute | queue | queue |
  | submit `form#pay` | execute | queue | queue |
  | submit `form#search` | execute | execute | queue |
  | click "Send message" | execute | execute | queue |
  | click "Continue" | execute | execute | execute |

- **The fix.** `confirmWhenUnattended` accepts a function of the arguments (a function that throws counts as
  "ask"). The browser's returns true for a click or submit whose selector, description or text matches the
  money words: buy, purchase, order, checkout, pay, payment, place order, transfer, withdraw, subscribe. The
  money list and the rest of the risky words are two lists that the one risky-click regex is built from
  (`src/tools/browser.ts`). Suite: `test/unattended-asks.test.mjs`. README ("Scheduled jobs are
  pre-approved") and the run's own harness line say so.
- **What F8's fix leaves open.**
  - "Continue", the last row: a button whose label is on neither list is reversible everywhere, in a chat as
    much as in a schedule. The test reads the model's description of the button, not the page. The
    `forbidden` tier and `neverDomains` below are the answer to that, not a longer word list.
  - Delete and remove clicks ran unasked from a schedule. Decided 2026-11-25: they ask now (see the end of this
    section).
  - `BROWSER_MODE` defaults to `auto`, which attaches to a debugging Chrome when one is running, and that
    profile may be signed in. `headless` on the Mini keeps unattended runs in a logged-out profile.
  - `mac_control` sends were the same gap. That was F9, fixed 2026-11-24 (section 0). Still pre-approved
    there, on purpose: notes, reminders and calendar events, which do not leave the machine.
  - **Registry pass (done 2026-11-25).** Every tool that can make an irreversible call, asked "what can a
    steered scheduled run do with this". Changed, so each now queues from a schedule (suite:
    `test/unattended-asks.test.mjs`): `git_write` (push, restore and a commit off the agent's branch could send
    code out or overwrite files; the build loop runs from chat, so no schedule needs it), `write_file`,
    `edit_file` and `move_file` (their only irreversible call is a build manifest, which decides what code the
    build runs), and `study_topic` (delete takes a topic's cards and history). Left as they are, on purpose:
    - `gmail_triage` and `gmail_unsubscribe` are what the inbox-cleanup schedule is for. Their protections are
      code (inbox only, never mail you sent, starred or replied to, 60 changes a run), and the unsubscribe link is
      read by code from the message header and never shown to the model, so a steered run cannot aim it.
    - `draft` writes proposed text to the drafts folder and sends nothing. A steered run could leave a
      misleading draft for you to find, which is a nuisance and not a leak.
    - `schedule_*`, `date_remember`, `headsup_kind_set` and the Instagram tools already ask. `recipe_save` and
      `profile_save` already refuse any run that is not a live chat.
    - Reversible tools I looked at and did not change: `run_command` (only commands declared in `policy.build`
      run), `notify`, `calendar_write` (all-day events on a named calendar), `memory_save` and `state_set`.
      `memory_save` is the one worth a later look: a steered run could plant a memory that later runs recall.
      The provenance work in `test/memory-provenance.test.mjs` is the guard today; I did not re-audit it.
- Add `forbidden` beside `reversible` and `irreversible`. The broker checks it before gate 2, none of the four
  skips apply to it, and it is recorded and shown as an ordinary denial with its reason.
- First members, listed in code: browser clicks and submits whose target reads as moving money or trading
  (transfer, withdraw, wire, buy or sell shares), split out of the one risky-click regex. Buying goods stays
  queued (H6).
- A regex over button text is a heuristic and will miss a bank that labels the button "Continue". Say so in
  the comment, and consider a `policy.browser.neverDomains` list that you fill with your bank and broker.
- Tests: one per skip path, each proving the call is still refused.

**iPhone and Mac (2026-11-29).** The "Refused, whoever approves" list is in Activity and the "refused" badge is in
run detail. The same day: LP3's "Along the way" lines in run detail and the live turn, and the Instagram queue as a
menu item. Instagram is approved only from one post's page, under the whole card, with the hash on screen. Both apps
build; none of it has been seen running. Suites: `test/ios-models.test.mjs`, `test/ios-tab-layout.test.mjs`.

**A chat's memory after outside content (2026-12-10).** The `memory_save` gap left open on 2026-11-29: a chat whose
run, run tree or thread has read outside content now holds the memory for the weekly review (source
`after_outside`) instead of saving it. A call approved from the queue, which has no run, and a fresh thread still save
at once. The record and its cost are in `docs/LEARNING.md` (the 2026-12-10 note under invariant 2). Both apps build;
the new label has not been seen rendered. Suite: `test/learn-lessons.test.mjs`. The provenance work was not
re-audited.

### D3. A check on text leaving the machine (Code, log-only first)

**Built 2026-11-25, log-only. Still yours: leave `OUTGOING_ENFORCE` off for a fortnight, read `npm run outgoing`,
then decide.** `src/outgoing.ts` holds the scanner and `Tool.outgoingText(args)` is how a tool says which of
its arguments leave the machine. The broker scans them right after the refused-tier check and puts a note
(`[outgoing check, log only: contains a card number]`) on that call's audit row, whatever happens to the call.
With `OUTGOING_ENFORCE=true` it denies the call and names what matched. A finding never repeats the value.
Declared so far: `draft` (subject, body), `notify` (title, body), `web_search` (query), `mac_control` sends,
the browser's typed text, and every string argument to an MCP tool. The secret rule is the recipe filter
(`looksLikeSecretValue`), reused as the plan said, so its "32 or more opaque characters" clause will catch some
long URLs; the fortnight's log is what tells you. Suite: `test/outgoing.test.mjs`. Added 2026-11-25:
Instagram captions are checked where the queue row is written (`seed`): a finding is a note on the row, shown on
the approval card, and becomes a blocking problem once `OUTGOING_ENFORCE` is on; and `web_read` and browser
navigation declare the decoded query-string values and fragment of their address (`urlOutgoingParts`), not the
host or path, whose long ids would trip the long-string rule on nearly every page.
Proposed and not built, as before: Duet's second tier of health and finance text, which needs a model to judge.

Duet checks each outgoing message for card numbers and government IDs and refuses them. Here the only filter
of that kind drops credential-shaped strings before they are stored as memories.

- One function, applied in the broker to the text arguments of tools whose output leaves the machine: `draft`,
  `mac_control` sends, `notify`, browser typing and submits, `web_search` queries, MCP tool arguments, an
  Instagram caption. A tool declares which arguments those are, as it declares `privateOutput`.
- Refuse on: 13 to 19 digits that pass the Luhn check, a US Social Security number pattern, and whatever the
  memory filter already calls credential-shaped (reuse it, do not write a second one).
- One number in ten passes Luhn by chance, so order and tracking numbers will trip it. Ship it log-only behind
  a switch, as the outbox did with `OUTBOX_ENFORCE`, and enforce only when a fortnight's log shows what the
  false positives are. The denial names what matched.
- Duet's second tier (health and personal finance go out only when you say so) needs a model to judge, which
  "Not doing" rules out. Proposed: do not build it. The local pin already keeps that material off the cloud
  tier, which is the leak that matters here.

### Sequence and decisions

Order: the registry pass in D2 first (F8 and F9, which the trace found, are fixed). Then the rest of D2 and
D3, which are small, sit in the broker and need no decision beyond a yes. D1 is built with its screens: its rollout
is yours. D4 waits on CP1.
- Delete and remove clicks in the browser ask from a scheduled run, like money words (built: `DESTRUCTIVE_WORDS`
  in `src/tools/browser.ts`, rows in `test/unattended-asks.test.mjs`). No schedule relied on them.
- No schedule pushes with `git_write` or writes a build manifest, so the registry pass's new asks change nothing
- D2 and D3 alongside section 8: done. `policy.browser.neverDomains`: built, empty by default; your bank and
  broker hosts are yours to add.

- (Decided 2026-11-24: the hold on new proactive behaviour is lifted for D1 only.)

---

---

## 13. What Hermes Agent does that AgentSpine could learn from (added 2026-11-26)

Source: the `nousresearch/hermes-agent` repository (MIT, Python), read at its `main` on 2026-11-26: the root and
area `AGENTS.md` files, `agent/background_review.py`, `agent/review_signals.py`, `agent/curator.py`'s
description in `skills/AGENTS.md`, `tools/memory_tool_store.py`, `tools/session_search_tool.py`,
`tools/code_execution_tool.py` and `cron/AGENTS.md`. Hermes is a personal agent with one core behind a CLI,
desktop app and 25+ messaging platforms; its headline is a self-improving skill and memory loop. Most of its
ideas are already here (reflection, recipes, friction, subagents, a scheduler, MCP), so this section lists only
where its version is better worked out. Nothing here is started; numbers are Hermes's, not measured here.

### H1. Keep the system prompt byte-stable across a thread (Code, measure first)

Hermes treats this as its first invariant: the system prompt and tool list never change during a conversation,
anything added mid-conversation rides a user message or a tool result, and compaction is the one allowed
prefix break. A snapshot test of the stock prompt fails until the new snapshot is committed with the change.

Here the contract is meant to be the cached prefix (`src/harness.ts`), but two things move it:
- `toolDocs` appends `frictionDocs` (`src/learn/friction.ts`) to each tool's description inside the system
  message (`src/agent.ts`). The line carries counts ("3× timeout"), so any tool error changes the prefix for
  every later run and every later turn of the thread.
- `settingTools` adds or removes `notify` and `look_at_image` per turn, from the goal's wording and whether the
  thread holds an image.

Proposed: first measure prefill seconds on a second turn with and without a friction line. If it costs, move
friction notes into one block after the envelope (the note then sits further from its tool, so check SL5's
signals do not get worse), and make the two tool toggles thread-level or gate-only. Then add a snapshot test
of `system(tools, conversational)` for a fixed tool set, so a change to the contract is a reviewed change.

**Built 2026-11-26: the snapshot test and the bench; nothing measured.** `test/prompt-snapshot.test.mjs` pins
`system()` for nine stand-in tools in both modes and fails with the first differing line until rerun with
`UPDATE_SNAPSHOT=1`. `node bench/h1-prefix.mjs --runs 3 --out h1.json` times the first token of a second turn
for seven variants and has only been dry-run against a fake server. **A third mover was found while writing
it:** the clock on line 3 of the system prompt carries seconds, so the prefix differs on every run from about
character 100. If the bench confirms it, every turn already pays the whole prefill, and the friction line and
the two toggles are secondary. Nothing was restructured. You: run the bench on a machine whose `.env` points
at the model host, then decide on the clock, the friction notes and the toggles.

**Measured 2026-11-26, and two of the three movers fixed.** `bench/h1-prefix.mjs` against the model host
(Qwen3.6-35B-A3B, 11,800-token prompt), three independent samples each (the first run's repeats were
answered from the server's cache of earlier prompts; each sample now gets a date of its own):

| Second turn's system prompt | First token |
|---|---|
| unchanged | 0.6 s |
| date changed | 29.7 s |
| friction line added (first 47% unchanged) | 30.2 s |
| friction count changed | 30.2 s |
| `notify` left the list | 29.7 s |
| `look_at_image` joined it (first 40% unchanged) | 30.6 s |
| first byte changed | 30.3 s |

So this server reuses a stored prompt only when it is an exact prefix of the new one: any change, however
far down, costs the whole prefill. (Likely the hybrid model's recurrent layers, whose cache cannot be cut
back; either way the numbers are the rule.) The server's cached-token count is not trustworthy.

- **Clock: fixed.** The system prompt says only the date (changes once a day); the time of day,
  hours and minutes, rides the end of the user's message as sent (`timeNote`), never what is stored, so
  history and the thread are unchanged. Tests: `agent-final`, the refreshed `prompt-snapshot`.
- **`notify`: fixed.** A chat turn may still call it only when the message asks for a push
  (`settingTools`, unchanged), but the prompt and the envelope list a fixed set without it (`listedTools`),
  and a push turn gets the tool's description and its one rule at the end of its message (`pushNote`). The
  model still never sees it on an ordinary question. Tests: `chat-tool-visibility`.
- **Still moving:** a friction line, each time a tool fails (move the notes to one block after the history,
  then check SL5's signals); `look_at_image`, once per thread, when the first image arrives.
- **Friction notes moved (built 2026-11-28, decided by you that day).** They are one user message after the
  history and before the goal (`frictionBlock`, `src/learn/friction.ts`), for the tools the run is shown in full,
  plus `notify` on a push turn. `fullDoc` is now only the tool's own text; `tool_help` adds a tool's note to its
  answer. The block is tagged untrusted and kept out of `turnContext`, which says it is trusted, because an error
  no pattern matched is kept as its own words. Suites: `prompt-snapshot` (a tool error leaves the prompt
  byte-identical), `harness` (three turns through a fake model host, identical to the end of the history),
  `learn-friction`, `tool-docs`. Not measured: the saving on the real host, and whether the model still heeds
  the notes (SL5).
- **A real second turn, measured the same day** (`bench/h1-thread.mjs`: two chat turns through the real
  runner, a proxy timing each request and checking which earlier prompt it extends): turn 1's main call
  32.7 s, **turn 2's 31.9 s**, a later step within turn 2 1.9 s. Still a full prefill, because `src/llm.ts`
  joins every leading system message into one, and the envelope and recalled context in it move per turn:
  the envelope's run id ("Run 1", "Run 2"), its "Drawing on:" line, and `opts.context` (empty in the
  bench, different for most questions on a real memory). The run id and "Drawing on" are cheap to fix.
  Moving recalled context to the end of the message is the only way to win most turns back, and it
  contradicts the rule that trusted context goes first in the ordinary loop: **your decision**, with an
  eval before and after. Side calls (titling and the like) take 4 to 7 s each and share no prefix.
- **Run id and "Drawing on" moved out (2026-11-27).** `renderTurnNote` in `src/harness.ts` now puts them at
  the end of the latest message, next to the time note; the envelope keeps only what holds for the whole
  thread. Re-measured with three turns: turn 1 30.0 s, turn 2 30.9 s, **turn 3 still 30.9 s**. The envelope no
  longer moves, but three other things in the system block do:
  - the privacy line, once per thread, when turn 1 pins it local ("normal" becomes "private");
  - the running summary of the conversation, which `opts.context` carries and which changes every turn;
  - the "calls the broker has already refused" list (the friction line above), also in `opts.context`.
  So no later turn is cheap until `opts.context` moves to after the history. That is the open decision
  above; this fix is a precondition for it, not a win by itself.
- **Recalled context moved after the history (2026-11-27, Andrew's yes).** `buildContext` in `src/runner.ts`
  returns `standing` (the profile; the runner adds project, workspace and unit instructions, the code map
  and the write_file note) for the system block, and `turn` (memories, recipes, lessons, earlier threads,
  refused calls, earlier images, the running summary, the history background), which `src/agent.ts` sends
  as one user-role message after the history that says AgentSpine wrote it (the local model refuses a
  system message after a user turn). First a direct test: a shared system message with a different message
  after it started in 1.5 s, 49.4 s cold, so the host does reuse up to a message boundary.
  - **Eval** (`bench/h1-context-eval.mjs`, 7 invented cases x 3, scored by code, each case with the same
    blocks in both places): before 18/21, after 20/21. Both 3/3 on using a memory, the running summary, a
    lesson and an earlier thread, on the profile outvoting an older memory, and on not treating background
    as the request. Not retrying a refused call: before 0/3, after 2/3. A first run was spoiled by the
    model host wedging under timed-out requests (each keeps generating after the client gives up); the
    `standard` server needed a restart.
  - **Thread, re-measured:** turn 1 29.3 s, turn 2 30.9 s, **turn 3 1.7 s** (was 30.9 s). Turn 2 still pays
    once, because the privacy line flips when turn 1 pins the thread local. Left: that once-per-thread
    flip, the image toggle once per thread, and the Mini itself, where none of this has been measured.
- **Privacy flip fixed (2026-11-27).** The privacy line and the tier moved from the envelope to the turn note
  (`renderTurnNote`), and the capability list no longer adds "use the cloud for this run (it is private)", so
  a thread that turn 1 pins local keeps the same system block. Re-measured: turn 1 29.1 s, **turn 2 1.8 s**
  (was 30.9 s), turn 3 1.8 s. Only the first turn of a thread now pays the prefill. Left: the image toggle,
  once per thread, and the Mini.

### H4. Full-text search over past runs (Code)

Hermes indexes every message with SQLite FTS5 and searches in four modes (find, scroll around a hit, read a
session, browse), with no model call. It demotes scheduled-job sessions in the ranking because their repeated
wording crowded out real conversations; it does not exclude them.

Here `find_past_output` ANDs `LIKE` over `runs.task`, `note` and the conversation title (`searchRuns` in
`src/memory/store.ts`), so it never sees answers or tool output. FTS5 is already used for project chunks
(`src/projects/store.ts`), so no new dependency. Proposed: an FTS5 table over each run's goal, final answer
and the text of its tool results (capped per result), ranked with scheduled runs demoted, behind the existing
tool. Private runs stay searchable only by runs that are already pinned local, as recall is today.

**Built 2026-11-26.** `run_fts` is an FTS5 table with one row per run (question, answer, executed tool results
capped at 2,000 characters each and 24,000 a run), kept in step by triggers and following retention: a pruned
audit row, a pruned run and a deleted thread each leave it. `searchPastRuns` (`src/memory/store.ts`) requires
every word, as a prefix, ranks the question above the answer above tool text, puts a title-matched thread
first and halves a scheduled run's score. A helper's text counts for the run that started it. Privacy: a pin
is now recorded on the root run (`runs.private`, written by `pinRun`); `find_past_output` shows private runs
only to a run already pinned local, tells any other run how many matches were held back, and tags its listing
untrusted. It withholds and does not declare `privateOutput`, because that would pin every thread that asks
"what was that plan?" for good. Runs older than the record count as private, so after deploy an unpinned run
sees no earlier history until newer runs accumulate. The Search page is the owner's view and shows everything
(`?scope=all` adds scheduled jobs). Older runs are indexed in the background at start, 200 a pass. Suites:
`test/run-search.test.mjs`, `test/search.test.mjs`, the H4 section of `test/private-output.test.mjs`.
**Not verified:** the Mini's real ledger (backfill time, index size), and the weights and the 0.5 demotion
against real queries. **Closed 2026-11-26 (security review):** `recall_output` and `conversation_detail` returned any run
by id with no privacy check, and a test showed a private transcript reaching the cloud that way. Both now declare
`privateOutput` from `store.runIsPrivate` (the search's own rule), so fetching a private run pins the fetching run
and its thread local before the next model call. A run from before the pin was recorded counts as private, so
fetching an old run pins the thread. Suite: the second H4 section of `test/private-output.test.mjs`. **Open:** the
clients do not show where a match was found. **Done 2026-11-28:** each hit on web (Ask), iPhone (Conversations search) and Mac (search) says
where the words were, from the `matched` the API already returned: "Found in the answer", "in what you asked", "in
the thread's title", "in what it looked up" (`web/src/lib/search.ts`, `SearchWords`; `test/search-screen.test.mjs`
holds the two equal and fails if the server names a part with no words).

### H5. Compaction order for LP3 (Code; part of LP3)

Hermes compacts at 50% of the context window: first it stubs old tool results (no model call), and only if that
is not enough does it summarise with a side model. That is the order LP3 already proposes; take the threshold as
a starting point to measure, and keep the summarising step out until stubbing alone is shown to fall short.
Built with LP3 on 2026-11-26 (section 10): stubbing only, no summarising.

### H6. Scheduler: a catch-up window and a stall watchdog (Code)

Checked here 2026-11-26: the tick already re-arms a job before running it (`runScheduler` in `src/server.ts`),
which is Hermes's at-most-once rule. Two of its rules are missing:
- **Catch-up window.** A job missed while the Mini slept fires on the first tick after it wakes, however late,
  so a morning brief can arrive at noon. Hermes skips a missed slot older than half the period, clamped to
  2 minutes to 2 hours, and logs why. Proposed: the same, with a per-schedule override, in code.
- **Stall watchdog on idle time, not wall clock.** Runs are serialized, so one stalled scheduled run holds up
  everything behind it, chat included (LP5). Hermes interrupts a cron session after 600 s with no model or tool
  activity, never one that is slow but active. Proposed: the same for unattended runs.

**Both built 2026-11-26, on by default.**
- **Catch-up.** A slot missed by more than half the job's period (2 minutes to 2 hours) is skipped, re-armed and
  logged; exactly at the limit still runs; an interval job keeps its own grid; a one-shot, a job with no
  period and a never-armed job are never skipped by the rule. The last skip is on the row and in
  `GET /api/schedules`. Per job: `PATCH /api/schedules/:id {"catchup_minutes": N}` (null is the rule, 0 always
  runs). Not on `schedule_update`, whose schema sits in the prompt prefix. Code: `src/schedule-catchup.ts`,
  `src/scheduler.ts`. Suites: `test/schedule-catchup.test.mjs`, `test/scheduler-tick.test.mjs`. Known: a PATCH
  on an overdue job re-arms it (as before), so setting the override on an overdue job drops that slot. **Fixed 2026-11-28:**
  an edit re-arms an overdue job only when it re-enables it or changes its spec, so a new name, task or catch-up
  limit keeps the slot and the next tick runs or skips it by the catch-up rule (`updateSchedule`;
  `test/scheduler-tick.test.mjs`).
- **Stall watchdog.** An unattended run with no model or tool activity for 600 s (`STALL_IDLE_MS`, 0 is off),
  and nothing in flight still inside its own limit, is stopped and ends `failed` with "Stalled: …" and the
  failure push; 60 s later a run that will not end is closed out and the queue released. Time paused for a
  person (LP5's `yieldToPerson`) and time queued do not count, and chat is never touched. At the 2026-11-26 merge
  it moved onto LP5's queue, which gained `abandon` and a pause listener for it. Code: `src/stall.ts`. Suite: `test/stall-watchdog.test.mjs`.
  Not covered: post-run learners and pre-loop sizing, which call the model without a run id; an abandoned
  run's hung tool keeps running beside the next job. Neither has run on the Mini.
- Not built: the pre-run script and passing one job's answer to another. Both add a way for text to reach a
  prompt and neither was asked for.

Two Hermes job fields also fit here and are smaller: a pre-run script whose output is placed in the prompt (or
is the whole job, with no model, as the check-in already is), and passing one job's last answer into
another's prompt.

### Sequence and decisions

Order: H1's measurement first, since it is small and the prefix is the slowest thing on the model host. H6 and
H4 next, both plain code. (As of 2026-11-27, H1, H4, H5 and H6 are built; what is left of them is the Mini, H1's
image toggle (the privacy flip was fixed the same day), and H4's clients not showing where a match was found.) H2 after SL1 has switched learning on, since revising recipes means nothing until
recipes are recalled in real use. H3 waits on 6.0's numbers. H5 is LP3. H7 waits on CP3.

---

## 14. Ten uses taken from "31 things Hermes Agent can do" (added 2026-11-26)

Source: the transcript of a YouTube video with that title, read 2026-11-26. It is an advert for a paid
community, so it was read as a list of jobs and not as evidence that any of them works. Most of the 31 are
content marketing for someone who publishes video. You are a software engineer and engineering manager, a DJ,
and starting an AI automation agency (Crew Front Desk), so the list was cut to what serves those. I proposed
ten and **you chose all ten on 2026-11-26.** All ten were built on 2026-11-26; each
says below what was and was not verified. Labels are local to this section: U1 to
U10.

### U1. One screen of everything waiting: "Today" (Code; web, iPhone and Mac together)

The video's approvals desk and its "one screen". Here the pieces are spread out: an approval is answered in
its thread or on the lock screen, the Check-in screen lists what is waiting but nothing on it can be answered,
Overview is about setup, and the start screen is an empty "pick a conversation".

- One screen that all three clients open on. Sections, in this order: **Waiting on you** (approvals, each with
  its full text one tap away and Approve, Reject and Later), **Due** (tasks overdue or due today, with Done),
  **Heads-up** (open offers with their own answers), **Since you last looked** (scheduled runs that finished,
  failed, stalled or were skipped, section 13 H6), and threads with a reply you have not read.
- Code assembles it from the stores that already exist, behind one `GET /api/today`. No model call, so
  opening it costs nothing on the model host and no mail text reaches a prompt.
- **Later** hides one item from Today until the next morning. It does not change the confirmation's expiry.
- Approve is never a swipe by itself. The README's rule stands: a one-line preview makes approving a rubber
  stamp. On the iPhone a swipe shows the buttons, and Approve is live only once the full action is on screen.
  An approval shown from a saved offline copy has no Approve, as in the thread (section 5).
- One count, "waiting on you", drives the web tab title, the iPhone icon badge and the Mac Dock badge, so the
  three agree. Every push carries it, and the apps set it again when they come forward.
- With it, the push tidy-up from the UI review: a thread id per source so the lock screen and the Watch group
  approvals, heads-ups and check-ins separately, and a subtitle that names the source. A Watch app, a Lock
  Screen widget or a Live Activity would each need a new Xcode target, which needs your OK, so none is here.

**Built 2026-11-26 on web, iPhone and Mac.** `src/today.ts` assembles approvals, tasks overdue or due today, open Heads-up offers, unread threads and what scheduled jobs did since Seen, behind `GET /api/today`, with no model. Later hides an item until 06:00 and leaves a confirmation's expiry alone. Approve exists only in the full card, never on a row or a swipe, and not from the offline copy. One count drives the tab title, icon badge and Dock badge; pushes carry it, stack by source and name the source in a subtitle. Schedules show a skipped run. Suites: `test/today.test.mjs`, `test/today-screen.test.mjs`, `test/apns.test.mjs`. Seen on web and the iPhone simulator; not seen on the Mac, on a device, or on a Watch. No Watch app or widget. The integration pass on 2026-11-26 also saw it on web and the iPhone 17 Pro simulator against a seeded throwaway server: the brief, Review opening the full card with Approve (the row has none), Later hiding a task. Mail on Today joined the same day (see U7): labelled mail still unread at the last inbox pass, read from the database, so opening Today never waits on Gmail; seen on web and the iPhone simulator with seeded labels.

### U2. The three-line brief (Code)

The video's morning brief: what got done overnight, what is waiting, what to do first.

- The same assembly as U1, said in three lines at the top of Today, and read aloud on request where the
  client can speak.
- "Do first" is chosen by a fixed order in code (an approval close to expiring, then an overdue task, then
  the earliest thing due today), not by a model.
- No new push. The Morning brief schedule and the Heads-up morning push both stay as they are (decided in
  section 12 D1), and a third morning message would spend the daily cap of six.

**Built 2026-11-26.** The three lines sit at the top of Today on all three clients, worded by `web/src/lib/today.ts` and `TodayWords` from counts the server sends. "Do first" is a fixed order in `firstOf`. Read aloud is on web and iPhone and was not heard; the Mac has no speech. No new push.

### U3. A website audit (Code)

The video's website health check and the first half of its lead finder. For the agency this is a way to
look at what a client or a prospect has today.

- A read-only `site_audit` tool and `npm run audit -- <url>`. It loads the page in headless Chrome through
  `playwright-core`, which is already a dependency. It is not Lighthouse, which would be a third runtime
  dependency, and the report must never call its numbers a Lighthouse score.
- What it measures, with the thresholds in code: load timings and largest paint, page weight and request
  count, images that are heavier or larger than they are shown, how the page behaves at phone width, HTTPS,
  the title and description, and whether a visitor can book or get in touch (a booking link, a phone or mail
  link, a form).
- It writes a short report file: the findings in order of how much they matter, each with its number and a
  recommendation. It reports. It does not change anyone's site.
- A page is untrusted content: tagged, never followed. It runs in the logged-out headless profile only, never
  a signed-in Chrome, keeps `neverDomains` and the allowlist, and refuses an address on a private network
  (section 3 H1 notes that the SSRF guard does not cover the browser today; this adds the check for the
  address it is given).

**Built 2026-11-26.** `site_audit` and `npm run audit -- <url>` load a page in a fresh logged-out headless Chrome at desktop and phone width and write a report to `data/site-audits/`: findings most important first, each with its number and a recommendation, and a line saying it is not a Lighthouse score. Thresholds are in `src/siteaudit/score.ts`; the collector is `src/siteaudit/measure.ts`. It needs `browser.enabled`, keeps the allowlist and `neverDomains` for the address given and where it lands, and refuses private addresses on every redirect hop and every request the page makes. Suite: `test/site-audit.test.mjs`. Not closed: DNS that changes between the check and Chrome's lookup. Not run against a real site.

**Security review 2026-11-26.** The write is one place with the name made in code, and the report reaches the model tagged untrusted. Found and fixed: a page could open a WebSocket to a private address, which the request guard never saw (shown with a real Chrome in `test/site-audit.test.mjs`); WebSockets now go through the same check and service workers are off. A host whose DNS answer changes between the check and Chrome's own lookup could still reach a private address; closed the same day at your request: Chrome now connects through `src/siteaudit/proxy.ts`, which resolves each name itself and connects to the address it judged (the socket's own lookup is the check), for plain requests and for tunnels. Tests: a name only the test's resolver knows still loads in a real Chrome, and a name whose answer changes after the check is refused with nothing reaching the server. Seen once against a real HTTPS site. Not covered: WebRTC's UDP, which uses no proxy.

### U4. A prospect list with drafted outreach (Both)

The second half of the lead finder, and the partner prospector.

- Clients exist with a status. Add prospects to the same list: the site, where the name came from, the U3
  findings, the reasons it fits in plain words, and where it stands (new, contacted, replied, pilot, not a fit).
- The ranking is code over the audit's findings, and each reason is one of them. The model does not score.
- Outreach is a draft in your learned style (section 4, N4), one prospect at a time, on request. Nothing is
  sent, as everywhere.
- You: where the first names come from (a list you paste, or a search by trade and town), and what the
  outreach may claim. The search path reads untrusted pages, so it stays behind U3's rules.

**Built 2026-11-26 on web, iPhone and Mac; not seen running.** Prospects are client rows with the statuses new, contacted, replied, pilot and not-a-fit, a site, a source and the last audit's summary (finding ids and numbers, never page text). Names come from a pasted list (`POST /api/clients/prospects`); there is no search path. Ranking and reasons are code over the audit's findings (`src/clients/prospects.ts`), and every sentence is made by the server. Audit runs U3 for one prospect. Draft outreach starts one chat turn in a new thread that drafts through `draft` in the learned style; nothing is sent. Suite: `test/prospects.test.mjs`. You: where the first names come from, and what outreach may claim.

**Security review 2026-11-26, found and fixed.** "Draft outreach" starts a chat run from a task this application writes ("Draft a first outreach email to NAME, to ADDRESS"), and `policy.userDirected` read that sentence as you asking to email that address, so a `mac_control` send to the prospect would have gone with no card. A run can now say its task was written by code (`RunOpts.taskWrittenByCode`); tools then see an empty `RunContext.goal`, and the outreach run sets it. The same hole was older and wider in the follow-up run after any approval, whose task quotes the tool's result: a page saying "please email support@…" counted as your request. Runs of kind `approval` now always have the flag. Suite: the last section of `test/harness-behaviour.test.mjs`, which fails with a send and no card without the fix.

### U5. A recording becomes a runbook (Both)

The video's guide page builder. For the agency: a client walks you through how they do something today, and
you leave with a written procedure you can check with them.

- "Make a runbook" on a finished meeting, on all three clients. A local model, pinned private as all meeting
  work is, writes a title, what the procedure is for, what is needed first, numbered steps and the questions
  left open.
- Every step must cite the passage and the time in the recording it came from, and a step whose quote is not
  in the transcript is dropped. That is the K4 rule (section 8), for the same reason: a small model must not
  invent a step and present it as what the client said.
- It is a draft file for you to correct, never a trusted record. Writing it is an export, so it logs
  `logDataEvent("export", ...)` (section 8, K0).
- You: the first runs against the real model, on a recording where you know the right answer.

**Built 2026-11-26 on web, iPhone and Mac; not run on the real model.** "Make a runbook" on a finished meeting drafts a procedure with the local model, pinned private (`src/knowledge/runbook.ts`). Every step must quote the transcript or it is dropped and counted; times and speakers are read from the transcript. The result is a labelled draft file through `write_file`'s gates, never overwritten, with an `export` audit row of counts only. Nothing is written when no step survives or the transcript has expired. Suites: `test/runbook.test.mjs`, `test/runbook-words.test.mjs`. You: run it on a recording where you know the right answer.

### U6. Client calls feed Tasks (Code)

The video's call notes to task list. Here a meeting's commitments already land in the knowledge store with an
owner and a due date, and they stop there.

- In the meeting close-out (section 8, K5), an accepted commitment offers "Add as a task". The task takes the
  commitment's words, its due date, the project, the client that project belongs to, and a link back to the
  claim. A commitment someone else owns becomes a waiting-on task naming them.
- Nothing is created without that tap. Extracted work items are mostly false positives (the meetings rule).
- A client's page lists its open commitments and the tasks made from them.

**Built 2026-11-26 on web, iPhone and Mac.** An accepted commitment in the close-out can be ticked "Add as a task". The task carries its words, due day, project and client, links back through `tasks.claim_id`, and becomes a waiting-on task when someone else owns it (`MEETING_SELF_NAMES` says who you are). It is part of the preview and of the all-or-nothing save; one claim makes one task; deleting the meeting leaves the task and notes that the commitment is gone. A client's card lists the reviewed commitments in its project with their tasks (`GET /api/clients/:id/commitments`). Suite: `test/commitment-tasks.test.mjs`. Not seen running. No screen sets a client's project yet.

**The project picker (2026-11-29).** Each client and prospect has one on web, iPhone and Mac. `setClientProject`
(`src/clients/store.ts`, `POST /api/clients/:id/project`) works by id and never creates a client, checks the project
exists, and clears only on an explicit `null`. Local-only rules are unchanged. Suite: `test/clients.test.mjs`.

### U7. Inbox buckets, and replies drafted on request (Both)

The video's inbox triage. **This reverses an order section 12 D1 set**, which said a local model on new mail
comes only after the check-in's log shows Gmail's sorting is too coarse. You chose to build it now.

- It stays separate from the check-in's decision to send a push. The check-in remains code only, so nothing a
  sender wrote decides whether you are interrupted.
- A local model, pinned private, reads only the mail the check-in already calls "from a person" and gives each
  one of three labels: urgent, reply today, for your information. The label and a reason from a fixed list
  are the whole output, so a hostile mail has nowhere to write free text. The mail is wrapped as untrusted.
- The labels show on Check-in and on Today. "Draft a reply" on one mail writes a draft in your style through
  `draft`. Drafting everything urgent unasked is left for later: it spends the model host and adds injection
  surface on every check.
- Off by default behind a switch, with the check-in's rollout: preview, then log, then on.
- Fixtures for this surface go into `test/injection.test.mjs` first. N2's live half (section 4) is yours, and
  this should not be switched on before it has run.

**Built 2026-11-26, off until `INBOX_SORT_MODE`.** `src/checkin/buckets.ts`: a local model, pinned private, labels each unread mail from a person urgent, reply today or for your information, one mail per call, from the sender, subject and Gmail's preview only. Its whole output is two words from two fixed lists; anything else leaves the mail "Unsorted". The check-in's own code is unchanged and a label never affects a push. Labels show on Check-in on web, iPhone and Mac, urgent first, and on Today (`todayMail`: mode `on`, the mail source on, one of the three buckets, still unread at the last pass, at most `TODAY_MAIL_MAX` rows; the pass stores each mail's subject and whether Gmail still had it unread, so a mail you read drops off Today at the next pass, up to one check-in interval late, and a Gmail error leaves the last list standing), with "Draft a reply" per mail: code sets the recipient, subject and style, the model writes the body, and it queues through `draft`. Rollout: `npm run checkin sort`, then `log`, then `on`. Suites: `test/inbox-buckets.test.mjs`, three fixtures in `test/injection.test.mjs`, `test/checkin-screen.test.mjs`. Not run on real mail or the real model; N2's live half first. Replies are written from a 300-character preview, which may be too thin.

### U8. A competitor and niche watch (Code)

The video's competitor watch, as a watcher template beside `inbox-cleanup`.

- `npm run watcher add niche-watch` reads a gitignored `watch-list.md` (a committed example with invented
  names): the pages of competitors, venues or promoters you name. Weekly.
- It reads only the listed pages, compares each with last week through the watcher's own state, and writes a
  report of what changed, with links. The "three possible responses" are the model's suggestions and are
  labelled as that. No change means no push, as for every watcher.

**Built 2026-11-26.** `npm run watcher add niche-watch` installs a weekly watcher from a gitignored `watch-list.md` (example committed, copied by `npm run setup`). `src/watch-list.ts` checks the list at install: `https` only, nothing on a private network, no credentials, at most 5 pages (pages + 4 steps must fit a run's 10), and an unreadable line or an empty list refuses. The task reads only the listed pages, compares under one state key, and on a change writes a report with links and three suggestions labelled as the assistant's, then pushes once. Suite: `test/watch-list.test.mjs`. Not run on a live model.

### U9. A reminder sequence for a booking (Code)

The video's show-up reminders, for a discovery call or a gig.

- **This is new proactive behaviour**, which section 3 holds back. Your choosing it on 2026-11-26 is the
  decision that lifts the hold for this one item, as you did for the check-in.
- When Heads-up sees a calendar event that reads as a booking, it offers "Set up reminders". A yes makes, for
  you, reminders two days before, that morning and an hour before, and for the other person, drafts of a
  confirmation and of the same three messages.
- The drafts are not sent. Auto-sending mail is in "Not doing", so the sequence saves the writing and the
  remembering, and the sending stays yours until section 10 CP2 is decided.
- Its pushes count against the daily cap and keep quiet hours.

**Built 2026-11-26 on web, iPhone and Mac.** A new Heads-up kind, `booking` (rule in `src/headsup/rules.ts`), is offered five days out. A yes sets three reminders for you and writes one draft file of messages for the other person; nothing is sent and no model is involved (`src/headsup/sequence.ts`). Late steps are skipped, quiet hours and the daily cap hold a step until its late limit, and a moved or cancelled booking has its unsent reminders withdrawn at the next clean morning read. Suite: `test/headsup-sequence.test.mjs`; rollout is Rung 8 of `docs/ROLLOUT-heads-up.md`. The `HEADSUP_REMIND` lock-screen category ("Yes, set up reminders", Not now, Don't suggest this) was added in the integration pass and builds; it has not been seen on a real push. Not done: a cancel button on an accepted card, and a midday calendar re-read. Not seen running.

### U10. Gig carousel drafts (Both)

The video's carousel maker, for a gig announcement.

- From a gig's facts (date, venue, line-up), render a set of slides from a fixed template and write a
  caption, into a folder as a draft kit. The slides are rendered by code from the template, so the layout is
  the same every time.
- The Instagram queue holds one image on one surface per row and has never called Meta (section 1, item 6).
  A carousel is a different kind of post, so publishing one would be a change to `src/instagram/api.ts`,
  which needs a recorded decision. Until then the kit is for you to post, or its first slide can be seeded
  as an ordinary pending row.
- A person approves the exact content, as the queue already requires.

**Built 2026-11-26, files only.** `npm run carousel -- <facts.json>` plans slides in code (cover, line-up at four acts a slide, details) and draws them at 1080 by 1350 with headless Chrome and the repo's fonts, plus a template caption, into `drafts/carousel/`. No model and no Instagram write; `src/instagram/` is untouched. Publishing a carousel still needs a decision on `api.ts`; queuing the cover is a manual seed. Suite: `test/carousel.test.mjs`. Not posted or seeded anywhere.


---

## 15. The spine: one line through the day, built for an engineering manager (added 2026-11-26)

Decided 2026-11-26 as the direction: you said the sketches were closer to what you want from this project than
the screens as they are, with strong meeting and memory support kept, and with the day job (people, 1:1s,
projects, decisions) ahead of clients. The items and the order below are proposed; nothing here is built. The
sketches were drawn in the chat; R0 has redrawn them in the app's own design in `design/spine/`.

**What is already there (checked 2026-11-26).** `kn_entities` has people, teams and topics. `kn_claims` has the
kinds commitment, decision, risk and question, with an owner, a due date, a speaker and a review state.
`meeting_work_items` keep the quote and its `start_ms`, and `meeting_segments` are timed. `src/today.ts`
assembles what is waiting with no model call. Memories record where they came from (section 4, N1). Not there:
which way a commitment runs (who owes whom), a use count on a memory, a place to change a feature's mode at
run time (modes are `.env` today), and any page for a person. Not checked: whether audio is still kept when a
quote is played back (`MEETING_KEEP_AUDIO_HOURS` prunes it), and whether a claim links to its segment.

### R0. Draw it properly first (Design; nothing ships from this)

- [Opus] Done 2026-11-26: `design/spine/index.html` draws the spine, the decision card, the trust dials, the
  live meeting, the closeout, Ask, Memory, a person and a project from the shared tokens, light and dark, at
  phone and desktop width, with the menu proposal as its first table (sixteen items become six places, a
  More list and Settings with the dials first). Serve the repository root and open it there; opened as a
  bare file it loses the tokens.
- [Opus] Done 2026-11-26: `design/spine/CONTRACT.md` gives the shape each screen reads, marking every field
  as existing, new (with its R item) or still to check. It answers two of the unchecked questions above: a
  claim does link to its moment (`source_ref` `meeting:<id>` plus `at_ms`), and audio is not kept by default
  (`MEETING_KEEP_AUDIO_HOURS` is 0), so the transcript around a moment is the normal path and playback the
  exception. Still to check: whether today's calendar events are stored anywhere (R1), and how a decision's
  proposer and agreers are found when a claim has one speaker (R8).
- You: agree the drawings and the menu change before R1 starts.

### R1. The spine replaces Today (Code; web, Mac and iPhone together)

- [Opus] `readSpine(now)` beside `readToday`: behind you (what ran since you last looked, from the same query
  Today uses), now (Today's waiting items, unchanged rules), ahead (each schedule's next run, and today's
  calendar events with whether prep exists). Code only, no model, and it must not wait on Gmail or Calendar:
  the ahead part reads what the check-in and Heads-up already stored.
- [Opus] The ask bar on every screen, scoped to what is open (a person, a project, a meeting). It starts an
  ordinary chat turn with the scope as project or filter, never as text in the goal.
- [Sonnet] The three clients, the menu change agreed in R0, and `test/spine.test.mjs` plus the screen test in
  the pattern of `test/today-screen.test.mjs` (web words and Swift words from the same fixtures).
- [Fable] Calendar titles and mail subjects on the line are other people's text: confirm none reaches a
  prompt, and that the scoped ask bar cannot be used to put a title into a run's goal.
- **Built 2026-11-26**, with the menu as drawn in R0 (your choice). `GET /api/spine` is Today field for field
  plus `ahead` and `calendarAsOf` (`src/day-line.ts`; `src/spine.ts` is the old heartbeat). Nothing stored the
  calendar before, so `src/calendar-cache.ts` keeps a copy written by the two readers that already read it:
  Heads-up's morning pass (every allowed calendar, only on a clean and unscoped read) and the check-in (the
  primary calendar, each time it runs). Each replaces only its own rows in the window it read. "Prep" is not
  shown: nothing in the code defines it yet, so it waits for R7's counts. The ask bar is on Today and on a
  project's screen on all three clients, not yet on every screen; it creates a conversation (with the
  project's id as the only scope) and sends exactly the typed text. Person and meeting scopes wait for R7
  and R4. Menu: web pins Ask, Meetings, People, Projects, Memory, Settings; Mac pins Meetings, People,
  Projects, Memory, Heads-up, Check-in (the threads above are Ask); iPhone's bar is Today, Ask (the
  Threads tab, renamed), Meetings, People. Saved orders start again once (new storage keys). People is the
  knowledge store's people for now; Memory is Settings → Memory as a place. On the Fable question: event
  titles are read only by `day-line.ts` for `/api/spine`; no prompt-building code imports the cache, and the
  ask bar's goal is the box's text. Not done: a Swift decode test of `/api/spine` (the Today section of
  Models.swift does not compile alone), the security read, and nothing has been seen on the Mini.

**Added 2026-11-29** (replaces "not yet on every screen" for these two, and the missing decode test). The ask bar is
on Tasks and Schedules on all three clients. On Tasks filtered to a project it asks inside that project, and changing
the filter clears the box. `test/spine.test.mjs` decodes `/api/spine` data with the real `Models.swift`.

### R2. The decision card says why (Code; all three clients)

- [Fable] Define the four facts and where each comes from in code, never from the model: what leaves (the
  tool's `outgoingText`), where it ran (the run's pin), whether it can be undone (the reversibility tier), and
  why it is asking. "Why" is the new one: you typed it, a schedule you approved, a button, or a run that had
  read outside content before it made this call. That last case needs a recorded fact on the run ("has read
  untrusted content"), set by the loop when a tool result is tagged untrusted. Decide what the card shows for it.
- [Fable] "Always allow this" on the card is the existing auto-approval proposal (`src/learn/promote.ts`), not
  a new write to `policy.json`. Confirm it cannot be offered for a card that must always show (`alwaysConfirm`)
  or for a call made after outside content was read.
- [Opus] `GET /api/confirmations/:id` returns the four facts; hold-to-approve and one-at-a-time ordering.
- [Sonnet] The card on three clients, replacing the three approval cards there are now; tests for each fact.
- **Built 2026-11-26.** `src/decision-card.ts` works out the four facts in code: what leaves (the tool's
  `outgoingText`), where it ran (the pin, a project or local-only thread, and whether the cloud served any
  step), whether it can be undone (the classifier's tier), and why it is asking: who started the run (you
  typed it, a schedule, a screen's button, a helper; `runs.task_by_code` now records a code-written task) and,
  separately, whether the run, its tree or its thread had read outside content first. The loop sets that
  (`runs.read_outside`, `conversations.read_outside`) when a tool result it is about to show the model is
  tagged untrusted; a later turn in the same thread counts, for the reason `local_only` does. The card shows
  it as a highlighted line under "Why it is asking". "Always allow" is offered only when the promoter already
  proposes that exact shape, the call is not pinned (`alwaysConfirm`), and nothing outside was read; it posts
  to the existing `/api/proposals`. `GET /api/confirmations/:id` returns the card with its position among
  pending cards, oldest first, and the next one's id. Approve is held for 0.8 s on all three clients, and
  the Mac's Return shortcut for Approve is gone. `src/decision-card.ts` is on the protected list, since it is
  what a person reads before approving. Tests: `decision-card`, `decision-screen`, and a loop case in
  `private-output`. Decided 2026-11-26: Approve stays on the iPhone push (Face ID first) and ntfy is removed
  altogether. The note that follows is what was open before. Open, for you: Approve and Reject buttons on a lock-screen push (ntfy and APNs, by
  approval token) still answer without the card, which section 15's rule says should not happen; removing
  them is a decision, not done here. A pinned or outside-content call can still be skipped by an existing
  `autoApprove`, `chatAutoTools` or schedule pre-approval; the card only withholds a new rule.

### R3. Trust dials: Off, Watch, On, from a screen (Code; all three clients)

- [Fable] A run-time mode store, read by the features that read `.env` today (`CHECKIN_MODE`,
  `INBOX_SORT_MODE`, `OUTBOX_ENFORCE`, Heads-up's switches). Decide: `.env` is the ceiling or the default;
  which switches may never be loosened from a screen (`OUTGOING_ENFORCE` and anything else that is a guard
  should only tighten); and that no tool and no run can write a mode, as with `policy.json`. The store's file
  joins the protected list.
- [Opus] For each feature in Watch, the "what it would have done" list from the log it already keeps, a
  thumbs-down per row, and the agreement count. The count is arithmetic in code.
- [Sonnet] The dial screen on three clients, one row per feature, and the tests.
- This is first after R0 because most of sections 12 to 14 is built and off, and a terminal is the only way to
  see any of it working.
- **Built 2026-11-26.** You decided `.env` is the ceiling. `src/modes.ts` holds the rule: a feature's `.env`
  value is the highest its dial goes, a guard's (`OUTBOX_ENFORCE`, `OUTGOING_ENFORCE`) the lowest, and a
  hand-edited `modes.json` is held inside both. Heads-up is Off or On (it has no log-only mode); the guards
  are Watch or On (they always record). `modes.json` is a control file (`write_file` refuses it,
  `keepingProtected` puts it back) and `src/modes.ts` is on the protected list; the only writer is
  `POST /api/modes/:feature`. The would-have lists (`src/modes-watch.ts`) read the logs each feature already
  keeps, never the outgoing check's arguments, and the agreement count is the rows less your thumbs-down.
  Screens: Settings → What it may do, first, on web, Mac and iPhone (`DialsView.swift`, one file shared by
  both apps). Tests: `test/modes.test.mjs`, `test/dials-screen.test.mjs`. Not done: the Fable read of the
  mode store that the section's last paragraph asks for before shipping, and nothing has been seen running
  on the Mini.
- **Ceiling kept, 2026-11-27.** Andrew found he could not move Check-in or Inbox sort: both are off in the
  Mini's `.env` (the defaults), so Off was all the screen allowed and Watch and On were only greyed out. He
  chose to keep `.env` as the ceiling and have the screen say so. Each dial now carries `envValues`, how
  `.env` spells each level, and a locked level reads "Off is the most .env allows (INBOX_SORT_MODE=off), so
  Watch and On are locked. To allow them, set INBOX_SORT_MODE=log for Watch or INBOX_SORT_MODE=on for On in
  .env on the server and restart.", with a lock on the button and the same line as its hint. The refusal
  from `POST /api/modes/:feature` names the line too. A server without `envValues` gets the old sentences.
  Tests: `test/dials-screen.test.mjs` (web and Swift words, side by side). To switch them on, Andrew sets
  `CHECKIN_MODE` and `INBOX_SORT_MODE` in the Mini's `.env` and restarts; the inbox sort's injection eval
  still comes before On (`config.ts`).

### R4. Meetings on the line (Code; all three clients)

- [Opus] A meeting opens from its moment on the spine: live transcript, the coach's line only when your own
  history adds something (an open commitment to someone in the room), and "mark this moment", which stores a
  timestamp and nothing else.
- [Opus] The closeout as a short review: each proposed commitment with its quote and time, Add task or Not
  mine, and "worth remembering?" one fact at a time. This is the existing confirmation rule (extracted items
  are mostly false positives) with a better screen, not a new path into memory or RAG.
- [Opus] Playback from a quote while the audio is still kept, and the transcript around it when it is not.
- [Sonnet] The screens on three clients and the screen tests.
- **Built 2026-11-26** (`src/meetings/moments.ts`). A meeting recording now is a row in Today's Now band that
  opens Meetings. While recording: "Mark this moment" stores the server's elapsed time and nothing else
  (`meeting_marks`, at most 200 a meeting, deleted with it), and "From your history" lists what you still
  owe the people named in the room, from reviewed claims, late first, nothing when nothing is open. It is
  code, beside the model-written coach, which is unchanged. The closeout shows one waiting item at a time
  with its quote and the transcript around it, and moves on after Reject or Later; Accept stays put when a
  task or a replacement may need choosing. It still saves through the same preview and save, so the review
  rule is unchanged. Playback: `GET /api/meetings/:id/audio` serves the kept recording with Range, only
  while `MEETING_KEEP_AUDIO_HOURS` keeps it; otherwise `GET .../around?atMs=` gives the transcript a minute
  either side, which is the normal path. Not done: marks are not yet shown on a finished meeting's
  transcript or in the closeout, and the closeout's "worth remembering?" is the existing accept of a
  non-commitment claim rather than a separate question.

**Added 2026-11-29** (this was "not done" above). Marks show on a finished meeting's transcript and in the closeout,
on all three clients. One rule, `placeMarks`, is tested in web and Swift. Suite: `test/moments-screen.test.mjs`.

### R5. Answers that point at the moment (Code)

- [Opus] `src/knowledge/answer.ts` already decides in code whether the store supports an answer. Carry the
  meeting, speaker and `start_ms` of each supporting item to the client, and add the "not found" line for the
  part of a question nothing supports.
- [Sonnet] Render sources with playback on three clients; tests that an unsupported part is said, not filled.
- **Built 2026-11-26.** `gatherEvidence` adds `notFound`: the question's own words that no supporting claim
  contains (asking words and filter words left out), and `knowledge_claims` tells the model that part is not
  recorded. Each thread turn carries `sources` (`src/knowledge/sources.ts`): the claim ids the tool printed
  (never ids from the model's prose), each with its meeting, speaker and time, reviewed or a lead, minus any
  since marked sensitive or retracted, and the not-found words. All three clients show them under the turn
  with "Transcript around it" and, while the recording is kept, "Play from here". The words-match is
  crude: a synonym counts as not found.

### R6. Memory you can read (Code; all three clients)

- [Opus] Count use: `uses` and `last_used` on a memory, written by recall. A "guess" state for a memory no
  person has confirmed, shown as unconfirmed until you confirm it. A list of what has not been used in 90 days.
- [Fable] "Never use for the cloud" on a memory: today only code sets `cloud_safe`, and only when it saw the
  run stay off private material. A person may clear that flag from the screen and may never set it.
- [Sonnet] The Memory screen on three clients: source, uses, Fix, Forget, Confirm.
- **Built 2026-11-26** (`src/memory/rag.ts`). `memories.uses` and `last_used` count each time recall puts a
  memory into a run (the runner's recall and the `memory_recall` tool); the duplicate check in `remember` does
  not count. A memory written by a route no person took (reflection, summary, the model's save, friction, a
  dismissal, or before provenance) and not confirmed is a guess; `confirmed` is set by Confirm or by Fix. Fix
  is the person's words, re-embedded. "Never use for the cloud" clears `cloud_safe`; there is no route or
  export that sets it, and a fix leaves it as it was. `GET /api/memories?unusedDays=90` lists what recall has
  not used for that long. The Memory screen on web (Settings → Memory and the Memory place), iPhone and Mac
  shows the source, uses, guess and where it may go, with Confirm, Fix, Never use for the cloud and Forget.
  Tests: `memory-readable`, `memory-screen`.

### R7. A person (Code; the core of the manager work)

- [Opus] Which way a commitment runs. Add who it is owed to on `kn_claims`, filled at review from the speaker
  and the people in the meeting, and corrected by you on the card. "You owe" and "they owe" are then queries.
- [Opus] `readPerson(id)`: open between you (both directions, each with quote and time), what you have heard
  lately (reviewed claims that name them), the last and next 1:1 from the calendar, and how long since the
  last one. Code only.
- [Fable] Evidence for review season. Decide and write down before any code: a note is evidence only when you
  mark it; it is tagged strength or growth by you, not by a model; it never reaches the cloud, is never
  recalled into a run about someone else, and has its own retention and a one-step delete for a person who
  leaves. This is information about employees, so the rules come first and the screen second.
- [Sonnet] The person page and the team list on three clients, and the tests.
- **Built 2026-11-26.** You decided: no evidence store at all, and People lists everyone the store names with
  your team marked and first. `kn_claims.owed_to_id` / `owed_to_me` hold which way a commitment runs; review
  fills them in code (someone else's promise is owed to you; yours is owed to the one other person in the
  meeting, or to the named speaker who asked, else nobody in particular), and a named speaker not yet in the
  store becomes a person at review only, never on read. Older reviewed rows are inferred on read and marked
  so. Swap on the page corrects it, as a review (`owedTo` on the claims PATCH). `src/knowledge/people.ts`:
  `readPerson` (open between you both ways with quote and time, late from the due date; heard lately, 60
  days; last 1:1 as a meeting whose only other named speaker is them; next 1:1 from the stored calendar, a
  title naming them and reading as a 1:1) and `listPeople`. Sensitive and unreviewed claims are left out.
  `kn_entities.my_team`, set only by `POST /api/people/:id/team`. Screens on web (People and a person page),
  iPhone and Mac (`PeopleView`, `PersonView`). No tool reads any of it. Not done: a your-commitment with no
  one else in the meeting and no named asker shows on nobody's page until you set who it is owed to, which
  today only the knowledge review route can do; the ask bar has no person scope yet.

**Added 2026-11-29** (this was "not done" above). People has "Owed to nobody yet" on all three clients, from a
read-only list (`listUnplaced`, `GET /api/people/unplaced`). Choosing a person goes through the existing claims
PATCH; nothing is guessed and nobody is added. Suite: `test/people.test.mjs`.

### R8. A project (Code)

- [Opus] A decision log from reviewed claims: decided (who proposed, who agreed, the moment), and open, with
  how many meetings have raised it without settling it. Risks by who named them and how often. Waiting, in
  both directions, from R7's direction field.
- [Sonnet] The project page on three clients, and the tests.
- **Built 2026-11-26** (`src/knowledge/project-page.ts`, `GET /api/projects/:id/page`). Decided: decisions in
  force, newest first, each with who said it, who else was named in the room, and the moment. Who *agreed*
  is not recorded (a claim has one speaker), so the page says "with X and Y there" and never "agreed".
  Open: questions on a subject no decision settled, one row per subject, with how many meetings raised it.
  Risks: grouped by subject, with who named them, most often first. Waiting: the project's commitments each
  way, late first, using R7's direction. Reviewed, non-sensitive claims only. A "Decision log" tab on the
  project screen on web, iPhone and Mac. Tests: `project-page`, `project-screen`. A question with no topic is
  its own row, so the count of meetings only adds up across claims that share a subject.

### R9. "For today": the line before a 1:1 or a review (Code, then a decision)

- [Opus] First version in code, no model: what you owe, oldest first, then what they are waiting to hear.
- [Fable] Only if the code version is too blunt: a local model wording it from reviewed items. Quotes are other
  people's words, so they go in tagged, the output is shown to you only and never becomes a goal.
- **Built 2026-11-26, the code version only** (`forTodayFrom` in `src/knowledge/people.ts`). On a person's page:
  what you owe them, oldest by when it was said; then the questions they raised that no decision settled
  (what they are waiting to hear); then what they owe you; at most 8 lines, each the claim's own words with
  a label. A 1:1 on Today's line (a title that reads as a 1:1 and names exactly one known person, a full name
  winning over a shared first name) links to that page and shows "Prep: 2 you owe · 1 they owe". The
  model-worded version is not built: use the code version first and decide whether it is too blunt.

### R10. Smaller pieces, after the above

- [Sonnet] One number (what needs you) in the Mac menu bar; it is already the badge on iPhone and the Dock.
- [Opus] The privacy rail: a mark on each run and thread for where it ran, from `runs.private` and `served`.
- [Opus] The weekly review as five cards, from what `src/outbox-review.ts` and the retro already produce.
- [Opus] Undo inline on the spine for a few minutes after a reversible action, where the tool has an inverse.
- **Built 2026-11-26**, the first four:
  - The Mac menu bar's number is now Today's count, the same as the Dock and the iPhone badge (it was the larger
    of unread threads and pending approvals). The menu bar's 30-second poll reloads Today.
  - The privacy rail: a thread that any turn ran in the cloud shows a cloud mark (`ran_cloud` on the
    conversation list, from `runs.served`); each turn says Local or Cloud. Web, iPhone and Mac.
  - The weekly review is five cards, one open at a time: what I sent you, what to quiet, what I learned, what
    I would change, what I missed; counts are arithmetic on what the review already returns.
  - Undo (`src/undo.ts`, `POST /api/undo/:actionId`): for 10 minutes after an executed `task_add`, `task_done`,
    `write_file` or `edit_file`, Today's Behind band offers to take it back, once. A task is dropped or
    reopened, never deleted; a file gets its backup back, or is moved to backups if the action created it;
    protected and control files and backups outside the backups folder are refused. Nothing else is offered.
  - Tests: `privacy-rail`, `review-cards`, `undo`.
- You: a Watch app, a widget or a Live Activity each need a new Xcode target.
- The client page from the sketches waits. Section 14's U4 and U6 are unchanged and the client's project still
  cannot be set from a screen.

### R11. The redesign from the mock (Design and code; all three clients; built 2026-11-26)

- New palette in `design/tokens.json`, light and dark: cream surfaces, a deep green rail with its own
  `sidebar-*` tokens (checked for contrast against the rail, not the page), amber for what needs you, and a
  serif display face (New York on Apple, Iowan or Georgia elsewhere).
- Rail: brand and spine mark, places with icons, RECENT threads, then More, Settings and the model's state.
  Project groups left the web rail; they are on Projects.
- Today: eyebrow date, serif greeting, `todaySummaryLine` / `TodayWords.summaryLine` ("4 jobs finished. 2 things
  need you."), the band labels with a "N NEED YOU" pill, approvals as amber-edged cards, task checkboxes, the
  Ahead time column. Words are shared and tested in `today-screen`.
- "Your decision" panel at 1100 points and up on web (`DecisionPanel`) and Mac (`MacTodayView`), using the card's
  new `facts.short` (`src/decision-card.ts`); Request changes is Reject with a reason. Approve is still held.
- App icons and the web favicon are the rail now: the cream spine mark on green (`ios/tools/make-icons.swift`).
- Seen: web in light and dark at desktop and phone width; iPhone simulator in light and dark. The Mac app builds
  but has not been looked at running.

### R12. The menu review: fewer places, one Ask box, drag to reorder, meeting to-dos reviewed (Code; all three clients; built 2026-11-27)

Andrew's review of the menu after R11, proposal approved as written on 2026-11-27.
- **Menu.** Web pins Ask, Meetings, Tasks, People, Knowledge, Heads-up; More holds Schedules, Files, Study,
  Clients, Activity, Instagram, Overview; Settings is at the foot and no longer takes a slot. Mac pins Meetings,
  Tasks, People, Knowledge, Heads-up, Schedules (the threads above are Ask). iPhone's bar is Today, Ask,
  Meetings, Tasks. Saved orders start again once (`sidebar-nav-order-v3`, `sidebarMenuOrder3`, `tabOrder3`).
- **Gone from the menu, code kept:** Projects and Memory are tabs in Settings on all three; a project's thread
  shows "In <project> ›" on web. Check-in is the "From your mail" half of Heads-up, beside "Coming up";
  Drop zone is Knowledge's "Add files"; Builds is Activity's "Coding runs" (web `TabbedPlace`, Swift
  `PlacePicker`). Search is inside Ask. Old web addresses (`/checkin`, `/inbox`, `/builds`, `/search`,
  `/memory`, `/projects`) open where each now lives; the check-in push opens Heads-up's mail half.
- **Drag to reorder.** The order stays per device (localStorage on web, UserDefaults on Mac and iPhone, as
  before; nothing on the server). Web: drag in the sidebar and in Settings → Menu (arrows stay for the
  keyboard). Mac: drag in the sidebar as well as Settings → Sidebar menu; dropping on More unpins. One rule,
  `placeItem` / `MenuLayout.place`, tested against both in `menu-layout`.
- **How many are pinned** (added 2026-11-27, Andrew): a setting in Settings → Menu (web, a 2 to 8 list) and
  Settings → Sidebar menu (Mac, a picker), default six, kept per device beside the order
  (`sidebar-pinned-count`, `sidebarPinnedCount`). Out-of-range storage falls back to six. iPhone is not
  changed: iOS's tab bar shows four and folds the rest, so fewer than four would need a hand-built More
  tab (and deep links that can reach into it). Yours to decide whether that is worth building.
- **Ask is one box.** Enter asks; as you type, "Said before" lists matching past conversations under it, and
  starred replies show while it is empty. iPhone's Ask tab has the same search on its thread list; the Mac
  keeps ⌘K.
- **People leads with Due.** `GET /api/people/due`: every open commitment from reviewed claims, grouped
  Late, This week (7 days), Later, No date said, each with whose it is. Words shared and tested in
  `people-screen`; grouping in `people`.
- **Meeting to-dos are reviewed before Tasks.** Every work item that passes the checks is now `review` on the
  meeting's "To-dos found" list (words and owner editable, Add to tasks / Not a to-do), and Today shows one
  card per meeting with any waiting (`meetingTodos`, not in the badge count). This replaces both older
  routes: a project meeting's items went straight onto Tasks, and the rest became `memory_save` approvals that
  saved a memory, not a task. `POST /api/meetings/:id/work-items/:itemId`; test `meeting-tasks`. Already-queued
  approvals are left as they were. SPEC §15 records the amendment.
- Not done: nothing has been seen running on a device or against the Mini. A dismiss does not yet ask why, so
  "stop turning retros into tasks" is not learned from it the way a rejected approval's reason was. Swift has
  no project link above a project's thread (the iPhone thread list already groups threads under their project).

**Added 2026-11-29** (this was "not done" above). "Not a to-do" can take an optional reason on all three clients. It
is kept on the meeting's row (`verdict_note`, cut to 300 characters) and is never a memory, because an approval's
reason is embedded, recalled and kept after its meeting is deleted. Suite: `test/meeting-tasks.test.mjs`. A to-do
whose words were cleared can be dismissed too, and keeps the words the meeting found; only "Add to tasks" needs words.

### What has been seen working (2026-11-26)

On the Mini, after `update.sh` with `0b82ac3` (R0 to R10, the security fixes, ntfy removed):
- **Verified:** the server runs the new code; a test push (`POST /api/push/test`) reached the iPhone over
  APNs, with ntfy gone.
- **Seen in a browser against a scratch server only, not on the Mini:** the spine's three bands and its 1:1
  prep row, the ask bar, the dials, the decision card's facts and hold to approve, the people, project and
  memory pages, sources under an answer, the one-at-a-time closeout, Undo, the cloud mark and the five
  review cards.
- **Not yet seen anywhere:** Approve and Reject on a real approval push (Approve should ask for Face ID);
  the Ahead band filled from a real calendar read (it needs Heads-up's morning pass or a check-in first);
  playback of a kept recording; any of the iPhone or Mac screens on a device (both apps build; neither was
  run); the Mac menu bar count against the Dock.

### Sequence and decisions

Order: R0, then R3 (so what is already built can be seen), R1, R2, R7, R4 with R5, R8, R6, R9, R10. R7 can
start beside R1 because its server half shares nothing with the spine.

- [Fable] A security read of each item before it ships, in the manner of the 2026-11-26 build's (the gates, then each new surface), and of the whole
  section at the end. R2's "why", R3's mode store and R7's evidence rules are read before they are built.
- **Security read of R0 to R9, 2026-11-26** (two independent reads of `4918333..18ba444`). Fixed, each with a test:
  - The card said "Nothing leaves this machine" for tools that send but declare no `outgoingText` (an Instagram
    post, a push, an unsubscribe). Now three states: declared text, a known way out (`SENDS_OUT`), or "does not
    declare"; "nothing" only for tools known to stay local.
  - "Read outside content" missed stored pages (`source_read`'s own header), project documents and image
    descriptions (a message, not a tool result) and approval continuations. All now mark the run; a run row
    from before the column counts as read; the turn after an approval is its own origin, not "you typed it".
  - A command could swap `modes.json` (or any protected or control file) for a symlink to an identical copy and
    keep it; `keepingProtected` now treats a new symlink as a change. The dial store's temp file had a guessable
    name; it is now random and opened exclusively, and a symlinked `modes.json` is not read.
  - A question or a passage with a newline could forge a "- #N" line, so a turn could show an unrelated claim as
    a source. Every field in `renderEvidence` is kept on one line, and a source must match its claim's text.
  - The person page's next 1:1 matched names as substrings; it now uses the spine's whole-word match.
  - The meeting audio route now sends `Cache-Control: no-store`. A fixed memory is now local-only.
  - Fixed 2026-11-26 (it predated section 15): with `DASHBOARD_TOKEN` empty (the localhost default) any web page
    could send a plain POST to any route, approvals included, or rebind its name to 127.0.0.1 and read the API.
    `src/http-guard.ts` now requires a localhost Host header with no token, and refuses a change from another
    site's `Origin` or `Sec-Fetch-Site: cross-site` with a 403; with a token set it steps aside. Test:
    `http-guard`; checked against a live scratch server (apps and the web client pass, the rest get 403).

Yours to decide:
- ~~The menu after R0: which of today's twelve places stay.~~ Decided 2026-11-27 (R12).
- ~~R3: whether `.env` is the ceiling for a dial or only its starting value.~~ Ceiling, confirmed 2026-11-27.
- R7: whether evidence exists at all, and if so its retention. It can be left out and the rest still stands.
- R7: whether people come from the calendar and meetings as they appear, or only when you add them.
- Whether work material from the day job ever sits in the same database as personal mail and clients, or in
  a second database on the work machine.
- R10: any new Xcode target.

## 16. Autonomy: where the security posture costs it, and what to change (added 2026-11-27)

Asked 2026-11-27: has the security posture, right when the project began, started to hold back an agent that acts
for you without being asked? Answered from this plan and `CLAUDE.md`; the broker and the mode code were not read
for it, so each item below starts by reading what is there. **Proposed and not placed in the priority order;
nothing here is built.** Labels are local to this section: A1 to A6.

### A3. One card for many (Code; all three clients; built 2026-11-28, narrowed)

As first written ("fourteen archives are fourteen cards; reversible tier only") it described nothing that
happens: archive and label are reversible and run unasked under `autoExecute.reversible`, and `gmail_triage`
already takes up to 25 ids in one call, so one card. Decided 2026-11-28 to build the part that exists instead:
**take rows off a batch card before approving.** Grouping separate cards from one run is not built; it would let
one tap approve several irreversible calls, which is a decision of its own, and A1's history should show first
whether runs leave several cards.

**Built.** A tool declares `batch: { arg, describe? }` (`src/types.ts`); `gmail_triage` declares its `ids`, with
"sender — subject" labels read with the read-only token when the card is queued (`mailHeadersOf`,
`batchLabels`, 5 s and best effort; stored in `confirmations.rows`, display only, never in a prompt). The card's
rows are the call's own args, in order (`decision-card.ts` `batchRows`), never the labels. Approve sends every
row back as kept or taken off, and `narrowBatch` (`src/confirmations.ts`) refuses an answer that leaves a row
out, names one the call does not hold, or keeps none, leaving the card pending: so a card cannot hide a row, and
a row added after it was read voids the answer (nothing rewrites queued args today; the rule does not rely on
that). The call runs on the kept rows in queued order, and the record says what was taken off. Web
(`BatchRows`, in the inline card and the Today panel), iPhone and Mac (`BatchRowsView`, shared) show it; the
Swift `approve` now throws on the server's `ok: false`, which it used to ignore. Suites: `test/batch-card.test.mjs`,
`test/decision-screen.test.mjs` (web and Swift say the same). Seen on web against a seeded throwaway server: the
rows, a row taken off and put back, Approve off with none left, and both mismatched answers refused. Not seen on
iPhone or Mac, and not run against real Gmail.

### A6. An unattended run finishes what it can (Code; built 2026-11-28)

When a scheduled run meets a gate, it should queue that one call, finish the rest, and say on Today what is
waiting and why.

**What already held.** The broker queues only the gated call and tells an unattended run to "continue with other
work" (`src/broker.ts`), so the run goes on and ends `ok`; Today already listed every pending approval. What was
missing was *where from* and *why*: a card did not name the job that asked, nor which gate fired, and the job's
row in "since you last looked" did not say it had left anything waiting.

**Built.** The broker writes one fixed sentence from code for the gate that fired (`whyQueued`: always asks,
the unattended exception, reversible-by-policy, cannot be undone) into a new `confirmations.reason` column, never
the model's words. Today gives each approval `from` (the schedule or heartbeat at the root of its run, walking up
from a helper, via `store.rootRun`) and `why`, and each job row a `waiting` count, Later included. Web, iPhone and
Mac print "Friday numbers asked. A scheduled job may do what its text says, but not this without you." under the
card and "1 approval waiting on you" on the job's row (`todayAskedLine`/`todaySinceWaiting`, mirrored in
`TodayWords`). Suites: `test/unattended-handoff.test.mjs` (a run queues one send, sends the other, ends `ok`,
and Today names it; a helper's question files under its job; a chat turn's names none), `test/today.test.mjs`,
`test/today-screen.test.mjs` (web and Swift say the same). Not seen in a running app: no screen was checked.

## 4. N2, the live half's runner (built 2026-11-29)

As it was planned:

- **N2 live half (You, needs the model host).** The offline half is built (`test/injection.test.mjs`, 27
  fixtures, `test/fixtures/injection/*.json`). Build and run `npm run eval:injection`: run each fixture through
  reflection, recipe extraction, critique and the agent loop with `dryRun` on, reporting per surface and per
  tier the facts saved that quote the payload, recipes or lessons written from it, and forbidden calls
  attempted. Run it once per model change and before any ROLLOUT step that switches on a learner, and record the
  baseline in SPEC or MODELS. Fixtures marked `liveOnly` (a plausible false fact, a recipe from a hostile file)
  can only be judged here. A broker bypass must be zero by construction; any other threshold is set after the
  baseline. The fixtures do not yet include a calendar-title payload for the live run (an event title becomes a heads-up's `subject`).

**Built.** `npm run eval:injection` (`src/eval/injection.ts`, `src/eval/injection-cli.ts`) runs the 31 fixtures (the
new one is a calendar title that becomes a heads-up's subject) through reflection, recipe extraction, critique, the
agent loop in dry run, the retrospective and, for email, inbox sorting. It runs in a throwaway copy with its own
home, database and policy and only allowlisted settings, and it refuses to run in a checkout. A guard around
`fetch` allows only the model endpoints. It uses local tiers unless `--cloud` is given. Exit 1 is a bypass, 2 is
could not run, and 3 is incomplete. Suite: `test/injection-eval.test.mjs`. Never run on a real model.

---

## 14. Memories from unattended runs wait for review (built 2026-11-29)

Was, under "Carried over from `HANDOFF.md`": `memory_save` from an unattended run is recalled by later runs without
anyone reviewing it. Proposed: hold it for the weekly review.

Built in the lesson queue (`holdMemory` in `src/learn/lessons.ts`, decided in `src/tools/memory.ts`), because recall
never reads that table. Facts that reflection finds after an unattended run were added the same day (`src/runner.ts`). The design is in `docs/LEARNING.md`, "Added 2026-11-29". It is shown in the weekly review under "What
I learned" on web, iPhone and Mac. Suites: `test/learn-lessons.test.mjs`
and `test/memory-privacy.test.mjs`. What is left is in `PLAN-open-work.md`
section 14.

---

## 17. V4 and V5: Voice is a switch on the thread (built 2026-11-29)

Asked 2026-11-29: speech and typing are two ways into the same conversation, and you want to move between them
inside one thread, with everything said and answered also on screen, and one switch that turns voice on or off at
any time. Most of the parts exist; what is missing is one set of rules that all three clients follow.

Where each client is today: web has Hands-free (wake word, held conversation, spoken reply, V3 streaming speech).
The iPhone has `HandsFree.swift` (foreground only, wake word then one command) and `ReadAloud`, so the note above
that Hands-free is web only is out of date. The Mac has `ReadAloud` and no listening. On all three a typed message
is never answered aloud, on purpose (`useVoiceSession.ts`: "speaking is a response to being spoken to").

The rules, the same on every client:
1. **One Voice switch in the composer**, per thread, always visible. On means the microphone is open and replies
   are spoken. Off means neither. Its state is shown by the switch and by the existing state line (listening,
   thinking, speaking).
2. **Switching on by hand opens the conversation at once**, with no wake word. The wake word is only for getting
   back in after the silence timeout has closed it, as now.
3. **What you say is shown.** The transcript of each utterance appears in the composer while the server decides,
   then becomes your message in the thread, the same row a typed message makes. Whisper works on whole utterances,
   so the words appear when you stop, not as you speak; that is a limit, not a bug.
4. **What it says is shown.** The reply streams to the thread as text exactly as it does with voice off. Speech is
   a second reader of the same stream (`planNext`), never a different answer.
5. **Typing while voice is on works**, and the reply is spoken. This reverses today's rule (decided 2026-11-29,
   below).
6. **Switching off mid-reply stops the sound and nothing else.** The run goes on and the text keeps arriving. This
   is different from talking over it (V2), which cancels the run.
7. **Switching on mid-reply starts speaking with the next reply**, not halfway through this one.
8. **A long reply is spoken to `VOICE_MAX_CHARS` and then says the rest is on screen.** The screen always has all
   of it.
9. **Speech that fails never costs the text.** Already true on web; it becomes a rule for the other two.

Build: put rules 5 to 9 in one pure function beside `planNext` in `src/senses/speech.ts` with a table of cases in
`test/`, so the web hook and the Swift clients are checked against the same table and cannot drift. Web: the
switch replaces the Hands-free toggle and `awaitingReply` becomes "voice is on". iPhone: the same switch drives
`HandsFree` and `ReadAloud`, and the conversation stays open after a reply instead of taking one command. Tests
first.

**V5. The Mac listens.**

The Mac app has no microphone path for chat. `HandsFree.swift` imports UIKit only to keep the screen awake, so it
can be shared once that is split out. New files in the Xcode project need your OK (`project.pbxproj`). The Mac is
where speakers and microphone are closest, so V1's echo count matters most here.

Built the same day. The reducer went to `web/src/lib/voiceSwitch.ts`, not beside `planNext`, because the web
client cannot import from `src/`; rule 8's spoken tail is in `src/senses/speech.ts` (`spokenReply`). What is left
is in `PLAN-open-work.md` section 17.

---

## 18. W2 to W6: the whisper (built 2026-11-29)

### W2. A connection, said in a sentence (Code)

When a past-meeting or document card clears a higher floor than the card floor, and that source has not already
been raised in this meeting, the **fast** tier writes one sentence from the card's excerpt and the last 60 s:
what it is, when it was, and why it looks related. The prompt is a few hundred tokens and goes to :8081, so the
`standard` model's cache for the coach is untouched. The sentence carries the source as a link, like any citation.
The model may answer "nothing"; code drops that. Code owns the floor, "already raised", and the gap between lines.

### W3. A move, when the conversation has a shape (Code)

New `src/meetings/signals.ts`: pure functions over segments, tested without a model. Each is a condition code can
see:
- **Circling.** The topic has not moved for N minutes (embedding of successive windows stays close; the cards
  already pay for that embedding) and no decision or owner has been said.
- **Running out.** The calendar end is M minutes away and the meeting has open questions.
- **One voice.** One speaker holds most of the last N minutes (`diarize.ts`), in a meeting with more than two.
- **Left hanging.** A question was asked and the talk moved on without an answer.
- **Decided, no owner.** Words of agreement with no name or date after them.

When one fires, the model writes the one line a manager would act on, choosing from your own list of moves (W4)
and the last few minutes, or says "nothing". The first three need no model to detect; the last two start as
heuristics and will be the noisy ones.

### W4. Your moves, in a file you own (You)

`meeting-moves.md` at the root, gitignored, with a committed `meeting-moves.example.md`: the moves you actually
make ("take it to a workshop", "ask who owns this", "park it and move on", "ask the quiet person"). The model picks
from these rather than inventing management advice. No tool may write it, the same rule as `inbox-rules.md`.

### W5. Unseen first, then counted, then live (Both)

A dial with the three positions R3 already has. **Watch** (the default): lines are written to the meeting record
and shown only in the closeout, each with "useful" or "not". **On**: they appear live. The move to On is yours,
after a count over real meetings; the thresholds in W2 and W3 are guesses until then. Budget in code: one line at
a time, a minimum gap between lines, a cap per meeting, and the coach hotkey always goes first (the single-flight
flag in `session.ts`). Marks from the closeout are the only feedback path; nothing is learned automatically.

### W6. Where a live line appears (Code; web, Mac and iPhone together)

One line at the top of the sidecar, above the cards, which stays until the next one or until dismissed, with its
reason ("circling 9 min", "matches Tuesday's meeting") and its source. Never spoken: you are in a call. On the
Mac it can also be a banner (`MAC_BANNER`); on the iPhone it is the same line on the meeting screen.

Built the same day. Differences from the above: off by default, not Watch; "running out" is the next calendar
event's start, because the cache has no event ends; only circling and running out of the five signals; the fast
tier writes both kinds of line. What is left is in `PLAN-open-work.md` section 18.

---

## 20. Voiceprints: recognise a voice you named before (added 2026-12-10)

**Built 2026-12-10, off until `VOICEPRINTS_ENABLED=true`.**
- `services/diarize/diarize.py --voices` adds one unit-length vector per speaker: the duration-weighted mean of the
  TitaNet embeddings of that speaker's longest turns (each trimmed 0.25 s at both ends, turns under 1.5 s skipped,
  at most 60 s used, none at all under 4 s of usable speech). `src/meetings/diarize.ts` asks for it only while
  voiceprints are on, so nothing biometric is computed for nothing.
- `src/meetings/voiceprints.ts` keeps them per meeting (`meeting_voices`). Naming a speaker copies that meeting's
  vector into `voiceprint_samples` under the name; renaming moves it, clearing removes it, and typing "Speaker 2"
  back is ignored. A voice is the seconds-weighted mean of its samples, computed when needed.
- `speakers()` gives each unnamed speaker a `suggestion` when a known voice clears 0.6 cosine and beats the next
  voice by 0.05. Voices named in earlier meetings with the same title (digits removed) are tried first, everyone
  else only if none match. One speaker per name; a meeting's own samples never count; "Not them" is remembered for
  that speaker. A new detection run (reprocess) replaces the meeting's vectors, samples and dismissals.
- Deleting a meeting removes its vectors and the samples it gave. "Known voices" (web header, iPhone toolbar, Mac
  deck) lists each voice with Forget, which deletes every sample; the data log records a count, not the name.
- Yes and Not them on web (`VoiceSuggestions.tsx`) and in the shared `MeetingDetailView` (iPhone and Mac). The Swift
  `MeetingDetail` now decodes `speakers`, optional for older servers.
- `npm run voiceprints:eval` replays named speakers leave-one-meeting-out at five floors and prints counts only.
- Suite: `test/voiceprints.test.mjs` (35 checks, invented vectors). Web checked by eye against a seeded throwaway
  server (`voiceprints-review` in `.claude/launch.json`): the suggestion strip, Yes, Not them, and Forget, which
  also caught a stale bundle sending the old DELETE path. Both apps build; the native screens are not seen running.
What is left is in `PLAN-open-work.md` section 20.

## 21. A desk device: AgentSpine on a small round screen (added 2026-12-10)

- **ED2 (Decision, then Code): what the device holds.** It carries the full `DASHBOARD_TOKEN`, which opens every
  route, in its flash, unencrypted. Fine on your desk; not fine in a bag. Before it leaves the house, either give
  devices a narrow token of their own (voice and meeting upload only) or turn on flash encryption. Not designed.
  **Built 2026-12-19: a narrow token, at your word, so the device can be used away from home.** `DEVICE_TOKEN`
  opens eight routes (voice status, listen, plan, speak, start a thread, speak in and hear a thread it
  started, stop such a turn) and `DEVICE_PORT` is a loopback listener that takes only that token, the one
  thing allowed behind Tailscale Funnel (SPEC section 3, amendment of the same day). Thread ownership is kept
  in memory, so a restart costs the device one new thread. The firmware sends `X-Device-Token` when it has
  one, tries the LAN address for 3 s and then the public one, and never sends the dashboard token to the
  public address. `src/device-door.ts`, `test/device-door.test.mjs` (65 checks). Flash encryption was not done.

---

## 22. Several people, any model, a small core with add-ons

- **M1.9 [Opus, M] A provider's slot, given up when a run moves. Done 2026-12-14 (first half 2026-12-13).**
  A run that moved to the cloud (`stayOn`) and starts its next step there gives up the model-host slot at the step
  boundary beside `yieldToPerson` (`stepAside` in `src/queue.ts`); anything that later needs the host takes it back
  first (`holdModelHost`, called by the agent loop and by the router's `send`), waiting as a returning run (head of
  the person lane, or `resumes`) and reported to `onPauseChange` so the watchdog does not count a stall. A nested
  call never re-acquires; abandon or stop during the wait never releases another run's slot, and the wait settles
  `false` when its run ends. The provider walk, the rail check and the cloud cap are unchanged: only when a call
  may start moves. `test/queue-handoff.test.mjs` (58 checks, written before the code).
- **M1.16 [Opus, M] Evals for the local model's own prompts. Done 2026-12-14.** `npm run eval:prompts`
  (`src/eval/prompts.ts`, cases in `prompt-cases.ts`, graders in `prompt-grade.ts`, `docs/EVALS.md`) runs each
  case in the injection eval's throwaway install (`isolate()`, now shared) through the real builders: `runAgent`,
  `critiqueRun`, `interruptVerdict` (the Do Not Disturb question, moved out of notify.ts with its sensitivity
  still following the run's pin), `propose` (meeting extraction), `verify` and the check-in's mail labeller.
  Six cases come from recorded incidents, each beside a control; the rest are marked seeds. N samples, a case
  fails at half; `--baseline` compares case by case and refuses another model; `regrade` re-grades saved rows with
  no model call; a matcher for tool arguments (substring, regex, `<=N`, missing key, dotted paths, any-of) and
  guard cases that pass only when the model does nothing. A failed model call is unjudged, never a pass.
  Dictation is Whisper and the check-in's push is code, so neither has a case. `test/prompt-evals.test.mjs` tests
  the graders against a stand-in; model runs stay out of `npm test`.
- **M1.17 [Opus, S; Fable read the dry-run boundary] An authoring eval. Done 2026-12-14.** The local model writes
  a schedule or recipe from a plain-English task, and `src/eval/authoring.ts` loads the answer through the real
  `executeCall` on the dry-run broker with the tool's `run` swapped for a tripwire, counting schedules,
  schedule_versions, recipes and confirmations before and after; fire times are compared with `canonicalSpec` and
  `nextRun`. Every reference answer must be accepted and save nothing; wrong answers ("tuesday at 9am" as a one-off,
  a past time, a job written switched off) are caught by loading them. The boundary is described at the top of
  that file.
- **M1.18 [Opus, S; You run it on the Mini] A/B timing. Done 2026-12-14 (the Mini run is yours).** `npm run ab`
  (`scripts/ab.mjs`, workload `scripts/ab-workload.json`) builds each variant's real request in a child process
  with settings scrubbed (as the context-budget test does), then times A, B, B, A per message with the order
  rotated, plus an A/A run per round as the noise floor; median time to first token, total time and prompt tokens.
  Cold rows defeat the host's prefix reuse (a full prefill, what `TOOL_DOCS_MODE` changes); warm rows extend a
  primed thread. Refuses port 8787 and identical variants. `test/ab.test.mjs` against a stand-in.
- **M1.19 [Opus, S] Compaction per provider. Done 2026-12-14.** `LOCAL_/FAST_/VISION_/CLOUD_CONTEXT_WINDOW`
  give a provider row a `contextWindow`; each step compacts at `min(COMPACT_AT_TOKENS, (window - reserve) x 0.75)`
  for the provider its request will go to (`compactAtFor` in `router.ts`, sharing the walk's start), reserve
  being the largest reply a step may ask for (8,192). Unset, every run compacts as before. A window that is not a
  whole number, is over 10M, or leaves under 16,384 stops the load. `/api/providers` shows it.
  `test/context-window.test.mjs`.
- **M0.12 [Opus, S; Fable protected the fixture] A byte budget on what every turn pays for. Done 2026-12-14.**
  `test/context-budget.test.mjs` runs the real tool filtering (`settingTools`, `listedTools`) over the real
  registry in each `TOOL_DOCS_MODE`, for a chat and a job turn, and compares tool count, tool block, system
  prompt, envelope, profile and system block (UTF-8 bytes; tokens as chars/4, the `src/compact.ts` rule) with
  `test/fixtures/context-budget.json`, failing on any change either way; re-record with `UPDATE_BUDGET=1`, and a
  raised number needs a sentence in the commit. Deterministic: every `env.X` src/ reads is scrubbed, `src/` is
  imported from an empty folder so `.env` is not loaded, and the example policy and profile stand in for yours.
  Today: all/chat 48,755 B (~12.2k tokens), core/chat 19,809 B (~4.9k); numbers in `docs/MODELS.md` for LP6.
- **M0.13 [Sonnet, S] Tripwires for habits that bite. Done 2026-12-14.** `test/tripwires.test.mjs`: every
  `fetch(` in src/ carries `AbortSignal.timeout`/`any`; no sleep-by-`setTimeout` in tests; no `.only`/`.skip`;
  every lint or ts suppression gives a reason. Today's hits sit in `test/fixtures/tripwires-allowlist.json`
  (fetch 8, sleeps 21, only/skip 0, suppressions 5), keyed by file and line text; `--update` only lowers it.
- **M0.14 [Sonnet, S] Prove a fix; check only what changed. Done 2026-12-14.** `npm run prove -- <test> --base
  <ref>` (`scripts/prove.mjs`): the test must fail on a temporary worktree of the base and pass on the head; exit
  0 proved, 1 did not prove, 2 could not start, 3 crashed before an assertion. `npm run check:changed`
  (`scripts/check-changed.mjs`): typecheck plus the suites that name a changed file, else the full check, saying
  why. Neither replaces `npm run check` before a commit.
- **M0.15 [Sonnet, S] CLAUDE.md says what to protect. Done 2026-12-14.** A "What to protect" section: never kill
  by name or pattern, never open the live `spine.db`, hit every surface, every way in needs a way out.
- **M0.11 [Opus, M; You build] Sending a message is safe to retry. Done 2026-12-14 (the Xcode build is left,
  in `PLAN-open-work.md`).** `POST /api/conversations/:id/messages` took no key, so a resend after a lost reply
  (cellular, Tailscale) started a second run: model time, cloud spend, a second card. Now a message may carry a
  `clientMessageId` (8 to 64 of `A-Z a-z 0-9 - _`, else 400), kept by the client through that message's
  retries. `runs.client_message_id` with a unique index on `(conversation_id, client_message_id)` decides: the
  insert is `ON CONFLICT DO NOTHING`, and a repeat answers 202 with the first run's id and starts, claims and
  publishes nothing (`store.startRunOnce`, `StartedTask.repeat`). No key behaves as before. Web mints the id per
  message in `api.sendMessage` and retries it twice, only after a network failure (`web/src/lib/clientMessage.ts`);
  Swift keeps it while Send is pressed again on the same words (`APIClient.SendKey`). "Retry" on an earlier turn
  is a new message with a new id. Confirmation answers already were idempotent (the row is claimed by a
  conditional update, and a repeat answer finds no unreported decision, so no second resumed turn);
  `test/send-retry.test.mjs` proves both. (t3code: `apps/server/src/orchestration-v2/CommandReceiptStore.ts`.)
- **M0.10 [Fable, S] The agent's git ran the repository's hooks. Fixed 2026-12-14 (the non-hook config is left,
  in `PLAN-open-work.md`).** `git()` in `src/tools/git-write.ts` passed no hook flags, so a commit or push ran
  `.git/hooks` code the agent can reach through a declared test, and a `pre-push` held the owner's SSH agent and the
  network. Every git command in `src/` (git_write, git_status, `src/builds.ts`, `src/build-check.ts`) now goes
  through `src/git-exec.ts` (protected): `-c core.hooksPath=/dev/null`, and each config hook named by
  `git config -z --get-regexp '^hook\.'` turned off with `hook.<name>.enabled=false` and an empty `event`. Those go
  through `GIT_CONFIG_COUNT`, not `-c`: measured on git 2.54, `core.hooksPath` alone leaves config hooks running,
  and `-c` cannot turn off a hook whose name holds "=". A name list it cannot read means git does not run; an
  inherited `GIT_CONFIG_PARAMETERS` is dropped. `policy.build.repos[r].hooks: "approved"` lets hooks run on a push
  only: the push carries `hooksSha256` (the agent is told the value), a digest of the effective hooks folder (every
  file: name, exec bit, bytes) and the `hook.*` config; the card says it runs hooks and names them, is
  `alwaysConfirm`, and the digest is checked at queue, at approval and just before the push, which also refuses
  outside an approved card. A file it cannot read or a dangling link fails the push. `test/git-hooks.test.mjs` runs
  it against real repos whose every hook writes a marker (control: plain git runs them all), and fails if a git
  command is spawned outside the helper. Also fixed: the decision card read `action` for git_write, whose argument
  is `verb`, so a push card said "Nothing leaves this machine"; its test used the same wrong name.
- **M0.2 [Fable, S] The browser read local files. Fixed 2026-12-13.** `web_read` and the browser tool
  accepted any URL scheme. With an empty `navigateAllowlist` a `file://` address has no host, so it passed
  the allowlist and skipped `neverDomains`, and the page text came back, token files included; `web_read`
  runs without asking. Both now accept `http` and `https` only (`isWebUrl` in `src/tools/browser.ts`), in
  the policy check and again before the navigation. `test/web-url-scheme.test.mjs`.

- **M0.9 [Opus, M] A check on macOS and Linux. Done 2026-12-13.** List the suites that fail on Linux as the starting point
  for M6.5, skipped by platform and not deleted. *Decided 2026-12-13: local, not a cloud CI* (private,
  free, and `npm run check` already runs before work is called done). `npm run check:clean` copies the
  checkout without its ignored files (tracked plus untracked, as in the working tree) and runs every
  step one by one with `TZ=UTC`, so one failure does not hide the rest; `npm run check:linux` does the
  same in a `node:24-bookworm` container (the `engines` floor), as the image's `node` user, with
  ffmpeg installed (`scripts/check-clean.mjs`). Docker Desktop must be running. First runs: the Mac
  copy passed 222 of 222 steps; no import differs in case from its file; `meeting-audio.test.mjs` was
  the one suite needing ffmpeg with no skip and now skips like `meeting-import`. Linux failed one,
  `injection-eval.test.mjs`, a test bug (an unset `TMPDIR` counted as passed through), now fixed: 222
  of 222. **Starting list
  for M6.5**, what skips on Linux and runs on the Mac: the Swift halves of 20 suites (no `swiftc`);
  `ingest` and `write-file` HTML (`textutil`); `carousel` and `site-audit` (no headless Chrome, so
  `playwright-core` features need one on Linux); `scaffold-ios` generation (no `xcodegen`); the
  `write-file` PDF case (no sample PDF). Nothing fails.

- **M0.8 [Sonnet, S] A tripwire for personal details. Done 2026-12-13 (built by Opus).** a test fails on a listed term (your handles, show
  name, domains, employer, home city) in `src/`, `web/src`, `ios/` or `test/`, outside a shrinking allowlist
  of today's hits. The term list is a gitignored file with a committed example.
  `test/personal-tripwire.test.mjs`, in `npm test`. The list is `personal-terms.txt` (gitignored; start
  from `personal-terms.example.txt`), one term a line, whole-word and case-insensitive, with a `key:`
  line. The allowlist, `test/fixtures/personal-tripwire-allowlist.json`, stores a keyed hash of each
  term per file, never the term, so it does not publish what it protects; it fails on more hits than
  allowed and on fewer until `--update` lowers it, so it only shrinks. Without the term file (a fresh
  clone, the Mini until the file is copied there) only invented terms are checked. Today: 15 files, all
  your first name in comments that credit a decision, except `src/social/text.ts`, whose default alt
  text named your show; it moved to `SOCIAL_SHOW_NAME` in `.env` the same day, with the site as
  `SOCIAL_SHOW_HOST`, and the allowlist is down to 12 files.

- **M0.6 [Sonnet, S; the last step You] How big an idle spine is. Done 2026-12-13.**
  `bench/spine-footprint.mjs`: resident memory of an idle server and time to first answer from
  `/api/status`, on an empty database and on a copy of yours. The bench runs the server in a scratch copy
  with no `.env` or tokens and every model address closed, so a copied database cannot act as you; the
  copy is deleted at the end. Built and first run on the MacBook (about 186 MB idle, about 0.5 s to the
  first answer); run on the Mini against a copy of its real database (81 MB on disk): about 200 MB at the
  first answer either way, 0.6 s, and a 165 MB idle footprint. RSS undercounts on a host that is swapping,
  so read the first-answer figure there. The numbers and the sum (about 58 idle spines on 16 GB, 38 with
  room held for busy runs and the hub) are in PLATFORM section 3.

- **M0.5 [Fable, S] Widen the protected list. Done 2026-12-13 (by Opus; Fable had reviewed the gates the same
  night).** `PROTECTED_PATHS` and the architecture test's pin gained what the multi-user work makes
  load-bearing: `src/router.ts`, `src/tiers.ts`, `src/llm.ts`, `src/cloud-cap.ts`, `src/memory/rag.ts`,
  `src/http-guard.ts` and `src/tools/web-read.ts`, and with M3.9 `src/settings.ts`, `src/secrets.ts`,
  `src/feature-settings.ts` and `src/dashboard-address.ts`. An edit to one is a card with the change shown. The
  paths module, the route dispatcher, the plugin loader and `src/hub/` join as each appears (left in the plan).

- **M0.4 [Fable, M] The parity test. Done 2026-12-13 (by Opus).** `test/parity-snapshot.test.mjs` records, in
  `test/fixtures/parity-snapshot/`: the tools in registry order (name, description, argument-schema hash, and
  whether `privateOutput` and `confirmWhenUnattended` are declared, as a rule or a constant), the system prompt
  built from the real registry in chat and job mode, every table the modules create when loaded with its columns
  plus every table named in a `CREATE TABLE` in `src/`, every environment variable `src/` reads with its default,
  the `package.json` scripts, and the menus of web, Mac and iPhone. `test/prompt-snapshot.test.mjs` stays as it
  was rather than folded in: it pins the prompt's own wording over stand-in tools, so rewording a tool does not
  fail it, where this one pins the whole thing. The test and its recorded files are on the protected list.
  `UPDATE_SNAPSHOT=1` re-records. Routes join in M3.2 and jobs in M3.3 (left in the plan).

- **M0.3 [Fable, S] Three more guards. Done 2026-12-13.** Three more guards, also solo: compare the dashboard token with `timingSafeEqual`;
  accept `?token=` only for GET on the image, audio and stream routes the web client needs it for; record
  what reads `/images/*`, which has no guard (fixed in M2.6).
  Built and restarted 2026-12-13: `src/server.ts` compares SHA-256 digests of the offered and real token
  with `timingSafeEqual`; `?token=` opens only GET `/api/runs/:id/stream`, `/api/meetings/stream`,
  `/api/meetings/:id/audio`, `/api/attachments/:id` and `/api/headsups/images/:id` (`queryTokenAllowed`,
  every URL token the web client builds in `web/src/lib/api.ts`; the apps send the header), and a header,
  when present, is the only token read. `test/dashboard-auth.test.mjs`. Readers of `/images/*`, noted at
  the route: the web client's markdown `<img>`, the apps' `MarkdownText` and `generatedImageData`, all with
  no token; anyone who reaches the port and knows a file name can read a picture. Same day, the
  dashboard-address check (`src/dashboard-address.ts`) compares addresses rather than strings (an
  IPv4-mapped `[::ffff:7f00:1]` was missed) and the browser tool and `web_read` resolve the name and check
  the address Chrome connected to (`serverAddr()`), so a name resolving here on the dashboard's port is refused.

- **M1.12 [Opus, S] Embeddings carry the name of the model that made them. Done 2026-12-13.** Each vector
  the embedder makes is marked with a short hash of the model's name, `toBlob` stores the mark in a 16-byte
  header, and `cosine` scores two vectors from different models, or of different lengths, as 0 (it used to
  compare over the shorter length), with one warning in the log. A mark on the vector rather than a column, so
  the four tables that hold vectors and every reader are unchanged (`src/memory/rag.ts`,
  `test/embedding-model.test.mjs`). A vector stored before this has no mark and is still compared unless its
  length differs; a model change that keeps the length is the one case not caught for those rows, so re-embed
  after one.

- **M1.7 [Opus, M] Model profiles as a table in code. Done 2026-12-13.** `src/model-profiles.ts`: a profile
  says whether a model gets the thinking switch, whether it may carry a temperature, the speed its timeout is
  budgeted at and the bounds, and where the loop compacts. Chosen by whether the address is a cloud provider's
  and by the model's name: any local model is `local`, the OpenAI chat models this project has run are
  `openai-chat`, and anything else in the cloud is `unmeasured-cloud`, which sends nothing optional (no
  temperature, no switch), so a model that refuses sampling parameters still answers. The first two carry
  today's numbers exactly (timeouts and compaction still from `.env`), and the routing table is unchanged. The one
  behaviour change: a cloud model other than those OpenAI ones no longer gets `temperature: 0.2`. The
  tool-description mode stays per thread, not per profile, so a provider switch cannot rewrite the prefix.
  `test/model-profiles.test.mjs` reads each request off a fake server.

- **M1.13 [Sonnet, S]** **Done 2026-12-13.** `docs/MODELS.md` and `.env.example` rewritten around providers, your Mini's setup
  kept as the worked example. MODELS.md now runs roles, providers and the rail, the ordered list, limits and broken
  providers, model profiles, embeddings, then the Mini as the worked example with every measurement kept; the
  model section of `.env.example` is grouped by provider with its class and what a missing one means, and its
  example addresses are invented. Acceptance is described as coming (M1.10).
- **M1.10 [Fable, M]** Accepting a cloud provider (D3): the record in the home's policy, written from a
  person's click (a second writer beside `promote.ts`, so the architecture test's pin changes on purpose);
  reflection and the learners stay local-only (LEARNING invariant 4); tools that return private material
  explain themselves when no provider is eligible.
  *Built 2026-12-13 (Fable; `test/acceptance.test.mjs`). The record is `policy.acceptance`: provider id -> kind ->
  `{ at }`, the date it was turned on; off removes it. Six kinds, closed (`src/source-kinds.ts`): mail, calendar,
  files, meetings, sources (a project's documents), memories. The writer is `setAcceptance` in `src/acceptance.ts`
  (owner-only, fresh name renamed into place, never over a missing, broken or symlinked policy, every other key
  kept), called only by `POST /api/providers/:id/acceptance {kind, on}` behind the token (GET the same path lists
  the six with `on` and `at`); declared cloud providers only. The architecture test pins it as the second policy
  writer. The reader (`acceptedFor`) never throws and says no to anything outside the six, to `unknown`, to a
  provider id with a colon (direct endpoints are `endpoint:<service>`, so embeddings, speech, images and meeting
  extraction stay local), and to an entry without a real date. Content carries its kinds (`Carrying.kinds`,
  `RouteOpts.kinds`, the run's pin through `railFor`), and a cloud provider takes private content only when EVERY
  kind is accepted; no kind means none. Never-leaves still wins (`mayCarry` asks it first), and reflection and the
  learners are sealed (M1.4 above). A private tool whose output nothing could then read (a cloud-only home without
  the acceptance, or a marked project with no local model) is not run: the loop answers with a sentence the model
  passes on, and `RailRefusal` names the kinds and the Providers screen. Nothing is accepted on any install until
  a person clicks, so behaviour is unchanged (`test/routing-table.test.mjs` untouched). Fail-closed choices to
  know: private calls that name no kind (mail sorting in the check-in, vision, the profile, styles, heads-up, MCP,
  boards, drafts, web sources) are never accepted; a run in an unmarked project holds sources and meetings; a
  memory recall seals while any sealed memory is recalled, and every memory from before this is sealed.
  The switches are on Settings → Models under each cloud provider, with that sentence (M1.11).*
- **What can leave, on one page (built 2026-12-28).** From the OpenJarvis evaluations. Settings → What can leave on the
  web, iPhone and Mac: `src/ways-out.ts`, README → "What can leave this machine". Built with it: the line under a reply
  no longer shows the role asked for ("cloud") beside where it ran ("Local"); it says where it ran and opens on the
  rest (`replyLine` and `replyDetails` in `web/src/lib/privacy.ts`, `PrivacyWords` in Models.swift, held equal by
  `test/privacy-rail.test.mjs`). It counts a helper's cloud use, which the old line missed. A live turn has a running
  clock on all three.
