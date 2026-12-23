/**
 * Cleaning up hosted post files (decision of 2026-12-23, src/instagram/media.ts). A delete has no undo, so each rule
 * that keeps a file is a check here:
 *
 *   1. Off without a `mediaCleanup` section, a dry run when it is enabled, and a delete only when `delete` is exactly
 *      true. A dry run makes no delete request at all.
 *   2. Only the names the uploader makes are touched. Anything else in the bucket is listed and left.
 *   3. A row that could still publish holds its file, in either queue, by address or by digest, as the post's file
 *      or as a Reel's cover. A finished row holds it for seven days.
 *   4. A file no row names goes only if this database recorded uploading it, and has been in the bucket seven days:
 *      the editor uploads before it saves. A dashboard on another database (a development run, a restored backup)
 *      reads the same policy.json and storage key, so its empty queue must not read as "nothing needs these".
 *   5. Anything unreadable keeps everything: a queue that will not read, a listing that fails, a date that will not
 *      parse.
 *   6. A row saved between the listing and the delete wins.
 *
 * Run: node test/instagram-cleanup.test.mjs. No network: the host is a stand-in that answers as the store's
 * S3-compatible API does.
 */
import { createHash, createHmac } from "node:crypto";

import { ACCOUNT, checker, isolate, jpeg } from "./instagram-fixtures.mjs";

isolate("ig-cleanup");
const { rawDb } = await import("../src/memory/store.ts");
const q = await import("../src/instagram/queue.ts");
const social = await import("../src/social/queue.ts");
const m = await import("../src/instagram/media.ts");
const rules = await import("../src/instagram/rules.ts");
const { check, done } = checker(90);

const STORE = { access_key_id: "AKIDEXAMPLE", bucket: "example-media", endpoint: "https://0123abcd.store.example.test", public_base: "https://media.example.test", secret_access_key: "not-a-real-secret" };
const NOW = new Date("2026-12-23T15:00:00.000Z");
const DAY = 86_400_000;
const ago = (days) => new Date(NOW.getTime() - days * DAY).toISOString();
const hex = (n) => createHash("sha256").update(`file ${n}`).digest("hex");
const key = (n, ext = "jpg") => `uploads/${hex(n)}.${ext}`;
const url = (k) => `https://media.example.test/${k}`;
const file = (n, days, o = {}) => ({ key: key(n, o.ext), lastModified: days == null ? null : ago(days), size: o.size ?? 1024 * 1024 });
const ref = (o) => ({ expiresAt: ago(0), label: "Instagram row", publishedAt: null, sha256s: [], status: "pending", urls: [], ...o });
const ON = { mediaCleanup: { delete: true, enabled: true } };
const DRY = { mediaCleanup: { enabled: true } };
/** A stand-in for "this database uploaded every file in the bucket", for the checks that are about something else. */
const ALL = () => ({ has: () => true });

/**
 * The store. `files` is what the bucket holds; a listing is paged `pageSize` at a time. Every request is recorded.
 * `fail` maps "GET" or "DELETE" (or "GET 2" for the second page) to a status to answer with instead.
 */
