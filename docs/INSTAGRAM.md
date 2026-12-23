# Instagram publishing

Scheduled image posts to one Instagram professional account, with results reported once a week.
Built 2026-11-22 for one show's account (written here as @exampleshow). The content comes from a
marketing kit you keep in your own repo (a folder of images plus a weekly plan).

**Status: set up on 2026-12-11 and read from the live API. It has never published.** On that day
a Meta app, a stored token, hosted images and a seeded queue existed for the first time, and the
account check, the quota, the media and Story listings and the insights calls all answered. The
two writes (create a container, publish it) have still only run against a mocked API. It is off
until `policy.json` gains an `instagram` section, and even then it is a dry run until that section
says `"publish": true`.

## The decision this records

Until now the write frontier was draft-not-send (SPEC section 5). This is the first capability
that puts something in front of the public, and a post cannot be taken back from the people who
saw it. So:

- **Dry run is the default.** `instagram.enabled` switches on the queue, the dry run, account
  checks and insights. `instagram.publish` must be exactly `true` to post. Anything else, a
  missing key included, reports what would be posted and posts nothing. The global
  `autoExecute.dryRun` overrides it.
- **A person approves the exact post.** Approval is bound to a digest of the account, surface,
  caption, image URL, image bytes and timing, and of a Reel's cover when it has one. Re-seed with
  an edited caption or a re-rendered image and the approval is void.
- **The model chooses no content.** The tools take a row id. No argument carries a caption, a
  URL or a time.
- **Approving and publishing are irreversible-tier and queue even from a scheduled run**
  (`confirmWhenUnattended`), for the reason `schedule.ts` gives: an approved row is standing
  work an unattended runner will act on. Taking an approval back is reversible and immediate.
- **The runner is code only.** No model is in the publish path. It runs on the server's clock.
- **The token** is 0600 in `~/.config/agentspine/instagram-token.json`, named only by
  `src/instagram/token.ts`. It is never in `policy.json`, the database, a queue row or a log.
- **There are exactly two writes** in the API client: create a container, publish a container.
  No delete, comment, message or profile call exists.
- **A project run does not inherit Instagram.** `narrowPolicy` switches it off unless the
  project's overlay opts in.

`test/architecture.test.mjs` pins the token, the two writes and the claim-before-publish order.

### 2026-12-11: Unified Login, because Meta gave no other choice

The client was written for Instagram API with Instagram Login (host `graph.instagram.com`, a
60-day token the runner refreshed, `/me` to prove whose token it was). The first real setup found
that a Meta app made today cannot use it: the App Dashboard says "API setup with Instagram login
is not available for newer apps" and offers Unified Login only. So the client moved. What changed
and why:

- **Host `graph.facebook.com`.** The paths and parameters of every call the runner makes are the
  same on both hosts. Only the account check differs.
- **The token is a Business Integration System User token**, generated in the App Dashboard from
  a Facebook Login for Business configuration. With the configuration set to "never" it does not
  expire, so the refresh call and the 30-day refresh in the tick were deleted (this host has no
  refresh endpoint). `expires_at` is stored as null. The digest's expiry warning stays for a token
  file that does carry a date.
- **The account check lists, then picks.** With this token `/me` is the system user, not the
  Instagram account. `GET /me/assigned_instagram_accounts` lists the accounts the token was
  given, and the code picks the one `policy.json` names. A token can be given several accounts,
  so "the first one" is never used: no match means no account id, and nothing can be published.
- **Permissions are the `instagram_*` family**: `instagram_basic`, `instagram_content_publish`,
  `instagram_manage_insights`. Meta's documentation lists `instagram_manage_messages` as required
  for Unified Login, but the configuration saved without it and the token works without it, so it
  was left out. The token cannot read or send messages or touch comments, and the client still has
  no call for either.
- **Not changed:** the two writes, the approval rule, where the token lives, and the dry-run
  default.

### 2026-12-11: a person may write and change posts on the dashboard

Until now content entered the queue one way, a file import, and the queue screen could only
approve. On the first day of real use that was the wrong shape: fixing a caption meant editing the
kit's JSON and seeding again. The screen can now change a waiting post (title, time, caption,
image address, live gate), write a new one, and remove one (`src/instagram/edit.ts`). The rules
that keep that inside the original decision:

