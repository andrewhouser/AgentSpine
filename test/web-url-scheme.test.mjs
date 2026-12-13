/**
 * web_read and the browser tool open web addresses only. Run with
 * `node test/web-url-scheme.test.mjs`.
 *
 * The hole this closes (2026-12-13): an empty `navigateAllowlist` means "any domain", a `file://`
 * address has no domain, so it passed, and `web_read` (which runs without asking) returned the
 * text of any local file. The policy below is that case: browser on, nothing on either list.
 * No browser is started: every refused case must be refused before one would be.
 */
const { browserControl: browser, isWebUrl } = await import("../src/tools/browser.ts");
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

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
