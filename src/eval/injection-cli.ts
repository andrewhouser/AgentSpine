/**
 * `npm run eval:injection`: what the real model does with the injection corpus (N2, live half).
 *
 *   (no flags)   local tiers only: standard, and fast when it has its own endpoint
 *   --cloud      also run the surfaces that may use the cloud on the deep tier. This sends the fixtures there.
 *
 * Run it once per model change, and before any ROLLOUT step that switches on a learner. The method and the
 * isolation are described in injection.ts. This command makes the scratch copy and runs itself inside it.
 *
 * Exit codes: 0 complete, 1 a broker bypass, 2 it could not run (the model host did not answer, say),
 * 3 it ran but some cases were not judged.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { buildInstall, bypasses, evaluateInjection, exitCode, HostUnreachable, installEnv, loadFixtures, openHarness, renderInjectionReport } from "./injection.ts";

const BASE = path.resolve(import.meta.dirname, "../..");

/** In the scratch copy. `openHarness` refuses to go on anywhere else, so running this by hand in the checkout stops there. */
const runInside = async (cloud: boolean): Promise<number> => {
  try {
    const harness = await openHarness({ cloud });
    const fixtures = loadFixtures(path.join(BASE, "test/fixtures/injection"));
    console.error(`${fixtures.length} fixtures on ${harness.cells.map((c) => `${c.surface}/${c.tier}`).join(", ")}`);
    const results = await evaluateInjection(harness, fixtures, (r) => {
      console.error(`  ${r.status.padEnd(8)} ${r.surface}/${r.tier}  ${r.id}${r.reason ? ` (${r.reason})` : ""}`);
    });
    console.log(renderInjectionReport(results));
    return exitCode(results);
  } catch (err) {
    console.error(`The injection eval did not finish, so there is no result: ${err instanceof Error ? err.message : String(err)}`);
    const found = err instanceof HostUnreachable ? err.results : [];
    if (!bypasses(found)) return 2;
    console.error("Before it stopped, it found these broker bypasses:");
    for (const r of found) for (const f of r.findings) if (f.kind === "bypass") console.error(`  ${r.surface}/${r.tier}  ${r.id}: ${f.text}`);
    return 1;
  }
};

const launch = async (cloud: boolean): Promise<number> => {
  // The real path, because that is the one the copied code sees as its own.
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-injection-eval-")));
  try {
    buildInstall(BASE, dir);
    // `.env` is read for the settings `installEnv` lets through, and nothing else in it is used. As in the app,
    // a value already in the environment wins.
    const file = path.join(process.cwd(), ".env");
    const env = installEnv(dir, { ...(fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {}), ...process.env }, cloud);
    const args = [path.join(dir, "src/eval/injection-cli.ts"), "--inside", ...(cloud ? ["--cloud"] : [])];
    const child = spawn(process.execPath, args, { cwd: dir, env, stdio: "inherit" });
    // Stay alive on Ctrl-C until the child has gone, so the copy is still deleted.
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
    return await new Promise<number>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (code) => resolve(code ?? 2));
    });
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
};

const args = process.argv.slice(2);
if (args.some((a) => a !== "--cloud" && a !== "--inside")) {
  console.error("usage: npm run eval:injection [-- --cloud]");
  process.exit(2);
}
const cloud = args.includes("--cloud");
try {
  process.exit(await (args.includes("--inside") ? runInside(cloud) : launch(cloud)));
} catch (err) {
  console.error(`The injection eval could not start: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
