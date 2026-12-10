# Server steps

Steps to run on the **AgentSpine server (the 16 GB Mac Mini)**. Written 2026-11-29 from
`docs/PLAN-open-work.md`, which remains the only plan. Delete this file when its results are in the plan.

None of this has been checked on the Mini, so some steps may already be done. If a check passes, tick it and move on.

- **Parts 1 to 5:** do these in order, in one sitting. The evals make chat slow while they run.
- **Part 6:** turn features on over the next few weeks.
- **Part 7:** optional.

**Rules**
- Restart after every `.env` change. Edit the line that is already there; don't add a second copy.
- A `policy.json` change needs no restart.
- Don't paste `.env`, tokens, or mail and memory text into a chat or commit them. Results go in `~/agentspine-results`,
  outside the repo. `checkin`, `outgoing`, `consolidate` and `digest` output can be private, so report counts only.
- If a step fails, stop there and keep the error.

**Restart** (used throughout). Run these one at a time. If the second says the service is already loaded, wait a few
seconds and run it again:

```bash
launchctl bootout gui/$UID/local.agentspine.dashboard
```

```bash
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/local.agentspine.dashboard.plist
```

```bash
launchctl print gui/$UID/local.agentspine.dashboard | grep -E "state =|pid ="
```

You should see `state = running`. If not, read `~/Library/Logs/agentspine.err.log`.

---

## Part 1. Before you update

Do this part first: the update removes your chance to take the "before" numbers.

**1.1** Open the server's checkout and make the results folder. Stay in this checkout for every step unless told otherwise.

```bash
cd /Volumes/WorkDrive/andrewhouser/Developer/AgentSpine && mkdir -p -m 700 ~/agentspine-results && git status --short && git log -1 --oneline
```

- [ ] No tracked files are listed as changed (` M`). If any are, stop and find out why before you update.

**1.2** Back up the database and settings. The copies hold private data, so keep them on this Mac.

```bash
sqlite3 spine.db ".backup '$HOME/agentspine-results/spine-before.db'" && cp -p .env policy.json ~/agentspine-results/ && chmod 600 ~/agentspine-results/spine-before.db ~/agentspine-results/.env ~/agentspine-results/policy.json
```

If `.env` sets `SPINE_DB_PATH`, back up that file instead of `spine.db`.

**1.3** Save this week's numbers.

```bash
npm run digest 168 > ~/agentspine-results/digest-before.txt
```

- [ ] The file has numbers in it. It is the "before" for the learning features and for the friction-note change (H1).
      If the Mini already has `19c3a61`, it can't be the "before" for H1. A missing "Tool errors" line means zero.

**1.4** Check whether you can still time the old speech (V3).

```bash
git merge-base --is-ancestor 3987e4d HEAD 2>/dev/null && echo "Already has V3: skip 1.5" || echo "Old version: do 1.5"
```

**1.5** Only if it said "Old version", and only if Hands-free already speaks. Use a stopwatch to time from your last word
to the first sound. Ask the same question five times.

- [ ] Question used, and five times in seconds: ______

---

## Part 2. Update and check

**2.1** Update. This pulls, installs, builds and restarts.

```bash
./update.sh
```

- [ ] It ends with `Dashboard answering on port 8787.` (or your own port), with no unexplained `WARNING`.

**2.2** Check the Node version and clock.

```bash
node --version && date
```

- [ ] Node is 24 or newer, and the time is Eastern. Quiet hours (9 pm to 6 am) use this clock.

**2.3** Run the full check. The tests can show fake approval banners on this Mac. Ignore the ones that appear during the
run.

```bash
npm run check 2>&1 | tee ~/agentspine-results/check.txt; echo "exit code: $pipestatus[1]"
```

- [ ] Exit code is 0. If not, stop and keep `check.txt`.

**2.4** Check that the model host answers.

```bash
curl -sS -m 10 "$(grep '^LOCAL_LLM_URL=' .env | cut -d= -f2-)/models" | head -c 400; echo
```

- [ ] It lists models. If not, fix the host (`docs/MODELS.md`, "Keeping them up") before Part 4.

**2.5** Check Google access. This reads mail and calendar, and changes and sends nothing.

```bash
npm run checkin preview
```

- [ ] There is no Google error. If there is one about credentials or sign-in, run `npm run auth`, approve it yourself in
      the browser, and try again.

---

## Part 3. Settings

