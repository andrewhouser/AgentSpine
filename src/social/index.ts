/**
 * The Bluesky and Threads clock: what the server calls once a minute (docs/SOCIAL.md).
 *
 * With no enabled `bluesky` or `threads` section in policy.json this returns before it looks at
 * anything. Otherwise it runs one pass of each enabled platform's runner (a dry run unless
 * `publish` is exactly true) and keeps the Threads token fresh.
 */
import type { NotifyOpts } from "../notify.ts";
import type { Policy } from "../types.ts";
import { storeAppPassword, withAuth } from "../bluesky/session.ts";
import { sessionState } from "../bluesky/token.ts";
import { createThreadsClient } from "../threads/api.ts";
import type { ThreadsClient } from "../threads/api.ts";
import { bearer, readThreadsToken, saveThreadsToken, tokenState } from "../threads/token.ts";
import { modeOf, sweep } from "./runner.ts";
import type { SweepReport } from "./runner.ts";
import { PLATFORMS, THREADS_LIFETIME_MS, THREADS_REFRESH_AFTER_DAYS, TOKEN_WARN_DAYS } from "./rules.ts";
import type { Platform } from "./rules.ts";

export type NotifyFn = (title: string, body: string, opts: NotifyOpts) => Promise<unknown>;

const clean = (s: unknown): string => String(s ?? "").replace(/^@/, "").trim().toLowerCase();
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** Whether a credential is stored, for the "What can leave" page. */
export const hasCredential = (platform: Platform): boolean => (platform === "bluesky" ? sessionState() : tokenState()).present;

/** The stored credentials in one line, for a person. Never the secret. */
export const credentialLine = (platform: Platform, now: Date = new Date()): string => {
  if (platform === "bluesky") {
    const s = sessionState();
    return s.present ? `app password stored for @${s.handle}` : "none stored (npm run bluesky -- token)";
  }
  const t = tokenState(now);
  if (!t.present) return "none stored (npm run threads -- token)";
  if (t.expired) return "EXPIRED, generate a new one";
  return `stored${t.username ? ` for @${t.username}` : ""}${t.daysLeft != null ? `, ${t.daysLeft} day(s) left (refreshed automatically)` : ""}`;
};

/**
 * Store a Threads token a person generated, after proving it belongs to the account the policy
 * names. Called only by the CLI. A token for another account is refused and nothing is written.
 */
export const storeThreadsToken = async (
  accessToken: string,
  wantAccount: string,
  o: { client?: ThreadsClient; now?: Date } = {},
): Promise<{ ok: false; reason: string } | { ok: true; username: string }> => {
  const token = accessToken.trim();
  const want = clean(wantAccount);
  if (!token) return { ok: false, reason: "no token was given" };
  if (!want) return { ok: false, reason: 'policy.json names no "threads.account" to check the token against' };
  const now = o.now ?? new Date();
  const client = o.client ?? createThreadsClient({ token: () => token });
  try {
    const me = await client.me();
    if (clean(me.username) !== want) return { ok: false, reason: `that token is for @${me.username}, not @${want}; nothing was stored` };
    // The token generator does not say when its token ends. A long-lived one lasts 60 days, so
    // that is assumed; the first refresh replaces it with the date Meta gives.
    saveThreadsToken({ access_token: token, expires_at: new Date(now.getTime() + THREADS_LIFETIME_MS).toISOString(), obtained_at: now.toISOString(), user_id: me.userId, username: me.username });
    return { ok: true, username: me.username };
  } catch (e) {
    return { ok: false, reason: `could not verify the token (${errText(e)}); nothing was stored` };
  }
};

export { storeAppPassword };

/** Read-only check that the stored credentials work for the account the policy names. */
export const verify = async (platform: Platform, wantAccount: string): Promise<string> => {
  const want = clean(wantAccount);
  if (!want) throw new Error(`policy.json names no "${platform}.account"`);
  if (platform === "bluesky") {
    const s = sessionState();
    if (!s.present) throw new Error("no Bluesky app password is stored (npm run bluesky -- token)");
    if (clean(s.handle) !== want) throw new Error(`the stored app password is for @${s.handle}, not @${want}`);
    const a = await withAuth(async (x) => x);
    return `session works for @${a.handle} (${a.did})`;
  }
  const client = createThreadsClient({ token: () => bearer() });
  const me = await client.me();
  if (clean(me.username) !== want) throw new Error(`the stored token is for @${me.username}, not @${want}`);
  const l = await client.publishingLimit(me.userId);
  return `token works for @${me.username}; ${l.used} of ${l.total ?? "?"} posts used in the last 24 hours`;
};

/**
 * Refresh the Threads token once it is a week old, so it never reaches its 60 days, and warn
 * when the refresh keeps failing and the end is near. At most one refresh call a day.
 */
let lastRefreshTry = 0;
export const keepThreadsToken = async (notify: NotifyFn | undefined, now: Date, client?: ThreadsClient): Promise<null | string> => {
  const t = readThreadsToken();
  const st = tokenState(now);
  if (!t || st.expired) return null;
  if (st.ageDays != null && st.ageDays >= THREADS_REFRESH_AFTER_DAYS && now.getTime() - lastRefreshTry >= 86_400_000) {
    lastRefreshTry = now.getTime();
    try {
      const c = client ?? createThreadsClient({ token: () => bearer(now) });
      const r = await c.refreshToken();
      const lifetime = r.expiresInSeconds != null ? r.expiresInSeconds * 1000 : THREADS_LIFETIME_MS;
      saveThreadsToken({ ...t, access_token: r.accessToken, expires_at: new Date(now.getTime() + lifetime).toISOString(), obtained_at: now.toISOString() });
      return "refreshed the Threads token";
    } catch (e) {
      const left = tokenState(now).daysLeft;
      if (left != null && left <= TOKEN_WARN_DAYS) {
        await notify?.("Threads token running out", `The Threads token could not be refreshed (${errText(e)}) and has ${left} day(s) left. Generate a new one and store it with npm run threads -- token.`, {
          dedupeKey: `social:threads-expiry:${now.toISOString().slice(0, 10)}`,
          kind: "social",
          priority: 3,
          source: "tool",
        })?.catch(() => undefined);
      }
      return `could not refresh the Threads token: ${errText(e)}`;
    }
  }
  return null;
};

const lastLogged: Record<string, string> = {};

export const tick = async (deps: { notify: NotifyFn; now?: Date; policy: Policy }): Promise<SweepReport[]> => {
  const now = deps.now ?? new Date();
  const out: SweepReport[] = [];
  for (const platform of PLATFORMS) {
    if (modeOf(deps.policy, platform) === "off") continue;
    const report = await sweep({ notify: deps.notify, now, platform, policy: deps.policy });
    const text = report.actions.map((a) => `${a.id}: ${a.did}`).join("\n");
    if (text && (report.mode === "live" || text !== lastLogged[platform])) {
      for (const a of report.actions) console.log(`[${platform}] ${a.id}: ${a.did}`);
    }
    lastLogged[platform] = text;
    if (platform === "threads") {
      const did = await keepThreadsToken(deps.notify, now);
      if (did) console.log(`[threads] ${did}`);
    }
    out.push(report);
  }
  return out;
};
