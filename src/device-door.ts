/**
 * The device token: a narrow key for a handheld voice device (firmware/), and the door it comes in by
 * (PLAN-open-work section 21, ED2; built 2026-12-19).
 *
 * The device used to carry the dashboard token, which opens every route: approve an action, change a
 * trust dial, read a meeting. That is a lot to keep unencrypted in a thing that travels in a bag. The
 * device token opens only what a voice turn needs:
 *
 *   GET  /api/voice                         is voice set up
 *   POST /api/voice/listen|plan|speak       speech to text, what to say, text to speech
 *   POST /api/conversations                 start a thread (never inside a project)
 *   POST /api/conversations/:id/messages    say something in a thread this token started
 *   GET  /api/runs/:id/stream               hear the answer to a turn in such a thread
 *   POST /api/runs/:id/stop                 stop such a turn
 *
 * What a stolen one can still do is talk to the agent, as a person at the dashboard could: ask it
 * things and hear answers, which can include what its tools read. It cannot approve anything (that
 * stays on the iPhone), read another thread or run, or reach any other route. So the way out matters:
 * change DEVICE_TOKEN in .env and restart, and the old one is dead.
 *
 * The door: with DEVICE_PORT set the server also listens there, on loopback only, and that port takes
 * the device token and nothing else. It is the one to put behind Tailscale Funnel, so what the public
 * internet can reach is these eight routes and not the dashboard. Nothing here trusts a header to
 * tell public traffic from local: the port is the boundary.
 */

/** A token shorter than this is refused: behind Funnel every caller shares one address, so guesses cannot be limited per attacker. */
export const DEVICE_TOKEN_MIN = 32;

export type DeviceRoute = "conversation" | "message" | "run" | "voice";

/** Which kind of device route this is, or null when the device token does not open it. */
export const deviceRoute = (method: string, seg: readonly string[]): DeviceRoute | null => {
  if (seg[0] !== "api") return null;
  if (seg[1] === "voice") {
    if (method === "GET" && seg.length === 2) return "voice";
    if (method === "POST" && seg.length === 3 && ["listen", "plan", "speak"].includes(seg[2])) return "voice";
    return null;
  }
  if (seg[1] === "conversations" && method === "POST") {
    if (seg.length === 2) return "conversation";
    if (seg.length === 4 && seg[3] === "messages" && /^\d+$/.test(seg[2])) return "message";
    return null;
  }
  if (seg[1] === "runs" && seg.length === 4 && /^\d+$/.test(seg[2])) {
    if (method === "GET" && seg[3] === "stream") return "run";
    if (method === "POST" && seg[3] === "stop") return "run";
  }
  return null;
};

/** Why this device token cannot be used, or null when it can. An empty one is simply "off". */
export const deviceTokenProblem = (deviceToken: string, dashboardToken: string): null | string => {
  if (!deviceToken) return null;
  if (deviceToken.length < DEVICE_TOKEN_MIN) return `DEVICE_TOKEN is shorter than ${DEVICE_TOKEN_MIN} characters, so it is ignored`;
  if (deviceToken === dashboardToken) return "DEVICE_TOKEN is the same as DASHBOARD_TOKEN, which would make it a full key, so it is ignored";
  return null;
};

/**
 * The threads the device token started, so it can speak in and listen to those and no others.
 * In memory: after a restart the device's old thread is unknown, it gets the same 404 as for a
 * deleted one, and it starts a new thread, which its firmware already does on a 404.
 */
export const createDeviceThreads = (keep = 200) => {
  const ids = new Set<number>();
  return {
    add(id: number): void {
      ids.add(id);
      // Oldest out: a Set keeps insertion order.
      if (ids.size > keep) ids.delete(ids.values().next().value as number);
    },
    has: (id: unknown): boolean => typeof id === "number" && ids.has(id),
  };
};
