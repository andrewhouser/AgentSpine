/**
 * The "never leaves" mark on a project (PLAN-open-work section 22, M1.4). Run with `node test/never-leaves.test.mjs`.
 *
 * What it proves: a project's material marked "never leaves" goes only to a local provider, and acceptance of a
 * cloud provider cannot unlock it. Acceptance is stubbed to yes (the M1.10 seam, `accepted` on `mayCarry`), and the
 * marked call is still refused, while the same stub does let ordinary private content through, so the stub is live.
 * Also: every project starts marked, the old ones included; only the dashboard's setter changes it; a run in a marked
 * project is sealed; and `route()` with `neverLeaves` never reaches the cloud tier even when it was asked for.
 * No network: the chat request is answered by a stub `fetch`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-never-leaves-")));
const dbPath = path.join(root, "t.db");
process.env.SPINE_DB_PATH = dbPath;
// config.ts loads `.env` from the working directory; the clone's real one must not leak in.
process.chdir(root);
process.env.LOCAL_LLM_URL = "http://127.0.0.1:9/v1";
process.env.FAST_LLM_URL = "";
process.env.VISION_LLM_URL = "";
process.env.OPENAI_API_KEY = "sk-test-cloud";
process.env.CLOUD_LLM_URL = "https://cloud.nightowl.test/v1";
process.env.LLM_RETRIES = "0";
process.env.EMBEDDINGS_URL = "";
process.env.SECRETS_DIR = "/nonexistent/agentspine-test-secrets";
process.env.SETTINGS_DIR = "/nonexistent/agentspine-test-settings";

// A project from before the column existed: the table as it was, one row, then the store's migration runs over it.
{
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, instructions TEXT,
    policy_overlay TEXT, created TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)`);
  db.prepare("INSERT INTO projects (name, instructions, created) VALUES (?,?,?)").run("Night Owl Radio", "", new Date().toISOString());
  db.close();
}

const requests = [];
globalThis.fetch = async (url) => {
  requests.push(new URL(String(url instanceof Request ? url.url : url)).host);
  return new Response(JSON.stringify({ error: { message: "stub" } }), { headers: { "content-type": "application/json" }, status: 400 });
};

const src = (rel) => new URL(`../src/${rel}`, import.meta.url).href;
const p = await import(src("providers.ts"));
const projects = await import(src("projects/store.ts"));
const sens = await import(src("sensitivity.ts"));
const { route, fallbacksFor } = await import(src("router.ts"));
const rag = await import(src("memory/rag.ts"));

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(80)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const cloud = { class: "cloud", provider: "cloud" };
const local = { class: "local", provider: "local" };
const SEALED = { neverLeaves: true, sensitivity: "private" };
const yes = () => true;

console.log("the rail");
check("acceptance stubbed to yes lets ordinary private content reach the cloud (the stub is live)", p.mayCarry(cloud, "private", "meetings", yes), true);
check("but never-leaves content is refused by the same accepted cloud provider", p.mayCarry(cloud, SEALED, "meetings", yes), false);
check("whatever its kind", ["mail", "meetings", "files", undefined].map((k) => p.mayCarry(cloud, SEALED, k, yes)), [false, false, false, false]);
check("even with the sensitivity word left at normal", p.mayCarry(cloud, { neverLeaves: true, sensitivity: "normal" }, "meetings", yes), false);
let asked = 0;
p.mayCarry(cloud, SEALED, "meetings", () => (asked++, true));
check("acceptance is not even asked about never-leaves content", asked, 0);
check("a local provider takes it", p.mayCarry(local, SEALED, "meetings", yes), true);
check("pickProvider with a yes-stub still skips the cloud for it", p.pickProvider([{ ...cloud, configured: true }, { ...local, configured: true }], SEALED, "meetings", yes)?.provider, "local");
let refusal = null;
try {
  p.pickOrRefuse("standard", [{ ...cloud, configured: true }], SEALED, "meetings", yes);
} catch (e) {
  refusal = e;
}
check("a cloud-only home refuses it even when accepted, and says why", [refusal?.name, /never leaves/.test(refusal?.message ?? "")], ["RailRefusal", true]);
refusal = null;
try {
  p.guardEndpoint("embeddings", "https://embed.nightowl.test/v1", SEALED, [], "embeddings", yes);
} catch (e) {
  refusal = e;
}
check("a direct address (M1.2) refuses it too, accepted or not", refusal?.name, "RailRefusal");

console.log("the router");
check("no cloud fallback for a never-leaves call", fallbacksFor("standard", SEALED), ["standard"]);
requests.length = 0;
let routed = null;
try {
  await route([{ content: "Summarise the Night Owl Radio meeting.", role: "user" }], { neverLeaves: true, tier: "deep" });
} catch (e) {
  routed = e;
}
check("route() asked for deep with neverLeaves reaches only the local host", [...new Set(requests)], ["127.0.0.1:9"]);
check("and fails as the local host failed, not as a refusal", routed?.name !== "RailRefusal", true);
requests.length = 0;
try {
  await route([{ content: "hello", role: "user" }], { tier: "deep" });
} catch {
  /* the stub answers 400 */
}
check("the same call without the mark goes to the cloud tier (the setup has one)", requests[0], "cloud.nightowl.test");

