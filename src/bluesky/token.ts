/**
 * The Bluesky credentials: the only file that knows where they live (docs/SOCIAL.md).
 *
 * Bluesky has no long-lived token to paste. An app password (Settings > Privacy and security >
 * App passwords) opens a session, which gives a short access JWT and a refresh JWT. Opening a
 * session is rate limited at 30 per 5 minutes and 300 a day per handle, so the session is kept
 * here and refreshed, and a new one is opened only when the refresh is refused. The app password
 * is kept for that last case. It can post as the account but cannot change its password, email
 * or app passwords, and it can be revoked on its own in Bluesky's settings.
 *
 * Same handling as the other tokens: outside the repo, mode 0600, never in policy.json, the
 * database, an error message or a log line.
 */
import fs from "node:fs";
import path from "node:path";
import { BLUESKY_TOKEN_PATH } from "../config.ts";

export interface StoredSession {
  access_jwt: null | string;
  app_password: string;
  did: string;
  handle: string;
  /** When the app password was stored, ISO. */
  obtained_at: string;
  refresh_jwt: null | string;
  /** When the session was last opened or refreshed, ISO. */
  session_at: null | string;
}

export const readSession = (): null | StoredSession => {
  try {
    const t = JSON.parse(fs.readFileSync(BLUESKY_TOKEN_PATH, "utf8")) as StoredSession;
    return typeof t?.app_password === "string" && t.app_password && typeof t.handle === "string" ? t : null;
  } catch {
    return null;
  }
};

export const saveSession = (t: StoredSession): void => {
  fs.mkdirSync(path.dirname(BLUESKY_TOKEN_PATH), { recursive: true });
  fs.writeFileSync(BLUESKY_TOKEN_PATH, JSON.stringify(t, null, 2), { mode: 0o600 });
  fs.chmodSync(BLUESKY_TOKEN_PATH, 0o600);
};

/** What can be said about the credentials without showing them. */
export const sessionState = (): { did: null | string; handle: null | string; present: boolean } => {
  const t = readSession();
  return t ? { did: t.did, handle: t.handle, present: true } : { did: null, handle: null, present: false };
};
