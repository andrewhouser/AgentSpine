/**
 * C7 (M1.15, owner's answer 2026-12-14): `profile.md` and descriptions of images shared earlier are private, each with
 * its own kind.
 *
 * Before this, both rode into every `deep` run that was not otherwise pinned, and so to the cloud provider: the profile
 * in the system block, an earlier image's description in the turn context. Two stand-in model servers record every
 * request body, so the assertions are about what the cloud was SENT. The controls show the cloud is reachable when
 * neither is in the run, and that accepting the kind opens it, as for any other kind.
 *
 * Safe to run: a throwaway database, policy and profile, loopback stand-ins on system-chosen ports, no real model.
 * Run with `node test/c7-profile-pictures.test.mjs`.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-c7-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
const policyPath = path.join(root, "policy.json");
fs.copyFileSync(new URL("../policy.example.json", import.meta.url), policyPath);
process.env.POLICY_PATH = policyPath;
const profilePath = path.join(root, "profile.md");
process.env.PROFILE_PATH = profilePath;
process.env.MODES_PATH = path.join(root, "modes.json");

const CANARY = "Wren-Halloway-lives-on-Quillfeather-Lane";
const PICTURE = "a-hand-drawn-map-of-the-Brackenmoor-allotments";

const standIn = (log) => {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      log.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: '{"action":"final","summary":"done"}', role: "assistant" } }],
          usage: { completion_tokens: 10, prompt_tokens: 10, total_tokens: 20 },
        }),
      );
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
};
const localLog = [];
const cloudLog = [];
const localServer = await standIn(localLog);
const cloudServer = await standIn(cloudLog);
Object.assign(process.env, {
  CLOUD_LLM_URL: `http://127.0.0.1:${cloudServer.address().port}/v1`,
  CLOUD_MODEL: "test-cloud",
  CLOUD_TOKENS_PER_DAY: "",
  CLOUD_TOKENS_PER_MONTH: "",
  CLOUD_TOKENS_PER_RUN: "",
  EMBEDDINGS_URL: "",
  FAST_LLM_URL: "",
  LLM_RETRIES: "0",
  LOCAL_LLM_URL: `http://127.0.0.1:${localServer.address().port}/v1`,
  LOCAL_MODEL: "test-local",
  OPENAI_API_KEY: "test-key",
  REFLECT_ENABLED: "false",
  VISION_LLM_URL: "",
});

const store = await import("../src/memory/store.ts");
const { runTask } = await import("../src/runner.ts");
const acc = await import("../src/acceptance.ts");
const { outputMark } = await import("../src/sensitivity.ts");
const kinds = await import("../src/source-kinds.ts");
const { workReason } = await import("../src/tools/draft.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(74)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const reset = () => {
  localLog.length = 0;
  cloudLog.length = 0;
};
const sent = (log, needle) => log.some((b) => b.includes(needle));
const pinKinds = (cid) => store.conversationPin(cid)?.kinds ?? null;

console.log("\nthe two kinds");
check("profile and pictures are kinds, with plain labels", [kinds.isSourceKind("profile"), kinds.isSourceKind("pictures"), kinds.KIND_LABELS.profile, kinds.KIND_LABELS.pictures], [true, true, "Profile", "Image descriptions"]);
check("look_at_image's output pins with kind pictures", outputMark("look_at_image", { id: 1, question: "q" }, null), { kinds: ["pictures"] });

console.log("\ncontrol: no profile, no image");
{
  const cid = store.createConversation("plain", null);
  reset();
  await runTask("what is two plus two", { conversationId: cid, tier: "deep" });
  check("a deep run reaches the cloud", cloudLog.length >= 1, true);
  check("and the thread is not pinned", pinKinds(cid), null);
}

console.log("\nprofile.md pins the run with kind profile");
fs.writeFileSync(profilePath, `# About me\n\n${CANARY}. Prefers short answers.\n`);
{
  const cid = store.createConversation("with a profile", null);
  reset();
  await runTask("what is two plus two", { conversationId: cid, tier: "deep" });
  check("nothing reaches the cloud", cloudLog.length, 0);
  check("the local model got the profile", sent(localLog, CANARY), true);
  check("the thread records the kind", pinKinds(cid), ["profile"]);
  // A profile is not work material: a draft from this run may still go to Gmail when the policy says so (CP2).
  const runId = store.rawDb.prepare("SELECT MAX(id) AS id FROM runs WHERE conversation_id = ?").get(cid).id;
  check("and a draft from it is not kept as a work file", await workReason(runId), null);

  // The system block is unchanged by the pin: the profile is still the same standing message on the next turn.
  reset();
  await runTask("and three plus three", { conversationId: cid, tier: "deep" });
  check("the next turn stays local too", [cloudLog.length, sent(localLog, CANARY)], [0, true]);

  // Accepting a cloud provider for the profile opens it, as for any kind.
  check("accept the cloud provider for profile", acc.setAcceptance("cloud", "profile", true).ok, true);
  const c2 = store.createConversation("accepted", null);
  reset();
  await runTask("what is two plus two", { conversationId: c2, tier: "deep" });
  check("with profile accepted, the run may use the cloud", sent(cloudLog, CANARY), true);
  acc.setAcceptance("cloud", "profile", false);
}
fs.rmSync(profilePath);

console.log("\nan earlier image's description pins the run with kind pictures");
{
  const cid = store.createConversation("with a picture", null);
  // An earlier turn that shared the picture: its description is cached on the attachment, bound to that turn's run.
  await runTask("here is the map", { conversationId: cid, tier: "deep" });
  const earlierRun = store.rawDb.prepare("SELECT MAX(id) AS id FROM runs").get().id;
  const id = store.addAttachment({ bytes: 10, conversationId: cid, kind: "image", mime: "image/png", name: "map.png", path: path.join(root, "map.png") });
  store.bindAttachments([id], earlierRun, cid);
  store.setAttachmentDescription(id, `It shows ${PICTURE}.`);
  reset();
  await runTask("which plot is nearest the gate", { conversationId: cid, tier: "deep" });
  check("nothing reaches the cloud", cloudLog.length, 0);
  check("the local model got the description", sent(localLog, PICTURE), true);
  check("the thread records the kind", pinKinds(cid), ["pictures"]);
}

console.log(`\n${passed} passed, ${failed} failed`);
localServer.close();
cloudServer.close();
fs.rmSync(root, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
