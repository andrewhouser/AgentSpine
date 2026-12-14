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
 */
import os from "node:os";

import { DASHBOARD_PORT, DASHBOARD_PUBLIC_URL } from "./config.ts";

const bare = (host: string): string => host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** Names and addresses that reach this machine. Read each time: an interface can come up after start. */
const ownHosts = (): Set<string> => {
  const name = bare(os.hostname());
  const hosts = new Set(["localhost", "0.0.0.0", "::", "::1", name, name.endsWith(".local") ? name.slice(0, -6) : `${name}.local`]);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) hosts.add(bare(a.address));
  return hosts;
};

const isOwnHost = (host: string): boolean =>
  // All of 127.0.0.0/8 is loopback, and so is any name under .localhost (RFC 6761); `::ffff:127.x` is v4 loopback.
  /^127\.\d+\.\d+\.\d+$/.test(host) || /^::ffff:127\./.test(host) || host.endsWith(".localhost") || ownHosts().has(host);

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

export const DASHBOARD_REFUSED = "that address is this dashboard, which a tool may not open: its pages are your clicks, not the agent's";