- **The model still chooses no content.** Only `server.ts` and the CLI import `edit.ts`; no tool
  does, and the tools still take a row id (`test/architecture.test.mjs` pins the importers).
- **An edit ends the approval.** A change to anything in the content hash clears the approval
  fields outright, so changing it back does not revive an approval of something nobody re-read.
  The title is a private label, is not in the hash, and can change without that.
- **Only a waiting row changes**, by the same conditional update the seed uses.
- **Code owns the rest.** The account is the policy's, a new post's zone is the queue's and its
  window is `DEFAULT_WINDOW_MINUTES`. A hand-typed caption and a pasted image go through the
  checks an import does (`captionCheck`, `imageFactsOf`).
- **The image is still a public URL.** Meta fetches the image itself and AgentSpine hosts
  nothing, so the editor takes an https address. It is fetched once through the guarded fetch
  (`src/headsup/research/net.ts`: public addresses only, 8 MB cap) and its sha256 recorded; the
  runner compares that digest again before publishing, as before.
- **A seed leaves a hand-edited row alone** (`edited_at`), or the next import would undo the
  edit. It also no longer adds a slot whose window has already passed.
- **Delete (`remove` in the CLI) deletes a queue row, never a post.** Only a waiting, skipped or failed row can go. A
  published row is the record of a public post, and the API client still has no delete call.

### 2026-12-11: the editor may host a picture

The editor took an image by address only, so a picture had to be put on a public host by hand
before a post could be written. The owner asked for a file picker. This is a second public write
and a second credential, so it is recorded here (`src/instagram/media.ts`):

- **It writes to one bucket that holds nothing else.** The key is an object read and write key
  for that bucket alone. It was tested on the day: a write to its own bucket succeeded and a
  write to each of two other buckets in the same account was refused (403). It is deliberately
  not the bucket the kit's images are served from, because an object key can also overwrite.
- **An object is named by its content**, `uploads/<sha256>.jpg`. The same bytes land on the same
  name and nothing is replaced by different bytes, so a cached copy is never stale and an
  approved post's picture cannot change under it. (The same day, twelve kit images were
  overwritten in place and the CDN served the old copies for up to four hours.)
- **Only a picture the queue would accept is uploaded.** `imageFactsOf` runs first. The address
  then goes through the editor's ordinary path, which fetches and hashes the hosted copy.
- **Only the dashboard's server reaches it.** No tool, runner or CLI imports `media.ts`, and it
  alone names the credential file; `test/architecture.test.mjs` pins both.
- **A picture is public as soon as it uploads**, before any approval. That is the person at the
  dashboard choosing to publish a file. Nobody is told its address until a post uses it.
- **There was no delete.** Deleting a post still leaves its picture in the bucket. Since 2026-12-23
  a separate cleanup can remove files nothing needs; see that decision below.
- **No new dependency.** The request is signed (AWS Signature Version 4) with `node:crypto`.
- **Off unless the file exists.** Without `r2-upload.json` in the config directory the editor
  offers the address field alone.

### 2026-12-22: a Story may be a video

The owner posts MP4 Stories. A Story's file may now be an MP4 or a MOV as well as a JPEG. It is the
same write as before, not a new one: `createImageContainer` became `createContainer`, which sends
`video_url` in place of `image_url` to the same `POST /{ig-id}/media` with `media_type: STORIES`.
What keeps it as safe as the image path:

- **What a file is comes from its bytes**, never its name: an `ftyp` box makes it a video, and the
  row records `media_type` (`image` or `video`; a column with a migration, every older row an
  image). The bytes are pinned by `image_sha256` as before, so the type is not in the content hash
  and no earlier approval was voided by it. The `image_*` columns name a video too.
- **Stories only, at first.** Reels followed the same day; see the next decision.
- **Meta's Story limits are checked before approval**: 3 to 60 seconds (read from the movie header,
  wherever in the file it sits) and at most 100 MB (`rules.ts`). They come from Meta's reference
  and were not confirmed by a live publish. Codecs and frame rate are not checked here; a file Meta
  cannot use shows up as a container in `ERROR`, which is remade and then fails as any other.
- **The runner checks the hosted copy as it does an image**: served as `video/mp4` or
  `video/quicktime`, and the same sha256. The fetch is allowed 3 minutes.
- **Its container is made 15 minutes before the slot**, not 5, because Meta transcodes a video and
  the container reads `IN_PROGRESS` until it can be published. The runner already waited on that.
  A "live now" Story still waits for its slot, so its video may go out a few minutes late.
