# AgentSpine desk device

Firmware for the Waveshare ESP32-S3-Touch-AMOLED-1.75 (466 x 466 round touch screen, two
microphones, speaker connector). Tap the face, talk, tap again, hear the answer.

**Status (2026-12-10): written before the board arrived. It compiles (ESP-IDF v5.5.6, a
1.5 MB image) and has never run on a board.** Expect to tune `main/config.h` on the first day.
What is left is in `docs/PLAN-open-work.md` section 21.

## What it is

The device is a microphone, a speaker and a screen. Nothing is transcribed, thought about or
synthesised on it. One turn is:

1. Record until the second tap (30 s at most), in memory.
2. `POST /api/voice/listen?mode=turn` with the recording as a WAV. The server transcribes it.
3. `POST /api/conversations/:id/messages` with the text, then follow `/api/runs/:id/stream`
   until the run ends. A tap here stops the run.
4. `POST /api/voice/plan`, then `/api/voice/speak` for each piece, played as it downloads. A
   tap here stops the speech.

These are the routes the web client's hands-free mode uses; the server needed no change. A
device turn is an ordinary chat run, so the server's rules about private material and
approvals apply as they do in the browser. The device cannot approve anything: when a run
waits for approval the screen says so, and you approve on the phone.

The BOOT button starts a new conversation. Otherwise the device keeps one thread from
power-on to power-off.

## What the server needs

- To listen beyond localhost (`DASHBOARD_HOST`) with `DASHBOARD_TOKEN` set, on the same LAN.
  The ESP32-S3 is 2.4 GHz only.
- A `DEVICE_TOKEN` in the server's `.env` (32 characters or more), the same value as
  `SPINE_DEVICE_TOKEN` in `secrets.h`. The device then never holds the dashboard token.
- For use away from home: `DEVICE_PORT=8788` in `.env`, and `tailscale funnel --bg --https=10000 8788` on
  the server. The address Funnel prints, port included, goes in `SPINE_PUBLIC_URL`. See README,
  "device door".
- `DICTATION_ENABLED=true` and the speech service running (`docs/VOICE.md`). If either is
  missing the device shows the server's own reason at start.

## Build and flash

ESP-IDF v5.5.6 is installed on the MacBook in `~/esp/esp-idf` (tools in `~/.espressif`); on
another machine install 5.5 by Espressif's guide (not 6.x yet, see `main/idf_component.yml`).
In each new terminal, load it:

```bash
. ~/esp/esp-idf/export.sh
```

Settings: copy `main/secrets.example.h` to `main/secrets.h` (gitignored) and fill in the
Wi-Fi name and password (the launcher's Settings screen can override these), the server's
LAN address, the device token and, for use away from home, the public address. At start the
device tries the LAN address for 3 seconds, then the public one.

Then, with the board plugged in over USB-C:

```bash
idf.py build
```

```bash
idf.py flash monitor
```

The first build downloads Waveshare's board package and LVGL into `managed_components/`.
`dependencies.lock` pins the versions that were compiled against; commit it when it changes.
If the board does not appear as a serial port, hold BOOT while plugging it in.

## Where things are

| File | What |
|---|---|
| `main/main.c` | The turn: record, transcribe, send, wait, speak |
| `main/api.c` | Every server call, the run-stream reader and the streaming WAV player |
| `main/audio.c` | Microphones and speaker through the board package |
| `main/ui.c` | The screen (LVGL 9): state ring, state word, text |
| `main/net.c` | Wi-Fi |
| `main/config.h` | Every number. None measured on the board yet |
| `main/secrets.h` | Yours, gitignored |

## Known limits

- The device token sits in unencrypted flash. It opens only the voice routes, but whoever holds
  the device can talk to the agent until `DEVICE_TOKEN` is changed on the server. Do not put the
  dashboard token in `secrets.h` once the device token works.
- The public address and device token were built on 2026-12-19 and tested on the server side only
  (`test/device-door.test.mjs`). The device has not yet made a turn through Funnel.
- An `https://` server URL only works with a publicly trusted certificate.
- The screen font is ASCII only; curly quotes and dashes are mapped, accents and emoji are
  dropped from the screen (the spoken reply is unaffected).
- There is a pause between spoken pieces of a long reply, while the next one is synthesised.
- No meeting recording yet (section 21 ED3) and no wake word (ED4).
