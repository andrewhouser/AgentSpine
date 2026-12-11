/**
 * Hosting a picture chosen in the post editor (src/instagram/media.ts).
 *
 *   1. With no credential file there is no hosting, and the editor is told to take an address.
 *   2. Only a picture the queue would accept is uploaded: a refused one never leaves the machine.
 *   3. An object is named by its content, so the same bytes land on the same name and nothing is replaced.
 *   4. The request is a signed PUT to the one configured bucket. The secret is not in it.
 *   5. A refusal from the host passes on a status and nothing else.
 *
 * Run: node test/instagram-media.test.mjs. No network: the host is a stand-in. The signature itself was
 * checked against the real store when the feature was set up (docs/INSTAGRAM.md).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { checker, isolate, jpeg } from "./instagram-fixtures.mjs";

const root = isolate("ig-media");
const m = await import("../src/instagram/media.ts");
const { check, done } = checker(74);

const STORE = { access_key_id: "AKIDEXAMPLE", bucket: "example-media", endpoint: "https://0123abcd.store.example.test", public_base: "https://media.example.test", secret_access_key: "not-a-real-secret" };
const NOW = new Date("2026-12-11T20:00:00.000Z");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const calls = [];
const host = (status = 200) => async (url, init) => {
  calls.push({ init, url });
  return { ok: status >= 200 && status < 300, status, text: async () => `<Error><Message>echo of ${init.headers.Authorization}</Message></Error>` };
};
const deps = (status) => ({ fetch: host(status), now: NOW, store: STORE });

console.log("\ninstagram: hosting an editor's picture\n");

console.log("no credential file, no hosting");
{
  check("nothing is set up in a fresh install", [m.readStore(), m.mediaReady()], [null, false]);
  const r = await m.uploadImage(jpeg(1080, 1350, 1), "feed", { fetch: host(), now: NOW });
  check("an upload says to paste an address instead", [r.ok, /paste a public https address/.test(r.reason), calls.length], [false, true, 0]);
  fs.mkdirSync(path.join(root, "config"), { recursive: true });
  fs.writeFileSync(process.env.MEDIA_STORE_PATH, JSON.stringify({ ...STORE, secret_access_key: "" }));
  check("a file with a field missing is not a store", m.readStore(), null);
  fs.writeFileSync(process.env.MEDIA_STORE_PATH, JSON.stringify({ ...STORE, public_base: "http://media.example.test" }));
  check("nor is one whose public address is not https", m.readStore(), null);
  fs.writeFileSync(process.env.MEDIA_STORE_PATH, JSON.stringify(STORE));
  check("a complete file is", [m.mediaReady(), m.readStore().bucket], [true, "example-media"]);
}

console.log("\nonly a picture the queue would accept is uploaded");
{
  calls.length = 0;
  const notJpeg = await m.uploadImage(Buffer.from("PNG pretending"), "feed", deps());
  const wide = await m.uploadImage(jpeg(3000, 1000, 2), "feed", deps());
  const empty = await m.uploadImage(new Uint8Array(0), "feed", deps());
  check("not a JPEG: refused", [notJpeg.ok, /not a JPEG/.test(notJpeg.reason)], [false, true]);
  check("the wrong shape for the feed: refused", [wide.ok, /outside the feed's/.test(wide.reason)], [false, true]);
  check("nothing at all: refused", [empty.ok, empty.reason], [false, "no image was received"]);
  check("and none of them reached the host", calls.length, 0);
  const tall = await m.uploadImage(jpeg(1080, 1920, 3), "story", deps());
  check("a Story's 9:16 is fine as a Story", tall.ok, true);
}

console.log("\nthe upload");
{
  calls.length = 0;
  const pic = jpeg(1080, 1350, 4);
  const r = await m.uploadImage(pic, "feed", deps());
  const key = `uploads/${sha(pic)}.jpg`;
  check("the address is the public base plus a name made from the content", [r.ok, r.url, r.sha256], [true, `https://media.example.test/${key}`, sha(pic)]);
  check("it is one PUT to the configured bucket", [calls.length, calls[0].init.method, calls[0].url], [1, "PUT", `https://0123abcd.store.example.test/example-media/${key}`]);
  const h = calls[0].init.headers;
  check("sent as a JPEG that never changes", [h["content-type"], h["cache-control"]], ["image/jpeg", "public, max-age=31536000, immutable"]);
  check("the body's digest is declared", h["x-amz-content-sha256"], sha(pic));
  check("the signature names the key id, the day and the signed headers", /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261211\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/.test(h.Authorization), true);
  check("the secret is nowhere in the request", JSON.stringify(calls[0]).includes(STORE.secret_access_key), false);
  check("the host header is left to the client", "host" in h, false);
  const again = await m.uploadImage(pic, "feed", deps());
  check("the same picture lands on the same name", again.url, r.url);
  const other = await m.uploadImage(jpeg(1080, 1350, 5), "feed", deps());
  check("a different picture gets a different name", other.url === r.url, false);
}

console.log("\nthe signature");
{
  const body = jpeg(1080, 1350, 6);
  const a = m.signPut(STORE, "uploads/a.jpg", body, NOW);
  const sig = (p) => p.headers.Authorization.split("Signature=")[1];
  check("the same request signs the same way", sig(m.signPut(STORE, "uploads/a.jpg", body, NOW)), sig(a));
  check("a different key name, body, time or secret each changes it", [
    sig(m.signPut(STORE, "uploads/b.jpg", body, NOW)) === sig(a),
    sig(m.signPut(STORE, "uploads/a.jpg", jpeg(1080, 1350, 7), NOW)) === sig(a),
    sig(m.signPut(STORE, "uploads/a.jpg", body, new Date(NOW.getTime() + 1000))) === sig(a),
    sig(m.signPut({ ...STORE, secret_access_key: "another" }, "uploads/a.jpg", body, NOW)) === sig(a),
  ], [false, false, false, false]);
  check("the time is in the compact form the scheme wants", a.headers["x-amz-date"], "20261211T200000Z");
}

console.log("\nwhen the host says no");
{
  const refused = await m.uploadImage(jpeg(1080, 1350, 8), "feed", deps(403));
  check("the reason is the status alone, not the host's reply", [refused.ok, refused.reason], [false, "the image host refused the upload (HTTP 403)"]);
  const down = await m.uploadImage(jpeg(1080, 1350, 9), "feed", { fetch: async () => { throw new TypeError("fetch failed: secret-looking detail"); }, now: NOW, store: STORE });
  check("a host that cannot be reached says so without the error's text", [down.ok, down.reason], [false, "the image host could not be reached: TypeError"]);
}

done();
