/**
 * web_read and the browser tool open web addresses only. Run with
 * `node test/web-url-scheme.test.mjs`.
 *
 * The hole this closes (2026-12-13): an empty `navigateAllowlist` means "any domain", a `file://`
 * address has no domain, so it passed, and `web_read` (which runs without asking) returned the
 * text of any local file. The policy below is that case: browser on, nothing on either list.
 * No browser is started: every refused case must be refused before one would be.
 */
// Fixed here, before config.ts is read: the dashboard these suites refuse is on 8787 and has a public address.
process.env.DASHBOARD_PORT = "8787";
process.env.DASHBOARD_PUBLIC_URL = "https://spine.nightowl.test";
const os = await import("node:os");
const { browserControl: browser, isWebUrl } = await import("../src/tools/browser.ts");
const { isDashboardUrl } = await import("../src/dashboard-address.ts");
const { webRead } = await import("../src/tools/web-read.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(58)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const policy = { browser: { enabled: true, navigateAllowlist: [], neverDomains: [] } };
const refused = [
  "file:///etc/hosts",
  "FILE:///etc/hosts",
  "  file:///etc/hosts",
  "file://localhost/etc/hosts",
  "view-source:file:///etc/hosts",
  "view-source:https://example.com/",
  "chrome://version",
  "data:text/html,<p>hi</p>",
  "javascript:alert(1)",
  "about:blank",
  "ftp://example.com/",
  "/etc/hosts",
  "example.com",
  "",
];

console.log("\nwhat counts as a web address\n");
for (const url of refused) check(`not web: ${JSON.stringify(url)}`, isWebUrl(url), false);
for (const url of ["https://example.com/a?b=1", "http://example.com", "HTTPS://Example.com/"]) check(`web: ${url}`, isWebUrl(url), true);
check("not web: undefined", isWebUrl(undefined), false);

console.log("\nthe policy check refuses them, with an empty allowlist\n");
for (const url of refused) {
  check(`web_read: ${JSON.stringify(url)}`, webRead.checkPolicy(policy, { url }).allowed, false);
  check(`browser navigate: ${JSON.stringify(url)}`, browser.checkPolicy(policy, { action: "navigate", url }).allowed, false);
}
check("web_read still reads a web page", webRead.checkPolicy(policy, { url: "https://example.com/" }).allowed, true);
check("browser still opens a web page", browser.checkPolicy(policy, { action: "navigate", url: "https://example.com/" }).allowed, true);

console.log("\nand so does the tool itself, if the policy check were skipped\n");
for (const url of ["file:///etc/hosts", "view-source:file:///etc/hosts", "chrome://version"]) {
  check(`web_read run: ${url}`, /^ERROR: only http and https/.test(await webRead.run({ url }, { policy })), true);
}

console.log("\nthis dashboard is never opened, in any spelling (found 2026-12-13)\n");
const lan = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address;
const dashboard = [
  "http://127.0.0.1:8787/api/settings?token=x",
  "http://localhost:8787/",
  "http://LOCALHOST:8787/",
  "http://127.1.2.3:8787/",
  "http://[::1]:8787/",
  "http://0.0.0.0:8787/",
  "http://spine.localhost:8787/",
  `http://${os.hostname()}:8787/`,
  "https://spine.nightowl.test/api/modes",
  ...(lan ? [`http://${lan}:8787/`] : []),
];
for (const url of dashboard) {
  check(`is the dashboard: ${url.replace(os.hostname(), "<hostname>").replace(lan ?? "\u0000", "<lan>")}`, isDashboardUrl(url), true);
  check("  web_read refuses it", webRead.checkPolicy(policy, { url }).allowed, false);
  check("  browser refuses it", browser.checkPolicy(policy, { action: "navigate", url }).allowed, false);
}
check("web_read run refuses it too, if the policy check were skipped", /this dashboard/.test(await webRead.run({ url: dashboard[0] }, { policy })), true);
for (const url of ["http://localhost:5173/", "http://127.0.0.1:3000/", "https://example.com:8787/", "http://nightowl.test/"])
  check(`not the dashboard, still allowed: ${url}`, [isDashboardUrl(url), browser.checkPolicy(policy, { action: "navigate", url }).allowed], [false, true]);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
