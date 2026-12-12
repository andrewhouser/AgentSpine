/**
 * The Threads access token: the only file that knows where it lives (docs/SOCIAL.md).
 *
 * A long-lived Threads user token lasts 60 days and can be refreshed for another 60 once it is a
 * day old ("Long-Lived Access Tokens", Threads API). The tick refreshes it well before the end
 * (rules.THREADS_REFRESH_AFTER_DAYS), so one stored by hand keeps working; `tokenState` lets the
 * tick warn when the refresh keeps failing and the end is near.
 *
 * Same handling as the Instagram token: outside the repo, mode 0600, never in policy.json, the
 * database, an error message or a log line. Callers get the bearer string and nothing else.
 */
import fs from "node:fs";
import path from "node:path";
import { THREADS_TOKEN_PATH } from "../config.ts";

export interface StoredToken {
  access_token: string;
  /** ISO. Set from the refresh answer's expires_in, or 60 days from storing. */
  expires_at: null | string;
  /** When this token was stored or last refreshed, ISO. */
  obtained_at: string;
  user_id?: string;
  username?: string;
}

export const readThreadsToken = (): null | StoredToken => {
  try {
    const t = JSON.parse(fs.readFileSync(THREADS_TOKEN_PATH, "utf8")) as StoredToken;
    return typeof t?.access_token === "string" && t.access_token ? t : null;
  } catch {
    return null;
  }
};

export const saveThreadsToken = (t: StoredToken): void => {
  fs.mkdirSync(path.dirname(THREADS_TOKEN_PATH), { recursive: true });
  fs.writeFileSync(THREADS_TOKEN_PATH, JSON.stringify(t, null, 2), { mode: 0o600 });
  fs.chmodSync(THREADS_TOKEN_PATH, 0o600);
};

export interface TokenState {
  ageDays: null | number;
  daysLeft: null | number;
  expired: boolean;
  present: boolean;
  username: null | string;
}

export const tokenState = (now: Date = new Date()): TokenState => {
  const t = readThreadsToken();
  if (!t) return { ageDays: null, daysLeft: null, expired: false, present: false, username: null };
  const expires = t.expires_at ? Date.parse(t.expires_at) : NaN;
  const obtained = Date.parse(t.obtained_at);
  return {
    ageDays: Number.isNaN(obtained) ? null : Math.floor((now.getTime() - obtained) / 86_400_000),
    daysLeft: Number.isNaN(expires) ? null : Math.floor((expires - now.getTime()) / 86_400_000),
    expired: !Number.isNaN(expires) && expires <= now.getTime(),
    present: true,
    username: t.username ?? null,
  };
};

/** The bearer string for a request, or null when there is none or it has run out. */
export const bearer = (now: Date = new Date()): null | string => {
  const t = readThreadsToken();
  if (!t) return null;
  if (t.expires_at && Date.parse(t.expires_at) <= now.getTime()) return null;
  return t.access_token;
};
