/**
 * The dashboard token, over real HTTP against a real server (M0.3, docs/PLAN-open-work.md section 22).
 *
 * The header opens every route. `?token=` opens only the GET routes a browser loads by itself,
 * where nothing can attach a header: an <img>, an <audio>, an EventSource. Before M0.3 the query
 * form opened everything, so a token copied out of an image URL (or put in a URL by a tool that
 * opened the dashboard, found 2026-12-13) could POST to the approval queue or the trust dials.
 *
 * The routes below are every place the web client puts the token in a URL (web/src/lib/api.ts:
 * runStreamUrl, meetingStreamUrl, meetingAudioUrl, attachmentUrl, and authedPath for a heads-up's
 * product photo). The iPhone and Mac apps always send the header. If the client grows another,
 * add it here and to `queryTokenAllowed` in src/server.ts, or it 401s after the next restart.
 *
 * Safe to run, like devices.test.mjs: a throwaway database, a free port (never 8787), no model.
 * Run with `node test/dashboard-auth.test.mjs`.
 */
import net from "node:net";
import os from "node:os";
import path from "node:path";

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

let PORT = await freePort();
while (PORT === 8787) PORT = await freePort();
const TOKEN = "night-owl-radio-test-token";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-auth-${process.pid}-${Date.now()}.db`);
process.env.DASHBOARD_PORT = String(PORT);
process.env.DASHBOARD_HOST = "127.0.0.1";
process.env.DASHBOARD_TOKEN = TOKEN;
process.env.APNS_KEY_PATH = "";

await import("../src/server.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const base = `http://127.0.0.1:${PORT}`;
/** The status only. Streams stay open, so the body is never read: the request is aborted once the head is in. */
const status = async (method, route, { header, query } = {}) => {
  const ac = new AbortController();
  const url = query === undefined ? route : `${route}${route.includes("?") ? "&" : "?"}token=${encodeURIComponent(query)}`;
  const res = await fetch(base + url, {
    headers: { "Content-Type": "application/json", ...(header ? { "X-Dashboard-Token": header } : {}) },
    method,
    signal: ac.signal,
    ...(method === "POST" ? { body: "{}" } : {}),
  });
  ac.abort();
  return res.status;
};

await new Promise((r) => setTimeout(r, 150));

// What the web client loads with `?token=` (web/src/lib/api.ts). On a fresh database each is a 404
// or an open stream; what matters is that it is not a 401, and that the same URL without a token is.
const media = [
  "/api/runs/1/stream?after=-1",
  "/api/meetings/stream?after=-1",
  "/api/meetings/1/audio",
  "/api/attachments/1",
  "/api/headsups/images/1",
];

console.log("\n?token= opens the media and stream routes the web client needs it for\n");
for (const route of media) {
  check(`no token: GET ${route}`, await status("GET", route), 401);
  check(`  ?token= is accepted`, (await status("GET", route, { query: TOKEN })) !== 401, true);
  check(`  the header is accepted`, (await status("GET", route, { header: TOKEN })) !== 401, true);
  check(`  a wrong ?token= is refused`, await status("GET", route, { query: "nope" }), 401);
}

console.log("\n...and nothing else\n");
for (const route of ["/api/settings", "/api/modes", "/api/status", "/api/confirmations", "/api/meetings", "/api/meetings/1", "/api/runs/1"])
  check(`?token= refused: GET ${route}`, await status("GET", route, { query: TOKEN }), 401);
for (const route of ["/api/modes/checkin", "/api/conversations", "/api/confirmations/1/approve", "/api/attachments", "/api/runs/1/stream", "/api/meetings/stream"])
  check(`?token= refused: POST ${route}`, await status("POST", route, { query: TOKEN }), 401);
// HEAD, DELETE and PATCH are not GET, even on a media route.
check("?token= refused: DELETE /api/meetings/1/audio", await status("DELETE", "/api/meetings/1/audio", { query: TOKEN }), 401);
check("?token= refused: HEAD /api/attachments/1", await status("HEAD", "/api/attachments/1", { query: TOKEN }), 401);
// A longer path that starts like a media route is not one.
check("?token= refused: GET /api/attachments/1/extra", await status("GET", "/api/attachments/1/extra", { query: TOKEN }), 401);
check("?token= refused: GET /api/headsups/images", await status("GET", "/api/headsups/images", { query: TOKEN }), 401);

console.log("\nthe header still opens everything\n");
check("header: GET /api/status", await status("GET", "/api/status", { header: TOKEN }), 200);
check("header: GET /api/modes", (await status("GET", "/api/modes", { header: TOKEN })) !== 401, true);
check("header: POST /api/conversations", await status("POST", "/api/conversations", { header: TOKEN }), 200);
// A wrong header is not rescued by a right query, or the narrowing would be one header away.
check("wrong header + right ?token= on a media route is refused", await status("GET", "/api/attachments/1", { header: "nope", query: TOKEN }), 401);

console.log("\na wrong token is refused, whatever its length\n");
const sameLength = TOKEN.slice(0, -1) + (TOKEN.at(-1) === "x" ? "y" : "x");
for (const [label, wrong] of [["same length", sameLength], ["shorter", TOKEN.slice(0, 5)], ["longer", `${TOKEN}x`], ["prefix of nothing", "x"]]) {
  check(`header, ${label}`, await status("GET", "/api/status", { header: wrong }), 401);
  check(`?token= on a media route, ${label}`, await status("GET", "/api/attachments/1", { query: wrong }), 401);
}
check("no token at all", await status("GET", "/api/status"), 401);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
