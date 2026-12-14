/**
 * Heads-up's settings, in `settings/headsup.json`, and its secrets, in the config folder's
 * `secrets/headsup.json` (src/settings.ts, src/secrets.ts, M3.9). Moved from `.env` on 2026-12-13; each key's
 * old variable is still read when the file does not set it.
 *
 * Each provider key needs a policy.json switch as well (`headsup.flights`, `headsup.travel`), because each sends
 * something about you to a third party. Neither provider's free tier is something to rely on blindly, so every
 * call is counted against a budget kept here: when it is used up, watching pauses and says so rather than being
 * rate-limited mid-flight. The flight provider is AeroDataBox through RapidAPI (the key is the RapidAPI key);
 * the routing provider is TomTom. Both sit behind small interfaces (src/headsup/watch).
 */
import { defineSecrets } from "../secrets.ts";
import { defineSettings } from "../settings.ts";

const lower = (v: string): string => v.toLowerCase();

export const headsupSettings = defineSettings("headsup", {
  /** Both calendar lists match a calendar's id or its exact name, case-insensitively (src/headsup/calendars.ts). */
  excludeCalendars: {
    default: [],
    describe: "calendars the scanner skips, by id or exact name, on top of the built-in holidays and sports",
    env: "HEADSUP_EXCLUDE_CALENDARS",
    normalize: lower,
    type: "list",
  },
  flightCallsPerMonth: {
    default: 400,
    describe: "the most flight lookups in one month, to stay inside the provider's plan",
    env: "HEADSUP_FLIGHT_CALLS_PER_MONTH",
    max: 1_000_000,
    min: 0,
    type: "number",
  },
  /** Where drives start. Sent to the routing provider, which is why policy's `headsup.travel` gates it. */
  home: {
    default: "",
    describe: "where drives start, as an address the routing provider can find. Empty: drives are not watched",
    env: "HEADSUP_HOME",
    type: "string",
  },
  includeCalendars: {
    default: [],
    describe: "calendars the scanner always reads, by id or exact name. Wins over every exclusion, the built-in ones included",
    env: "HEADSUP_INCLUDE_CALENDARS",
    normalize: lower,
    type: "list",
  },
  leaveBufferMinutes: {
    default: 10,
    describe: "minutes of slack to leave between arriving and the event starting",
    env: "HEADSUP_LEAVE_BUFFER_MINUTES",
    max: 240,
    min: 0,
    type: "number",
  },
  travelCallsPerDay: {
    default: 1000,
    describe: "the most routing lookups in one day",
    env: "HEADSUP_TRAVEL_CALLS_PER_DAY",
    max: 1_000_000,
    min: 0,
    type: "number",
  },
}, {
  about: "Birthdays, bills, trips and the drives and flights around them. Which calendars it reads, where you start from, and what each provider may cost.",
  label: "Heads-up",
});

export const headsupSecrets = defineSecrets("headsup", {
  flightKey: { describe: "the RapidAPI key for AeroDataBox flight status", env: "AERODATABOX_RAPIDAPI_KEY" },
  routingKey: { describe: "the TomTom key for drive times with live traffic", env: "TOMTOM_API_KEY" },
});