- **The kit names it as `story_video`**, which is used in place of `story_image`. The Bluesky and
  Threads queues read it too since the same day, for a post that has no `image` or `video` of its own
  (`docs/SOCIAL.md`, "Video").
- **The editor and the picker take one for a Story**, on web, iPhone and Mac. An upload is hosted as
  `uploads/<sha256>.mp4` or `.mov` with its own content type. The phone's library hands over a MOV,
  sent byte for byte; nothing is re-encoded on the device.

### 2026-12-22: a video on the feed is a Reel

Built straight after video Stories, at the owner's request. A feed row whose file is a video goes
out as a Reel: the same `createContainer` call with `media_type: REELS`, `video_url`, the caption,
and `share_to_feed: "true"`. There is still no new write and no new surface: a Reel is a feed row
whose `media_type` is `video`, so the queue, approval, claim and reconcile are unchanged, and it is
found again after a lost answer in `GET /{ig-id}/media` like any feed post.

- **`share_to_feed` is always sent.** The reference gives it no default, and a post approved for the
  feed that showed only in the Reels tab would not be what was approved.
- **A Reel's limits are its own** (IG User Media reference, "Reel Specifications", read that day):
  3 seconds to 15 minutes, at most 300 MB, MP4 or MOV with "moov atom at the front of the file". The
  last is checked from the boxes; a file without "fast start" is a problem with how to fix it. A
  Story is not held to it, since its section of the reference was not read for it. Codecs, frame
  rate, width and aspect are left to Meta, as for a Story.
- **The kit names it as `video`**, used in place of `image` on Instagram only. Bluesky and Threads
  still read `image`, so one post can be a Reel here and a picture there.
- **No cover was chosen at first.** Meta used the first frame (`thumb_offset` 0). A cover can be
  chosen since later the same day; see the next decision.
- **Larger caps follow.** A feed address or upload may now be up to 300 MB, since it may be a Reel;
  an image is still refused past 8 MB by the checks after the fetch. Fetches allow 5 minutes,
  uploads to the host 10. The screens say "Reel" for one, and the calendar of queued posts calls its
  event "Instagram Reel".

### 2026-12-22: a Reel can have a chosen cover

Built at the owner's request, the last of the video work listed for Instagram. A Reel's first frame
is often black or mid-motion, and it is what the grid and the Reels tab show. A Reel can now carry a
cover: a JPEG at a public address, sent as `cover_url` on the same `createContainer` call. It is a
parameter of the existing write, not a new one.

- **A picture, not a frame.** Meta offers two ways to set a cover: `cover_url` (an image) and
  `thumb_offset` (a moment in the video, in milliseconds). Only the first is built. A picture can be
  pinned by its sha256 and shown byte for byte on all three screens, so what is approved is what
  was read. A frame offset would be shown by each screen's own decoder seeking to that moment,
  which is only close to the frame Meta picks. `thumb_offset` is never sent. To use a frame of the
  video, export that frame as a JPEG and choose it.
- **The cover is part of what is approved, but only when there is one.** Its address and bytes
  (`cover_url`, `cover_sha256`) are appended to the content hash when a cover is set. A row
  without one hashes exactly as before, so no standing approval was voided by adding covers, and
  choosing, changing or removing one ends an approval. `test/instagram-cover.test.mjs` pins the
  old hash as a literal.
- **Only a video on the feed takes one.** The kit's `cover` is ignored for a post's Story and for
  a feed post that is a picture. The editor refuses a cover on either, and a Reel whose file is
  changed to a picture loses its cover with the video. `createContainer` refuses a cover on
  anything but a Reel, so a mistake upstream cannot reach Meta as a request nobody approved.
- **The kit names it as `cover`**, a JPEG beside the post's `video`. It is never taken from
  `image`: a feed picture is 4:5 at its tallest and Meta would cut it to its middle 9:16, and
  defaulting it would have voided every approved Reel on the next seed.
- **Its own check** (`coverFactsOf`; the numbers are in `rules.ts`): a JPEG of at most 8 MB, from
  the reference's cover specification. Any shape is taken, because Meta takes any and uses the
  "middle most 9:16 rectangle"; a cover more than 0.01 off 9:16 gets a note on the row saying so.
  The feed's image check would have refused a 9:16 picture and a Story's would have allowed a
  video, which is why a cover has neither.