const host = (files, o = {}) => {
  const f = async (address, init) => {
    const u = new URL(address);
    f.calls.push({ headers: init.headers, method: init.method, url: address });
    if (init.method === "GET") {
      const start = Number(u.searchParams.get("continuation-token") ?? 0);
      const page = start / (o.pageSize ?? 1000) + 1;
      const status = o.fail?.[`GET ${page}`] ?? o.fail?.GET;
      if (status) return { ok: false, status, text: async () => "<Error/>" };
      if (o.notXml) return { ok: true, status: 200, text: async () => "<html>a login page</html>" };
      const slice = f.files.slice(start, start + (o.pageSize ?? 1000));
      const more = start + slice.length < f.files.length;
      const body = slice
        .map((x) => `<Contents><Key>${x.key.replace(/&/g, "&amp;")}</Key>${x.lastModified ? `<LastModified>${x.lastModified}</LastModified>` : ""}<ETag>&quot;e&quot;</ETag><Size>${x.size}</Size></Contents>`)
        .join("");
      return { ok: true, status: 200, text: async () => `<?xml version="1.0"?><ListBucketResult><Name>example-media</Name>${body}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + slice.length}</NextContinuationToken>` : ""}</ListBucketResult>` };
    }
    if (init.method === "PUT") {
      f.files.push({ key: decodeURIComponent(u.pathname.replace("/example-media/", "")), lastModified: NOW.toISOString(), size: init.body.length });
      return { ok: true, status: 200, text: async () => "" };
    }
    if (init.method === "DELETE") {
      if (o.fail?.DELETE) return { ok: false, status: o.fail.DELETE, text: async () => "" };
      const name = decodeURIComponent(u.pathname.replace("/example-media/", ""));
      const had = f.files.some((x) => x.key === name);
      f.files = f.files.filter((x) => x.key !== name);
      return { ok: had, status: had ? 204 : 404, text: async () => "" };
    }
    return { ok: false, status: 405, text: async () => "" };
  };
  f.calls = [];
  f.files = [...files];
  f.count = (method) => f.calls.filter((c) => c.method === method).length;
  return f;
};

console.log("\ninstagram: cleaning up hosted files\n");

console.log("the switch");
{
  check("no section: off", m.cleanupMode({}), "off");
  check("enabled alone: a dry run", m.cleanupMode(DRY), "dry");
  check("delete without enabled: still off", m.cleanupMode({ mediaCleanup: { delete: true, enabled: false } }), "off");
  check('delete as the word "true": still a dry run', m.cleanupMode({ mediaCleanup: { delete: "true", enabled: true } }), "dry");
  check("both exactly true: live", m.cleanupMode(ON), "live");
  const f = host([file(1, 30)]);
  check("off makes no request and reports nothing", [await m.sweepUploads({}, { fetch: f, now: NOW, recorded: ALL, refs: () => [], store: STORE }), f.calls.length, m.lastCleanup()], [null, 0, null]);
}

console.log("\nthe two new requests, signed as the upload is");
{
  // The scheme, written out again here so the module is checked against the specification and not against itself.
  const sigv4 = (method, pathName, query, extra = {}) => {
    const sha = (v) => createHash("sha256").update(v).digest("hex");
    const mac = (k, v) => createHmac("sha256", k).update(v).digest();
    const signed = { ...extra, host: "0123abcd.store.example.test", "x-amz-content-sha256": sha(""), "x-amz-date": "20261223T150000Z" };
    const names = Object.keys(signed).sort();
    const canonical = [method, pathName, query, ...names.map((n) => `${n}:${signed[n]}`), "", names.join(";"), sha("")].join("\n");
    const toSign = ["AWS4-HMAC-SHA256", "20261223T150000Z", "20261223/auto/s3/aws4_request", sha(canonical)].join("\n");
    const k = mac(mac(mac(mac(`AWS4${STORE.secret_access_key}`, "20261223"), "auto"), "s3"), "aws4_request");
    return createHmac("sha256", k).update(toSign).digest("hex");
  };
  const sig = (r) => /Signature=([0-9a-f]{64})$/.exec(r.headers.Authorization)?.[1];
  const list = m.signList(STORE, NOW);
  check("a listing asks for the uploads folder and nothing wider", list.url, "https://0123abcd.store.example.test/example-media?list-type=2&prefix=uploads%2F");
  check("its signature is the scheme's, over the sorted query", sig(list), sigv4("GET", "/example-media", "list-type=2&prefix=uploads%2F"));
  const next = m.signList(STORE, NOW, "a+b/c=(1)");
  check("a continuation token is encoded strictly and sorted first", next.url.split("?")[1], "continuation-token=a%2Bb%2Fc%3D%281%29&list-type=2&prefix=uploads%2F");
  check("and signed that way", sig(next), sigv4("GET", "/example-media", "continuation-token=a%2Bb%2Fc%3D%281%29&list-type=2&prefix=uploads%2F"));
  const del = m.signDelete(STORE, key(1), NOW);
  check("a delete names one object", del.url, `https://0123abcd.store.example.test/example-media/${key(1)}`);
  check("its signature is the scheme's, over an empty body", [sig(del), del.headers["x-amz-content-sha256"]], [sigv4("DELETE", `/example-media/${key(1)}`, ""), createHash("sha256").update("").digest("hex")]);
  check("the secret is in neither request", JSON.stringify([list, del]).includes(STORE.secret_access_key), false);
  check("the upload still signs as it did", /SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date/.test(m.signPut(STORE, key(1), Buffer.from("x"), NOW).headers.Authorization), true);
}

console.log("\nwhich file may go");
{
  // Unless a check says otherwise, the file is one this database uploaded.
  const judge = (f, refs, uploadedHere = true) => m.judge(f, refs, new Set(uploadedHere ? [f.key] : []), STORE.public_base, NOW);
  check("seven days is the number", rules.MEDIA_KEEP_DAYS, 7);
  check("a name the uploader did not make is never touched", [judge({ key: "uploads/notes.txt", lastModified: ago(400), size: 1 }, []), judge({ key: "kit/poster.jpg", lastModified: ago(400), size: 1 }, [])].map((v) => v.action), ["keep", "keep"]);
  check("nor one that only looks close", judge({ key: `uploads/${hex(1)}.png`, lastModified: ago(400), size: 1 }, []).why, "not a file this host uploaded");
  check("no post names it, six days old: kept, the editor may not have saved yet", judge(file(1, 6), []), { action: "keep", why: "uploaded less than 7 days ago" });
  check("no post names it, eight days old: may go", judge(file(1, 8), []), { action: "delete", why: "no post names it" });
  check("no post names it and this database did not upload it: kept however old", judge(file(1, 400), [], false), { action: "keep", why: "no post here names it and it was not uploaded from this database" });
  check("a finished post here names it, though it was uploaded elsewhere: may go", judge(file(1, 60), [ref({ publishedAt: ago(30), sha256s: [hex(1)], status: "published" })], false).action, "delete");
  check("no upload date from the host: kept", judge(file(1, null), []).action, "keep");
  check("a date that is not a date: kept", judge({ ...file(1, 8), lastModified: "last Tuesday" }, []).action, "keep");

  for (const status of ["pending", "container", "publishing"]) {
    check(`a ${status} row holds a file however old`, judge(file(1, 400), [ref({ sha256s: [hex(1)], status })]).action, "keep");
  }
  check("held by its address alone, when the digest is not on the row", judge(file(1, 400), [ref({ urls: [url(key(1))] })]).why, "Instagram row is pending and still needs it");
  check("a row that names another file holds nothing", judge(file(1, 400), [ref({ sha256s: [hex(2)], urls: [url(key(2))] })]).action, "delete");
  check("a status this code does not know holds it", judge(file(1, 400), [ref({ sha256s: [hex(1)], status: "paused" })]).action, "keep");

  const posted = (days) => ref({ publishedAt: ago(days), sha256s: [hex(1)], status: "published" });
  check("posted six days ago: kept", judge(file(1, 60), [posted(6)]).why, "Instagram row finished less than 7 days ago");
  check("posted eight days ago: may go, and the reason names the post", judge(file(1, 60), [posted(8)]), { action: "delete", why: "Instagram row finished more than 7 days ago" });
  check("posted, with no date recorded: kept", judge(file(1, 60), [ref({ publishedAt: null, sha256s: [hex(1)], status: "published" })]).action, "keep");
  check("posted long ago but uploaded again this week: kept", judge(file(1, 2), [posted(60)]).action, "keep");
  check("skipped, its window closed six days ago: kept", judge(file(1, 60), [ref({ expiresAt: ago(6), sha256s: [hex(1)], status: "skipped" })]).action, "keep");
  check("failed, its window closed eight days ago: may go", judge(file(1, 60), [ref({ expiresAt: ago(8), sha256s: [hex(1)], status: "failed" })]).action, "delete");
  check("skipped early, its window still open: kept", judge(file(1, 60), [ref({ expiresAt: ago(-3), sha256s: [hex(1)], status: "skipped" })]).action, "keep");
  check("one old post and one waiting post share a file: kept", judge(file(1, 60), [posted(30), ref({ label: "Threads row", sha256s: [hex(1)] })]).why, "Threads row is pending and still needs it");
}

console.log("\nwhat each queue says it names");
{
  const ins = rawDb.prepare(
    `INSERT INTO instagram_posts (id, post_id, surface, account, caption, image_url, image_sha256, media_type, cover_url, cover_sha256, publish_at, publish_local, tz, expires_at, status, published_at, created, updated)
     VALUES (?, 'P', 'feed', ?, '', ?, ?, 'video', ?, ?, '2026-12-20T17:00:00.000Z', '2026-12-20 12:00', 'America/New_York', '2026-12-21T05:00:00.000Z', ?, ?, 'x', 'x')`,
  );
  ins.run("reel", ACCOUNT, url(key(1, "mp4")), hex(1), url(key(2)), hex(2), "pending", null);
  ins.run("posted", ACCOUNT, url(key(3)), hex(3), null, null, "published", ago(30));
  rawDb
    .prepare(
      `INSERT INTO social_posts (id, platform, post_id, account, image_url, image_sha256, publish_at, publish_local, tz, expires_at, status, created, updated)
       VALUES ('thread', 'threads', 'P', ?, ?, ?, '2026-12-30T17:00:00.000Z', '2026-12-30 12:00', 'America/New_York', '2026-12-31T05:00:00.000Z', 'pending', 'x', 'x')`,
    )
    .run(ACCOUNT, url(key(4)), hex(4));
  const reel = q.uploadRefs().find((r) => r.label === "Instagram reel");
  check("a Reel names its video and its cover, by address and by digest", [reel.sha256s, reel.urls, reel.status], [[hex(1), hex(2)], [url(key(1, "mp4")), url(key(2))], "pending"]);
  check("a posted row says when", q.uploadRefs().find((r) => r.label === "Instagram posted").publishedAt, ago(30));
  check("the Bluesky and Threads queue answers in the same shape", social.uploadRefs(), [{ expiresAt: "2026-12-31T05:00:00.000Z", label: "Threads thread", publishedAt: null, sha256s: [hex(4)], status: "pending", urls: [url(key(4))] }]);

  // With no stand-in for the rows, a pass reads both real tables.
  // File 5 was uploaded from this database and no post names it. File 6 is just as old and just as unnamed, and
  // this database knows nothing about it.
  const record = rawDb.prepare("INSERT INTO hosted_uploads (key, uploaded_at) VALUES (?, ?)");
  record.run(key(5), ago(60));
  const f = host([file(1, 60, { ext: "mp4" }), file(2, 60), file(3, 60), file(4, 60), file(5, 60), file(6, 60)]);
  const lines = [];
  const r = await m.sweepUploads(ON, { fetch: f, log: (l) => lines.push(l), now: NOW, store: STORE });
  check("a waiting Reel keeps its video", r.items[0], { key: key(1, "mp4"), size: 1048576, action: "keep", why: "Instagram reel is pending and still needs it" });
  check("and its cover, which no other column names", r.items[1].why, "Instagram reel is pending and still needs it");
  check("a waiting Threads post keeps its picture", r.items[3].why, "Threads thread is pending and still needs it");
  check("the long-posted picture and this database's own orphan go, and nothing else", [r.removed, f.files.map((x) => x.key)], [[key(3), key(5)], [key(1, "mp4"), key(2), key(4), key(6)]]);
  check("a file this database never uploaded is left, and the list says why", r.items[5].why, "no post here names it and it was not uploaded from this database");
  check("the record of a removed file goes with it", rawDb.prepare("SELECT count(*) AS n FROM hosted_uploads").get().n, 0);
  check("each removal is logged with its reason", lines, [`[media] removed ${key(3)} (Instagram posted finished more than 7 days ago)`, `[media] removed ${key(5)} (no post names it)`]);
  check("the screens' sentence", m.cleanupLine(r), "Cleanup: removed 2 hosted files (2.0 MB) on 2026-12-23.");

  // The editor's upload is what writes the record.
  const up = await m.uploadImage(jpeg(1080, 1350, 9), "feed", { fetch: f, now: NOW, store: STORE });
  const mine = `uploads/${up.sha256}.jpg`;
  check("an upload is recorded in this database", [up.ok, rawDb.prepare("SELECT key, uploaded_at FROM hosted_uploads").all()], [true, [{ key: mine, uploaded_at: NOW.toISOString() }]]);
  const sameDay = await m.sweepUploads(ON, { fetch: f, log: () => {}, now: NOW, store: STORE });
  check("unsaved and new: it stays", [sameDay.removed, sameDay.items.at(-1).why], [[], "uploaded less than 7 days ago"]);
  const later = await m.sweepUploads(ON, { fetch: f, log: () => {}, now: new Date(NOW.getTime() + 8 * DAY), store: STORE });
  check("still unsaved eight days on: it goes, and only it", [later.removed, f.files.map((x) => x.key)], [[mine], [key(1, "mp4"), key(2), key(4), key(6)]]);
  const refused = await m.uploadImage(jpeg(1080, 1350, 8), "feed", { fetch: async () => ({ ok: false, status: 403, text: async () => "" }), now: NOW, store: STORE });
  check("an upload the host refused is not recorded", [refused.ok, rawDb.prepare("SELECT count(*) AS n FROM hosted_uploads").get().n], [false, 0]);
  rawDb.exec("DROP TABLE social_posts");
  const broken = host([file(5, 60)]);
  const stopped = await m.sweepUploads(ON, { fetch: broken, now: NOW, store: STORE });
  check("a queue that cannot be read: nothing is listed, nothing is removed", [stopped.problem, broken.calls.length], ["the queues could not be read, so nothing was removed", 0]);
}

console.log("\nthe listing");
{
  const many = Array.from({ length: 5 }, (_, i) => file(i, 30));
  const f = host([...many, { key: "uploads/a&b.jpg", lastModified: ago(30), size: 7 }], { pageSize: 2 });
  const got = await m.listUploads({ fetch: f, now: NOW, store: STORE });
  check("every page is read and joined", [got.ok, got.files.length, got.truncated, f.count("GET")], [true, 6, false, 3]);
  check("each file's name, date and size", got.files[0], { key: key(0), lastModified: ago(30), size: 1048576 });
  check("a name with an entity in it is read as the name", got.files[5].key, "uploads/a&b.jpg");
  check("the second page was asked for by the first's token", new URL(f.calls[1].url).searchParams.get("continuation-token"), "2");
  const capped = host(Array.from({ length: rules.MEDIA_LIST_MAX_PAGES + 2 }, (_, i) => file(i, 30)), { pageSize: 1 });
  const partial = await m.listUploads({ fetch: capped, now: NOW, store: STORE });
  check("the page cap stops it, and it says there is more", [partial.files.length, partial.truncated, capped.count("GET")], [rules.MEDIA_LIST_MAX_PAGES, true, rules.MEDIA_LIST_MAX_PAGES]);
  const refused = await m.listUploads({ fetch: host(many, { fail: { GET: 403 } }), now: NOW, store: STORE });
  check("a refusal says what it most likely means", refused, { ok: false, reason: "the image host refused the listing (HTTP 403): the storage key may not be allowed to list this bucket" });
  const half = await m.listUploads({ fetch: host(many, { fail: { "GET 2": 500 }, pageSize: 2 }), now: NOW, store: STORE });
  check("a second page that fails fails the whole listing", half, { ok: false, reason: "the image host refused the listing (HTTP 500)" });
  check("an answer that is not a listing is not read as an empty bucket", (await m.listUploads({ fetch: host(many, { notXml: true }), now: NOW, store: STORE })).ok, false);
  const down = await m.listUploads({ fetch: async () => { throw new TypeError("fetch failed: secret-host"); }, now: NOW, store: STORE });
  check("a host that cannot be reached says so without the error's text", down, { ok: false, reason: "the image host could not be reached: TypeError" });
  check("no credential file: nothing to list", (await m.listUploads({ fetch: f, now: NOW, store: null })).ok, false);
}

console.log("\none delete");
{
  const f = host([file(1, 30)]);
  const other = await m.deleteUpload("kit/poster.jpg", { fetch: f, now: NOW, store: STORE });
  check("a name the uploader did not make is refused before any request", [other, f.calls.length], [{ ok: false, reason: "not a file this host uploaded" }, 0]);
  check("so is a path that climbs out", (await m.deleteUpload(`uploads/../${hex(1)}.jpg`, { fetch: f, now: NOW, store: STORE })).ok, false);
  check("an uploaded file is deleted", [await m.deleteUpload(key(1), { fetch: f, now: NOW, store: STORE }), f.files.length, f.calls[0].method], [{ ok: true }, 0, "DELETE"]);
  check("already gone is not a failure", await m.deleteUpload(key(1), { fetch: f, now: NOW, store: STORE }), { ok: true });
  const refused = await m.deleteUpload(key(1), { fetch: host([file(1, 30)], { fail: { DELETE: 403 } }), now: NOW, store: STORE });
  check("a refusal says the key may not be allowed to delete", refused.reason, "the image host refused the delete (HTTP 403): the storage key may not be allowed to delete in this bucket");
}

console.log("\na pass");
{
  const bucket = () => [file(1, 30), file(2, 3), file(3, 30), { key: "uploads/readme.txt", lastModified: ago(900), size: 10 }];
  const refs = () => [ref({ label: "Instagram waiting", sha256s: [hex(3)] })];

  const dryHost = host(bucket());
  const said = [];
  const dry = await m.sweepUploads(DRY, { fetch: dryHost, log: (l) => said.push(l), now: NOW, recorded: ALL, refs, store: STORE });
  check("a dry run lists and decides", dry.items.map((i) => i.action), ["delete", "keep", "keep", "keep"]);
  check("and sends no delete, and removes nothing", [dryHost.count("DELETE"), dryHost.files.length, dry.removed], [0, 4, []]);
  check("it says what it would remove", said, [`[media] dry run: would remove ${key(1)} (no post names it)`]);
  check("in the screens' sentence too", m.cleanupLine(dry), "Cleanup dry run: 1 hosted file (1.0 MB) of 4 would be removed. Nothing is deleted until policy.json sets mediaCleanup.delete to true.");
  await m.sweepUploads(DRY, { fetch: dryHost, log: (l) => said.push(l), now: NOW, recorded: ALL, refs, store: STORE });
  check("the same list the next day is not said again", said.length, 1);
  check("the last pass is what the screens are given", m.lastCleanup()?.mode, "dry");
  const none = await m.sweepUploads(DRY, { fetch: host([file(2, 3)]), log: () => {}, now: NOW, recorded: ALL, refs, store: STORE });
  check("a dry run with nothing to remove says so", m.cleanupLine(none), "Cleanup dry run: nothing to remove among 1 hosted file.");

  const liveHost = host(bucket());
  const live = await m.sweepUploads(ON, { fetch: liveHost, log: () => {}, now: NOW, recorded: ALL, refs, store: STORE });
  check("live removes the one old orphan", [live.removed, liveHost.count("DELETE")], [[key(1)], 1]);
  check("and leaves the new upload, the waiting post's file and the stranger", liveHost.files.map((x) => x.key), [key(2), key(3), "uploads/readme.txt"]);
  const quiet = await m.sweepUploads(ON, { fetch: liveHost, log: () => {}, now: NOW, recorded: ALL, refs, store: STORE });
  check("a second pass finds nothing to do", [quiet.removed, m.cleanupLine(quiet)], [[], "Cleanup: nothing to remove among 3 hosted files on 2026-12-23."]);

  const failHost = host(bucket(), { fail: { GET: 403 } });
  const noList = await m.sweepUploads(ON, { fetch: failHost, log: () => {}, now: NOW, recorded: ALL, refs, store: STORE });
  check("a listing that fails removes nothing", [noList.items, failHost.count("DELETE"), /^Cleanup of hosted files did not run: the image host refused the listing/.test(m.cleanupLine(noList))], [[], 0, true]);
  const noStore = await m.sweepUploads(ON, { fetch: failHost, log: () => {}, now: NOW, recorded: ALL, refs, store: null });
  check("no credential file: it says so and asks the host nothing", [noStore.problem, failHost.calls.length], ["no image hosting is set up on this machine", 1]);
  const unread = host(bucket());
  const threw = await m.sweepUploads(ON, { fetch: unread, log: () => {}, now: NOW, recorded: ALL, refs: () => { throw new Error("database is locked"); }, store: STORE });
  check("rows that cannot be read: nothing is even listed", [threw.problem, unread.calls.length], ["the queues could not be read, so nothing was removed", 0]);

  // The editor saves a post that names the file after the listing was read and before the delete.
  let reads = 0;
  const lateRefs = () => (++reads > 1 ? [ref({ label: "Instagram just saved", sha256s: [hex(1)] })] : []);
  const raceHost = host([file(1, 30), file(4, 30)]);
  const race = await m.sweepUploads(ON, { fetch: raceHost, log: () => {}, now: NOW, recorded: ALL, refs: lateRefs, store: STORE });
  check("a post saved since the listing wins", [race.items[0], race.removed, raceHost.files.map((x) => x.key)], [{ key: key(1), size: 1048576, action: "keep", why: "Instagram just saved is pending and still needs it" }, [key(4)], [key(1)]]);
  let n = 0;
  const midway = () => { if (++n > 2) throw new Error("locked"); return []; };
  const stopHost = host([file(1, 30), file(4, 30), file(5, 30)]);
  const stopped = await m.sweepUploads(ON, { fetch: stopHost, log: () => {}, now: NOW, recorded: ALL, refs: midway, store: STORE });
  check("rows that stop reading part way: what is left is left", [stopped.removed, stopHost.files.length, stopped.problem], [[key(1)], 2, "the queues could not be read part way through, so the rest was left"]);

  // Another database: a development run on a temporary one, pointed at the same bucket by the same policy.json.
  const elsewhere = host([file(1, 400), file(4, 60), file(5, 8, { ext: "mp4" })]);
  const empty = await m.sweepUploads(ON, { fetch: elsewhere, log: () => {}, now: NOW, recorded: () => new Set(), refs: () => [], store: STORE });
  check("an empty database against a full bucket removes nothing", [empty.removed, elsewhere.count("DELETE"), elsewhere.files.length], [[], 0, 3]);
  check("and says there is nothing to remove", m.cleanupLine(empty), "Cleanup: nothing to remove among 3 hosted files on 2026-12-23.");
  const noRecord = host(bucket());
  const lost = await m.sweepUploads(ON, { fetch: noRecord, log: () => {}, now: NOW, recorded: () => { throw new Error("no such table"); }, refs, store: STORE });
  check("a record of uploads that cannot be read: nothing is even listed", [lost.problem, noRecord.calls.length], ["the queues could not be read, so nothing was removed", 0]);

  const lots = Array.from({ length: rules.MEDIA_SWEEP_MAX_DELETES + 3 }, (_, i) => file(100 + i, 30, { size: 2048 }));
  const capHost = host(lots);
  const capped = await m.sweepUploads(ON, { fetch: capHost, log: () => {}, now: NOW, recorded: ALL, refs: () => [], store: STORE });
  check("one pass removes at most its cap", [capped.removed.length, capHost.files.length], [rules.MEDIA_SWEEP_MAX_DELETES, 3]);
  check("and says the rest will follow", m.cleanupLine(capped), `Cleanup: removed ${rules.MEDIA_SWEEP_MAX_DELETES} hosted files (200 KB) on 2026-12-23. 3 more will go on a later pass.`);

  const denyHost = host([file(1, 30), file(4, 30)], { fail: { DELETE: 403 } });
  const denied = await m.sweepUploads(ON, { fetch: denyHost, log: () => {}, now: NOW, recorded: ALL, refs: () => [], store: STORE });
  check("a key that may not delete: nothing is lost and the reason is given once", [denied.removed, denied.failed.length, denyHost.files.length], [[], 2, 2]);
  check("in words a person can act on", m.cleanupLine(denied), "Cleanup: nothing to remove among 2 hosted files on 2026-12-23. 2 could not be removed: the image host refused the delete (HTTP 403): the storage key may not be allowed to delete in this bucket.");

  await m.sweepUploads({}, { fetch: denyHost, now: NOW, recorded: ALL, refs: () => [], store: STORE });
  check("switching it off clears what the screens were told", m.lastCleanup(), null);
}

done();
