/**
 * Keeping a Bluesky session open without spending the login limit (docs/SOCIAL.md).
 *
 * Opening a session is limited to 30 per 5 minutes and 300 a day per handle, and the runner
 * ticks every minute. So the session lives in the 0600 credentials file: its access token is
 * reused while it is young, refreshed with the refresh token when it is not, and a new session is
 * opened with the app password only when the refresh is refused. Nothing logs in until a row is
 * actually due, so a quiet queue makes no calls at all.
 *
 * This is the one module that writes the credentials file (test/architecture.test.mjs).
 */
import { createBlueskyClient, isAuthError } from "./api.ts";
import type { BlueskyClient, Session } from "./api.ts";
import { readSession, saveSession } from "./token.ts";

/** An access token this young is used as it is. Bluesky's last a couple of hours; an hour leaves room. */
const REUSE_MS = 60 * 60_000;

const clean = (s: unknown): string => String(s ?? "").replace(/^@/, "").trim().toLowerCase();
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

const keep = (s: Session, appPassword: string, obtainedAt: string, now: Date): void =>
  saveSession({
    access_jwt: s.accessJwt,
    app_password: appPassword,
    did: s.did,
    handle: s.handle,
    obtained_at: obtainedAt,
    refresh_jwt: s.refreshJwt,
    session_at: now.toISOString(),
  });

/**
 * Store an app password after proving it opens a session for the handle the policy names. Called
 * only by the CLI (`npm run bluesky -- token`), never by a tool. A mismatch stores nothing.
 */
export const storeAppPassword = async (
  appPassword: string,
  wantHandle: string,
  o: { client?: BlueskyClient; now?: Date } = {},
): Promise<{ ok: false; reason: string } | { did: string; ok: true; username: string }> => {
  const password = appPassword.trim();
  const want = clean(wantHandle);
  if (!password) return { ok: false, reason: "no app password was given" };
  if (!want) return { ok: false, reason: 'policy.json names no "bluesky.account" to check it against' };
  // An account password has no dashes in this pattern; an app password always does. Refusing the
  // wrong kind keeps the account's real password off disk.
  if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(password)) {
    return { ok: false, reason: "that is not an app password (xxxx-xxxx-xxxx-xxxx); make one in Bluesky under Settings > Privacy and security > App passwords" };
  }
  const now = o.now ?? new Date();
  const client = o.client ?? createBlueskyClient();
  try {
    const s = await client.createSession(want, password);
    if (clean(s.handle) !== want) return { ok: false, reason: `that app password is for @${s.handle}, not @${want}; nothing was stored` };
    keep(s, password, now.toISOString(), now);
    return { did: s.did, ok: true, username: s.handle };
  } catch (e) {
    return { ok: false, reason: `could not open a session (${errText(e)}); nothing was stored` };
  }
};

export interface Authed {
  accessJwt: string;
  did: string;
  handle: string;
}

/** A usable access token: the stored one if young, else refreshed, else a new session. Throws when none can be had. */
export const accessToken = async (o: { client?: BlueskyClient; force?: boolean; now?: Date } = {}): Promise<Authed> => {
  const stored = readSession();
  if (!stored) throw new Error("no Bluesky app password is stored (npm run bluesky -- token)");
  const now = o.now ?? new Date();
  const client = o.client ?? createBlueskyClient();
  const young = stored.session_at && now.getTime() - Date.parse(stored.session_at) < REUSE_MS;
  if (!o.force && stored.access_jwt && young) return { accessJwt: stored.access_jwt, did: stored.did, handle: stored.handle };
  if (stored.refresh_jwt) {
    try {
      const s = await client.refreshSession(stored.refresh_jwt);
      keep(s, stored.app_password, stored.obtained_at, now);
      return { accessJwt: s.accessJwt, did: s.did, handle: s.handle };
    } catch {
      /* the refresh token ran out or was revoked: open a new session below */
    }
  }
  const s = await client.createSession(stored.handle, stored.app_password);
  keep(s, stored.app_password, stored.obtained_at, now);
  return { accessJwt: s.accessJwt, did: s.did, handle: s.handle };
};

/** Run `fn` with a token; if the token is refused, get a fresh one and run it once more. */
export const withAuth = async <T>(fn: (a: Authed) => Promise<T>, o: { client?: BlueskyClient; now?: Date } = {}): Promise<T> => {
  const a = await accessToken(o);
  try {
    return await fn(a);
  } catch (e) {
    // An auth refusal is a definite no (the request was not carried out), so asking again is safe.
    if (!isAuthError(e)) throw e;
    return fn(await accessToken({ ...o, force: true }));
  }
};
