/**
 * Heads-up's settings, in `settings/headsup.json` (src/settings.ts, M3.9). Moved from `.env` on 2026-12-13;
 * each key's old variable is still read when the file does not set it.
 *
 * The provider keys and their call budgets stay in `.env` until secrets per feature exist (`secrets/<id>.json`):
 * a budget belongs to the key it rations, so they move together.
 */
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
});
