/**
 * The meetings feature's settings, in `settings/meetings.json` (src/settings.ts, M3.9). Moved from `.env` on
 * 2026-12-13; each key's old variable is still read when the file does not set it. Both name people, which is
 * why they belong to the person and not to `src/`.
 */
import { defineSettings } from "../settings.ts";

export const meetingsSettings = defineSettings("meetings", {
  /**
   * Names Whisper reliably mishears, applied to the final transcript in order, and offered to dictation as
   * spellings to prefer.
   *
   * This exists because feeding Whisper a glossary does NOT reliably fix them. Measured on a real recording: a
   * glossary prompt fixed "chat GPT" to "ChatGPT" but left "Claude" transcribed as "PLOD" in both passes. A
   * prompt biases; it does not correct. Substitution is the only thing that actually works on a name the model
   * simply did not hear. In the old variable: `MEETING_CORRECTIONS="PLOD=Claude,Vardant=Guardant"`.
   *
   * Applied in the file's order, with one exception JSON objects carry: a key that is a whole number ("365")
   * comes first. A correction for a bare number is not one anyone has needed.
   */
  corrections: {
    default: {},
    describe: 'words Whisper mishears, as "heard": "meant", such as { "PLOD": "Claude" }, applied to every final transcript',
    env: "MEETING_CORRECTIONS",
    type: "map",
  },
  /**
   * Which speaker in a meeting is you, for the questions-you-were-asked study pass and for who owns a
   * commitment. Matched case-insensitively against the names you give speakers on the meeting page.
   */
  selfNames: {
    default: [],
    describe: 'the names you label yourself with on a meeting page. "me" always counts, so naming yourself "me" needs nothing here',
    env: "MEETING_SELF_NAMES",
    normalize: (v) => v.toLowerCase(),
    type: "list",
  },
}, {
  about: "Transcripts and what is taken from them: who you are on a meeting page, and the words Whisper gets wrong.",
  label: "Meetings",
});

/** The names that are you: "me", then the ones you listed, lower-cased. */
export const selfNames = (): string[] => ["me", ...meetingsSettings.get().selfNames];

/** The corrections as `[heard, meant]` pairs, in the order they are applied. */
export const corrections = (): [string, string][] => Object.entries(meetingsSettings.get().corrections);
