# Launcher for the round ESP32 board

The home screen of the Waveshare ESP32-S3-Touch-AMOLED-1.75: the time in the middle and a
ring of round tiles, one for each firmware installed on the board (green rim) and one each
for the clock and stopwatch built into the launcher. Tap an app to start it; hold BOOT for
a second and a half inside an app to come back. In the launcher, BOOT or the round arrow
button goes back to the home screen.

**Status: on the board since 2026-12-19.** Seen in the board's log: the launcher starts,
finds Sweep in slot 0, and keeps the time through a restart. Not yet confirmed by a person:
starting an app from a tile, the way back, and the clock, set-time and stopwatch screens.

## How it works

The board has no operating system to install apps into. So each app is a complete
firmware in its own 4 MB flash slot, and the launcher is the firmware the board falls
back to.

- Tapping a tile marks that slot as the one to start, and restarts the board (2 to 3 seconds).
- Each app's first act is to mark the launcher as the one to start next
  (`launcher.c`, the same file in every app). So any restart returns here: holding BOOT,
  a crash, or power off and on. A broken app cannot lock the board in a restart loop.
- After a crash the launcher says "The last app stopped unexpectedly".

Restarting, and not one merged firmware, is deliberate. The apps want the radio in
incompatible ways (Sweep hops Wi-Fi channels and only listens; AgentSpine stays joined to
a network), and a slot each keeps a crash in one away from the others.

## Layout (`partitions.csv`)

| Part | Start | Size | Holds |
|---|---|---|---|
| launcher | 0x20000 | 2 MB | this firmware |
| ota_0 | 0x220000 | 4 MB | an app |
| ota_1 | 0x620000 | 4 MB | an app |
| ota_2 | 0xa20000 | 4 MB | an app |

Settings (`nvs`) are shared by all of them.

## Install

Load ESP-IDF in the terminal first:

```bash
. ~/esp/esp-idf/export.sh
```

The launcher and the layout, once (this erases whatever firmware was on the board):

```bash
./install.sh launcher
```

Then each app, built in its own folder with `idf.py build`, into a slot:

```bash
./install.sh 0 ~/Developer/"iOS Apps"/Sweep/firmware/build/sweep_device.bin
```

```bash
./install.sh 1 ../firmware/build/agentspine_device.bin
```

An app that is rebuilt is installed again the same way; the launcher stays.
An app can still be flashed on its own with `idf.py flash` from its folder, which
replaces the launcher and everything else.

## Adding an app

1. Copy `launcher.c` and `launcher.h` from `../firmware/main/` into the app, add them to
   its `CMakeLists.txt` with `app_update` and `esp_partition`, and call `launcher_init()`
   first in `app_main`.
2. Keep its image under 4 MB and install it into a free slot.
3. For a friendly name on its tile, add its project name to `KNOWN` in `main/main.c`.
   Without that the tile shows the project name.

## Clock and stopwatch

- **Clock:** a face with hands, the time in digits, and a Set screen with two wheels.
  The board has no working clock chip (nothing answers at the PCF85063's address), so the
  time is kept by the processor's timer. It survives going in and out of apps. After the
  power is fully lost it shows "Set time" until it is set again.
- **Stopwatch:** Start, Stop, Reset, to a tenth of a second. It keeps counting while the
  home screen or clock is up, but starting an app restarts the board and loses it.

## Not done

- No laps on the stopwatch, no date, no battery level or settings.
- The time is not fetched from anywhere: the launcher has no radio on.
- The display driver (`main/display.c`) is a copy of Sweep's. A fix in one belongs in both.
- Waveshare's factory demo is not installed. Whether it runs from a slot is untested.
- Three app slots use 14 of the board's 32 MB. More slots mean a new layout and a re-flash
  of everything.
