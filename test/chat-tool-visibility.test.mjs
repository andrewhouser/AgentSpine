/**
 * Which tools a chat turn is SHOWN — the structural half of the notify fix.
 *
 * The broker's gate (test/notify-gate.test.mjs) refuses a push nobody asked for. That was
 * necessary and not sufficient: with `notify` still listed, the observed default path in a
 * live chat was notify -> DENIED -> salvage the refused text into a reply. The answer got
 * through, but every ordinary question paid a wasted step and showed a denied call.
 *
 * So the visibility filter removes `notify` from a conversational run's registry unless the
 * user's own message asked for a push, read by the SAME `askedForPush` the gate uses. These
 * assertions pin the three things that matter: chat hides it, a requested push shows it,
 * and unattended runs — whose entire point is reaching someone who is away — are untouched.
 *
 * `look_at_image` is filtered by the same function for the same reason, arrived at from the
 * other direction: a tool the model can see is a tool it will reach for, and one whose every
 * invocation in an imageless thread must answer "there is no image #3 here" teaches it to
 * invent ids. So it is listed only when the conversation actually holds an image — which no
 * schedule, watcher or CLI run ever does.
 *
 * Run with `node test/chat-tool-visibility.test.mjs`.
 */
import os from "node:os";
import path from "node:path";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-visibility-${process.pid}-${Date.now()}.db`);
// The counts below assume every description is shown in full. A machine whose .env says TOOL_DOCS_MODE=core keeps tool_help.
process.env.TOOL_DOCS_MODE = "all";

const { __test } = await import("../src/agent.ts");
const { registry } = await import("../src/tools/index.ts");

const { settingTools } = __test;

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(
    `  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(58)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`,
  );
};

const has = (tools, name) => Object.hasOwn(tools, name);
// The fourth argument is `imagesAvailable`; these two model the ordinary imageless case.
const chat = (goal) => settingTools(registry, true, goal);
const job = (goal) => settingTools(registry, false, goal);
const chatWithImage = (goal) => settingTools(registry, true, goal, true);

console.log("\nwhich tools a chat turn is shown\n");

console.log("A LIVE CHAT TURN DOES NOT CARRY notify — replying IS the delivery");
check("'What is the weather like today?'", has(chat("What is the weather like today?"), "notify"), false);
check("'What is on my calendar tomorrow?'", has(chat("What is on my calendar tomorrow?"), "notify"), false);
check("'send me the weather' means tell me, not push me", has(chat("Send me the weather for Concord."), "notify"), false);
// Four are withheld from an ordinary chat turn: notify, look_at_image (no image here), tool_help, which exists
// only for LP6's one-line index and so is dropped while every description is shown in full (the default), and
// report_problem, which is for runs nobody is watching.
check("every other tool survives the filter", Object.keys(chat("What is the weather?")).length, Object.keys(registry).length - 4);
check("a chat turn never carries report_problem", has(chat("What is the weather?"), "report_problem"), false);
check("the original registry is not mutated", has(registry, "notify"), true);

console.log("\nBUT A USER WHO ASKS FOR A PUSH STILL SEES IT LISTED");
check("'send it to my phone'", has(chat("What's the weather? Send it to my phone."), "notify"), true);
check("'text me'", has(chat("Text me the forecast."), "notify"), true);
check("'notify me'", has(chat("Notify me when you have the forecast."), "notify"), true);
check("'alert me'", has(chat("Alert me if it is going to storm."), "notify"), true);

console.log("\nUNATTENDED RUNS ARE UNTOUCHED — reaching someone away is the point");
check("a scheduled brief keeps notify", has(job("Compile the morning brief."), "notify"), true);
check("a watcher keeps notify", has(job("Check the forecast and notify me if it changed."), "notify"), true);
// A job keeps notify and loses look_at_image (no conversation, so no images) and, by default, tool_help.
check("nothing else changes for a job", Object.keys(job("Compile the morning brief.")).length, Object.keys(registry).length - 2);
check("a job carries report_problem", has(job("Compile the morning brief."), "report_problem"), true);
check("a job never carries look_at_image", has(job("Compile the morning brief."), "look_at_image"), false);

console.log("\nA RESTRICTED REGISTRY WITHOUT notify PASSES THROUGH UNCHANGED");
const restricted = Object.fromEntries(Object.entries(registry).filter(([n]) => n !== "notify"));
check("chat over a notify-less registry", Object.keys(settingTools(restricted, true, "hi")).length, Object.keys(restricted).length - 3);

console.log("\nlook_at_image IS LISTED ONLY WHEN THE THREAD ACTUALLY HOLDS AN IMAGE");
check("an imageless chat turn does not carry it", has(chat("What is the weather?"), "look_at_image"), false);
check("a thread with an image does", has(chatWithImage("Is that a weed?"), "look_at_image"), true);
// Against the text-only turn: only look_at_image comes back (notify and, by default, tool_help stay out of both).
check("and it is the ONLY thing that changes", Object.keys(chatWithImage("Is that a weed?")).length, Object.keys(chat("What is the weather?")).length + 1);
check("the image rule does not resurrect notify", has(chatWithImage("Is that a weed?"), "notify"), false);
check("both filters can apply at once", has(chatWithImage("Is that a weed? Text me."), "notify"), true);
check("the original registry is still not mutated", has(registry, "look_at_image"), true);

console.log("\nNOTIFY NEVER MOVES THE SYSTEM PROMPT (H1)");
// A changed prompt costs a full prefill on the model host (29.7 s against 0.6 s), so what a chat turn
// may call and what its prompt lists are two different things.
const { listedTools, pushNote, systemFor } = __test;
const pushTurn = chat("Send that to my phone.");
const plainTurn = chat("What is the weather?");
check("a push turn may call notify", has(pushTurn, "notify"), true);
check("but the chat prompt never lists it", has(listedTools(pushTurn, true), "notify"), false);
check("so a push turn and a plain turn send the same prompt bytes", systemFor(listedTools(pushTurn, true), true) === systemFor(listedTools(plainTurn, true), true), true);
const note = pushNote(pushTurn, listedTools(pushTurn, true));
check("the push turn's message carries notify's description", /- notify: /.test(note), true);
check("and when to use it", /Send only what they asked to have on their phone/.test(note), true);
check("a plain turn's message carries nothing", pushNote(plainTurn, listedTools(plainTurn, true)), "");
check("an unattended run still lists notify in its prompt", has(listedTools(settingTools(registry, false, "nightly brief"), false), "notify"), true);
check("and needs no note", pushNote(registry, listedTools(registry, false)), "");

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