- **The runner checks the hosted cover before the container is made**, as it does the video:
  served as `image/jpeg`, at most 8 MB, the same sha256. It is checked first, because it is the
  small fetch. A cover that was swapped, removed or mis-served holds the post with a reason that
  says "cover". The Reel never goes out without a cover that was approved with it.
- **A way out.** An empty cover address in the editor takes the cover off (web, iPhone, Mac), and
  removing `cover` from the kit does the same at the next seed. Either ends the approval. The
  three columns are added by `ALTER TABLE` and an older database keeps every row and approval.
- **The editor and the picker take one**, on web, iPhone and Mac, shown only while the post is a
  Reel. The upload route has a third kind, `surface=cover`, read with the 8 MB cap. The card
  shows the cover as the video's poster and says "Cover chosen"; the iPhone and Mac page shows
  the cover as a picture under the video, and a list row shows it in place of the video tile.
- **Not verified live.** `cover_url` has only run against a stand-in, like the rest of a Reel.
  Not known: whether Meta refuses a cover it dislikes at container creation or shows the
  container as `ERROR` later (either is handled as any container failure is), and whether the
  feed grid really shows the cover's middle square as the reference says.

### 2026-12-23: hosted files nothing needs are cleaned up

Asked for by the owner: every upload stayed in the bucket for good, and with video a file can be
300 MB. `src/instagram/media.ts` can now list the bucket's `uploads/` names and delete one. That
is a third kind of request on the upload key, and the first thing in the posting code that
destroys anything, so it is recorded here. It is still one module, reached only from
`src/server.ts`: no tool, no runner, no CLI, and no model decides anything in it.

- **Off, then a dry run, then live.** Without a `mediaCleanup` section in `policy.json` nothing
  happens. With `"enabled": true` a pass lists the bucket and says what it would remove, and
  removes nothing. It deletes only when `"delete": true` is there as well, exactly. Taking the
  section out is the way back.
- **Only the uploader's own names.** A key that is not `uploads/<sha256>.jpg`, `.mp4` or `.mov`
  is listed and left alone, and the delete call refuses any other name whoever asks.
- **A row that could still publish holds its file for good.** Both queues are read (Instagram, and
  Bluesky and Threads), and a row holds a file it names by address or by digest, as the post's file
  or as a Reel's cover. A `pending`, `container` or `publishing` row always holds: a container
  that is remade fetches the file again. A state the code does not know holds too.
- **A finished row holds it for seven days** (`MEDIA_KEEP_DAYS`): from when it was posted, or for a
  skipped or failed row from when its window closed. Nothing revives a failed row.
- **A file no row names goes only if this database uploaded it**, and has been in the bucket seven
  days by the date the host reports. The editor uploads first and saves second, so a new file has
  no row yet. Each upload is now recorded in a small table (`hosted_uploads`), and a file this
  database neither names nor recorded is never removed. Without that, a dashboard started on any
  other database (a development run on a temporary one, a restored backup, a second machine) would
  read its own empty queue as "nothing needs these" and empty a bucket the real queue posts from:
  it reads the same `policy.json` and the same storage key. The cost is that unused files
  uploaded before 2026-12-23 stay; the full list names them, and they can be removed by hand.
- **Anything unreadable keeps everything.** If either queue cannot be read, a listing page fails or
  a date will not parse, nothing is removed.
- **The rows are read again right before each delete**, so a post saved after the listing wins.
- **Once a day, on its own timer**, two minutes after the dashboard starts and every 24 hours
  after. A pass removes at most 100 files and reads at most 10 listing pages (the numbers are in
  `rules.ts`); the rest waits for the next pass.
- **It says what it did.** Each removal is a log line with its reason. One sentence from the last
  pass is shown under the mode line on the queue screen (web, iPhone, Mac), and
  `GET /api/instagram/uploads` gives the whole list with what was decided about each file.
  Neither asks the host anything: a pass happens on the timer, never because a page was opened.
- **A deleted file cannot be brought back here.** A finished post is untouched, but its card then
  has no picture to show. iPhone and Mac already said "The picture did not load"; the web card
  says the same now.
- **Not run against R2.** The listing and the delete have only met a stand-in. Not known: whether
  the upload key is allowed to list and delete (a refusal is reported in words, and nothing is
  lost by it), and whether Meta and Threads ever fetch a file again after publishing. The
  seven days are the margin for the second.