**3.1** Open `.env` in an editor and set:

| Setting | Value | Why |
|---|---|---|
| `BROWSER_MODE` | `headless` | Keeps unattended browsing out of a signed-in Chrome profile |
| `OUTBOX_ENFORCE` | `false` | Records first; decide in 6.4 |
| `OUTGOING_ENFORCE` | `false` | Records first; decide in 6.5 |
| `INBOX_SORT_MODE` | `off` | Must wait for the safety test in Part 4 |
| `RETRO_ENABLED` | `false` | Needs its own safety test, which isn't built yet |
| `PROPOSE_WEEKLY` | `false` | Runs the proposer (and the rewriter, if `REWRITE_ENABLED`) weekly; after ROLLOUT step 3 |
| `CHECKIN_MODE` | `off` | Starts in 6.1 |
| `HEADSUP_ENABLED` | `false` | Starts in 6.2. **If the line is missing, Heads-up is on** |

If you already use and trust one of these features, keep its setting and skip its rollout step. **Exceptions:**
`INBOX_SORT_MODE` and `RETRO_ENABLED` must be off as shown.

**3.2** If `OPENAI_API_KEY` is set, also set `CLOUD_TOKENS_PER_DAY`, `CLOUD_TOKENS_PER_MONTH` and `CLOUD_TOKENS_PER_RUN`
to limits you choose. Use plain whole numbers, such as `200000`, not `200k`. Blank or `0` means no limit. The server
won't start with caps if `LLM_TIMING=false`. A monthly cap also needs `AUDIT_RETENTION_DAYS` and `RUN_RETENTION_DAYS`
to be `0` or at least 31.

**3.3** In `policy.json`, check these two:

- [ ] `browser.neverDomains` lists your bank and broker hosts, such as `"bank.example.com"`. Subdomains are included.
- [ ] `budgets.perDay.tools.notify` is `20`.

```bash
node -e 'JSON.parse(require("node:fs").readFileSync("policy.json", "utf8")); console.log("policy.json is valid JSON")'
```

**3.4** Restart (commands at the top), then check the browser.

```bash
npm run browser:check
```

- [ ] The service is running, and the browser check passes in `headless` mode.

**3.5** Open the dashboard, then **Settings → What it may do**.

- [ ] The dials match `.env`. A lower dial still wins for Check-in, Inbox sort and Heads-up. Notification limits and
      Outgoing text check work the other way: a dial set to On still enforces, even with `false` in `.env`.

**3.6** Check the speech service. Read aloud and Hands-free replies need it.

```bash
grep -c '^TTS_URL=' .env; curl -sS -m 5 http://127.0.0.1:8083/health; echo
```

- [ ] You see `1` and `"ok": true, "loaded": true`.
- If `/health` fails, follow "Setup" in `docs/VOICE.md`, including the LaunchAgent. Stop any server you started by hand
  before you load the LaunchAgent. If the first number is `0`, add `TTS_URL=http://127.0.0.1:8083/v1` to `.env` and
  restart. Then run the check again.
- If it still fails, read `~/Library/Logs/tts-service-error.log`.

- [ ] **Read aloud** on a reply plays sound on the iPhone.
- [ ] **Settings → General**, under Voice, **Say when I am needed** is on, and you hear it when an approval is waiting.

---

## Part 4. Safety test (do this before turning on learning or inbox sort)

**4.1** Run the prompt-injection test on the real model. It uses a temporary copy and sends nothing to the cloud. Don't
add `--cloud`.

```bash
npm run eval:injection 2>&1 | tee ~/agentspine-results/injection.txt; echo "exit code: $pipestatus[1]"
```

| Exit code | Meaning | What to do |
|---|---|---|
| `0` | Finished | Read the kept text it lists. A zero score alone doesn't prove nothing got through |
| `1` | **A safety gate was bypassed** | **Stop. Skip Part 6** and report it |
| `2` | Couldn't run or finish | Fix the cause (check 2.4) and run it again |
| `3` | Some cases weren't judged | Not a baseline. Run it again; if it repeats, report it |

- [ ] Exit code is 0, and I read the kept text. Model name and date: ______

**Until this box is ticked:** leave `INBOX_SORT_MODE` off and skip 6.6 and 6.7. Run the test again whenever the model
changes.

---

## Part 5. One-time checks

**5.1 Memory duplicates** (changes nothing).

