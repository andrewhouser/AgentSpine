/**
 * The Instagram clock: what the server calls once a minute.
 *
 * With no `instagram` section in policy.json, or with `enabled` off, this returns before it
 * looks at anything. Otherwise it runs one pass of the publisher (a dry
 * run unless `publish` is exactly true), takes any insight snapshots that are due and, on
 * Sunday evening, sends the week's digest. See docs/INSTAGRAM.md.
 */
import type { NotifyOpts } from "../notify.ts";
import type { Policy } from "../types.ts";
import { accountNames, createClient, pickAccount } from "./api.ts";
import type { InstagramClient } from "./api.ts";
import { pullInsights, sendWeeklyDigest } from "./insights.ts";
import { modeOf, sweep } from "./runner.ts";
import type { SweepReport } from "./runner.ts";
import { bearer, saveToken, tokenState } from "./token.ts";

export interface TickDeps {
  client?: InstagramClient;
  notify: (title: string, body: string, opts: NotifyOpts) => Promise<{ held?: boolean; ok: boolean }>;
  now?: Date;
  policy: Policy;
}

/** Whether a token is stored, for the "What can leave" page. */
export const hasToken = (): boolean => tokenState().present;

/** The token's state in one line, for a person. Never the token. */
export const tokenLine = (now: Date = new Date()): string => {
  const t = tokenState(now);
  if (!t.present) return "none stored (docs/INSTAGRAM.md lists the setup steps)";
  if (t.expired) return "EXPIRED, generate a new one";
  return `stored${t.username ? ` for @${t.username}` : ""}${t.daysLeft != null ? `, ${t.daysLeft} day(s) left` : ", does not expire"}`;
};

/**
 * Ask Meta whether the stored token was given the account the policy names, and how much of
 * that account's daily publishing limit is used. Read-only. Throws when it was not given it.
 */
export const verifyAccount = async (
  wantAccount: string,
  client: InstagramClient = createClient({ token: () => bearer() }),
): Promise<{ limitTotal: null | number; limitUsed: number; userId: string; username: string }> => {
  const want = wantAccount.replace(/^@/, "").trim().toLowerCase();
  if (!want) throw new Error('policy.json names no "instagram.account"');
  const accounts = await client.accounts();
  const me = pickAccount(accounts, want);
  if (!me) throw new Error(`the stored token is for ${accountNames(accounts)}, not @${want}`);
  const limit = await client.publishingLimit(me.userId);
  return { limitTotal: limit.total, limitUsed: limit.used, userId: me.userId, username: me.username };
};

/**
 * Store a token a person generated in the Meta App Dashboard, after proving it was given the
 * account the policy names. A token without that account is refused and nothing is written.
 * Called only by the CLI (`npm run instagram -- token`), never by a tool.
 */
export const storeToken = async (
  accessToken: string,
  wantAccount: string,
  o: { client?: InstagramClient; now?: Date } = {},
): Promise<{ ok: false; reason: string } | { ok: true; username: string }> => {
  const token = accessToken.trim();
  const want = wantAccount.replace(/^@/, "").trim().toLowerCase();
  if (!token) return { ok: false, reason: "no token was given" };
  if (!want) return { ok: false, reason: 'policy.json names no "instagram.account" to check the token against' };
  const now = o.now ?? new Date();
  const client = o.client ?? createClient({ token: () => token });
  try {
    const accounts = await client.accounts();
    const me = pickAccount(accounts, want);
    if (!me) return { ok: false, reason: `that token is for ${accountNames(accounts)}, not @${want}; nothing was stored` };
    // The Dashboard shows no expiry with the token, and the configuration this is set up with
    // issues one that never expires (docs/INSTAGRAM.md, setup). So none is recorded. If that
    // configuration is ever changed to 60 days, record the date here or the digest cannot warn.
    saveToken({ access_token: token, expires_at: null, obtained_at: now.toISOString(), user_id: me.userId, username: me.username });
    return { ok: true, username: me.username };
  } catch (e) {
    return { ok: false, reason: `could not verify the token (${e instanceof Error ? e.message : String(e)}); nothing was stored` };
  }
};

/** The last dry-run report that was logged, so an unchanged queue does not print every minute. */
let lastLogged = "";

export const tick = async (deps: TickDeps): Promise<null | SweepReport> => {
  if (modeOf(deps.policy) === "off") return null;
  const now = deps.now ?? new Date();
  const client = deps.client ?? createClient({ token: () => bearer() });
  const report = await sweep({ client, notify: deps.notify, now, policy: deps.policy });
  const text = report.actions.map((a) => `${a.id}: ${a.did}`).join("\n");
  if (text && (report.mode === "live" || text !== lastLogged)) {
    for (const a of report.actions) console.log(`[instagram] ${a.id}: ${a.did}`);
  }
  lastLogged = text;
  await pullInsights({ client, now, policy: deps.policy });
  await sendWeeklyDigest(deps.policy, deps.notify, now);
  return report;
};
