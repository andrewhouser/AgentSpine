#!/usr/bin/env node
/**
 * First-run setup for a fresh clone:  npm run setup
 *
 * The repo holds code and starting copies. What makes an install yours (the policy, the
 * heartbeat goals, your profile, your inbox rules and the .env secrets) is never committed,
 * so a fresh clone has none of it. This copies each *.example file into place when the real
 * one is missing, gives .env a dashboard token, and points a new .env at the model server
 * running on this machine if there is one. It never overwrites a file that exists, so it is
 * safe to run again.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { findModelServers, pointEnvAt } from "./find-model-server.mjs";

const root = path.resolve(import.meta.dirname, "..");
const at = (f) => path.join(root, f);

const COPIES = [
  ["policy.example.json", "policy.json", "what the agent may touch. Deny-by-default: turn on what you want."],
  ["goals.example.md", "goals.md", "what the heartbeat works on. Empty tasks mean it does nothing."],
  ["profile.example.md", "profile.md", "standing facts about you, given to every run. Fill it in."],
  ["inbox-rules.example.md", "inbox-rules.md", "your own rules for the inbox cleanup watcher."],
  ["meeting-moves.example.md", "meeting-moves.md", "the moves you make in a meeting, for the whisper to offer back."],
  ["watch-list.example.md", "watch-list.md", "the pages the weekly niche watch reads. Empty until you list some."],
];

let made = 0;
for (const [from, to, why] of COPIES) {
  if (fs.existsSync(at(to))) {
    console.log(`kept     ${to}`);
    continue;
  }
  fs.copyFileSync(at(from), at(to));
  made++;
  console.log(`created  ${to}  (${why})`);
}

// The dashboard API can run tools, so it refuses LAN clients without a token. Give a fresh
// install one; an existing token is left alone.
const envPath = at(".env");
if (!fs.existsSync(envPath) && fs.existsSync(at(".env.example"))) {
  fs.copyFileSync(at(".env.example"), envPath);
  fs.chmodSync(envPath, 0o600);
  console.log("created  .env  (from .env.example: set LOCAL_LLM_URL and any keys)");
}
const env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
if (/^DASHBOARD_TOKEN=.+/m.test(env)) {
  console.log("kept     .env DASHBOARD_TOKEN");
} else {
  const token = crypto.randomBytes(24).toString("base64url");
  const sep = env && !env.endsWith("\n") ? "\n" : "";
  fs.writeFileSync(envPath, `${env}${sep}DASHBOARD_TOKEN=${token}\n`, { mode: 0o600 });
  made++;
  console.log("created  .env DASHBOARD_TOKEN  (the apps and other machines sign in with it; it is in .env)");
}

// The model server. Only while .env still holds the example's invented address: an install that has been
// pointed somewhere is left alone and nothing is looked for.
const example = fs.existsSync(at(".env.example")) ? fs.readFileSync(at(".env.example"), "utf8") : "";
const now = fs.readFileSync(envPath, "utf8");
const addressIn = (text) => text.match(/^LOCAL_LLM_URL=.*$/m)?.[0];
let unset = Boolean(addressIn(example)) && addressIn(now) === addressIn(example);
if (unset) {
  const servers = await findModelServers();
  const usable = servers.filter((s) => s.chat.length > 0);
  if (usable.length === 1) {
    const [{ chat, name, url }] = usable;
    fs.writeFileSync(envPath, pointEnvAt(now, example, { model: chat[0], url }), { mode: 0o600 });
    unset = false;
    made++;
    console.log(`set      .env LOCAL_LLM_URL=${url}  (found ${name} running here)`);
    console.log(`set      .env LOCAL_MODEL=${chat[0]}${chat.length > 1 ? `  (it also has ${chat.slice(1, 6).join(", ")}: change the line to use another)` : ""}`);
  } else if (usable.length > 1) {
    console.log("\nMore than one model server is running here. Put the one you want in .env:");
    for (const s of usable) console.log(`  LOCAL_LLM_URL=${s.url}\n  LOCAL_MODEL=${s.chat[0]}`);
  } else {
    console.log("\nNo model server was found on this machine. Start one, or set LOCAL_LLM_URL and LOCAL_MODEL in .env to one elsewhere.");
  }
}

console.log(
  made || unset
    ? `\nNext: ${unset ? "set LOCAL_LLM_URL and LOCAL_MODEL in .env, " : ""}edit profile.md and policy.json, then npm run web:build and npm run dashboard.\nThe first screen has a button that tests whether the model answers.`
    : "\nNothing to do: this install is already set up.",
);
