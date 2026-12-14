/**
 * The check-in's settings, in `settings/checkin.json` (src/settings.ts, M3.9). Moved from `.env` on 2026-12-13;
 * `CHECKIN_PUSH_DETAIL` is still read when the file does not set the key.
 *
 * `CHECKIN_MODE` and `INBOX_SORT_MODE` stay in `.env`: they are rollout switches, a ceiling the machine sets,
 * not a preference (the `.env` rule in src/modes.ts).
 */
import { defineSettings } from "../settings.ts";

export const checkinSettings = defineSettings("checkin", {
  /**
   * A push leaves the machine (APNs), so the default names senders and nothing else. The list in the app and
   * the CLI shows subjects either way: that stays local. A wrong value in the old variable meant "senders",
   * and still does.
   */
  pushDetail: {
    choices: ["senders", "subjects"],
    default: "senders",
    describe: 'what a check-in push says about mail: "senders", or "subjects" to add the subject lines',
    env: "CHECKIN_PUSH_DETAIL",
    type: "string",
  },
}, {
  about: "The check-in every few hours: new mail from a person, and what else is waiting. A push leaves the machine.",
  label: "Check-in",
});

export const pushDetail = (): "senders" | "subjects" => (checkinSettings.get().pushDetail === "subjects" ? "subjects" : "senders");
