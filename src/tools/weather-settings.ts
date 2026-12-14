/**
 * The weather feature's settings, in `settings/weather.json` (src/settings.ts, M3.9). Moved from `.env` on
 * 2026-12-13; `DEFAULT_LOCATION` is still read when the file does not set the key.
 *
 * Heads-up's restaurant research reads `defaultLocation` too, from here: a place is weather's to hold, and
 * Heads-up already leans on other features (PLATFORM section 9).
 */
import { defineSettings } from "../settings.ts";

export const weatherSettings = defineSettings("weather", {
  defaultLocation: {
    default: "",
    // Kept here rather than in profile.md so it isn't restated in every run's context, and isn't sitting in a
    // tool argument in the audit log on every single call.
    describe: "where the weather tool looks when no place is named, such as \"Concord, NH\". Also where Heads-up looks for restaurants",
    env: "DEFAULT_LOCATION",
    type: "string",
  },
}, {
  about: "Where the weather tool looks when no place is named. Asking sends the place to Open-Meteo.",
  label: "Weather",
});

/**
 * The default place for a tool's description, which is built when the module loads. A broken settings file
 * must not stop the whole server starting over one line of a description, so this reads as "no default"; the
 * first weather call then throws, naming the file.
 */
export const defaultLocationForDescription = (): string => {
  try {
    return weatherSettings.get().defaultLocation;
  } catch {
    return "";
  }
};
