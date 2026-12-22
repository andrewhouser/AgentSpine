# Bluesky and Threads publishing

Design record and setup steps for posting the DJ Houser Live marketing kit to Bluesky and Threads.
Built 2026-12-12 alongside the Instagram publisher (`docs/INSTAGRAM.md`), whose rules it keeps.
Nothing here has run against either live service yet: the first live call is `verify`, the first
write is the test post in the setup steps.

## What it does

The same kit that feeds Instagram (`djlive/docs/marketing/instagram-posts.json` and
`instagram-plan.json`) is seeded into a second queue, one row per platform per dated occurrence.
A person reads each row, exactly as it will be posted, and approves it. On the minute tick the
runner posts approved rows at their slot, with the poster image and alt text.

| | Bluesky | Threads |
|---|---|---|
| Host (in `src/social/rules.ts` only) | `https://bsky.social` (XRPC) | `https://graph.threads.net/v1.0` |
| Credential | an app password, kept with the session it opens | a long-lived user token (60 days), refreshed by the tick |
| Credential file (0600, outside the repo) | `bluesky-session.json` | `threads-token.json` |
| How a post is made | upload the image blob, then `createRecord` under a record key chosen first | make an IMAGE container, wait 30 s, publish it |
| Text limit | 300 graphemes | 500 characters (an emoji counts as its UTF-8 bytes) |
| Image limit used | 1,000,000 bytes (the kit's posters are ~350 KB) | 8 MB, fetched by Meta from the public URL |
| Reconcile question | does a record exist under the stored key? (`getRecord`) | the container's status: PUBLISHED, FINISHED, ERROR, EXPIRED |

## Files

- `src/social/rules.ts`: every number and both hosts.
- `src/social/text.ts`: the text rule, grapheme counting, Bluesky facets.
- `src/social/queue.ts`: the `social_posts` table, seeding, approval, compare-and-set moves.
- `src/social/publishers.ts`: one adapter per platform behind one shape.
- `src/social/runner.ts`: the sweep. The only caller of the posting steps.
- `src/social/index.ts`: the minute tick (`src/server.ts`), storing and verifying credentials, the Threads token refresh.
- `src/social/cli.ts`: `npm run bluesky -- <command>` and `npm run threads -- <command>`.
- `src/bluesky/{api,token,session}.ts`, `src/threads/{api,token}.ts`: the clients and credential files.
- Tests: `test/social-text.test.mjs`, `test/social-queue.test.mjs`, `test/social-runner.test.mjs`; tripwires in `test/architecture.test.mjs`.

## Decisions (2026-12-12)

1. **Its own table and modules.** `src/instagram/*` and its tables are live and untouched. The new
   code imports only `src/instagram/time.ts` (pure) from there, and copies the JPEG size parser
   rather than import the Instagram queue, whose import creates that module's tables.
2. **One queue and one runner for both platforms**, with a small adapter each. Bluesky is a single
   write; Threads is container then publish. The runner owns the claim, holds, windows, retries and
   reconcile for both, so a rule changes in one place.
3. **The text is derived from the Instagram caption by a fixed rule**, and shown verbatim at approval:
   drop "Link in bio" (both platforms take links in the post), take the trailing hashtag line off,
   then Bluesky keeps up to three tags while they fit in 300 graphemes and Threads keeps none
   (Threads makes one topic tag per post and shows the rest as plain text). A kit post may carry its
   own `bluesky` or `threads` text, used as written; a row over the limit is blocked with a message
   that says to add one. Alt text is the kit's `alt` if present, else "<`showName`> poster."
   (from `settings/social.json`; "Poster." when unset) and the caption's first paragraph.
4. **Links carry the platform as a source tag.** On Bluesky each mention of the show's site,
   `showHost` in `settings/social.json` (for example `djhouser.live`, or a subdomain such as
   `cueforge.djhouser.live`), becomes a link facet to `https://…?src=bluesky`, so the site's source
   tracking can count Bluesky listeners. With it unset no mention is a link. It moved out of
   `src/social/rules.ts` on 2026-12-13 because it names you (the personal-details tripwire), into `.env`
   as `SOCIAL_SHOW_HOST` and then into the settings file the same day; the variable is still read when the
   file does not set the key. Threads links
   the site name as written, with no tag. The facets are made from the approved text by code at post
   time; they are not part of the approval hash, so a change to that code changes where an approved
   link points.
5. **Which occurrences are taken.** Every feed occurrence. A Story only when it is a "live now"
   moment (`require_live`), posted as an ordinary post with the feed version of its image. The other
   Stories repeat that day's feed post for Instagram's second surface and would post it twice here.
   So a Story-only post with no live gate, such as S47 ("one hour to go" before a replay), is not
   posted here; give it a feed occurrence in the plan if it should be.
6. **"Live now" waits out a replay, and "replay on now" waits for one.** A `require_live` row needs the
   show's `/api/status` to say `state: "live"`. A row whose kit post has `kind: "replay"` (S48, "The
   replay is on now") also needs `replay: true`; every other live-now row needs `replay` not true
   (djlive's replay flag, 2026-12-12). Any doubt is a no, and such a hold is quiet. The Instagram runner
   checks `state` alone, which is right for both kinds there; it is not changed.
7. **No blind retry.** Bluesky's record key is a TID chosen by the runner and written to the row,
   together with the claim, before the request leaves. An unknown outcome is checked with `getRecord`;
   after `RECONCILE_WAIT_MS` with nothing there, the row is tried again **under the same key**, which
   the server refuses if the first write landed after all. Threads follows the Instagram rule: a second
   container is never made while the first could still be published.
8. **Logging in is rationed.** Bluesky's `createSession` is limited to 30 per 5 minutes and 300 a day
   per handle. The session is kept in the 0600 file, reused for an hour, refreshed after that, and a
   new one opened only when the refresh is refused. Nothing logs in until a row is due.
9. **An app password, never the account password.** `token` refuses anything that is not in the app
   password pattern, so the account's real password never reaches disk.
10. **The Threads token is refreshed by the tick** once it is a week old, at most once a day, and the
    tick warns when the refresh keeps failing and ten days or fewer are left. `refresh_access_token` is
    called with the token in the Authorization header like every other call; if Meta insists on the
    query string, the first refresh fails, the warning says so, and `api.ts` is the one place to change.
11. **Writes are pinned.** Bluesky's client calls five XRPC methods, two of them writes (`uploadBlob`,
    `createRecord`); Threads' posts to two endpoints. No delete, reply, like, repost, follow, quote or
    profile edit. Adding one fails `test/architecture.test.mjs` until a person decides.
12. **The dashboard's Social Media place** has a tab per channel (Instagram, Bluesky, Threads).
    A Bluesky or Threads card can be approved, revoked and edited. Edit changes the text and alt
    text of a waiting post only: the page's content hash must still match, the new text gets the
    seed's checks (length, the outgoing scan), any approval is taken back, and `edited_at` makes a
    later seed leave that row alone (reported as "edited"). Delete marks a waiting post skipped
    ("removed on the dashboard") rather than erasing it, so a seed cannot bring it back. Time,
    picture and new posts still come from the kit.
    The iPhone and Mac apps have the same place since 2026-12-13 (`SocialMediaView` in
    `ClientsView.swift`), still the `instagram` menu entry so saved menu orders keep working. A
    post is approved on its own page by a held button, with the hash on screen, and Edit and
    Delete use the same routes. The three lists stay built and only the chosen one is drawn
    (`placeLayer` in `SpineScreen.swift`, shared with the two-way places): swapping one list for
    another left the first on screen under the iPhone's More tab. The queues are kept in one
    shared store (`SocialQueueStore`), not in each list: on the Mac, opening a post builds a
    second copy of the list behind the page, so a deleted post stayed listed. Seen on a scratch
    queue (2026-12-13): in the iPhone simulator the three tabs, a Bluesky post's page and a
    saved edit; in the Mac app the three tabs, a post's page, the editor opening, Delete and
    take back, with the list right on the way back. Not yet seen on either: the held Approve on
    these two channels.

## The calendar of queued posts

Added 2026-12-22 (SPEC section 5, amendment of that date). `src/social/calendar.ts` keeps one timed event
per queue row on one Google calendar, for the Instagram queue as well as this one. It is code on the
server's five-minute timer: no model, no tool.

- **One event per row**, so a slot that posts to three places shows three events. The title says where and
  what ("Bluesky: One hour out"), with its standing in front when it is not simply scheduled: "Needs
  approval", "Dry run", "Posted", "Skipped", "Failed", "Switched off", "Removed". The description has the
  post's text and, once posted, its link.
- **Never two for one row, and never removed.** The write token cannot delete an event, so the event's id is
  made from the row (Google answers a second create with 409, which is treated as "already there"), and a post that
  is skipped or removed keeps its event, relabelled. An event you delete by hand stays deleted.
- **What it remembers** is in its own table, `social_calendar_events`: the row, the event, and a hash of what
  was last written. A pass that finds nothing changed calls nobody. Neither queue table knows about it.
- **Only platforms that are switched on** get events, for posts up to 60 days ahead. At most 30 events are
  written in one pass, soonest first, so the first run after a seed takes a few passes. After Google refuses
  or the calendar is missing it waits 30 minutes. The numbers are `CALENDAR_SYNC` in `src/social/rules.ts`.
- **A change you make in Google Calendar is overwritten** the next time the row changes. Edit the post on the
  queue screen instead.
- **Switching it on.** Make a calendar in Google Calendar (the name is yours; "Social posts" below). In
  `policy.json`, add that name to `google.write.calendars`, keeping what is there, and add:

  ```json
  "socialCalendar": { "enabled": true, "calendar": "Social posts" }
  ```

  It needs `google.write.enabled` and the write token (`npm run auth -- write`), like every Google write.
  Restart the dashboard; the log says `social calendar: N created`, or why not.
- **Switching it off.** Remove the section or set `enabled` to false, and restart. The events stay; delete the
  calendar in Google to clear them.
- **A post you give another time** keeps its event, moved. The event's time is the instant the runner posts
  at, shown in the row's zone.
- **Not yet run against Google.** `test/social-calendar.test.mjs` fakes it. Resting on the fake alone: that
  changing an event deleted by hand answers 404 or 410. Any other refusal ends the pass and is tried again in
  30 minutes, soonest row first, so a row Google keeps refusing would hold up the ones after it; the log line
  names the refusal.

## Setup (yours)

1. **Accounts in policy.json.** Add, next to `instagram`:

   ```json
   "bluesky": { "enabled": true, "account": "<your handle, e.g. djhouserlive.bsky.social>", "liveStatusUrl": "https://djhouser.live/api/status" },
   "threads": { "enabled": true, "account": "<your Threads username>", "liveStatusUrl": "https://djhouser.live/api/status" }
   ```

   With no `publish` key both are dry runs. Copy `settings/social.example.json` to
   `settings/social.json` (or use Social in Settings → Features) and set `showHost` (your show's site) so mentions of it become tagged links,
   and `showName` so a poster's default alt text names the show; restart the dashboard after. A broken
   file stops the social posts with an error that names it, rather than posting without links.
2. **Bluesky app password.** In Bluesky: Settings > Privacy and security > App passwords > Add.
   Then, on the AgentSpine host, paste it when the command waits, and press Ctrl-D:
   `npm run bluesky -- token`, then `npm run bluesky -- verify`.
3. **Threads token.** In the Meta App Dashboard, an app with the "Access the Threads API" use case
   and the `threads_basic` and `threads_content_publish` permissions. Add your Threads account as a
   Threads Tester (App roles > Roles) and accept the invite in Threads (Settings > Account > Website
   permissions > Invites). Generate a token from the use case's settings. Whether this can be the
   same app as Instagram's has not been checked; a separate app is the safe choice. Then
   `npm run threads -- token` (paste, Ctrl-D) and `npm run threads -- verify`.
4. **Seed** from both plan files, with the same `--base-url` as the Instagram seed:
   `npm run bluesky -- seed --posts <kit>/instagram-posts.json --plan <kit>/instagram-plan.json --plan <kit>/instagram-replay-plan.json --base-url <url>`,
   and the same with `threads`. `dry-run` shows the next rows in full. Run it again whenever the kit changes.
5. **One test post each.** Approve one row, add `"publish": true` to that platform's section, restart
   the dashboard, and watch it go out at its slot. Then approve a week at a time.
