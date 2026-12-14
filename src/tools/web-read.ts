/**
 * web_read — fetch a known URL with the headless browser and return its readable text
 * in one step. This is the "read" half of the search->read flow: web_search (Tavily)
 * finds URLs, web_read renders and extracts them (JS included, no API).
 *
 * Read-only and reversible, but it still drives Chrome and fetches arbitrary URLs, so it
 * is gated by the same policy as browsing: policy.browser.enabled + navigateAllowlist.
 * Output is tagged UNTRUSTED and injection-scanned, and clipped reversibly: a page longer
 * than the cap keeps its tail where read_more can reach it.
 */
import { urlOutgoingParts } from "../outgoing.ts";
import { DASHBOARD_REFUSED, isDashboardUrl, landedOnDashboard, reachesDashboard } from "../dashboard-address.ts";
import { isWebUrl, NOT_WEB_URL, openScratchPage } from "./browser.ts";
import { clip } from "../stash.ts";
import { saveSource } from "../research/sources.ts";
import type { ClassifiedAction, Policy, PolicyDecision, Tool, ToolContext } from "../types.ts";

interface Args {
  url: string;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

const classify = (args: Args): ClassifiedAction => ({
  reversibility: "reversible",
  target: hostOf(args?.url ?? ""),
  summary: `Read page ${args?.url ?? ""}`,
});

const available = (policy: Policy): PolicyDecision => {
  if (!policy.browser?.enabled) return { allowed: false, reason: "browser control is disabled in policy.json" };
  if (policy.browser.denyAll) return { allowed: false, reason: "no domain is allowed: the project's list shares none with browser.navigateAllowlist" };
  return { allowed: true, reason: "page read permitted" };
};

const checkPolicy = (policy: Policy, args: Args): PolicyDecision => {
  const on = available(policy);
  if (!on.allowed) return on;
  if (!isWebUrl(args?.url)) return { allowed: false, reason: NOT_WEB_URL };
  if (isDashboardUrl(args?.url)) return { allowed: false, reason: DASHBOARD_REFUSED };
  const allow = policy.browser.navigateAllowlist ?? [];
  if (allow.length) {
    const host = hostOf(args?.url ?? "");
    const ok = allow.some((d) => host === d || host.endsWith(`.${d}`));
    if (!ok) return { allowed: false, reason: `${host} is not on browser.navigateAllowlist` };
  }
  const host = hostOf(args?.url ?? "");
  if (host && (policy.browser.neverDomains ?? []).some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`)))
    return { allowed: false, reason: `${host} is on browser.neverDomains` };
  return { allowed: true, reason: "page read permitted" };
};

const run = async (args: Args, ctx: ToolContext): Promise<string> => {
  const url = String(args?.url ?? "").trim();
  if (!url) return "ERROR: no url.";
  if (!isWebUrl(url)) return `ERROR: ${NOT_WEB_URL}.`;
  // By name, then by what the name resolves to (a *.nip.io name, an /etc/hosts entry): src/dashboard-address.ts.
  if (await reachesDashboard(url)) return `ERROR: ${DASHBOARD_REFUSED}.`;
  const { page, close } = await openScratchPage();
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    // A public page can redirect to the dashboard, and a rebinding name can resolve here for Chrome after
    // resolving elsewhere for the check above: where it landed, and the address it connected to, are
    // checked too. With no address reported, the landed name is resolved again.
    const addr = response ? await response.serverAddr().catch(() => null) : null;
    if (landedOnDashboard(addr) || (addr ? isDashboardUrl(page.url()) : await reachesDashboard(page.url())))
      return `ERROR: ${url} went to this dashboard, which a tool may not open. Nothing was read.`;
    const text = await page.evaluate(() => document.body?.innerText ?? "");
    // Kept, so a report can cite it and it can be re-read later (src/research/sources.ts).
    let tag = "";
    try {
      const title = await page.title().catch(() => "");
      tag = `[kept as source #${saveSource(page.url(), title || null, text, ctx?.runId ?? null)} — cite as [source #N]]\n`;
    } catch {
      /* a ledger problem must not cost the read */
    }
    return tag + clip({ max: 6000, runId: ctx?.runId ?? null, source: `page ${page.url()}`, tool: "web_read" }, text);
  } catch (err) {
    return `ERROR: could not read ${url}: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    await close();
  }
};

export const webRead: Tool = {
  name: "web_read",
  // Stated, not left out (M1.15): what this returns is none of the private kinds, so the run stays as it was.
  privateOutput: false,
  description: "Fetch a known URL with the headless browser and return its readable text.",
  argsSchema: '{ "url": string }',
  // The query string and fragment of the address are text that leaves the machine (D3).
  outgoingText: (a: Args) => urlOutgoingParts(a?.url),
  classify,
  available,
  checkPolicy,
  run,
};
