# Voice: a wake word in, a spoken reply out

Turn on **Voice** in the composer and talk. It answers out loud, shows everything said and answered in the
thread, and keeps listening until you stop talking for a while. After that, the wake word ("Gianna" by
default) brings it back.

## The Voice switch (V4, built 2026-11-29; not yet used in a real room)

Speech and typing are two ways into the same conversation, so one switch on the thread decides both whether
the microphone is open and whether replies are read aloud. It replaced the Hands-free toggle on web and the
toolbar button on the iPhone, and it is new on the Mac. The rules are the same on all three:

- **Switching on opens the conversation at once.** No wake word. The wake word is only for getting back in
  after the silence timeout has closed it.
- **A message sent while it is on is answered aloud, typed or spoken.** Before V4 a typed message was answered
  on screen only ("speaking is a response to being spoken to"). You decided otherwise on 2026-11-29: the switch
  is the only thing that decides whether you hear it.
- **What you say and what it says are both in the thread**, the same rows typing makes. Whisper works on whole
  utterances, so your words appear when you stop, not as you speak.
- **Switching off mid-reply stops the sound and closes the microphone, and nothing else.** The run goes on and
  the text keeps arriving. Talking over it (V2, not built) is what will cancel a run.
- **Switching on mid-reply does not start reading it halfway.** The next reply is the first one spoken.
- **A reply cut at `VOICE_MAX_CHARS` ends with "The rest is on the screen."**
- **Speech that fails costs the sound for that reply only.** The text is there and listening goes on.

**It is also on the Ask box, Today's Ask box, the new-conversation screens and the Mac menu bar's quick ask** (added 2026-11-29, the same day: the switch
shipped in the composer only, and the first question was where it was). What you say there starts a
conversation exactly as typing and Enter would, and a question typed with the switch on does the same. The
conversation opens with the switch already on, so the first reply is read aloud. The microphone has one owner
at a time: the Ask screen closes its own when it is left, and leaves a note naming the one conversation that
may open with voice on (`web/src/lib/voiceHandoff.ts` on web, `VoiceChat.voiceStartsIn` in Swift; taken once,
and only by the conversation it names). If the first reply finishes before the
conversation's microphone has opened, that reply is on screen only. On the Mac, ⌃⇧Space opens the menu bar's quick
ask over any app (2026-12-28), switch included. Closing that box closes the microphone; a click elsewhere closes it
too, except while voice is on.

The rules are one small reducer, `web/src/lib/voiceSwitch.ts`, tested against a table of cases in
`test/fixtures/voice-switch.json`. The Swift port is `VoiceSwitch` in `ios/AgentSpine/Core/ReadAloud.swift`.
There is no Swift test target, so the port matches the table by reading, not by a test: change the table
first, then both.

**In a thread the switch is the Talk button** (2026-12-10). With nothing typed and no turn to stop, the send
button's place holds a large Talk pill; while voice is on it holds End. Type something and send comes back. It was a
small waveform icon beside send, and you found it easy to miss beside the ChatGPT app's voice button. On the web the
line above the box (`VoiceBar`) still says what voice is doing, and says nothing while it is off; the Ask boxes keep
their own switch.

Where the clients still differ:

| | Web | iPhone | Mac |
|---|---|---|---|
| Starts speaking | while the reply is written (V3) | the same, since 2026-12-10 | the same, since 2026-12-10 |
| Microphone during a turn | deaf while thinking and speaking | the same | the same |
| Lives as long as | the chat page is open | the app is in front (foreground only, decided 2026-11-29) | the thread is open |
| Listener | `useVoiceSession.ts` | `HandsFree.swift` | `MacHandsFree.swift`, a copy of the phone's loop |

The Mac listener is a copy because sharing the phone's file means a line in `project.pbxproj`, which waits
for your OK (PLAN-open-work section 17, V5). It will not start while a meeting is being recorded on that Mac.
On the Mac the microphone permission text still says only that it records meetings.

```
off ──▶ idle ──wake word──▶ listening ──you speak──▶ thinking ──reply──▶ speaking
         ▲                    ▲  │                                          │
         │                    │  └─ silence for the timeout ────────────────┤
         └────────────────────┴────────────────────────────────────────────┘
```