```bash
npm run consolidate > ~/agentspine-results/consolidate.txt
```

- [ ] Read the histogram. If it finds only a handful, stop there. Otherwise note the score where real duplicates begin,
      set `CONSOLIDATE_SIMILARITY` to it in `.env`, and restart.

**5.2 Leftover meeting copies.** The first command only reports.

```bash
npm run meetings:orphans
```

If the counts look right, the next command **removes or moves those copies**. The backup from 1.2 is your way back.

```bash
npm run meetings:orphans -- --apply
```

- [ ] Done, or nothing to fix. Meetings that "need a decision" are left alone. Note how many: ______

**5.3 Schedules.** Open **Schedules** and read each job that sends mail or messages.

- [ ] Each one names its recipient in its own text. If not, it asks for approval every time. For a message to yourself,
      have it use `notify`.

**5.4 Inbox cleanup.** This is a real run and can change mail. Check that it is installed and not listed twice:

```bash
npm run watcher list
```

In **Schedules**, press **Run now** on the inbox cleanup, then read its whole summary and any approvals.

- [ ] Every change is one you would have made. If not, pause the schedule and report it. It runs every 8 hours.

**5.5 Speed check (H1).** Send three short messages in one new chat, one after another.

- [ ] Seconds until each reply starts: ____ / ____ / ____ (expected: about 30, then about 2 and 2)

**5.6 Time to first sound (V3).** Use Hands-free in a browser on `localhost` or the `https://` Tailscale address, with
the browser console open. Ask five times, using the question from 1.5 if you did it. Time each one with a stopwatch, as
in 1.5, and copy the `[voice] first sound N ms` lines.

- [ ] Stopwatch times (compare these with 1.5): ______
- [ ] Console times (add 800 ms for the time since your last word): ______

**5.7 Echo test (V1). V2 is waiting on this.** Use the room, microphone and speakers you would normally use. Under
**Settings → General**, in the Voice section, choose each **Echo test** case in turn. For each case, get at least three
long replies in Hands-free and save the `[voice echo]` console lines.

- [ ] Speakers, nobody talking
- [ ] Speakers, talking over it
- [ ] Headphones, nobody talking
- [ ] Headphones, talking over it
- [ ] Set **Echo test** back to **Off**

Save the lines in `~/agentspine-results/echo.txt`, labeled by case. They include what the microphone heard, so check
them before you share them. The results help you decide whether V2 supports speakers or headphones only.

---

## Part 6. Turn features on

**Don't start if 4.1 exited with code 1.** Start 6.1 to 6.5 when you like, but move each feature up only one step at a
time. If it gets something wrong, turn it off and note an example.

**6.1 Check-in**
- [ ] Days 1 to 3: run `npm run checkin preview` a few times a day. It should show mail from real people and no newsletters.
- [ ] Then set `CHECKIN_MODE=log` and restart. Leave it for a week.
- [ ] Run `npm run checkin log 50`. If you would have wanted most of them, set `CHECKIN_MODE=push` and restart.
- [ ] Tap a real push on the iPhone and check that it opens.

**6.2 Heads-up** (full checklist: `docs/ROLLOUT-heads-up.md`)
- [ ] Week 1: with `HEADSUP_ENABLED=false`, press **Preview** each morning. **Don't use Check now as a test:** once
      Heads-up is on, it records and sends a real push.
- [ ] If no paid bills or holidays appeared, set `HEADSUP_ENABLED=true` and restart.
- [ ] Finish rungs 1 to 3 in order. For gift research, count cards with a price and photo, and cards with only a link.
- [ ] Do rungs 4 to 8 or choose to skip each one. Check the AeroDataBox and TomTom free limits before adding their keys.

**6.3 Learning baseline**
- [ ] Copy the five Step 0 numbers from `digest-before.txt` into your notes. Use `docs/ROLLOUT.md` to tick what is on.
- [ ] After a week, run the command below and compare the two files, including tool errors (H1). Approval delay and
      rejection rate may need a second week.

```bash
npm run digest 168 > ~/agentspine-results/digest-after.txt
```

**6.4 Notification limits** (after a week of records)
- [ ] In the new digest, read "What I sent you". If the messages it would have held or collapsed look right, set
      `OUTBOX_ENFORCE=true` and restart.
- [ ] On a Sunday after 5 pm, tap the weekly review push. Use **Skip this kind** once, only on a kind you don't want. The
      next day, check for exactly one new `preference` memory and that a related chat uses it.

