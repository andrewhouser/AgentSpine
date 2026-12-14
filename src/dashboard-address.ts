/**
 * Whether a web address is this dashboard. The browser tool and `web_read` refuse it.
 *
 * Found 2026-12-13 in the review of the settings routes: with an empty `browser.navigateAllowlist`
 * ("any domain") nothing stopped the browser opening http://127.0.0.1:8787, the server accepts its
 * token as `?token=`, and a click the model describes as "Save" is not a risky word, so it ran
 * without asking. The dashboard's routes are a person's clicks (policy proposals, the trust dials,
 * feature settings, the approval queue), and a tool that can reach them can approve its own work.
 *
 * Only the dashboard's own port is refused on this machine's addresses, so the build loop can still
 * open a project's dev server on localhost. The public address, if one is set, is refused whole.
 * (Since M0.3 the server takes `?token=` only on a few media and stream GETs, so a URL token no longer
 * opens the approval queue; this file is the other half, and does not lean on that one.)
 *
 * Two checks, because a name is not an address:
 * - `isDashboardUrl` is the fast one, by name and literal address only. The tools' sync
 *   `checkPolicy` uses it. Every spelling of an address is compared as an address (a BlockList),
 *   so `[::ffff:7f00:1]`, which is how URL writes `[::ffff:127.0.0.1]`, is loopback too.
 * - `reachesDashboard` also resolves the name, for a `*.nip.io`-style name or an /etc/hosts entry
 *   that points here; and `landedOnDashboard` checks the address the browser actually connected to,
 *   since a name can resolve one way for the check and another for Chrome (DNS rebinding). The
 *   tools' `run` uses both. `src/http-guard.ts` checks the Host header only when no token is set,
 *   so it is no help on an install with a token.
 */
import dns from "node:dns";
import net from "node:net";
import os from "node:os";

import { DASHBOARD_PORT, DASHBOARD_PUBLIC_URL } from "./config.ts";

const bare = (host: string): string => host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "").replace(/%.*$/, "");

/** This machine's addresses: all of loopback, the unspecified ones, and every interface. Read each time: an interface can come up after start. */
const ownAddresses = (): net.BlockList => {
  const list = new net.BlockList();
  list.addSubnet("127.0.0.0", 8, "ipv4");
  // 0.0.0.0 reaches this machine on macOS and Linux; the rest of 0/8 is nobody's.
  list.addSubnet("0.0.0.0", 8, "ipv4");
  list.addAddress("::1", "ipv6");
  list.addAddress("::", "ipv6");
  for (const entries of Object.values(os.networkInterfaces()))
    for (const a of entries ?? []) {
      const ip = bare(a.address);
      const family = net.isIP(ip);
      if (family) list.addAddress(ip, family === 6 ? "ipv6" : "ipv4");
    }
  return list;
};

/**
 * Whether an IP address is this machine. A BlockList compares addresses, not strings, so an
 * IPv4-mapped IPv6 address (`::ffff:7f00:1`, `::ffff:127.0.0.1`) matches its IPv4 entry, and
 * `0:0:0:0:0:0:0:1` matches `::1`. Anything that is not an IP literal is not an address: false.
 */
export const isOwnAddress = (raw: string): boolean => {
  const ip = bare(raw);
  const family = net.isIP(ip);
  return family !== 0 && ownAddresses().check(ip, family === 6 ? "ipv6" : "ipv4");
};

/** Names that reach this machine without a lookup. */
const ownNames = (): Set<string> => {
  const name = bare(os.hostname());
  return new Set(["localhost", name, name.endsWith(".local") ? name.slice(0, -6) : `${name}.local`]);
};

const isOwnHost = (host: string): boolean =>
  // Any name under .localhost is loopback (RFC 6761).
  net.isIP(host) ? isOwnAddress(host) : host === "localhost" || host.endsWith(".localhost") || ownNames().has(host);

const defaultPort = (protocol: string): string => (protocol === "https:" ? "443" : "80");

export const isDashboardUrl = (raw: unknown): boolean => {
  let u: URL;
  try {
    u = new URL(String(raw ?? "").trim());
  } catch {
    return false;
  }
  if (DASHBOARD_PUBLIC_URL) {
    try {
      if (new URL(DASHBOARD_PUBLIC_URL).origin === u.origin) return true;
    } catch {
      /* an unparseable public URL names nothing to refuse */
    }
  }
  const port = u.port || defaultPort(u.protocol);
  return port === String(DASHBOARD_PORT) && isOwnHost(bare(u.hostname));
};

const parse = (raw: unknown): URL | null => {
  try {
    return new URL(String(raw ?? "").trim());
  } catch {
    return null;
  }
};

export type Lookup = (host: string, options: { all: true }) => Promise<{ address: string; family: number }[]>;

/**
 * `isDashboardUrl`, and also: does the name resolve to this machine on the dashboard's port? Off that
 * port nothing is looked up (the build loop's dev servers stay open, and it costs nothing). A name
 * that does not resolve is not refused here; the navigation fails on its own. `lookup` is injectable
 * so the tests need no network.
 */
export const reachesDashboard = async (raw: unknown, lookup: Lookup = dns.promises.lookup as Lookup): Promise<boolean> => {
  if (isDashboardUrl(raw)) return true;
  const u = parse(raw);
  if (!u || (u.port || defaultPort(u.protocol)) !== String(DASHBOARD_PORT)) return false;
  const host = bare(u.hostname);
  if (!host || net.isIP(host)) return false; // a literal was already judged by isDashboardUrl
  try {
    return (await lookup(host, { all: true })).some((a) => isOwnAddress(a.address));
  } catch {
    return false;
  }
};

/** The address a page was served from (Playwright's `response.serverAddr()`): this machine, on the dashboard's port? */
export const landedOnDashboard = (addr: { ipAddress: string; port: number } | null | undefined): boolean =>
  !!addr && Number(addr.port) === Number(DASHBOARD_PORT) && isOwnAddress(addr.ipAddress);

export const DASHBOARD_REFUSED = "that address is this dashboard, which a tool may not open: its pages are your clicks, not the agent's";
