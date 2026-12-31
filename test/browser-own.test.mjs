/**
 * AgentSpine's headless browser is its own. Run with `node test/browser-own.test.mjs`.
 *
 * 2026-12-31: the server held the installed Google Chrome open headless for a day, so macOS sent
 * every new window and tab to a copy with no window. It must launch a separate build, close it when
 * idle, and keep it while a page is open, since an approved submit acts on that page.
 */
process.env.BROWSER_MODE = "headless";
const { execFileSync } = await import("node:child_process");
const fs = await import("node:fs");
const path = await import("node:path");
const { mock } = await import("node:test");
const { closeBrowser, closeWhenIdle, getBrowser, getPage, openScratchPage } = await import("../src/tools/browser.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(58)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
/** Let the idle wait run out now. Only our timer is faked, and only for this moment: Playwright needs real ones. */
const idlePasses = () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  closeWhenIdle(1000);
  mock.timers.tick(1000);
  mock.timers.reset();
};
/** The programs this process started. */
const children = () =>
  execFileSync("ps", ["-axo", "ppid=,command="], { encoding: "utf8" }).split("\n").filter((l) => Number(l.trim().split(/\s+/)[0]) === process.pid);

const once = (from, event) => new Promise((r) => from.once(event, r));
setTimeout(() => {
  console.log("  FAIL  the suite did not finish in 60 seconds");
  process.exit(1);
}, 60_000).unref();

let first = null;
try {
  first = await getBrowser();
} catch (err) {
  console.log(`  SKIP  no browser on this machine (${err instanceof Error ? err.message : err})`);
}
// Asked of the installer, not of what launched: a launch that went back to Google Chrome must fail here, not skip.
const plan = execFileSync(process.execPath, ["node_modules/playwright-core/cli.js", "install", "--dry-run", "chromium-headless-shell"], { cwd: path.dirname(import.meta.dirname), encoding: "utf8" });
const installed = fs.existsSync(plan.match(/Install location:\s+(.+)/)?.[1].trim() ?? "");
if (first && !installed) {
  console.log("  SKIP  Playwright's headless build is not installed: npm run browser:install");
} else if (first) {
  check("the installed Google Chrome is not what runs", children().some((l) => l.includes("Google Chrome.app")), false);

  const scratch = await openScratchPage();
  idlePasses();
  check("a page being read keeps it open", (await getBrowser()) === first && first.isConnected(), true);
  const contextClosed = once(scratch.page.context(), "close");
  await scratch.close();
  await contextClosed;
  const gone = once(first, "disconnected");
  idlePasses();
  await gone; // a browser that never closes hangs here, and the timeout below fails the suite
  check("with no page open it closes", first.isConnected(), false);

  const page = await getPage();
  const second = await getBrowser();
  check("the next use starts a new one", second !== first && second.isConnected(), true);
  await page.setContent("<input value='half filled'>");
  idlePasses();
  check("the shared page outlives the idle wait", await page.inputValue("input").catch(() => "gone"), "half filled");
}
await closeBrowser();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
