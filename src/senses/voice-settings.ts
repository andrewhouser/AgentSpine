/**
 * The voice feature's settings, in `settings/voice.json` (src/settings.ts, M3.9). Moved from `.env` on
 * 2026-12-13; each key's old variable is still read when the file does not set it.
 *
 * The wake-word keys are only where a fresh browser starts: the Settings page saves each browser's own choice,
 * and that wins. The speech service's address (`TTS_URL`) stays in `.env`; it belongs to the machine.
 */
import { defineSettings } from "../settings.ts";

export const voiceSettings = defineSettings("voice", {
  /** Speaking rate, 1 = the voice's natural pace. Bounded in the service as well. */
  ttsSpeed: {
    default: 1,
    describe: "how fast replies are spoken, 1 being the voice's natural pace",
    env: "TTS_SPEED",
    max: 4,
    min: 0.25,
    type: "number",
  },
  /** Kokoro voice id. `af_heart` is the service's own default; this only overrides it. */
  ttsVoice: {
    default: "af_heart",
    describe: "the speech service's voice id for spoken replies",
    env: "TTS_VOICE",
    type: "string",
  },
  /**
   * The wake word is matched on *Whisper's transcript*, not on audio, which is what makes it configurable to
   * any word with no training. The cost is that Whisper has to spell it the way you configured it, so the
   * aliases list the spellings it actually produces: a name like Gianna comes back as "Jaina", "Jayana" or
   * "Jana", almost never as "Gianna".
   */
  wakeAliases: {
    default: ["Jaina", "Jana", "Giana"],
    describe: "other spellings Whisper writes the wake word as, which wake it too",
    env: "VOICE_WAKE_ALIASES",
    type: "list",
  },
  /**
   * Measured over five synthetic voices: spelling plus aliases caught 12 of 15 wakes, sounds-alike caught 15
   * of 15, at the price of near-homophones ("Jane", "Gina" for "Gianna") waking it too. See `soundKey` in
   * src/senses/speech.ts.
   */
  wakeSoundsAlike: {
    default: true,
    describe: "whether words that sound like the wake word wake it too, not just its spellings",
    env: "VOICE_WAKE_SOUNDS",
    type: "boolean",
  },
  wakeWord: {
    default: "Gianna",
    describe: "the word that starts hands-free listening",
    env: "VOICE_WAKE_WORD",
    type: "string",
  },
}, {
  about: "Spoken replies and the wake word. The wake word settings are where a browser starts; each browser can keep its own.",
  label: "Voice",
});