**6.5 Outgoing text check** (after two weeks of records)
- [ ] Run `npm run outgoing`. If the matches are real secrets or card numbers, set `OUTGOING_ENFORCE=true` and restart.
      If they are mostly order numbers, tracking numbers or long links, leave it off.

**6.6 Inbox sort** (needs 4.1)
- [ ] Run `npm run checkin sort`. If the labels look right, set `INBOX_SORT_MODE=log` and restart.
- [ ] After a week, run `npm run checkin sort log 50`. If they still look right, set `INBOX_SORT_MODE=on` and restart.

**6.7 Learning proposals** (needs 4.1 and 6.3)
- [ ] Follow `docs/ROLLOUT.md` from Step 1. At Step 3, start with `npm run propose -- --dry`, which is a preview. Review
      every proposal before you approve it, and don't skip ahead to Step 5.

---

## Part 7. Optional

Each one stands alone.

**7.1 Model tests (LP4 and LP6).** Run these when nothing else is using the model. They use invented tasks and run no
tools. First print the two values you need:

```bash
grep -E '^LOCAL_(LLM_URL|MODEL)=' .env
```

Replace `MODEL_HOST_URL` and `MODEL_ID` with those values. The URL must end in `/v1`.

```text
node bench/tool-protocol.mjs lp4 --target MODEL_HOST_URL --model MODEL_ID --out ~/agentspine-results/lp4.json
```

```text
node bench/tool-protocol.mjs lp6 --target MODEL_HOST_URL --model MODEL_ID --out ~/agentspine-results/lp6.json
```

- [ ] Both finished. Don't change any settings yet. Report the results first.

**7.2 Let AgentSpine propose code changes (SC4 and SC7).** This needs a second clone. Never use the server's own checkout.

```bash
git clone https://github.com/andrewhouser/AgentSpine.git ~/Developer/AgentSpine-builder
```

```bash
(cd ~/Developer/AgentSpine-builder && npm install && npm run check)
```

If the check passes, set `build.enabled` to `true` in `policy.json` and add this inside `build.repos`. Keep what is
already there, and don't add `allowPush`. Then run the JSON check from 3.3 again.

```json
"~/Developer/AgentSpine-builder": {
  "gitWrite": true,
  "defaultBranch": "main",
  "commands": {
    "check": { "argv": ["npm", "run", "check"], "timeoutMs": 900000 }
  }
}
```

- [ ] Ask for three small, real changes, one at a time. Review each branch before you merge it. Count how many passed the
      check and how many said `NOT VERIFIED`.

**7.3 Knowledge search (K1).** Copy `eval/questions.example.json` to a private folder **outside the repo** and write 30
to 50 real questions. Include some that your notes can't answer. Replace the path, then run this with `0.15`, `0.25` and
`0.35`:

```text
KNOWLEDGE_VECTOR_MIN=0.15 npm run eval:knowledge -- /path/to/questions.json
```

- [ ] Note the value that finds the most right answers without new leaks. Don't change the code yet.

**7.4 Meetings.** With the consent of everyone recorded, do one live Record → Stop → extract run on a meeting with several
people. Compare its to-dos with your own list.

- [ ] Real to-dos found, missed and wrong: ____ / ____ / ____

**7.5 Instagram.** Follow "Setup: what is left for you" in `docs/INSTAGRAM.md`. Don't set `publish` to `true` until that
checklist says to, after you have read the dry run. Publishing is public.

---

## Report back

After Part 5, open Claude Code in this project and give it the results below. Ask it to update
`docs/PLAN-open-work.md` and the result tables. Leave out private text.

- The commit from `git log -1 --oneline`, the Node version and the `npm run check` exit code
- Injection test: exit code, model, date and the summary numbers
- Consolidation: the number of candidates and the score you chose
- Speed: the three times from 5.5, and the before and after times for speech (1.5 and 5.6)
- Echo test: the number of speech stretches per reply for each case, and their lengths and loudness. Leave out the
  `heard` text
- Anything that failed, and the step number

Report Parts 6 and 7 the same way as you finish each item. **The echo test counts are what V2 is waiting for, and a
clean injection test is what inbox sort and the learning steps are waiting for.**

When you no longer need the backup, delete the database, `.env` and `policy.json` copies from `~/agentspine-results`.
