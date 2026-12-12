/**
 * The Bluesky and Threads queues from a terminal (docs/SOCIAL.md):
 *
 *   npm run bluesky -- <command>      npm run threads -- <command>
 *
 *   seed --posts <instagram-posts.json> --plan <plan.json> [--plan <another.json>] [--base-url https://...]
 *                         load or refresh this platform's queue from the marketing kit; --plan may
 *                         be given more than once (instagram-plan.json and instagram-replay-plan.json).
 *                         Every row arrives unapproved. Use the same --base-url as the Instagram seed.
 *   dry-run [--limit N] [--at "YYYY-MM-DD HH:mm"]
 *                         print the next rows due, in full, and what the runner would do with
 *                         each. Posts nothing, changes nothing, makes no network call.
 *   list                  one line per row
 *   show <id>             one row in full
 *   approve <id...>       approve rows you have read (prints each in full first)
 *   revoke <id...>        take an approval back
 *   skip <id> [reason]    pull a row for good
 *   token                 Bluesky: read an app password from stdin. Threads: read a long-lived
 *                         token from stdin. Either is checked against the account in policy.json
 *                         and stored 0600 outside the repo.
 *   verify                check the stored credentials work for the policy's account
 *
 * This is the person's side of the queue. Nothing here publishes: that is the runner's job, on
 * its clock, and only when `policy.<platform>.publish` is true.
 */
import fs from "node:fs";
import path from "node:path";
import { loadPolicy } from "../config.ts";
import { zonedLabel, zonedToUtc } from "../instagram/time.ts";
import { credentialLine, storeAppPassword, storeThreadsToken, verify } from "./index.ts";
import * as q from "./queue.ts";
import { PLATFORMS, PLATFORM_LABEL } from "./rules.ts";
import type { Platform } from "./rules.ts";
import { explain, modeOf } from "./runner.ts";

const platform = process.argv[2] as Platform;
const argv = process.argv.slice(3);
const command = argv[0] ?? "";
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const FLAGS_WITH_VALUES = new Set(["--at", "--base-url", "--limit", "--plan", "--posts"]);
const positional = (): string[] => {
  const out: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    if (FLAGS_WITH_VALUES.has(argv[i])) i++;
    else if (!argv[i].startsWith("--")) out.push(argv[i]);
  }
  return out;
};
const die = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

const run = async (): Promise<void> => {
  if (!PLATFORMS.includes(platform)) die(`usage: node src/social/cli.ts <${PLATFORMS.join("|")}> <command>`);
  const label = PLATFORM_LABEL[platform];
  const policy = loadPolicy();
  const section = policy[platform];
  const account = section?.account ?? "";
  const mode = modeOf(policy, platform);
  const modeText = { dry: `DRY RUN (${platform}.publish is not true in policy.json)`, live: "LIVE (approved rows are published at their slot)", off: `OFF (no enabled ${platform} section in policy.json)` }[mode];

  if (command === "seed") {
    const postsFile = flag("posts");
    const planFiles = argv.flatMap((a, i) => (a === "--plan" && argv[i + 1] ? [argv[i + 1]] : []));
    if (!postsFile || !planFiles.length) die("seed needs --posts <instagram-posts.json> and at least one --plan <plan.json>");
    const file = JSON.parse(fs.readFileSync(postsFile!, "utf8"));
    const plan = { occurrences: planFiles.flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8"))?.occurrences ?? []) };
    const r = q.seed(platform, account, file, plan, { baseUrl: flag("base-url") ?? null, kitDir: path.dirname(path.resolve(postsFile!)) });
    for (const [k, v] of Object.entries(r)) if (v.length) console.log(`${k} (${v.length}):\n  ${v.join("\n  ")}`);
    if (r.problems.length) process.exitCode = 1;
    console.log(`\n${label} queue for @${account || "(no account)"}. Publishing: ${modeText}. Every row is unapproved until you approve it.`);
    return;
  }

  if (command === "dry-run") {
    const at = flag("at");
    const now = at ? zonedToUtc(at, "America/New_York") : new Date();
    if (!now) die(`--at "${at}" is not a real local time (YYYY-MM-DD HH:mm, Eastern)`);
    const rows = q.upcoming(platform, now!, Number(flag("limit") ?? 5));
    console.log(`${label}, publishing: ${modeText}. Credentials: ${credentialLine(platform)}.\n`);
    if (!rows.length) console.log("Nothing ahead in the queue.");
    for (const r of rows) console.log(`${q.describeRow(r)}\n  → ${explain(r, policy, now!)}\n`);
    return;
  }

  if (command === "list") {
    const rows = q.listRows(platform);
    for (const r of rows) console.log(`${r.id.padEnd(34)} ${r.status.padEnd(10)} ${q.isApproved(r) ? "approved" : "        "}  ${zonedLabel(new Date(r.publish_at), r.tz)}${r.problem ? `  BLOCKED: ${r.problem}` : ""}`);
    console.log(`\n${rows.length} row(s). Publishing: ${modeText}.`);
    return;
  }

  if (command === "show") {
    const r = q.getRow(positional()[0] ?? "");
    if (!r || r.platform !== platform) die(`no ${label} row "${positional()[0] ?? ""}"`);
    console.log(`${q.describeRow(r!)}\n  → ${explain(r!, policy, new Date())}`);
    return;
  }

  if (command === "approve" || command === "revoke") {
    const ids = positional();
    if (!ids.length) die(`${command} needs one or more row ids`);
    for (const id of ids) {
      const row = q.getRow(id);
      if (!row || row.platform !== platform) {
        console.log(`no ${label} row "${id}"`);
        process.exitCode = 1;
        continue;
      }
      if (command === "approve") console.log(q.describeRow(row));
      const r = command === "approve" ? q.approve(id, "cli") : q.revoke(id);
      console.log(r.ok ? `${command === "approve" ? "APPROVED" : "revoked"}: ${id}\n` : `NOT ${command}d: ${r.reason}\n`);
      if (!r.ok) process.exitCode = 1;
    }
    return;
  }

  if (command === "skip") {
    const [id, ...why] = positional();
    const row = q.getRow(id ?? "");
    if (!row || row.platform !== platform) die(`no ${label} row "${id ?? ""}"`);
    const r = q.skipRow(id, why.join(" ") || "pulled by hand");
    console.log(r.ok ? `skipped ${id}` : r.reason);
    if (!r.ok) process.exitCode = 1;
    return;
  }

  if (command === "token") {
    // From stdin, so the secret is never an argument (which would sit in shell history and `ps`).
    const secret = fs.readFileSync(0, "utf8");
    const r = platform === "bluesky" ? await storeAppPassword(secret, account) : await storeThreadsToken(secret, account);
    console.log(r.ok ? `Stored for @${r.username}.` : `Not stored: ${r.reason}`);
    if (!r.ok) process.exitCode = 1;
    return;
  }

  if (command === "verify") {
    try {
      console.log(`${label}: ${await verify(platform, account)}`);
    } catch (e) {
      console.log(`Verify failed: ${e instanceof Error ? e.message : String(e)}. The runner will refuse to publish.`);
      process.exitCode = 1;
    }
    return;
  }

  console.log("Commands: seed, dry-run, list, show, approve, revoke, skip, token, verify. See the top of src/social/cli.ts.");
  if (command) process.exitCode = 1;
};

await run();