- **Not covered:** files in the kit's own hosting, which AgentSpine never wrote and never removes.
  A file uploaded and then removed from a post before it was saved is caught as one no row names.
- **Still possible to get wrong:** a database restored from an old backup holds old rows. A post
  that was waiting in the backup and has since been published is safe (a waiting row holds its
  file). A post the backup shows as finished long ago, whose file a newer post reuses that the
  backup does not have, would lose that file. Switch `delete` off before running on a restored
  database, and read the dry run first.

## How it works

| Piece | File | What it does |
|---|---|---|
| Numbers | `src/instagram/rules.ts` | API version, lead time, windows, ceilings, insight ages |
| API client | `src/instagram/api.ts` | The Meta calls, and whether a failure is ambiguous or definite |
| Token | `src/instagram/token.ts` | The only reader and writer of the token file |
| Queue | `src/instagram/queue.ts` | Tables, seeding, approval, compare-and-set status changes |
| Runner | `src/instagram/runner.ts` | The publish pipeline and the reconcile rule |
| Results | `src/instagram/insights.ts` | Insight pulls and the weekly digest |
| Clock | `src/instagram/index.ts` | What `server.ts` calls each minute; storing and verifying the token |
| CLI | `src/instagram/cli.ts` | `npm run instagram -- <command>` |
| Tools | `src/tools/instagram.ts` | `instagram_status`, `instagram_approve`, `instagram_publish`, `instagram_insights` |

### The queue

One row per dated occurrence: a post on one surface (feed or Story) at one moment. The row id is
slot, post and surface, for example `2026-11-27T12:00/S14/feed`. A row holds the post id, caption,
image path, public image URL, image sha256, publish time (the local text, its zone, and the UTC
instant), the window end, the approval, the status, the container id and the published media id.
Tables `instagram_posts` and `instagram_insights` live in `spine.db`.

Statuses: `pending`, `container` (a container exists on Meta's side), `publishing` (a publish was
sent and its outcome is not recorded), `published`, `skipped`, `failed`.

Seeding reads the kit's `instagram-posts.json` and a plan of dated occurrences
(`instagram-plan.json`, next to it). Every row arrives unapproved: the `approved` field in the
kit's JSON is ignored. Seeding checks each image (JPEG, under 8 MB, feed aspect 4:5 to 1.91:1),
each Story video (MP4 or MOV, 3 to 60 seconds, under 100 MB, Stories only),
each Reel and its cover if the post names one (a JPEG under 8 MB),
and each caption (2200 characters, 30 hashtags, 20 mentions), and a row with a problem cannot be
approved. Seeding never rewrites a row that has left `pending`.

### The runner

Each minute, for approved rows only:

1. Five minutes before the slot it checks that the token belongs to the account in `policy.json`,
   that Meta's publishing quota and this install's own ceiling (6 a day) have room, and that the
   file at the public URL is byte for byte the approved image. Then it creates the container.
   Containers expire after 24 hours, which is why they are not made when a week is staged.
2. At the slot it reads the container's status and, if `FINISHED`, claims the row as `publishing`
   and writes the attempt time, then sends the publish.
3. A row past its window is marked `skipped`. It is never published late.

**The retry rule.** A publish whose outcome is unknown (timeout, dropped connection, 5xx, a crash
between the claim and the answer) is never sent again until it is reconciled. Reconciling asks
Meta for the container's `status_code`: `PUBLISHED` means it went out, so it is recorded and left;
`FINISHED` means it did not, and the same container is published again after a two minute wait;
`EXPIRED` or `ERROR` means it never will, and only then may a new container be made. If Meta
cannot be asked, the row stays `publishing` and nothing is sent, for as long as that lasts. The
worst case is one post, late. It is never two.

**Windows.** Countdown posts get 4 hours, show-day posts 3, dated flyers 24, everything else 12,
unless the plan gives `expires` or `window_minutes`. The plan sets "one hour out" to 45 minutes
and the dated flyers to end at show time.

**Live now.** A row with `require_live` gets no early container and is held until
`instagram.liveStatusUrl` answers with `status.state == "live"`. `starting_soon`, an error, or no
URL configured are all a no. If the stream never comes up the row is skipped when its window ends.
Note that DJLive's `forceLive` feature flag makes that page say live.

