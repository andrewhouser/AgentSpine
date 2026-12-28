/**
 * `npm run setup` on a fresh clone: it makes the files, finds a model server running on this machine, and never
 * changes anything a person set. Run with `node test/setup.test.mjs`.
 *
 * The script is run from a copy in a temp folder, because it works on the folder it is in. The finder is driven with
 * its own ports, never the usual ones: a developer's real model server may be listening there.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const REPO = path.dirname(import.meta.dirname);
const { findModelServers, pointEnvAt } = await import("../scripts/find-model-server.mjs");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const servers = [];
const serve = async (status, body) => {
  const s = http.createServer((_req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  servers.push(s);
  return s.address().port;
};

console.log("\nFINDING A SERVER");
const model = await serve(200, { data: [{ id: "nomic-embed-text" }, { id: "org/chat-7b:latest" }, { id: "bad name\nINJECTED=1" }] });
const website = await serve(200, "<html>hello</html>");
const locked = await serve(401, { error: "no" });
const found = await findModelServers([{ name: "One", port: model }, { name: "Two", port: website }, { name: "Three", port: locked }, { name: "Four", port: 1 }]);
check("only the one with a model list counts", found.map((s) => s.name), ["One"]);
check("its address is ready for .env", found[0].url, `http://127.0.0.1:${model}/v1`);
check("embedding models and names unsafe in .env are left out", found[0].chat, ["org/chat-7b:latest"]);

console.log("\nWRITING IT DOWN");
const example = fs.readFileSync(path.join(REPO, ".env.example"), "utf8");
const line = (text, key) => text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1];
const next = pointEnvAt(example, example, { model: "chat-7b", url: "http://127.0.0.1:9/v1" });
check("the example's address and model are replaced", [line(next, "LOCAL_LLM_URL"), line(next, "LOCAL_MODEL")], ["http://127.0.0.1:9/v1", "chat-7b"]);
check("and nothing else in the file is", next.split("\n").filter((l, i) => l !== example.split("\n")[i]).length, 2);
const mine = example.replace(/^LOCAL_LLM_URL=.*$/m, "LOCAL_LLM_URL=http://10.0.0.7:8080/v1");
check("an address a person set is kept", line(pointEnvAt(mine, example, { model: "x", url: "y" }), "LOCAL_LLM_URL"), "http://10.0.0.7:8080/v1");

console.log("\nRUNNING IT");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-setup-"));
fs.mkdirSync(path.join(dir, "scripts"));
for (const f of ["setup.mjs", "find-model-server.mjs"]) fs.copyFileSync(path.join(REPO, "scripts", f), path.join(dir, "scripts", f));
for (const f of fs.readdirSync(REPO).filter((n) => n.endsWith(".example.md") || n === "policy.example.json")) fs.copyFileSync(path.join(REPO, f), path.join(dir, f));
// Already pointed somewhere, so this run looks at no port at all, whatever is listening on this machine.
fs.writeFileSync(path.join(dir, ".env.example"), mine);
fs.writeFileSync(path.join(dir, ".env"), "LOCAL_LLM_URL=http://10.0.0.8:8080/v1\n");
const run = () => spawnSync(process.execPath, [path.join(dir, "scripts/setup.mjs")], { encoding: "utf8" });
const first = run();
check("it finishes", first.status, 0);
check("the files are made", ["policy.json", "goals.md", "profile.md"].every((f) => fs.existsSync(path.join(dir, f))), true);
const env = fs.readFileSync(path.join(dir, ".env"), "utf8");
check("your address is kept and a token is added", [line(env, "LOCAL_LLM_URL"), /^DASHBOARD_TOKEN=.{20,}/m.test(env)], ["http://10.0.0.8:8080/v1", true]);
const second = run();
check("a second run changes nothing", [fs.readFileSync(path.join(dir, ".env"), "utf8") === env, /Nothing to do/.test(second.stdout)], [true, true]);

for (const s of servers) s.close();
fs.rmSync(dir, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