console.log("the mark on projects");
const old = projects.listProjects().find((x) => x.name === "Night Owl Radio");
check("a project from before the column is marked", [old?.never_leaves, projects.projectNeverLeaves(old?.id)], [1, true]);
const fresh = projects.createProject("Owl Workshop");
check("a new project starts marked", projects.projectNeverLeaves(fresh), true);
check("no project is not marked", projects.projectNeverLeaves(null), false);
check("a project that no longer exists counts as marked", projects.projectNeverLeaves(9999), true);
projects.updateProject(fresh, { name: "Owl Workshop 2", neverLeaves: false, never_leaves: 0 });
check("updateProject cannot change it, whatever it is handed", projects.projectNeverLeaves(fresh), true);
check("the dashboard's setter clears it", [projects.setProjectNeverLeaves(fresh, false), projects.projectNeverLeaves(fresh)], [true, false]);
check("and sets it again", [projects.setProjectNeverLeaves(fresh, true), projects.projectNeverLeaves(fresh)], [true, true]);
check("the setter says so for a project that does not exist", projects.setProjectNeverLeaves(9999, false), false);

console.log("a run's seal");
sens.pinRun(101, { neverLeaves: true });
check("a sealed run's calls carry neverLeaves", sens.railFor(101), { neverLeaves: true, sensitivity: "private" });
sens.pinRun(102);
// Since M1.10 a pin carries its kinds; one that said none is `unknown`, which no acceptance covers.
check("a pinned run is private only, of an unknown kind", sens.railFor(102), { kinds: ["unknown"], sensitivity: "private" });
sens.pinRun(102, { neverLeaves: true });
check("a run pinned first can still be sealed later", sens.isSealed(102), true);
sens.pinRun(102);
check("and a later plain pin does not unseal it", sens.isSealed(102), true);
sens.releaseRun(101);
check("released with the run", [sens.isSealed(101), sens.isPinned(101)], [false, false]);
check("an unpinned run carries nothing", sens.railFor(103), {});

console.log("embeddings");
rag.__setEmbedderForTests(async () => new Float32Array([1, 0]), "test-embedder", "cloud");
check("a cloud embedder gets normal text", (await rag.getEmbedder("normal")) !== null, true);
check("but not private text", await rag.getEmbedder("private"), null);
check("nor never-leaves text", await rag.getEmbedder(SEALED), null);
rag.__setEmbedderForTests(async () => new Float32Array([1, 0]), "test-embedder", "local");
check("a local embedder gets never-leaves text", (await rag.getEmbedder(SEALED)) !== null, true);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
