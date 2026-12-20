/**
 * The device token and the device door, over real HTTP against a real server
 * (src/device-door.ts; PLAN-open-work section 21, ED2).
 *
 * A handheld voice device carries a token that opens the voice routes and the threads it started,
 * and nothing else. A second port, loopback only, takes that token and no other key: it is the one
 * put behind Tailscale Funnel, so this file is the list of what the public internet can and cannot do.
 *
 * Safe to run, like dashboard-auth.test.mjs: a throwaway database, free ports (never 8787), no model.
 * No message is ever sent with words in it, so no run starts.
 * Run with `node test/device-door.test.mjs`.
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
let DOOR = await freePort();
while (DOOR === 8787 || DOOR === PORT) DOOR = await freePort();
const DASH = "night-owl-radio-test-token";
const DEVICE = "paper-lantern-device-token-0123456789";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-door-${process.pid}-${Date.now()}.db`);
process.env.DASHBOARD_PORT = String(PORT);
process.env.DASHBOARD_HOST = "127.0.0.1";
process.env.DASHBOARD_TOKEN = DASH;
process.env.DEVICE_TOKEN = DEVICE;
process.env.DEVICE_PORT = String(DOOR);
process.env.APNS_KEY_PATH = "";

await import("../src/server.ts");
const { deviceRoute, deviceTokenProblem, createDeviceThreads } = await import("../src/device-door.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(74)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const main = `http://127.0.0.1:${PORT}`;
const door = `http://127.0.0.1:${DOOR}`;
/** The status, and the JSON body when there is one. Streams stay open, so the request is aborted once the head is in. */
const call = async (base, method, route, { device, dash, body = "{}", host } = {}) => {
  const ac = new AbortController();
  const res = await fetch(base + route, {
    headers: {
      "Content-Type": "application/json",
      ...(device ? { "X-Device-Token": device } : {}),
      ...(dash ? { "X-Dashboard-Token": dash } : {}),
      ...(host ? { Host: host } : {}),
    },
    method,
    signal: ac.signal,
    ...(method === "POST" ? { body } : {}),
  });
  const json = res.headers.get("content-type")?.includes("json") ? await res.json().catch(() => null) : null;
  ac.abort();
  return { json, status: res.status };
};
const status = async (...args) => (await call(...args)).status;

// Both ports open a moment after the import returns. Wait for each to accept a connection, not for a guessed time.
const accepts = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
for (const port of [PORT, DOOR]) while (!(await accepts(port))) await new Promise((r) => setImmediate(r));

console.log("The door takes the device token and nothing else");
check("no token", await status(door, "GET", "/api/voice"), 401);
check("the dashboard token alone", await status(door, "GET", "/api/voice", { dash: DASH }), 401);
check("a wrong device token", await status(door, "GET", "/api/voice", { device: DEVICE.replace("paper", "glass") }), 401);
check("the dashboard token offered as a device token", await status(door, "GET", "/api/voice", { device: DASH }), 401);
check("the device token opens GET /api/voice", await status(door, "GET", "/api/voice", { device: DEVICE }), 200);

console.log("\nThrough the door, only the voice routes");
for (const [method, route] of [
  ["GET", "/api/status"],
  ["GET", "/api/settings"],
  ["GET", "/api/modes"],
  ["POST", "/api/modes/checkin"],
  ["GET", "/api/confirmations"],
  ["POST", "/api/confirmations/1/approve"],
  ["GET", "/api/conversations"],
  ["GET", "/api/conversations/1"],
  ["GET", "/api/runs"],
  ["GET", "/api/runs/1"],
  ["GET", "/api/meetings"],
  ["POST", "/api/voice/timing"],
  ["GET", "/api/voice/timings"],
  ["POST", "/api/attachments"],
  ["POST", "/api/runs/1/star"],
  ["GET", "/"],
  ["GET", "/images/anything.png"],
]) {
  check(`${method} ${route} is refused`, await status(door, method, route, { device: DEVICE }), 403);
  // Adding the full key does not widen it: the door, and the device header, both narrow.
  check(`${method} ${route} with both tokens is still refused`, await status(door, method, route, { dash: DASH, device: DEVICE }), 403);
}
check("the dashboard shell is not served without a token either", await status(door, "GET", "/"), 401);

console.log("\nA device thread, and nobody else's");
const mine = await call(door, "POST", "/api/conversations", { body: JSON.stringify({ projectId: 7, title: "x" }), device: DEVICE });
check("the device starts a thread", mine.status, 200);
check("never inside a project", mine.json?.project_id ?? null, null);
const theirs = await call(main, "POST", "/api/conversations", { dash: DASH });
check("the dashboard starts another", theirs.status, 200);
// No words, so no run starts: 400 means the request got past the ownership check.
check("the device may speak in its own thread", await status(door, "POST", `/api/conversations/${mine.json.id}/messages`, { device: DEVICE }), 400);
check("not in the dashboard's", await status(door, "POST", `/api/conversations/${theirs.json.id}/messages`, { device: DEVICE }), 404);
check("not in one that does not exist", await status(door, "POST", "/api/conversations/99999/messages", { device: DEVICE }), 404);
check("a run that is not its own cannot be heard", await status(door, "GET", "/api/runs/1/stream?after=-1", { device: DEVICE }), 404);
check("or stopped", await status(door, "POST", "/api/runs/1/stop", { device: DEVICE }), 404);
check("a public Host name is not refused", await status(door, "GET", "/api/voice", { device: DEVICE, host: "mini.example.ts.net" }), 200);

console.log("\nOn the main port the device token is just as narrow");
check("it opens GET /api/voice", await status(main, "GET", "/api/voice", { device: DEVICE }), 200);
check("it does not open /api/status", await status(main, "GET", "/api/status", { device: DEVICE }), 403);
check("it is not a dashboard token", await status(main, "GET", "/api/status", { dash: DEVICE }), 401);
check("with the dashboard token alongside, still narrow", await status(main, "GET", "/api/status", { dash: DASH, device: DEVICE }), 403);
check("a wrong device token is not rescued by a right dashboard token", await status(main, "GET", "/api/voice", { dash: DASH, device: "x" }), 401);
check("the dashboard token still opens everything", await status(main, "GET", "/api/status", { dash: DASH }), 200);
check("and the device's thread", await status(main, "GET", `/api/conversations/${mine.json.id}`, { dash: DASH }), 200);

console.log("\nThe rules themselves");
check("a short token is refused", typeof deviceTokenProblem("short", DASH), "string");
check("the dashboard token as device token is refused", typeof deviceTokenProblem(DASH.padEnd(40, "x"), DASH.padEnd(40, "x")), "string");
check("a long, different one is fine", deviceTokenProblem(DEVICE, DASH), null);
check("an empty one is off, not a problem", deviceTokenProblem("", DASH), null);
check("DELETE on a thread is not a device route", deviceRoute("DELETE", ["api", "conversations", "3"]), null);
check("a non-numeric id is not a device route", deviceRoute("POST", ["api", "conversations", "3x", "messages"]), null);
check("GET on a stop is not a device route", deviceRoute("GET", ["api", "runs", "3", "stop"]), null);
const threads = createDeviceThreads(2);
threads.add(1);
threads.add(2);
threads.add(3);
check("the oldest thread is forgotten past the cap", [threads.has(1), threads.has(2), threads.has(3)], [false, true, true]);
check("undefined is owned by nobody", threads.has(undefined), false);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
