/**
 * Accepting a cloud provider for kinds of private content (D3, M1.10; src/acceptance.ts). Run with
 * `node test/acceptance.test.mjs`.
 *
 * What it proves:
 *   - the writer: owner-only, through a fresh name, keeps every key it does not own, keeps the first date, removes on
 *     off, and never writes over a broken, missing or symlinked policy;
 *   - the reader: only the listed kinds, only plain provider ids, only entries with a real date; never throws;
 *   - the rail with the real record: a private run reaches the accepted cloud provider only when every kind it holds
 *     is accepted, never with no kind or an unknown one, never sealed, never at a direct endpoint;
 *   - end to end, `route()` with accepted mail goes to the cloud host, and without the record it does not;
 *   - the refusal a cloud-only home gets names the kind and what a person can do.
 * No network: the chat request is answered by a stub `fetch`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-acceptance-")));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.chdir(root);
const policyPath = path.join(root, "policy.json");
process.env.POLICY_PATH = policyPath;
process.env.LOCAL_LLM_URL = "http://127.0.0.1:9/v1";
process.env.FAST_LLM_URL = "";
process.env.VISION_LLM_URL = "";
process.env.OPENAI_API_KEY = "sk-test-cloud";
process.env.CLOUD_LLM_URL = "https://cloud.harbor.test/v1";
process.env.LLM_RETRIES = "0";
process.env.EMBEDDINGS_URL = "";
process.env.SECRETS_DIR = "/nonexistent/agentspine-test-secrets";
process.env.SETTINGS_DIR = "/nonexistent/agentspine-test-settings";

const requests = [];
globalThis.fetch = async (url) => {
  requests.push(new URL(String(url instanceof Request ? url.url : url)).host);
  return new Response(JSON.stringify({ error: { message: "stub" } }), { headers: { "content-type": "application/json" }, status: 400 });
};

const src = (rel) => new URL(`../src/${rel}`, import.meta.url).href;
const acc = await import(src("acceptance.ts"));
const p = await import(src("providers.ts"));
const { route } = await import(src("router.ts"));

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(92)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const policy = () => JSON.parse(fs.readFileSync(policyPath, "utf8"));
const start = { autoApprove: [{ target: "x", tool: "weather" }], budgets: { perDay: { tools: { notify: 20 } } }, someFutureKey: { kept: true } };

console.log("nothing recorded");
check("no policy file: nothing accepted, and no throw", acc.isAccepted("cloud", "mail"), false);
check("the writer refuses to create a policy", acc.setAcceptance("cloud", "mail", true).ok, false);
check("and wrote nothing", fs.existsSync(policyPath), false);
fs.writeFileSync(policyPath, `${JSON.stringify(start, null, 2)}\n`, { mode: 0o644 });
check("a policy without the key: nothing accepted", acc.isAccepted("cloud", "mail"), false);

console.log("the writer");
const when = new Date("2026-12-13T21:04:00.000Z");
const on = acc.setAcceptance("cloud", "mail", true, when);
check("turning mail on answers the provider's record", on, { ok: true, record: { mail: { at: "2026-12-13T21:04:00.000Z", host: "cloud.harbor.test" } } });
check("the record is in the policy with its date and the host it was accepted for", policy().acceptance, {
  cloud: { mail: { at: "2026-12-13T21:04:00.000Z", host: "cloud.harbor.test" } },
});
check("every other key is kept as it was", [policy().autoApprove, policy().budgets, policy().someFutureKey], [start.autoApprove, start.budgets, start.someFutureKey]);
check("the file is owner-only now", fs.statSync(policyPath).mode & 0o777, 0o600);
check("no fresh name is left behind", fs.readdirSync(root).filter((f) => f.endsWith(".tmp")), []);
acc.setAcceptance("cloud", "mail", true, new Date("2027-01-01T00:00:00.000Z"));
check("turning it on again keeps the first date", policy().acceptance.cloud.mail.at, "2026-12-13T21:04:00.000Z");
acc.setAcceptance("cloud", "calendar", true, when);
acc.setAcceptance("cloud", "calendar", false);
check("off removes the kind", Object.keys(policy().acceptance.cloud), ["mail"]);
check("a kind outside the six is refused", [acc.setAcceptance("cloud", "embeddings", true).ok, acc.setAcceptance("cloud", "unknown", true).ok], [false, false]);
check("a provider id that is not a plain name is refused", acc.setAcceptance("endpoint:embeddings", "mail", true).ok, false);
check("the view lists every kind in order, mail on with its date and host", acc.acceptanceView("cloud").map((k) => [k.kind, k.on, k.at, k.acceptedHost]), [
  ["mail", true, "2026-12-13T21:04:00.000Z", "cloud.harbor.test"],
  ["calendar", false, null, null],
  ["files", false, null, null],
  ["meetings", false, null, null],
  ["sources", false, null, null],
  ["memories", false, null, null],
  // C7 (2026-12-14): profile.md and descriptions of shared images.
  ["profile", false, null, null],
  ["pictures", false, null, null],
]);
check("the two C7 kinds can be accepted like any other", [acc.setAcceptance("cloud", "profile", true).ok, acc.isAccepted("cloud", "profile"), acc.setAcceptance("cloud", "profile", false).ok], [true, true, true]);
check("\"images\", the image-generation service name, is still not a kind", acc.setAcceptance("cloud", "images", true).ok, false);
check("the provider's host now, for the screen", acc.providerHost("cloud"), "cloud.harbor.test");
const good = fs.readFileSync(policyPath, "utf8");
fs.writeFileSync(policyPath, '{ "autoApprove": [ broken');
check("a broken policy is never written over", [acc.setAcceptance("cloud", "files", true).ok, fs.readFileSync(policyPath, "utf8")], [false, '{ "autoApprove": [ broken']);
check("and reads as nothing accepted, without a throw", acc.isAccepted("cloud", "mail"), false);
fs.writeFileSync(policyPath, good);
const real = path.join(root, "real-policy.json");
fs.renameSync(policyPath, real);
fs.symlinkSync(real, policyPath);
check("a symlinked policy is not written", acc.setAcceptance("cloud", "files", true).ok, false);
fs.rmSync(policyPath);
fs.renameSync(real, policyPath);

console.log("the reader");
check("accepted: cloud for mail", acc.isAccepted("cloud", "mail"), true);
check("not for a kind it was not accepted for", acc.isAccepted("cloud", "calendar"), false);
check("never for no kind, unknown, or a service name", [undefined, "unknown", "embeddings", "speech", "images"].map((k) => acc.isAccepted("cloud", k)), [false, false, false, false, false]);
check("never for another provider", acc.isAccepted("other", "mail"), false);
fs.writeFileSync(
  policyPath,
  JSON.stringify({
    ...policy(),
    acceptance: {
      cloud: {
        calendar: { at: "2026-12-13T21:04:00.000Z", host: "api.elsewhere.test" },
        files: { at: "not a date", host: "cloud.harbor.test" },
        mail: { at: "2026-12-13T21:04:00.000Z", host: "cloud.harbor.test" },
        meetings: true,
        sources: { at: "2026-12-13T21:04:00.000Z" },
      },
      "endpoint:embeddings": { mail: { at: "2026-12-13T21:04:00.000Z", host: "embed.harbor.test" } },
    },
  }),
);
check("a hand-edited entry without a real date is no", [acc.isAccepted("cloud", "files"), acc.isAccepted("cloud", "meetings")], [false, false]);
check("a service name can never be accepted, even written in by hand", acc.isAccepted("endpoint:embeddings", "mail"), false);

console.log("what was accepted is the host (M1.15, B1)");
check("an entry accepted for another host is no: CLOUD_LLM_URL moved since", acc.isAccepted("cloud", "calendar"), false);
check("an entry with no host (written before the host was kept) is no", acc.isAccepted("cloud", "sources"), false);
check("the matching host still is", acc.isAccepted("cloud", "mail"), true);
check(
  "the view says where the moved one was accepted, and that it is off",
  acc.acceptanceView("cloud").filter((k) => k.kind === "calendar").map((k) => [k.on, k.acceptedHost]),
  [[false, "api.elsewhere.test"]],
);
const moved = new Date("2027-02-02T00:00:00.000Z");
acc.setAcceptance("cloud", "calendar", true, moved);
check("turning it on again accepts the host it points at now, dated now", policy().acceptance.cloud.calendar, { at: moved.toISOString(), host: "cloud.harbor.test" });
check("and that reads as yes", acc.isAccepted("cloud", "calendar"), true);
acc.setAcceptance("cloud", "calendar", false);
acc.registerProviderHosts([{ baseUrl: "https://api.elsewhere.test/v1", id: "cloud" }]);
check("the provider pointed somewhere else: mail is no longer accepted", acc.isAccepted("cloud", "mail"), false);
check("a provider nobody registered has no host and nothing accepted", [acc.providerHost("other"), acc.setAcceptance("other", "mail", true).ok], [null, false]);
acc.registerProviderHosts([{ baseUrl: "https://cloud.harbor.test/v1", id: "cloud" }]);

console.log("the rail, with the real record");
const cloud = { class: "cloud", provider: "cloud" };
check("private mail reaches the accepted provider", p.mayCarry(cloud, { kinds: ["mail"], sensitivity: "private" }), true);
check("mail and calendar together do not: every kind must be accepted", p.mayCarry(cloud, { kinds: ["calendar", "mail"], sensitivity: "private" }), false);
check("private with no kind does not", p.mayCarry(cloud, "private"), false);
check("private of an unknown kind does not", p.mayCarry(cloud, { kinds: ["unknown"], sensitivity: "private" }), false);
check("sealed mail does not: never-leaves wins over acceptance", p.mayCarry(cloud, { kinds: ["mail"], neverLeaves: true, sensitivity: "private" }), false);
let refused = null;
try {
  p.guardEndpoint("embeddings", "https://embed.harbor.test/v1", { kinds: ["mail"], sensitivity: "private" }, [], "mail");
} catch (e) {
  refused = e;
}
check("a direct endpoint is never an accepted provider", refused?.name, "RailRefusal");

console.log("end to end");
requests.length = 0;
try {
  await route([{ content: "Summarise my mail.", role: "user" }], { kinds: ["mail"], sensitivity: "private", tier: "deep" });
} catch {
  /* the stub answers 400 */
}
check("route() with accepted mail, asked for deep, reaches the cloud host", requests[0], "cloud.harbor.test");
requests.length = 0;
try {
  await route([{ content: "Summarise my mail and calendar.", role: "user" }], { kinds: ["mail", "calendar"], sensitivity: "private", tier: "deep" });
} catch {
  /* the stub answers 400 */
}
check("with calendar too, it stays on the local host", [...new Set(requests)], ["127.0.0.1:9"]);
requests.length = 0;
try {
  await route([{ content: "Summarise my mail.", role: "user" }], { kinds: ["mail"], neverLeaves: true, tier: "deep" });
} catch {
  /* the stub answers 400 */
}
check("sealed, it stays on the local host", [...new Set(requests)], ["127.0.0.1:9"]);
fs.writeFileSync(policyPath, `${JSON.stringify(start, null, 2)}\n`);
requests.length = 0;
try {
  await route([{ content: "Summarise my mail.", role: "user" }], { kinds: ["mail"], sensitivity: "private", tier: "deep" });
} catch {
  /* the stub answers 400 */
}
check("with nothing accepted, private mail stays local as it always did", [...new Set(requests)], ["127.0.0.1:9"]);

console.log("a cloud-only home explains itself");
let refusal = null;
try {
  p.pickOrRefuse("standard", [{ ...cloud, configured: true }], { kinds: ["mail"], sensitivity: "private" });
} catch (e) {
  refusal = e;
}
check("the refusal names the kind and the screen", [refusal?.name, /private mail/.test(refusal?.message), /Providers screen/.test(refusal?.message)], ["RailRefusal", true, true]);
check("kinds read as a person says them", [p.kindsPhrase(["mail", "calendar"]), p.kindsPhrase(["sources"]), p.kindsPhrase(["unknown"])], [
  "mail and calendar",
  "project sources",
  "material of a kind no acceptance covers",
]);
const agentSrc = fs.readFileSync(new URL("../src/agent.ts", import.meta.url), "utf8");
check(
  "the loop asks before running a private tool, and answers with a sentence",
  agentSrc.indexOf("privateDeadEnd(call.tool, call.args)") > 0 && agentSrc.indexOf("privateDeadEnd(call.tool, call.args)") < agentSrc.indexOf("await executeCall(call"),
  true,
);

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
