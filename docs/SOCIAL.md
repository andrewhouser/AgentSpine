# Bluesky and Threads publishing

Design record and setup steps for posting the DJ Houser Live marketing kit to Bluesky and Threads.
Built 2026-12-12 alongside the Instagram publisher (`docs/INSTAGRAM.md`), whose rules it keeps.
Nothing here has run against either live service yet: the first live call is `verify`, the first
write is the test post in the setup steps.

## What it does

The same kit that feeds Instagram (`djlive/docs/marketing/instagram-posts.json` and
`instagram-plan.json`) is seeded into a second queue, one row per platform per dated occurrence.
A person reads each row, exactly as it will be posted, and approves it. On the minute tick the
runner posts approved rows at their slot, with the poster image and alt text. A post whose kit
entry has a `video` goes out as that video where it fits the platform (see "Video" below).

| | Bluesky | Threads |
|---|---|---|
| Host (in `src/social/rules.ts` only) | `https://bsky.social` (XRPC) | `https://graph.threads.net/v1.0` |
| Credential | an app password, kept with the session it opens | a long-lived user token (60 days), refreshed by the tick |
| Credential file (0600, outside the repo) | `bluesky-session.json` | `threads-token.json` |
| How a post is made | upload the image blob, then `createRecord` under a record key chosen first | make an IMAGE container, wait 30 s, publish it |
| Text limit | 300 graphemes | 500 characters (an emoji counts as its UTF-8 bytes) |
| Image limit used | 1,000,000 bytes (the kit's posters are ~350 KB) | 8 MB, fetched by Meta from the public URL |
| Video taken | MP4 only, 10 minutes, 300,000,000 bytes | MP4 or MOV with its header at the front, 5 minutes, 300 MB (Threads' own limit is 1 GB) |
| How a video is made ready | sent to Bluesky's video service, which processes it into the account's repo | a VIDEO container, which Threads processes |
| Reconcile question | does a record exist under the stored key? (`getRecord`) | the container's status: PUBLISHED, FINISHED, ERROR, EXPIRED |

## Files

- `src/social/rules.ts`: every number, both hosts and Bluesky's video service.
- `src/instagram/mp4.ts`: reading an MP4 or MOV's own header (kind, length, size, where the header sits). No imports, shared with the Instagram queue.
- `src/social/text.ts`: the text rule, grapheme counting, Bluesky facets.
- `src/social/queue.ts`: the `social_posts` table, seeding, approval, compare-and-set moves.
- `src/social/edit.ts`: a waiting post's words and file, changed on the dashboard. Only `src/server.ts` imports it.
- `src/social/publishers.ts`: one adapter per platform behind one shape.
- `src/social/runner.ts`: the sweep. The only caller of the posting steps.
- `src/social/items.ts`: a queued post as both calendars see it: its name, its time, how it stands.
- `src/social/calendar.ts`: the Google calendar of queued posts. `src/social/planned.ts`: the calendar on the screen, read-only.
- `src/social/index.ts`: the minute tick (`src/server.ts`), storing and verifying credentials, the Threads token refresh.
- `src/social/cli.ts`: `npm run bluesky -- <command>` and `npm run threads -- <command>`.
- `src/bluesky/{api,token,session}.ts`, `src/threads/{api,token}.ts`: the clients and credential files.
- Tests: `test/social-text.test.mjs`, `test/social-queue.test.mjs`, `test/social-runner.test.mjs`, `test/social-video.test.mjs`, `test/social-edit.test.mjs`, `test/social-calendar.test.mjs`, `test/social-planned.test.mjs`; tripwires in `test/architecture.test.mjs`.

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
    ("removed on the dashboard") rather than erasing it, so a seed cannot bring it back. Time
    and new posts still come from the kit; since 2026-12-25 the picture or video can be changed too
    ("Swapping the file" below).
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

## Video (decision of 2026-12-22)

A Bluesky or Threads post is a picture or a video, never both. Instagram got video the same day
(`docs/INSTAGRAM.md`); this is the same idea on these two, with each platform's own steps.

- **Which file goes out.** A kit post with a `video` (Instagram's Reel) is a video here too, when the
  file fits the platform. When it does not and the post has a picture, the picture is posted and the
  row's note says why ("the picture is posted, not the video: ..."), so the card a person approves
  shows what will go out. With no picture to fall back on, the video stays and its problem blocks the
  row. A post with only a `story_video` goes out as that video. What a file is comes from its bytes
  (`mediaFactsOf`), and the row records it in `media_type`. That column is not in the content hash:
  the digest already pins the bytes, so approvals made before the column still count.
- **The limits, checked at seed time.** Bluesky: `app.bsky.embed.video` accepts `video/mp4` only, up
  to 300,000,000 bytes (the lexicon, read 2026-12-22), so a MOV is refused there. The lexicon gives no
  length; 10 minutes is what Bluesky's own app allows (`VIDEO_MAX_DURATION_MS` in
  bluesky-social/social-app, read the same day), and the video service is what enforces one. Threads ("Video
  Specifications", read the same day): MOV or MP4, "moov atom at the front of the file", at most 300
  seconds, 1 GB. The size used for Threads is 300 MB, this install's own: the file is held in memory
  whole while it is hashed, on a machine with 16 GB. Frame rate, codec and width are not read here;
  the platform refuses those itself, and nothing is public when it does.
- **A video is started ten minutes before its slot** (`VIDEO_LEAD_MS`), so it is processed by then.
  Neither step is a post. The publish still waits for the slot. A "live now" row gets no lead,
  because whether there is a stream is only known at the slot, so its video goes out a little late.
- **Threads** is the same two writes: the container is made with `media_type` VIDEO and `video_url`,
  reads IN_PROGRESS until Threads has processed it, and is published at the slot. A row with a
  container cannot be edited or re-seeded, so the container always holds what was approved.
  Taking the approval back while the container waits returns the row to waiting and lets the
  container go (it expires unpublished), as an Instagram row's does, so the row can be edited and
  approved again; before video that state lasted thirty seconds and `revoke` left the row in it.
  The web card and the iPhone and Mac pages offer "Take the approval back" in that state too.
- **Bluesky gets a second way to upload media, and no third kind of write.** `uploadVideo` sends the
  file to Bluesky's video service (`https://video.bsky.app`, named in `rules.ts`), which processes it
  and stores the result in the account's repo as a blob: what `uploadBlob` does for a picture, and
  like a picture's blob nothing shows it until `createPost` embeds it. This is the method Bluesky
  recommends ("Uploading Video"); the other, sending the MP4 through `uploadBlob`, leaves the post
  without its video for some seconds after it goes out. It costs four calls the client did not make
  before, pinned in `test/architecture.test.mjs`: `getSession` (to read the account's data server from
  its DID document), `getServiceAuth` (a token that allows `uploadBlob` on that server and nothing
  else, for 30 minutes, used once and never stored), and the video service's `uploadVideo` and
  `getJobStatus`.
- **The job is bookkeeping, and the post is still the one claimed write.** The upload happens with
  the row still `pending`: no claim, no record key, because nothing public can come of it. Its job id
  is written on the row (`media_job`) with the file's digest, so later sweeps ask about the job and do
  not send the file again, and a job is never used for a file the row no longer holds. At the slot the
  processed blob is embedded by `createPost`, claimed first and under the stored record key, exactly
  as a picture's post is; an unknown outcome is reconciled the same way and a retry reuses the same
  key and the same job. An upload that fails or gets no answer is simply tried again (a try is
  counted): an upload is not a post, so there is nothing to reconcile. A file the service has seen
  before is answered with an error that still carries its blob, and that blob is used. Once the
  service has given the processed blob it is written on the row with the job, so it is not asked
  for again (and an answer with a blob and no job id still counts).
- **Nothing posts from an older copy.** Fetching and sending a video takes minutes, long enough for
  a person to edit a post and approve it again, or to pull its approval. Right before each move that
  matters (recording a Threads container, claiming a row to post or publish) the runner reads the
  row again and goes on only if it is in the same state, approved, and the same content it set out
  with (`unchanged` in the runner); otherwise the row is left for the next sweep. A sweep also reads
  each row afresh as it reaches it. The Instagram runner's check before making a container compares
  content the same way since this change.
- **One long upload holds that platform's sweep, not the other's.** The minute tick runs Bluesky and
  then Threads, and a sweep already running is not started again. While a Bluesky video is fetched
  and sent (at worst the two timeouts, 5 and 10 minutes), other Bluesky rows wait for it and Threads
  is swept by the next tick. Posts can be late by that much, never doubled; the ten-minute lead is
  what keeps a video's own post on time.
- **A video that never finishes is not left to end as "window passed".** Five minutes after it was
  due (`VIDEO_STUCK_NOTIFY_MS`) the row is held with the reason and you are told once. It still posts
  if the processing ends inside its window. A job that failed, or a post that was refused, drops the
  job so the next try sends the file again; three tries and the row is failed.
- **Screens.** The web page, the iPhone and the Mac show the video on the card (a Video chip, the
  player on the post's page).
- **Not yet run against either platform.** `test/social-video.test.mjs` plays both. Resting on the
  documentation alone: that `getSession` returns the DID document with the `#atproto_pds` service,
  that `getJobStatus` answers without a credential, the exact shape of the "already exists" answer,
  that a processed blob is still there when the post is written minutes or hours later, that the
  video service takes a 10 minute file through this one-request upload (Bluesky's own app now sends
  its videos in parts, a newer route this client does not use), and that Threads reports a video
  still processing as IN_PROGRESS. Bluesky also
  needs the account's email verified before it takes a video, and has a daily video allowance; a
  refusal for either is shown on the row in Bluesky's words. The first video on each is the test.

### Swapping the file (decision of 2026-12-25)

Edit on a waiting Bluesky or Threads post takes another picture or video, on the web, the iPhone and the Mac, as
Instagram's editor does. Before this only the kit could change a post's file.

- **An https address, or a file.** A chosen file goes to the same host Instagram's does (`src/instagram/media.ts`),
  through `POST /api/social/<platform>/upload`, which checks it against that platform's limits and not Instagram's.
  Without a host set up the address field is still there.
- **A file with a problem is refused, not stored**, so the post keeps the one it had. The approval goes, a later seed
  leaves the row alone, and what was said about the old file (a hold, a refusal, its tries, its video job) is cleared.
  Bluesky's record key is kept: it is what stops a second post.
- **The page's hash is checked again after the fetch**, which can take minutes, in the same step as the write.
- **One post at a time.** Bluesky and Threads have a row each, so a video for both is chosen on both.
- **The apps make a phone's video fit.** An iPhone records a MOV with its header at the end; Bluesky refuses the first
  and Threads the second. The apps put such a file into an MP4 with the header in front (`SocialMovie` in
  `ClientsView.swift`), copying the picture and sound where they can, and shrink a photo over Bluesky's 1 MB. The web
  page cannot, so there a MOV is refused with the reason.
- **An app newer than its server** shows no address field: the old server would drop the new file without saying so.
- The way back is Edit again; the old file's address is under Details until the save.

## The calendar on the screen

Added 2026-12-27. Social Media has a month view of every channel's posts: the Calendar tab on the web, and "Calendar
of every channel" at the top of each queue on the iPhone and Mac. It needs nothing switched on and has nothing to do
with Google; the Google calendar is the next section.

- **It only shows.** A day lists its posts, and a post opens on its own queue card or page, the one place to approve,
  change or delete it. A posted one opens where it was posted.
- **Colour is how a post stands, and the channel is written out.** Solid will go out; dashed needs your approval; pale is
  approved but a dry run. The words come from `standing` in `src/social/items.ts`, which the Google calendar uses too.
  Skipped posts are left out until asked for.
- **A post is on the day its own zone gives it**, as its queue card says, whatever zone the browser or phone is in. So
  days travel as text, and both clients count months in text (`web/src/lib/socialCalendar.ts`, `SocialMonth` in
  `Models.swift`; `test/ios-models.test.mjs` holds one against the other).
- **Nothing is left out for number.** `GET /api/social/calendar?from=&to=` returns every post on those days, at most 62
  days. The queue lists could not feed it: they were the 100 oldest rows of any kind, so once a season had been posted the
  waiting ones would have dropped off the queue screens too. Since the same day those have every unfinished row and the
  100 last finished (`CLOSED_ON_SCREEN`).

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
