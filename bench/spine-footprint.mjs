/**
 * How big one idle spine is, and how long it takes to answer (PLAN-open-work.md section 22, M0.6).
 * The numbers go in PLATFORM.md section 3: they decide how many people's spines fit on a 16 GB host.
 *
 *   node bench/spine-footprint.mjs                      an empty database
 *   node bench/spine-footprint.mjs --db /path/spine.db  a copy of that database (the file is not touched)
 *   options: --runs 3  --settle 30  --sample 20         (starts; seconds to idle; seconds of sampling)
 *
 * Measures, per start: time from spawning `node src/server.ts` to the first 200 from `/api/status`, then,
 * after the server has sat idle for `--settle` seconds, its resident memory (`ps -o rss`) sampled every
 * two seconds for `--sample` seconds.
 *
 * It must never act as you. The server runs in a scratch copy of `src/` with no `.env`, no tokens and the
 * example policy, from an environment built here and not inherited (the same rule as the injection eval,
 * src/eval/injection.ts `installEnv`): every model address points at a closed local port, so a schedule
 * that falls due in the copied database fails instead of reaching the model host; there are no Google,
 * Instagram, Bluesky, Threads or APNs credentials to send with. What changes is the copied database only,
 * and it is deleted at the end.
 *
 * `/api/status` also probes the model host; against a closed port that fails at once, so the time is the
 * server's own. Binding a port needs the Bash sandbox off when Claude runs it.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const DB = opt("db", "");
const RUNS = Number(opt("runs", "3"));
const SETTLE_S = Number(opt("settle", "30"));
const SAMPLE_S = Number(opt("sample", "20"));
const READY_TIMEOUT_MS = 60_000;
// Nothing listens on the discard port, so every model call is refused at once.
const CLOSED = "http://127.0.0.1:9/v1";

const repo = path.resolve(import.meta.dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** A scratch install: src/ and package.json copied, node_modules linked, the example policy as the policy. */
function scratchInstall() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-footprint-"));
  fs.cpSync(path.join(repo, "src"), path.join(dir, "src"), { recursive: true });
  fs.copyFileSync(path.join(repo, "package.json"), path.join(dir, "package.json"));
  fs.symlinkSync(path.join(repo, "node_modules"), path.join(dir, "node_modules"));
  fs.mkdirSync(path.join(dir, "home"));
  const policy = JSON.parse(fs.readFileSync(path.join(repo, "policy.example.json"), "utf8"));
  // Belt and braces: even with no credentials, nothing irreversible runs.
  policy.autoExecute = { ...policy.autoExecute, dryRun: true, irreversibleAlwaysConfirm: true };
  fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify(policy));
  return dir;
}

const rssKb = (pid) => {
  try {
    return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim()) || null;
  } catch {
    return null;
  }
};

async function oneRun(dir, dbPath) {
  const port = await freePort();
  const env = {
    PATH: process.env.PATH ?? "",
    TMPDIR: process.env.TMPDIR ?? os.tmpdir(),
    TZ: process.env.TZ ?? "",
    HOME: path.join(dir, "home"),
    SPINE_DB_PATH: dbPath,
    DASHBOARD_PORT: String(port),
    DASHBOARD_HOST: "127.0.0.1",
    LOCAL_LLM_URL: CLOSED,
    FAST_LLM_URL: CLOSED,
    CLOUD_LLM_URL: CLOSED,
    EMBEDDINGS_URL: "",
    NOTIFY_ON_CONFIRMATION: "false",
  };
  const started = performance.now();
  const child = spawn(process.execPath, ["src/server.ts"], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));

  let readyMs = null;
  while (performance.now() - started < READY_TIMEOUT_MS && child.exitCode === null) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/status`);
      if (r.status === 200) {
        await r.arrayBuffer();
        readyMs = performance.now() - started;
        break;
      }
    } catch {
      // not listening yet
    }
    await sleep(25);
  }
  if (readyMs === null) {
    child.kill("SIGKILL");
    throw new Error(`the server did not answer /api/status within ${READY_TIMEOUT_MS / 1000}s:\n${log.slice(-2000)}`);
  }
  const atReady = rssKb(child.pid);
  await sleep(SETTLE_S * 1000);
  const samples = [];
  for (let t = 0; t < SAMPLE_S; t += 2) {
    const kb = rssKb(child.pid);
    if (kb) samples.push(kb);
    await sleep(2000);
  }
  child.kill("SIGTERM");
  await new Promise((r) => (child.exitCode !== null ? r() : child.once("exit", r)));
  return { readyMs, atReadyMb: atReady / 1024, idleMb: Math.max(...samples) / 1024, idleMinMb: Math.min(...samples) / 1024 };
}

const dir = scratchInstall();
const dbPath = path.join(dir, "spine.db");
let label = "an empty database";
if (DB) {
  // VACUUM INTO, so a live database (WAL) is copied consistently; the original is only read.
  const source = new DatabaseSync(DB, { readOnly: true });
  source.exec(`VACUUM INTO '${dbPath.replaceAll("'", "''")}'`);
  source.close();
  label = `a copy of ${path.basename(DB)} (${(fs.statSync(dbPath).size / 1048576).toFixed(1)} MB)`;
}

const results = [];
try {
  for (let i = 0; i < RUNS; i++) {
    const r = await oneRun(dir, dbPath);
    results.push(r);
    console.log(`run ${i + 1}: first answer ${r.readyMs.toFixed(0)} ms, ${r.atReadyMb.toFixed(0)} MB at first answer, ${r.idleMinMb.toFixed(0)}-${r.idleMb.toFixed(0)} MB idle`);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const summary = {
  database: label,
  // No host name: these numbers get pasted into docs.
  host: `${os.cpus()[0]?.model ?? os.arch()}, ${Math.round(os.totalmem() / 1073741824)} GB`,
  node: process.version,
  runs: RUNS,
  settleSeconds: SETTLE_S,
  firstAnswerMsMedian: Math.round(median(results.map((r) => r.readyMs))),
  idleRssMbMedian: Math.round(median(results.map((r) => r.idleMb))),
  idleRssMbMax: Math.round(Math.max(...results.map((r) => r.idleMb))),
};
console.log(`\n${JSON.stringify(summary, null, 2)}`);
