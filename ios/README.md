# AgentSpine for iPhone

A native app that starts tasks, watches them run, approves what the broker queues, keeps an
eye on what runs on a clock, and — the actual reason it exists — gets AgentSpine's
notifications their own icon on your home screen. It is the only push since ntfy was removed (2026-11-26).

It talks to the dashboard API over your tailnet and is never submitted to the App Store.
You install it on your own phone from Xcode, where it lasts a year before it needs
re-signing.

```
Threads        the conversation list — rename, archive, delete — and a composer; a blue dot
               marks a thread with a question waiting on you or a reply you have not read
Thread         turns live: every tool call with its verdict, your photos, markdown replies;
               under each reply: star, save to file, and the context it was written from;
               on your own message (hover on the Mac, long press here): copy, retry, edit and
               resend; a failed call a later one got past is shown muted as "recovered";
               Approve/Reject buttons inline, and answering resumes the conversation;
               the mic is inside the message box with a live waveform while it records,
               and send turns into stop while a turn is running (Esc on the Mac)
Schedules      jobs that run on a clock: pause, edit, run now, how the last few went, and task history
Tasks          to-dos and follow-ups, with due times; the Mac pushes when one falls due
Files          everything the assistant has saved for you, with a preview
Clients        light client list, next actions, and where the last 30 days of time went;
               prospects ranked by the server, with Audit and Draft outreach in each row's menu
Search         every thread — your questions and its answers
Builds         runs that built or tested something: verdict, branch, every command, and the
               diff — committed, staged, and the files git is not tracking at all
Activity       every run, scheduled and watcher ones included; open one for its full trace
Settings       the two settings, and the answer to "why didn't it buzz"
```

The app is deliberately a subset of the dashboard. [ROADMAP.md](ROADMAP.md) records what it
covers, what it does not, and why — along with the notes worth having before you add to it.

---

## Why a paid Apple Developer account is required

Not for distribution — for one entitlement.

**Push Notifications is the one capability a free Apple ID cannot have.** A free personal
team can sideload an app, but it cannot sign one that carries `aps-environment`, so iOS will
never issue the app a device token and the server has nothing to push to. The fallbacks are
worse than they sound: `BGAppRefreshTask` is scheduled at the system's discretion and is
routinely tens of minutes late or skipped entirely, which is not a notification system — it
is a lottery.

The membership buys a second thing worth having here: a development provisioning profile
valid for **a year** instead of the free tier's **seven days**. Re-signing an app you depend
on every Monday morning gets old by the second Monday.

