/**
 * The social feature's settings, in `settings/social.json` (src/settings.ts). Both name you, so neither may
 * be written in `src/` (test/personal-tripwire.test.mjs); they were `.env` lines from 2026-12-13 until this
 * file existed, and those lines are still read when the file does not set a key.
 */
import { defineSettings } from "../settings.ts";

export const socialSettings = defineSettings("social", {
  showHost: {
    default: "",
    describe:
      "the show's site, such as example.com: each mention of it (or a subdomain) in a post becomes a link tagged " +
      "?src=<platform>, so the site's source tracking can say which platform a listener came from. Empty: no mention is a link",
    env: "SOCIAL_SHOW_HOST",
    normalize: (v) => v.toLowerCase(),
    type: "string",
  },
  showName: {
    default: "",
    describe: `the show's name, which starts a poster's alt text when the kit gives none ("<name> poster. ..."). Empty: "Poster. ..."`,
    env: "SOCIAL_SHOW_NAME",
    type: "string",
  },
}, {
  about: "The show the Bluesky, Threads and Instagram posts are for. A change applies after a restart, so a post approved before it still goes out as approved.",
  label: "Social",
});