- **idle** — hears the room, and asks one question of each stretch of speech: was that my name?
- **listening** — a conversation held open. Everything you say is for the assistant; no wake
  word needed. It closes after the **timeout** with nobody speaking, and the clock starts when
  the assistant *finishes talking*, never when you sent your message, so a slow answer cannot
  use up your turn. A rising chime means it woke, a falling one means it closed.
- **thinking / speaking** — the microphone is deliberately deaf (see "Limits").

Say the wake word and the question together ("Gianna, what's on my calendar?") or apart ("Gianna."
… then the question). "Hey Gianna" works, and so does ending with it ("What's the weather, Gianna?").
A name mentioned mid-sentence ("ask Gianna about it") does not wake it.

## Everything is configurable, per browser

**Settings → Voice**: the wake word, extra spellings, whether words that *sound like* it are
accepted, and how long a conversation stays open (5–300 s, default 20). These live in this
browser's localStorage, like the appearance settings — the wake word is a property of the room, so
the study and the kitchen can answer to different names. `.env` only supplies the defaults a
browser starts from (`VOICE_WAKE_WORD`, `VOICE_WAKE_ALIASES`, `VOICE_WAKE_SOUNDS`,
`VOICE_TIMEOUT_SECONDS`); a saved choice always wins.

## Setup

Listening reuses the Whisper models dictation and meetings already use (`DICTATION_MODEL`, plus
the fast `base.en` for wake-word spotting — `VOICE_WAKE_MODEL`). **Speaking** needs the local
Kokoro service in [services/tts/](../services/tts/), one time:

```bash
# 1. The phonemizer. NOT optional on macOS — see "Why espeak-ng from Homebrew" below.
brew install espeak-ng

# 2. A venv. kokoro-onnx needs Python >= 3.10, and the system python3 is 3.9, so let uv fetch one.
pip3 install uv
uv venv --python 3.12 ~/.venvs/tts
VIRTUAL_ENV=~/.venvs/tts uv pip install kokoro-onnx fastapi uvicorn soundfile

# 3. The model (~92 MB) and the voice pack (~28 MB).
mkdir -p ~/.kokoro-models && cd ~/.kokoro-models
B=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
curl -L -O $B/kokoro-v1.0.int8.onnx
curl -L -O $B/voices-v1.0.bin
```

Run it by hand to try it:

```bash
cd services/tts && ~/.venvs/tts/bin/uvicorn server:app --host 127.0.0.1 --port 8083
curl localhost:8083/health          # {"ok": true, "loaded": true, ...}
```

Then point the dashboard at it and restart it:

```
# .env
TTS_URL=http://127.0.0.1:8083/v1
```

To keep it running, copy `services/tts/com.local.tts.plist` to `~/Library/LaunchAgents/` with its
`__REPO__` and `__HOME__` placeholders filled in (the `sed` line in its header comment does it), and `launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.local.tts.plist`.

If `TTS_URL` is unset or the service is down, **the chat page says so** next to the Voice
button and in Settings → Voice. Listening still works; replies just appear on screen.

If Read aloud fails and `launchctl print gui/$UID/com.local.tts` shows `last exit code = 78: EX_CONFIG`
with a climbing `runs` count, launchd can't find a path the plist names, usually a `/Users/...` home
on a machine whose home lives somewhere else. Run the `sed` line again on that machine, then
`bootout` and `bootstrap`. (2026-11-24: the Mini looped like this 717 times; the phone saw only
"fetch failed".)

## What was measured

All on a heavily loaded 10-core Apple-silicon Mac (load average ~21), so treat these as pessimistic.

| | |
|---|---|
| Kokoro int8, CPU | ~1.5× realtime — 8 s of speech in ~5 s. CoreML was no faster. |
| Wake word → "Thinking…" | ~5 s from the start of speech: the 0.8 s end-of-speech wait, then two Whisper passes. |
| Wake-word recall | Spellings + aliases: 12/15. Sounds-alike: 15/15. (5 synthetic voices, 3 phrases.) |
| False wakes on other speech | 0 for ordinary speech, silence, noise, "Hanna", "Anna". 9/26 with sounds-alike on — all *real near-homophone names*: Jane, Gina, Joanna. |