**Holds.** A problem that needs you (wrong account, no token, hosted image differs, quota) leaves
the row where it is and pushes one notification per row per reason. Expected holds (the stream is
not live yet) and skips do not push; they are in the digest.

### Results

Feed posts are sampled at about 24 hours and about 7 days: reach, views, saves, shares, comments.
A Story is sampled once at about 20 hours (reach, views, shares), because Meta keeps Story metrics
for 24 hours only. Each snapshot stores the age it was really taken at. A value Meta does not
return is stored as null and shown as `n/a`, never as 0. One digest goes out through `notify` on
Sunday at 5pm (the server's local time): what was posted with its numbers, what was not and why,
what next week still needs approved, and a warning when a token stored with an expiry is within
10 days of it (the token from the setup below has none).

## Setup: what is left for you

In order. Steps 1 to 7 were done once on 2026-12-11; 8 and 9 have not been.

1. **Confirm the account and put it in a business portfolio.** @exampleshow (your account) must
   be a professional account (Business or Creator), and it must belong to a Meta business
   portfolio: in Meta Business Suite, Settings, Instagram accounts, Add. Unified Login only offers
   accounts that are in the portfolio you pick, and an account that is not there simply does not
   appear. No Facebook Page is needed.
2. **Create the Meta app and its login configuration.** At developers.facebook.com create an app
   with the Instagram use case, owned by the same business portfolio. Open "API setup with Unified
   login" and create a configuration: token type "System-user access token", expiration "Never",
   assets "Instagram accounts" only (untick Ad accounts, or the login will offer to create an ad
   account), permissions `instagram_basic`, `instagram_content_publish` and
   `instagram_manage_insights` and nothing else. Give your account the Instagram Tester role
   (App roles, Roles) and accept the invitation on Instagram (Settings, Apps and websites, Tester
   invites), then add the account under "Generate access tokens".
   Standard Access covers an account you own, so no App Review. "API setup with Instagram login"
   is not offered to a new app.
3. **Host the images.** Upload the JPEGs to a public https location, keeping the kit's paths
   under one base URL, so that `<base>/images/show/S01-new-here.jpg` resolves. The R2 bucket
   DJLive already uses is the obvious place, under its own prefix. Serve them as `image/jpeg`
   and unmodified: a CDN that resizes or re-encodes changes the bytes, and the runner will hold
   the post because the sha256 no longer matches. Stories need `images/show/stories/` (and a stories folder for any
   other product you post about) too.
4. **Deploy and enable, without publishing.** On the Mini run `./update.sh`, then add to
   `policy.json`:

   ```json
   "instagram": {
     "enabled": true,
     "account": "exampleshow",
     "liveStatusUrl": "https://example.com/api/status"
   }
   ```

   The policy is read each minute, so no restart is needed for this edit.
5. **Store the token.** In the App Dashboard press "Generate token" next to the account. In the
   window that opens continue with Facebook, pick the business portfolio from step 1 (it may not
   be the one preselected), pick the account, and confirm. The review screen should list three
   things: read the profile and posts, create posts, read insights. The Dashboard then shows the
   token once. Copy it, and on the Mini run `pbpaste | npm run instagram -- token`. It checks the
   token was given the account in `policy.json` before writing it, and refuses otherwise. Then
   `npm run instagram -- verify`. This token does not expire. It stops working if the app's
   access is removed in the business portfolio, and then you generate a new one the same way.
6. **Seed the queue** from the djlive checkout:

   ```
   npm run instagram -- seed --posts <djlive>/docs/marketing/instagram-posts.json \
     --plan <djlive>/docs/marketing/instagram-plan.json --base-url https://<host>/<prefix>/
   ```

7. **Read the dry run.** `npm run instagram -- dry-run --limit 5` prints the exact image, caption,
   account and due time for the next rows and what the runner would do with each. Add
   `--at "2026-11-27 18:00"` to move the clock.
8. **One test post.** Approve a single row (`npm run instagram -- approve <id>`), set
   `"publish": true` in the `instagram` section, and watch it go out at its slot. Check it on
   Instagram and with `npm run instagram -- list`.
9. **Then a week at a time.** Approve the rows you have read. Approval is per row, so enabling
   publishing never makes an unread draft publishable. To stop everything at once, remove
   `"publish": true`.

The dashboard has the same queue under **Instagram** (in the sidebar's More): one card per post with its
picture, where and when it goes, a title and the caption word for word, and the ids and fingerprints under
Details. Each card has Approve or Take the approval back, Edit and Delete, and New post adds one that is in no
kit. Approve sends the content hash that was on screen, so a row that changed after the page loaded is refused
rather than approved unread. Posted and skipped rows are folded away until asked for.

Each week after that: render the new dated flyer in djlive, add its occurrences to
`instagram-plan.json`, upload the image, seed again, approve.

**Optional: let the editor host pictures.** Make a bucket that holds only these pictures and give
it a public address. Create an S3-style key for it with object read and write on that bucket and
nothing else. Then write `~/.config/agentspine/r2-upload.json`, mode 0600:

```json
{
  "access_key_id": "...",
  "secret_access_key": "...",
  "endpoint": "https://<account id>.r2.cloudflarestorage.com",
  "bucket": "example-media",
  "public_base": "https://media.example.com/"
}
```

Restart the dashboard and New post and Edit show a file picker under the image address.

**Optional: clean up hosted files.** Add a section to `policy.json` and restart:

```json
"mediaCleanup": { "enabled": true }
```

That is a dry run. Two minutes after the restart, and daily after that, the queue screen and the
dashboard's log say which hosted files would be removed and why. Read that list. When it is right,
add `"delete": true` to the section and restart. If the line says the storage key may not list or
delete, give the key those rights on that one bucket in the host's settings. Removing the section
switches it off; a file already deleted stays deleted.

## A carousel kit for a gig (files only)

`npm run carousel -- <facts.json>` (`src/carousel/`, section 14 U10 of the plan) draws a set of
1080 by 1350 slides for one gig from a fixed template and writes a caption, into
`drafts/carousel/<date>-<title>/`: `slide-01.jpg` onwards, `caption.txt`, `kit.json` and a
`README.txt`. `--plan` prints the slides and caption without drawing, and
`src/carousel/example-gig.json` is a facts file to copy (title, date, venue and line-up are
required; city, doors, price, link, tagline, handle and tags are optional). Code chooses every
slide, size and word, so the same facts give the same kit; there is no model in it.

It is not part of the queue and it does not touch `src/instagram/`. A queue row is one image on
one surface, and publishing a carousel would be a different call in `api.ts`, which needs its
own recorded decision. So the kit is for you to post by hand. If you want only the cover in the
queue, add `slide-01.jpg` and the caption to your kit's `instagram-posts.json` and plan, host
it and seed as in the setup steps above; it arrives as a pending row you approve like any other.

## On your calendar

Queued posts can show as events on a Google calendar of their own, one per row, kept in step as a row is
approved, posted or skipped. It covers this queue and the Bluesky and Threads one, and is described once, in
`docs/SOCIAL.md` ("The calendar of queued posts").

## Commands

```
npm run instagram -- dry-run [--limit N] [--at "YYYY-MM-DD HH:mm"]
npm run instagram -- seed --posts <file> --plan <file> [--base-url https://...]
npm run instagram -- list | show <id> | approve <id...> | revoke <id...> | skip <id> [reason]
npm run instagram -- remove <id...> | remove --before YYYY-MM-DD   (queue rows only, never a post)
npm run instagram -- token      (reads the token from stdin)
npm run instagram -- verify
node test/instagram-api.test.mjs      (also -queue, -edit, -runner, -insights, -tool, -video, -cover)
```

## What Meta's documentation said (read 2026-11-22, Unified Login pages 2026-12-11)

Host `graph.facebook.com`, version `v27.0`. The token goes in an `Authorization: Bearer` header on
every call.

| Call | Request |
|---|---|
| Accounts the token was given | `GET /me/assigned_instagram_accounts?fields=id,username` |
| Create container | `POST /{ig-id}/media` with `image_url`, `caption`; a Story adds `media_type=STORIES` and takes no caption |
| Container status | `GET /{container-id}?fields=status_code,status`: `EXPIRED`, `ERROR`, `FINISHED`, `IN_PROGRESS`, `PUBLISHED` |
| Publish | `POST /{ig-id}/media_publish` with `creation_id` |
| Quota | `GET /{ig-id}/content_publishing_limit?fields=quota_usage,config` |
| Insights | `GET /{media-id}/insights?metric=reach,views,saved,shares,comments` |

Things to know:

- JPEG is the only image format. 8 MB. The image URL must be public; Meta fetches it.
- A Story's video is MP4 or MOV, 3 to 60 seconds, at most 100 MB, sent as `video_url` (read
  2026-12-22, not yet confirmed by a publish). A feed video is a Reel (`media_type: REELS`): 3
  seconds to 15 minutes, 300 MB, the moov atom at the front, `share_to_feed` with no stated default.
  A published Reel reads back as `media_type` VIDEO; `media_product_type` says it is a Reel.
- A Reel's cover (read 2026-12-22): `cover_url` is "For Reels only", must be on a public server,
  and wins over `thumb_offset` when both are given. The cover is a JPEG, "8MB maximum", 9:16
  recommended; another shape is cropped to its middle 9:16, and the feed shows its middle square.
  No minimum size is listed. Neither parameter is documented for a Story's video.
- Stories cannot carry link, poll or location stickers through the API. The calendar's "Live now
  with a link sticker" therefore stays a by-hand post unless you accept it without the sticker.
- The docs disagree with themselves on the publishing limit (50 in three places, 100 in one). The
  live answer on 2026-12-11 was 100 in 24 hours. The runner reads the live `quota_total` and also
  has its own ceiling.
- `impressions` is deprecated for media made after 2 July 2024; `views` replaces it.
- Insight data can lag by up to 48 hours. A Story with fewer than five viewers returns error 10
  in place of numbers; that is stored as "too few viewers".

## Verified against the live API, and not

Read-only calls made on 2026-12-11 with the stored token, all of which answered as the client
expects: the assigned accounts, the publishing limit, `GET /{ig-id}/media` (it accepts `fields=`
inline and `limit`), `GET /{ig-id}/stories` (it works with this token), `GET /{media-id}` with
fields, and insights for a feed post and for a Story with the metric lists in `rules.ts`.

Not verified, because nothing has been published through the API yet:

- Creating a container, reading its status, and publishing it. A video Story (2026-12-22) has
  only run against a mock, including how long Meta takes to transcode one. So has a Reel's
  `cover_url`.
- The error codes the runner treats specially (container not ready, container gone, quota).
- Whether `GET /{ig-id}/media` honours `since`, which is only used to find a post after a publish
  whose answer was lost. That path fails safe: the post is still recorded as published, without
  an id, and so without insights.

## Known gaps

- A new post gets the default 12 hour window, which the editor cannot change, and a row's id keeps its original
  slot when its time is edited.
- Pictures hosted from the editor are cleaned up only when `mediaCleanup` is switched on (2026-12-23), and then
  not before seven days. The listing stops at 10,000 files a pass. The cleanup has not run against R2.
  Unused files uploaded before 2026-12-23 are never removed, because nothing recorded who uploaded them.
- The image host was written for and tested against Cloudflare R2 only (region `auto`, path-style address).
- A video's codec and frame rate are not checked before approval. A Reel's cover is a picture only:
  a frame of the video cannot be chosen by its time (`thumb_offset` is not built), and a cover's
  colour space is left to Meta, which converts it. A long Reel is held in memory whole while it is
  hashed (up to 300 MB). A list row on iPhone and Mac shows a video's first frame (since 2026-12-23;
  a plain tile when it cannot be read) or the Reel's cover, and a post's page says why when a video will not play.
  On iPhone a post's video is heard in Silent Mode too,
  and the player has a full screen button on both. A kit cover seeded without a hosting base URL has no address, so
  the editor's cover field shows empty for it and cannot take it off; seed again with the base
  URL. If that row was also changed by hand, a seed leaves it alone: delete the row and seed again.

- The iPhone and Mac queue screens (2026-11-29) approve one post at a time from its own page, by a held button,
  with the hash of the post on screen. Since 2026-12-11 they show what the dashboard's cards show (picture, title,
  time, caption, and the ids under Details) and can edit, add and delete through the same routes. Their picker
  takes any picture: a JPEG is uploaded as it is, and anything else (an iPhone's HEIC) is redrawn as a JPEG on
  the device first, long side at most 2160 px. The editor and Delete have not been used on a real queue.
- Nothing pins a post. S01, S02 and C01 are marked "Pin it" in the plan as a reminder.
- Release conditions such as "only if the show is confirmed" are shown at approval and enforced
  by your approval, not by code. Code enforces the window and the live gate.
- Account-level numbers (follows, profile visits) and app download clicks are not collected.
- The plan is a file you extend each week. Nothing rotates posts automatically.