$99/year at [developer.apple.com/programs](https://developer.apple.com/programs/). The rest
of this assumes you have it.

---

## Setup

Six steps. Four are on Apple's website, two are here. Budget half an hour the first time.

### 1. Register an App ID

[developer.apple.com/account](https://developer.apple.com/account) → Certificates, IDs &
Profiles → Identifiers → **+** → App IDs → App.

- **Bundle ID**: explicit, something you control reversed — `com.yourdomain.AgentSpine`.
- **Capabilities**: tick **Push Notifications**.

Write the bundle id down. It has to match in two more places and a mismatch is rejected by
APNs as `TopicDisallowed`.

### 2. Create an APNs key

Same site → Keys → **+**.

- Name it anything; tick **Apple Push Notifications service (APNs)**.
- Download the `.p8`.

**Apple lets you download it exactly once.** There is no second copy, and losing it means
revoking the key and issuing a new one. It is also not scoped to one app — it can push to
everything in your team — so treat it like an SSH key:

```bash
mkdir -p ~/.config/agentspine
mv ~/Downloads/AuthKey_ABCD123456.p8 ~/.config/agentspine/
chmod 600 ~/.config/agentspine/AuthKey_ABCD123456.p8
```

Note the **Key ID** (the `ABCD123456` in the filename) and your **Team ID** (Membership
details, top right of the account page). Both are 10 characters.

### 3. Tell AgentSpine about it

In the repo's `.env`:

```bash
APNS_KEY_PATH=/Users/you/.config/agentspine/AuthKey_ABCD123456.p8
APNS_KEY_ID=ABCD123456
APNS_TEAM_ID=YOURTEAMID
APNS_BUNDLE_ID=com.yourdomain.AgentSpine     # exactly what you registered in step 1
```

The app reports its own bundle id when it registers, and the server pushes each device under the
app that registered it. `APNS_BUNDLE_ID` is the fallback for a device that has not said (an older
build of the app), so it still has to be set. `GET /api/devices` shows each device's `bundleId`.

Restart the dashboard. It will say `push: APNs (N device(s) registered)` on startup once configured.
ntfy is gone (2026-11-26): `NTFY_*` lines in `.env` are ignored and can be deleted.

### 4. Set your bundle id and team

Edit [`Supporting/Local.xcconfig`](Supporting/Local.xcconfig) — two lines, nothing else:

```
AGENTSPINE_BUNDLE_ID = com.yourdomain.AgentSpine
DEVELOPMENT_TEAM = YOURTEAMID
```

### 5. Build and install

```bash
open ios/AgentSpine.xcodeproj
```

- Plug the iPhone in (or pair it over Wi-Fi: Window → Devices and Simulators).
- Pick it as the run destination, top of the window.
- Press ⌘R.

First run only, on the phone: **Settings → General → VPN & Device Management → your
developer certificate → Trust**. iOS will not launch a development-signed app until you do,
and the error it shows instead does not say so clearly.

### 5b. The Mac app

The same project builds a native Mac app, scheme **AgentSpine Mac** (`com.houserphotography.AgentSpine.mac`,
or your own bundle id), signed with the same team. Pick "My Mac" as the destination and press ⌘R,
or build it from the command line:

```bash
xcodebuild -project ios/AgentSpine.xcodeproj -scheme "AgentSpine Mac" -destination 'platform=macOS' build
```

To build it and replace the copy in `/Applications` in one step, run `./install-mac.sh` from the
repo root. It builds Release, quits the running app, swaps the new one in and opens it; the old copy
is only removed after the new build succeeds. `--no-open` leaves it closed, and
`INSTALL_DIR=~/Applications ./install-mac.sh` installs somewhere else.

It is for the Mac you work at, laid out as the web client is (2026-12-01): a sidebar with Today, Ask and
the pinned sections at the top, recent threads under them, and More, Settings and the connection status at
the foot; each section opens as a page with its title and a line about it. It has an inspector, Heads-up,
meetings, approvals from the menu bar (with a notification when one arrives), and read-aloud. Like
the phone, it keeps the server address and token in the Keychain, set in Settings (⌘,). The window has two panes. **Server**: **Test connection** only checks what you typed; **Connect** saves it and closes the window. **Assistant**: recipes, auto-approval proposals, agents, Heads-up, memory and policy, the same screens as the phone's Settings, plus **Sidebar menu**, which sets the order of the sections in the sidebar: the first six are pinned under Ask and the rest fold under More at the foot. The web client has the same control in Settings → Menu. There is no
App Store step: a development-signed build on each Mac, as with the iPhone.

**Runbooks and tasks from a meeting.** A finished meeting has "Make a runbook" beside "Close out this
meeting" on both apps: the server drafts a procedure from the recording and the app shows where the
draft was saved and how many proposed steps were dropped for a quote that is not in the transcript.
In the close-out, an accepted commitment has an "Add as a task" switch, and the preview lists the
tasks before Save. The Clients list shows each client's reviewed commitments with their tasks. All of
it lives in the shared `MeetingsView.swift` and `KnowledgeView.swift`.

**Recording a meeting from the iPhone** (Meetings, the microphone button, "This iPhone", which is the
default): the same path as the Mac below, with the phone's built-in microphone. `policy.json` needs
`"iphone"` in `audio.remoteSources` (the phone sends that as its source name). Capture continues with
the screen locked (`UIBackgroundModes: audio`) and survives a dropped connection, because every
three seconds of audio is written to disk before it is sent. A phone call pauses it and it resumes
afterwards. The audio spooler is shared with the Mac (`Core/PCMSpooler.swift`).

**Recording a meeting from the Mac** (Meetings, then the microphone button, "Record from this Mac"):

- It sends this Mac's microphone to the server, which transcribes it as it does any meeting. For
  that, `policy.json` needs `"remoteSources": ["mac"]` in its `audio` block (with `enabled: true`),
  and the server must be on a version that has the route.
- The first time, macOS asks for microphone access; the sheet explains why before it does. If you
  said no, it points you to System Settings, Privacy & Security, Microphone.
- **Also record the other side of a call** is optional and needs Screen & System Audio Recording
  turned on for the app. Only sound is used, never the screen. Without it, the microphone alone is
  recorded. With speakers instead of headphones, the microphone also hears the other side.
- Audio is written to disk in three-second pieces before it is sent, so a dropped connection loses
  nothing: the window says how many seconds are kept on the Mac, and they go when the server is back.
  Unsent audio lives in `~/Library/Containers/<bundle id>/Data/Library/Application Support/AgentSpine/spool`.
- While recording, the menu bar icon becomes a record circle and its menu starts with a clock, level
  meters and a Stop button.

**Keyboard:** ⌘N new thread, ⌘K search, ⌘1 to ⌘9 the first nine sections in your menu order (Go menu), ⌘R
refresh. ⌃⇧Space opens the ask box from any app while AgentSpine is running, with or without a window open:
Return sends and opens the thread, Escape (or the same keys again) closes it and keeps what you typed. It is the
menu bar's box, with its Voice switch, and it never reads your screen or what you have selected. Settings →
Assistant → **Ask shortcut** changes the keys or turns it off. It needs no permission from macOS. Windows reopen where you left them, on the section and thread you had.

### 6. Point it at the Mini

Open the app — it starts on Settings, since nothing is configured yet.

- **Server**: `http://your-machine.your-tailnet.ts.net:8787`
- **Dashboard token**: `DASHBOARD_TOKEN` from the repo's `.env`

Tap **Test connection**. That hits `/api/status`, which proves the address, the tunnel and
the token in one request. Then **Allow notifications**, then **Send a test push**.

Finally, the one step no code can do for you: **iOS Settings → Notifications → AgentSpine →
Time Sensitive Notifications**, on. Without it, a priority 4–5 approval will not break
through a Focus mode, which is the one time you most want it to.

---

## How push actually gets to you

```
broker queues an irreversible action
  └── notify()                                  src/notify.ts
        ├── APNs ──► api.push.apple.com ──► your iPhone
        │              src/push/apns.ts
        └── Mac banner, only if the push did not deliver
```

The app registers its APNs device token with `POST /api/devices` on every launch, because a
device token is not stable — iOS reissues it on reinstall, on restore from backup, and
sometimes for its own reasons. The server upserts on the token, so re-registering is free and
is the only way to be certain it holds a current one.

**Notifications reach you over Apple's network, not over Tailscale.** So a push arrives on
cellular, on someone else's Wi-Fi, anywhere. Tapping it to read the thread does need the
tailnet — but the alert itself does not, which is the right way round.

### Approving from the lock screen

An approval notification carries Approve and Reject buttons. They are declared by the app
under the `CONFIRMATION` category; the payload only names the category. So nothing that
travels through Apple's servers can add a button or change what one does, and an older build
of the app shows the notification with no buttons rather than breaking.

Approve is marked `authenticationRequired` — Face ID before it fires. It is a button that
lets an agent send mail or delete a file, reached from a screen anyone holding the phone can
see.

The credential in the payload is the **approval token**, not the dashboard token: scoped to
one confirmation, single use, no other route. The reasoning is written out above
`confirmationActions` in [`src/notify.ts`](../src/notify.ts). Worst case for a leaked
approval token is that someone answers one question you were about to be asked anyway.

### Heads-up: the morning push and its buttons

The **Heads-up** tab lists what the assistant noticed coming up (birthdays, anniversaries, bills,
appointments) and is where you answer. On a birthday or anniversary, **Yes** also goes and finds
gift ideas or restaurants, and the results appear under the item as cards: photo, price, store and
a link that opens the real page. Photos come from the AgentSpine server, not the retailer, so the
phone never contacts a shop because you looked at an idea.

The morning summary is one push. When it is about exactly **one** item it carries buttons, under
the `HEADSUP_RESEARCH` category (Yes, look it up / Not now / Don't suggest this) or `HEADSUP` (Got
it / Not now / Don't suggest this). When it is about several there are no buttons and a tap opens
the tab, because "Not now" on a list would snooze things nobody read.

A third category, `HEADSUP_WATCH` ("Yes, track it"), is for a flight, or an appointment with a place when
a routing key is set. Which of the three a push uses is decided by the server (`yesAction`), so the buttons
and the Heads-up screen cannot disagree.

The **Heads-up tab shows a badge** for items blocked on you: offered heads-ups plus any date it noticed in
chat and wants confirmed. Snoozed and tracked items do not count. Settings → Heads-up has the kinds you want,
the daily cap and quiet hours, and says in words why flight or drive watching cannot run yet.

These buttons do not ask for Face ID: the worst a wrong tap does is snooze a reminder or start a
search, and a lock-screen button you have to unlock to use is not worth having. The credential in
the payload is a **per-item answer token**, single use and good for no other route or item, for the
same reason as the approval token above. See `answerButtons` in
[`src/headsup/morning.ts`](../src/headsup/morning.ts).

---

## When it doesn't buzz

Every failure here is silent from the phone's side, which is why Settings is mostly
diagnostics. Work down this list.

| Symptom | Where to look |
|---|---|
| **Test connection fails** | Tailscale connected on *both* ends? `npm run dashboard` running? Try the same URL in Safari on the phone. |
| **"The server rejected the dashboard token"** | It is `DASHBOARD_TOKEN` in `.env`. |
| **Device token says "not issued"** | Permission not granted, or the App ID is missing the Push Notifications capability. Check `registrationNote` under it — a signing problem says so there. |
| **Test push: "no registered devices"** | The app never reached step 6. Open it, Test connection, then the push button again. |
| **Test push: `BadDeviceToken`** | Normally self-healing — the server flips the device's environment and retries once, then remembers. Twice in a row means the token really is dead; delete the row and relaunch the app. |
| **Test push: `InvalidProviderToken`** | `APNS_KEY_ID` or `APNS_TEAM_ID` is wrong, or `APNS_KEY_PATH` points at a different key than `APNS_KEY_ID` names. |
| **Test push: `TopicDisallowed`** | The topic is not an app of the team that owns the key. The topic is the bundle id the app reported when it registered (`bundleId` in `GET /api/devices`), or `APNS_BUNDLE_ID` for a device that reported none. Check both against `Local.xcconfig`. |
| **Test push: `Unregistered`** | The app was deleted from the phone. The server retires the row; reinstall and relaunch. |
| **Pushes arrive but never interrupt** | Time Sensitive Notifications, in iOS Settings. See step 6. |
| **App dies after a week** | You built with a free Apple ID. See the top of this file. |

`POST /api/push/test` returns the verbatim APNs reason per device, which is what turns "it
didn't buzz" into one of the rows above.

---

## Notes on the build

**Plain HTTP over Tailscale.** `Supporting/Info.plist` carries an ATS exception scoped to
`ts.net` — not a global `NSAllowsArbitraryLoads`. Inside the tunnel the transport is already
encrypted by WireGuard and a second TLS layer buys nothing, but the narrow exception means a
bug or a mistyped URL cannot send your dashboard token in the clear over a café network.

If you would rather have no exception at all, run `tailscale serve --bg 8787` on the Mini.
Tailscale then terminates real Let's Encrypt TLS on your `*.ts.net` name, you point the app
at `https://your-machine.your-tailnet.ts.net` with no port, and you can delete the whole
`NSAppTransportSecurity` block.

**Swift 5 language mode**, set deliberately in the project. Swift 6's strict concurrency
checking has opinions about `@Observable` classes and `deinit` that are worth adopting
on purpose, not by accident, in an app you maintain by hand.

**No dependencies**, on either side. The server's APNs client is `node:http2` and
`node:crypto`; the app is SwiftUI and `URLSession`. Nothing to audit, nothing to update.

**Annual re-signing.** The provisioning profile expires after a year and the app stops
launching. Open the project, press ⌘R, done — it takes a minute, but put a reminder in
AgentSpine's own scheduler so it is the thing that tells you.

## Today

The app opens on **Today** (`Views/TodayView.swift`; the Mac's is `MacToday.swift`). Both draw
`TodaySections` from `Design/Components/Notices.swift` and read `TodayStore` in
`Core/AppState.swift`, so they differ only in how a row opens. Every sentence is `TodayWords`
in `Models.swift`, held equal to the web's by `test/today-screen.test.mjs`.

- A tap on an approval opens the same `ApprovalCard` a thread shows. A swipe offers Review and
  Later and never approves. From the saved offline copy the card has no buttons.
- Today and Threads are fixed as the first two tabs. An order saved before Today existed keeps
  its sequence behind them, so its old fourth tab is now the first row under More.
- The icon badge is the server's "waiting on you" count. It is set from each push's `badge`, and
  again whenever Today is read: on launch, on coming forward, and after an answer.