The last two rows are why **"Accept words that sound like it"** is a setting. Whisper almost never
writes a name the way you meant — "Gianna" came back as *Jaina*, *Jayana*, *Jayena*, *Jana*, never
once as "Gianna" — so an alias list can only chase what it wrote last time. The sounds-alike match
compares consonant skeletons (J‑N), which catches all of those and also, unavoidably, "Jane". A more
distinctive wake word needs it less. These are synthetic voices in a quiet room; a real room will
differ, and the `heard "…"` text beside the Voice switch is how you see what Whisper wrote.

### Time to the first sound (V3, built 2026-11-29; not measured yet)

A reply is now spoken while it is still being written. Each time there is something new, the browser sends the
text so far and what has already been said, and the server returns only sentences that nothing written later can
change (`planNext` in `src/senses/speech.ts`). An open code block, link, tag or stray backtick is held back from the
start of its line, and so is an unfinished line with formatting in it. A stop on the end of a web address is not the
end of a sentence, because the address is read as "link" with the stop inside it. `test/speech.test.mjs` checks every
prefix of its sample replies at several caps, and of 1,500 random ones. The finished reply comes from the ledger and only the rest of it is added. If
what streamed was not the answer, speech stops; if the finished reply is different, it is said whole.

The iPhone and Mac do the same since 2026-12-10 (`ReadAloud.readLive`, fed by the thread's `answerText` as it
streams), with the same planner, so the three cannot drift apart on what is said.

Every client times each spoken reply and sends the number to the server (`POST /api/voice/timing`, kept 120 days);
`npm run voice:timings [days]` prints the median and 90th percentile per client, spoken and typed apart. The clock
starts when the client decides you have stopped (0.8 s of quiet on the web, 1.0 s on the iPhone and Mac), or at Send
for a message typed with voice on, and stops when the first piece starts playing. So it covers the upload, Whisper,
the model and the first piece of speech, and not the quiet that ended your sentence. The web console and the Xcode
console also print `[voice] first sound N ms after you stopped`. To compare, say the same question several times on
the Mini with the real model and put the numbers in the table above. Nobody has done that yet.

### The echo test (V1, built 2026-11-29; not run yet)

Settings, Voice, **Echo test** measures what the microphone hears while a reply plays. It is off by default. Choose
the case you are testing (speakers or headphones, quiet or talking over it) and ask for a few long replies. Each one
adds a `[voice echo]` line to the browser console with how many stretches of speech it heard, how long each was, how
loud, and what Whisper wrote. An empty `heard` means Whisper wrote nothing or only a stock noise phrase. A reply with
no echo is logged as 0, so the counts can be turned into a rate. The test has its own segmenter, which starts from
the room level the listening one has learned, as an open microphone would, and never sends a message. The app does not save what it heard. The numbers decide whether talking over it (V2) can work on speakers
or only on headphones.

### Words spelled alike and said differently (measured 2026-11-29)

"Wind the clock" was read as the weather and "she read it yesterday" as the present tense. The voice model
was not at fault: kokoro-onnx turns text into phonemes with espeak-ng, which picks one pronunciation mostly by
rule, and Kokoro then says the wrong word perfectly. misaki, the phonemizer Kokoro was trained with, tags
each word's part of speech first and falls back to espeak-ng for words it does not know.

On 26 sentences, two each for 13 such words (live, wind, read, lead, tear, bow, wound, close, record,
present, object, bass, minute):

| | Right | Still wrong |
|---|---|---|
| espeak-ng | 16 (18 by ear) | wind the clock, she read, made of lead, took a bow, wound the rope, close the door, a large bass, a minute difference |
| misaki | 22 | made of lead, took a bow, the bass was loud, a minute difference |

What misaki still misses are two nouns spelled alike, which part of speech cannot tell apart. Speed is the
same either way (about 6 times real time on the MacBook, full-precision model; the words cost ~1 ms a
sentence). The cost is the install: `misaki[en]` brings spaCy and PyTorch, ~890 MB on disk, ~430 MB resident
and ~4 s more to start. So it is optional: the service uses it when it is installed (`TTS_G2P=auto`, the
default), and `/health` says which is in use and why. To add it:

```bash
VIRTUAL_ENV=~/.venvs/tts uv pip install "misaki[en]"
# once by hand, so misaki can fetch spaCy's small English model into the venv:
cd services/tts && VIRTUAL_ENV=~/.venvs/tts ~/.venvs/tts/bin/uvicorn server:app --host 127.0.0.1 --port 8083
curl localhost:8083/health          # "g2p": "misaki"
```

`TTS_G2P=espeak` in the service's environment turns it off. Installed on the Mini 2026-11-30; not yet
judged by ear there.

### Why not just tell Whisper the word?

It looks like the obvious fix and it is a trap. Putting the wake word in the decoder prompt fixed
the spelling (15/15) and also made Whisper hear "Hanna", "Gina" and "Anna" as "Gianna" (9/26 false
wakes on speech that never contained it). The prompt is a prior and the prior wins. Matching on an
*unprompted* transcript has neither problem.

### Why espeak-ng from Homebrew

Kokoro phonemises with espeak-ng, and `kokoro-onnx` bundles a copy via the `espeakng-loader` wheel.
On macOS that copy has the CI runner's data directory compiled in, ignores the path it is given,
and on first synthesis **exits the process** (not an exception) with `Error processing file
'/Users/runner/work/…/phontab'`. Verified against espeakng-loader 0.2.0–0.2.4. The service prefers
Homebrew's copy and, if there isn't one, returns a 503 saying so instead of reaching the call it
cannot survive.

## Limits

- **Needs a secure context.** The browser only grants microphone access on `localhost` or HTTPS —
  not on a plain-http LAN address. The Voice switch is shown disabled with that reason rather than failing on press.
- **The tab has to be open**, and the session belongs to the chat page: leaving the conversation
  turns it off (and the browser's recording indicator with it).
- **You cannot talk over it.** The microphone is deaf while it speaks, because the speakers are in
  the same room and it would otherwise transcribe itself, answer that, and loop. The **Stop**
  button interrupts instead, and skips whatever is still being written. The echo test above is the first step
  towards changing this.
- **On the iPhone, speech goes to connected Bluetooth headphones** (fixed 2026-11-29: with AirPods in use,
  Read aloud came out of the phone's speaker, because a play-and-record audio session does not use Bluetooth
  output unless `.allowBluetoothA2DP` is set). The microphone stays the phone's own; the headset's is not
  used, since that would drop playback to call quality. You confirmed the AirPods routing on the phone the
  same day. Whatever else was playing is stopped while it speaks, and the audio is handed back when the
  reading ends (a second fix that day: only the Stop button used to hand it back, so a reading that ran to
  its end left the other app silent). Handing it back is not yet confirmed on the phone, and whether the
  other app starts playing again by itself is that app's choice.
- **Typing while Voice is on closes the microphone until the reply ends**, the same as speaking does.
- **A "Read aloud" press while Voice is on is heard by the microphone** on the iPhone and the Mac. Use one or
  the other.
- **Replies are cut at ~900 characters** (`VOICE_MAX_CHARS`), on a sentence boundary, and then it says the
  rest is on the screen (those words are outside the cap). Code blocks
  and tables are replaced by "the code is on screen"; links are read as "link".
- **Idle listening transcribes everything the room says**, with the fast model, to look for the
  wake word. Nothing is kept — audio is decoded to a temp file and deleted — but it does cost CPU,
  and it is the reason the idle model is the small one.
- Wake-word matching can't tell a name from its near-homophones (above), and Whisper hallucinates
  stock phrases ("Thank you.") on noise; those are filtered before they can become a message.

## Files

| | |
|---|---|
| `web/src/hooks/useVoiceSession.ts` | the state machine, microphone, playback |
| `web/src/lib/vad.ts` | cutting a live stream into utterances (tested) |
| `src/senses/speech.ts` | what to say aloud, finished or still being written; whether you were addressed (tested) |
| `src/senses/voice.ts`, `/api/voice/*` | status, listen, plan, speak |
| `src/senses/voice-timings.ts`, `npm run voice:timings` | time to the first sound, from every client (tested) |
| `ios/AgentSpine/Core/ReadAloud.swift` | the iPhone and Mac reader, live and whole, and the Voice switch in Swift |
| `services/tts/` | the Kokoro service and its LaunchAgent |
