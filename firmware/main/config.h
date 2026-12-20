// The numbers, in one place. None has been measured on the board yet (written and compiled
// before it arrived, 2026-12-10): treat every value as a starting point and note what you
// change and why.
#pragma once

// Kokoro answers at 24 kHz, so both codecs are clocked at 24 kHz and replies play with no
// resampling. The server resamples what we upload (ffmpeg, to 16 kHz).
#define AUDIO_RATE 24000

// Longest single utterance. 30 s at 24 kHz mono 16-bit is 1.44 MB of PSRAM, far under the
// server's 16 MB DICTATION_MAX_BYTES.
#define TURN_MAX_SECONDS 30
// Shorter than this is a stray double tap, not speech.
#define TURN_MIN_MS 400

#define MIC_GAIN_DB 30.0f
#define SPEAKER_VOLUME 70 // 0..100

// Whisper on the server's accurate model; a long utterance on a busy Mini is slow.
#define LISTEN_TIMEOUT_MS 90000
#define SPEAK_TIMEOUT_MS 65000 // the server gives the speech service 60 s
#define REQUEST_TIMEOUT_MS 15000
// How long the first "are you there" waits for the home address before the public one is tried.
#define HOME_PROBE_MS 3000
// A local-model cycle can take minutes; after this the device stops waiting (the run carries on).
#define RUN_MAX_SECONDS 600
// The run stream sends a keepalive every 20 s. Quiet for this long means the connection is dead.
#define STREAM_SILENCE_MS 45000
// Short read timeout so a tap can stop a run without waiting for the next event.
#define STREAM_POLL_MS 3000

// AMOLED: dim when idle, for the battery and against burn-in.
#define IDLE_DIM_SECONDS 30
#define BRIGHTNESS_ACTIVE 80
#define BRIGHTNESS_IDLE 8
