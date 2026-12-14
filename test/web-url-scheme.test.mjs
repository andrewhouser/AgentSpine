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
const addressModule = await import("../src/dashboard-address.ts");
const { isDashboardUrl } = addressModule;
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
  // Other spellings URL accepts for the same addresses. The mapped IPv6 form arrives as hex
  // ([::ffff:7f00:1]), which a regex on "::ffff:127." never saw (found in review, 2026-12-13).
  "http://[::ffff:127.0.0.1]:8787/",
  "http://[0:0:0:0:0:ffff:7f00:1]:8787/",
  "http://[::ffff:0.0.0.0]:8787/",
  "http://[0:0:0:0:0:0:0:1]:8787/",
  "http://[::]:8787/",
  "http://2130706433:8787/",
  "http://0x7f.1:8787/",
  "http://127.1:8787/",
  "http://0:8787/",
  "http://localhost.:8787/",
  ...(lan ? [`http://[::ffff:${lan}]:8787/`] : []),
];
for (const url of dashboard) {
  check(`is the dashboard: ${url.replace(os.hostname(), "<hostname>").replace(lan ?? "\u0000", "<lan>")}`, isDashboardUrl(url), true);
  check("  web_read refuses it", webRead.checkPolicy(policy, { url }).allowed, false);
  check("  browser refuses it", browser.checkPolicy(policy, { action: "navigate", url }).allowed, false);
}
check("web_read run refuses it too, if the policy check were skipped", /this dashboard/.test(await webRead.run({ url: dashboard[0] }, { policy })), true);
for (const url of ["http://localhost:5173/", "http://127.0.0.1:3000/", "https://example.com:8787/", "http://nightowl.test/"])
  check(`not the dashboard, still allowed: ${url}`, [isDashboardUrl(url), browser.checkPolicy(policy, { action: "navigate", url }).allowed], [false, true]);

console.log("\na name that resolves to this machine on the dashboard's port is refused too\n");
// The name check sees only the name; a *.nip.io-style name or an /etc/hosts entry reaches the
// dashboard all the same. The tools resolve the host before opening it and check the address the
// browser actually connected to after. No network here: the lookup is given, and so is the address.
const { landedOnDashboard, reachesDashboard } = addressModule;
check("the resolving check exists", typeof reachesDashboard === "function" && typeof landedOnDashboard === "function", true);
if (typeof reachesDashboard === "function") {
  const answers = {
    "rebind.nightowl.test": [{ address: "127.0.0.1", family: 4 }],
    "mapped.nightowl.test": [{ address: "::ffff:7f00:1", family: 6 }],
    "six.nightowl.test": [{ address: "::1", family: 6 }],
    "mixed.nightowl.test": [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }],
    "radio.nightowl.test": [{ address: "93.184.216.34", family: 4 }],
    ...(lan ? { "lan.nightowl.test": [{ address: lan, family: 4 }] } : {}),
  };
  const asked = [];
  const lookup = async (host, opts) => {
    asked.push(host);
    if (!opts?.all) throw new Error("expected { all: true }");
    if (!(host in answers)) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return answers[host];
  };
  for (const host of ["rebind", "mapped", "six", "mixed", ...(lan ? ["lan"] : [])])
    check(`resolves to this machine: ${host}.nightowl.test:8787`, await reachesDashboard(`http://${host}.nightowl.test:8787/approve`, lookup), true);
  check("a public address on 8787 is not the dashboard", await reachesDashboard("http://radio.nightowl.test:8787/", lookup), false);
  check("this machine on another port is not (dev servers stay open)", await reachesDashboard("http://rebind.nightowl.test:5173/", lookup), false);
  check("a name that does not resolve is left to fail on its own", await reachesDashboard("http://gone.nightowl.test:8787/", lookup), false);
  check("the name check still answers without a lookup", await reachesDashboard("http://127.0.0.1:8787/", lookup), true);
  asked.length = 0;
  await reachesDashboard("http://rebind.nightowl.test:3000/", lookup);
  check("no lookup at all off the dashboard's port", asked.length, 0);

  console.log("\nand the address the browser connected to\n");
  check("landed on 127.0.0.1:8787", landedOnDashboard({ ipAddress: "127.0.0.1", port: 8787 }), true);
  check("landed on [::1]:8787 (Chromium brackets IPv6)", landedOnDashboard({ ipAddress: "[::1]", port: 8787 }), true);
  check("landed on ::ffff:7f00:1 port 8787", landedOnDashboard({ ipAddress: "::ffff:7f00:1", port: 8787 }), true);
  if (lan) check("landed on <lan>:8787", landedOnDashboard({ ipAddress: lan, port: 8787 }), true);
  check("landed on 127.0.0.1:5173 is a dev server", landedOnDashboard({ ipAddress: "127.0.0.1", port: 5173 }), false);
  check("landed on a public address on 8787", landedOnDashboard({ ipAddress: "93.184.216.34", port: 8787 }), false);
  check("no address known", landedOnDashboard(null), false);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
