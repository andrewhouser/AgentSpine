/**
 * A run stays on the provider it moved to (M1.5, PLATFORM section 7): the agent loop carries `stayOn` from one
 * step to the next, so a run whose first provider failed does not ask it again at every step, and a re-ask on
 * the role one up does not send it back. test/provider-order.test.mjs proves the router half with `stayOn`
 * passed by hand; this drives `runAgent` itself.
 *
 * Two loopback servers on free ports: the fast tier always answers 503, the standard tier is scripted.
 * Run with `node test/provider-stay.test.mjs`.
 */
import http from "node:http";
import { checker, examplePolicy, fakeTool, final, finish, isolate, scriptedModel, toolCall } from "./loop-fixtures.mjs";

const root = isolate("provider-stay");
const model = await scriptedModel();
let fastHits = 0;
const fastServer = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    fastHits++;
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "fast tier down" } }));
  });
});
await new Promise((r) => fastServer.listen(0, "127.0.0.1", r));
process.env.FAST_LLM_URL = `http://127.0.0.1:${fastServer.address().port}/v1`;
process.env.FAST_MODEL = "test-fast";

const store = await import("../src/memory/store.ts");
const { runAgent } = await import("../src/agent.ts");
const { registry } = await import("../src/tools/index.ts");
const { check, counts } = checker();

registry.echo = fakeTool("echo", async (a) => `echoed ${a?.n ?? 0}`);

const run = async (replies) => {
  fastHits = 0;
  model.bodies.length = 0;
  model.script.length = 0;
  model.script.push(...replies);
  const runId = store.startRun({});
  store.beginRun(runId);
  const out = await runAgent("an invented easy task", examplePolicy(), runId, { budgetRunId: runId, tier: "fast", tools: ["echo"] });
  return { out, runId };
};

console.log("\na run stays on the provider it moved to\n");
let r = await run([toolCall("echo", { n: 1 }), toolCall("echo", { n: 2 }), final("done")]);
check("the run finishes on standard", r.out.summary, "done");
check("the dead fast server is asked once, at the first step, not at every step", fastHits, 1);
check("standard served all three steps", model.bodies.length, 3);
const served = JSON.parse(store.getRun(r.runId).served);
check("the run records who answered and why not the first", [served.provider, served.firstChoice?.provider, served.firstChoice?.reason], ["local", "fast", "moved"]);

console.log("\na re-ask one role up does not send it back\n");
r = await run([toolCall("echo", { n: 1 }), "not json at all", toolCall("echo", { n: 2 }), final("done")]);
check("the run finishes", r.out.summary, "done");
check("still one request to the fast server, after a re-ask on standard's own list", fastHits, 1);

console.log("\na new run starts from the top\n");
r = await run([final("done")]);
check("the next run asks the fast server first again", fastHits, 1);

fastServer.close();
model.close();
finish(counts, root);
