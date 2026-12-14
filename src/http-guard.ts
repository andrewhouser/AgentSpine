/**
 * Who may call the API when there is no dashboard token (security read of section 15, 2026-11-26).
 *
 * With `DASHBOARD_TOKEN` empty, the server refuses to bind anywhere but loopback, and until now that
 * was the whole defence. It is not enough against a browser: any page you visit can send a plain
 * POST (a form, or `fetch` with `mode: "no-cors"`) to http://127.0.0.1:8787, and the request runs
 * even though the page cannot read the answer. That is enough to approve a waiting action or start a
 * run. A page can also rebind its own name to 127.0.0.1 (DNS rebinding) and then read answers too,
 * because the browser thinks the API is that page's own origin.
 *
 * So, with no token:
 *  - the Host header must be a loopback name. A rebound page sends its own name, so this closes
 *    reading and writing by rebinding, for every method;
 *  - a request that changes something (anything but GET, HEAD, OPTIONS) is refused if the browser says
 *    it came from another site: an Origin that is not a loopback origin (including the "null" origin of
 *    a sandboxed frame or a file), or, with no Origin, `Sec-Fetch-Site: cross-site`.
 *
 * Non-browser clients (the iPhone and Mac apps, curl, the CLI) send no Origin and no Sec-Fetch-Site,
 * so they pass. The web client, served by this same server, sends this server's own Origin, so it passes;
 * the Vite dev server presents its own client's requests as this origin (vite.config.ts).
 *
 * The Origin must be this server's own, port included (M1.15). It used to be any loopback origin, and
 * "any page served from localhost" is any dev server on this machine, which is also where development
 * happens: one page there could accept a cloud provider for mail. And one route refuses a request with no
 * Origin at all (`requireOrigin`): accepting a cloud provider, which only a person in the dashboard does.
 * A browser always sends Origin on a POST, so only a program is refused there; with no token, set one to
 * change it from an app.
 *
 * With a token set none of this applies: a cross-site page cannot know the token, and the token is
 * what lets the server be reached by a Tailscale name, which would fail the Host rule.
 */

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOOPBACK_ORIGIN = /^(https?):\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/i;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface GuardInput {
  host: string | undefined;
  method: string;
  origin: string | undefined;
  /** This server's port: an Origin is its own only on it. */
  ownPort: number;
  /** Refuse a change with no Origin too (a route only a person in the dashboard may use). */
  requireOrigin?: boolean;
  secFetchSite: string | undefined;
  tokenSet: boolean;
}

/** Whether `origin` is this server's own: a loopback name on this server's port. */
export const isOwnOrigin = (origin: string | undefined, ownPort: number): boolean => {
  const m = LOOPBACK_ORIGIN.exec(origin ?? "");
  if (!m) return false;
  const port = m[3] ? Number(m[3]) : m[1].toLowerCase() === "https" ? 443 : 80;
  return port === ownPort;
};

export const crossSiteRefusal = ({ host, method, origin, ownPort, requireOrigin = false, secFetchSite, tokenSet }: GuardInput): null | string => {
  if (tokenSet) return null;
  if (!LOOPBACK_HOST.test(host ?? "")) {
    return "refused: with no DASHBOARD_TOKEN the API answers only to localhost, and this request named another host";
  }
  if (SAFE_METHODS.has(method.toUpperCase())) return null;
  if (origin !== undefined) {
    return isOwnOrigin(origin, ownPort) ? null : "refused: a request from another site cannot change anything here";
  }
  if (secFetchSite === "cross-site") return "refused: a request from another site cannot change anything here";
  if (requireOrigin) return "refused: with no DASHBOARD_TOKEN this is changed only from the dashboard in a browser; set DASHBOARD_TOKEN to change it from an app";
  return null;
};
