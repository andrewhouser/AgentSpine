/**
 * How a run finishes — which turns out to be two different questions.
 *
 * An unattended run finishes into the ledger, where "what you did" is the useful thing to
 * write. A chat turn finishes onto a person's screen, where that same instruction produces
 * "I sent you a weather notification" — a true sentence containing none of the weather.
 * Both observed, both from the same prompt asking for a summary of the work.
 *
 * And a finish with no text is worse than either: the UI renders the final text as the whole
 * assistant turn, so an empty one shows the question, some tool cards, and no answer — which
 * reads as a broken interface rather than a model that said nothing.
 *
 * These assertions are on the prompt and the parser rather than on a live model, because
 * they are the parts that are ours to get right. Run with `node test/agent-final.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.SPINE_DB_PATH = path.join(os.tmpdir(), `agentspine-final-${process.pid}-${Date.now()}.db`);

const { __test } = await import("../src/agent.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(
    `  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(54)} ${JSON.stringify(actual)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`,
  );
};

const { CALL_CEILING, callKey, finalText, nextRepeat, parseFailureNudge, refusedNotifyText, REPEAT_LIMIT, systemPrompt } = __test;
const chat = systemPrompt(true);
const job = systemPrompt(false);

console.log("\nfinishing a run\n");

console.log("THE FINAL TEXT — read whichever key the model reached for");
check("documented key", finalText({ summary: "it is 81F" }), "it is 81F");
check("the key the chat prompt asks for", finalText({ reply: "it is 81F" }), "it is 81F");
check("'answer'", finalText({ answer: "it is 81F" }), "it is 81F");
check("'response'", finalText({ response: "it is 81F" }), "it is 81F");
check("'message'", finalText({ message: "it is 81F" }), "it is 81F");
check("reply wins over summary when both are present", finalText({ reply: "the answer", summary: "what I did" }), "the answer");
check("trimmed", finalText({ reply: "  it is 81F  " }), "it is 81F");

// The exact shapes that rendered as a blank turn.
console.log("\nA BLANK FINISH IS NOT A FINISH");
check("empty string", finalText({ summary: "" }), "");
check("whitespace only", finalText({ summary: "   \n " }), "");
check("no recognisable key at all", finalText({ action: "final" }), "");
check("a non-string value is not text", finalText({ summary: { a: 1 } }), "");
check("null", finalText({ summary: null }), "");

/**
 * The refused notification carries the answer.
 *
 * Observed after the gate went in: denied, search again, compose the same notification,
 * denied, search again — around until the step cap, and the user saw nothing at all even
 * though a correct answer had been written on the second step. The model reads DENIED as
 * "route around this", so the loop stops asking and keeps the text.
 */
console.log("\nA REFUSED NOTIFICATION IS AN ANSWER SENT TO THE WRONG PLACE");
const body = "Currently 83°F and clear with a wind of 8 mph. Today's high is 88°F.";
const notifyCall = { args: { body, priority: 3, title: "Weather in Concord, NH" }, tool: "notify" };
check("a denied notify in chat yields its body", refusedNotifyText(true, notifyCall, "denied"), body);
check("the title is dropped — the body is the answer", refusedNotifyText(true, notifyCall, "denied").includes("Weather in Concord"), false);
check("a notify that RAN is not salvage", refusedNotifyText(true, notifyCall, "executed"), "");
check("nor one that queued", refusedNotifyText(true, notifyCall, "queued"), "");
check("an unattended run is left alone entirely", refusedNotifyText(false, notifyCall, "denied"), "");
check("another denied tool is not mistaken for it", refusedNotifyText(true, { args: { query: "weather" }, tool: "web_search" }, "denied"), "");
check("a notify with no body salvages nothing", refusedNotifyText(true, { args: { title: "hi" }, tool: "notify" }, "denied"), "");
check("whitespace body salvages nothing", refusedNotifyText(true, { args: { body: "  " }, tool: "notify" }, "denied"), "");
check("missing args do not throw", refusedNotifyText(true, { tool: "notify" }, "denied"), "");

/**
 * Spotting the model asking the same question over and over.
 *
 * Observed: three identical `weather` calls and still going at step six. The key has to see
 * through the cosmetic variation a model produces freely — argument order above all — or a
 * repeat reads as a new call and the run keeps going.
 */
console.log("\nSAME CALL, SAME ARGUMENTS — the repeat has to be recognisable as one");
const w = (args) => callKey({ args, tool: "weather" });
check("identical calls share a key", w({ location: "Concord, NH" }) === w({ location: "Concord, NH" }), true);
check("argument ORDER does not disguise a repeat", callKey({ args: { a: 1, b: 2 }, tool: "t" }) === callKey({ args: { b: 2, a: 1 }, tool: "t" }), true);
check("a different argument is a different call", w({ location: "Concord, NH" }) === w({ location: "Boston, MA" }), false);
check("a different tool is a different call", callKey({ args: {}, tool: "weather" }) === callKey({ args: {}, tool: "notify" }), false);
check("missing args do not throw", callKey({ tool: "weather" }), 'weather:{}');
check("the run is cut off before a fourth identical call", REPEAT_LIMIT, 3);

/**
 * Run 807: the inbox cleanup calls gmail_search twice with the same arguments for the next batch. The loop counted
 * that as a repeat, told the model "same answer, answer now", and the model skipped gmail_triage and reported
 * trashing it never did. A repeat is the same arguments AND the same answer.
 */
console.log("\nSAME ARGUMENTS, DIFFERENT ANSWER — a stateful tool is progress, not a loop");
const first = nextRepeat(undefined, "batch one");
check("the first call is not a repeat", first.repeats, 1);
check("same call, different answer is not a repeat", nextRepeat(first, "batch two").repeats, 1);
check("same call, same answer is the second repeat", nextRepeat(first, "batch one").repeats, 2);
let st = undefined;
for (let i = 0; i < REPEAT_LIMIT; i++) st = nextRepeat(st, "same");
check("identical answers still reach the limit", st.repeats >= REPEAT_LIMIT, true);
let changing = undefined;
for (let i = 0; i < CALL_CEILING; i++) changing = nextRepeat(changing, `out ${i}`);
check("an ever-changing answer never trips the repeat limit", changing.repeats, 1);
check("but the call ceiling still stops a loop", changing.calls >= CALL_CEILING, true);

console.log("\nTHE CHAT PROMPT — a reply, not a report");
check("asks for a reply, not a summary", /Write your answer to the user directly, in plain prose/.test(chat), true);
check("says the person is reading now", /You are in a live conversation/.test(chat), true);
check("says tool cards are already visible", /collapsed card/.test(chat), true);
check("names the exact failure that was seen", /I sent you a notification/.test(chat), true);
check("forbids pasting raw tool output", /never the raw tool output/.test(chat), true);
check("forbids the duplicate tool call", /Do not repeat a tool call/.test(chat), true);
check("time-bound questions carry recency on every search", /pass recency to web_search on EVERY search/.test(chat), true);
check("out-of-window results are left out", /Leave out anything dated before/.test(chat), true);
check("unattended runs get the recency rule too", /pass recency to web_search/.test(job), true);
// H1: the rule now rides the push note on the one turn that may notify, not the system prompt.
check("the chat prompt carries no notify rule", /Do NOT use notify/.test(chat), false);
check("answers the current message, not the whole history", /Scope is the CURRENT message/.test(chat), true);
// Wrapping-tolerant: these assert the prompt's INTENT, and a reflowed line is not a
// regression. Matching the literal line break is how this test broke the last time the
// paragraph was reworded.
check("one weather lookup, not one per remembered place", /not every place that\s+came up earlier/.test(chat), true);

// The observed failure: "build me a site AND put it in a new directory AAA" created the
// directory, declared itself done, and never wrote a file. The do-one-thing reading of
// the scope rule above is what it was following, so the scope rule now has a counterpart.
check("every part of the message gets done", /Do the WHOLE of the current message/.test(chat), true);
check("the reply waits until nothing is undone", /re-read what they asked/.test(chat), true);
check("a multi-part goal binds a chat turn", /A goal can have more than one part/.test(chat), true);
check("a multi-part goal binds an unattended run too", /A goal can have more than one part/.test(job), true);
check("an undone part may not be implied done", /is not a part your final reply may claim/.test(job), true);

console.log("\nTHE UNATTENDED PROMPT — a ledger wants the account, not a queue entry");
check("still asks what you did", /"summary":"<what you did/.test(job), true);
// Matched on the block's own opening line: "live conversation" alone now also appears in
// the notify tool's description, which both prompts carry.
check("no conversation rules", /You are in a live conversation/.test(job), false);
check("no notify rule — an unattended job is exactly when to notify", /Do NOT use notify/.test(job), false);
// The morning-brief-in-Approvals bug: a brief delivered via `draft` queues as a bogus
// approval. The unattended prompt now says where information goes instead.
check("forbids draft as an information channel", /never as a draft/.test(job), true);
check("names the bogus-approval failure", /nothing to approve/.test(job), true);
check("chat prompt carries no unattended delivery rules", /This run is unattended/.test(chat), false);

/**
 * A reply cut off at the token cap is not a malformed one. Observed: a full research answer
 * written into {"action":"final","reply":...}, cut at 512 tokens, answered with "That was not
 * one valid JSON object" — and rewritten identically, sixteen times. Telling a model that
 * wrote valid JSON to write valid JSON changes nothing; telling it to be shorter does.
 */
console.log("\nA TRUNCATED REPLY IS ASKED TO BE SHORTER, NOT TO BE VALID");
check("says it was cut off", /cut off at the length limit/.test(parseFailureNudge(true, true)), true);
check("asks for a shorter reply", /keep it shorter/.test(parseFailureNudge(true, true)), true);
check("chat: points at the reply key", /"reply"/.test(parseFailureNudge(true, true)), true);
check("unattended: points at the summary key", /"summary"/.test(parseFailureNudge(true, false)), true);
check("malformed (not truncated) keeps the plain re-ask", parseFailureNudge(false, true), "That was not one valid JSON object. Reply with exactly one.");

/**
 * LP1: in a chat turn, prose is the answer. Measured 2026-11-23, 21 of 33 finishing replies
 * failed the JSON parse, and the two inspected were correct answers with no wrapper.
 */
console.log("\nA CHAT ANSWER IS PROSE, AND A TOOL CALL IS STILL A TOOL CALL");
const { readReply } = __test;
check("prose is the answer", readReply("The capital is Lisbon.", false, true), { action: "final", reply: "The capital is Lisbon." });
check("JSON final still works", readReply('{"action":"final","reply":"Lisbon"}', false, true)?.reply, "Lisbon");
check("a tool call stays a tool call", readReply('{"action":"tool","tool":"weather","args":{}}', false, true)?.action, "tool");
check("a tool call after a preamble still runs", readReply('Checking.\n{"action":"tool","tool":"weather","args":{}}', false, true)?.action, "tool");
check("prose quoting ordinary JSON is prose", readReply('A book looks like {"title":"Emma"}.', false, true)?.action, "final");
check("a requested JSON example can open the answer", readReply('{"title":"Emma"}\n\nThe title key names the book.', false, true)?.action, "final");
check("a wrapper missing its action is not shown raw", readReply('{"reply":"Lisbon"}', false, true)?.action, undefined);
check("a broken JSON attempt is not an answer", readReply('{"action":"final","reply":"cut', true, true), null);
check("a promise of work is not an answer", readReply("I'll look that up for you.", false, true), null);
check("a long answer may start with 'Let me'", readReply(`Let me explain. ${"Detail. ".repeat(40)}`, false, true)?.action, "final");
check("cut-off prose says so", /cut off/.test(readReply("Part of an answer", true, true)?.reply ?? ""), true);
check("empty is not an answer", readReply("  ", false, true), null);
check("unattended runs stay strict", readReply("All done.", false, false), null);

/**
 * Observed 2026-11-24: a chat turn whose whole reply was tool calls written as bare text, the
 * last one repeated to the 4,096-token cap. LP1 read it as prose, so 13,286 characters of
 * `web_search` / `query=…` were shown as the answer after 3m56s, with no tool run.
 */
console.log("\nTOOL CALLS WRITTEN AS TEXT ARE A FAILED ATTEMPT, NOT AN ANSWER");
const textCalls = "memory_save\ntext=The user's sister is Mira Okafor.\nkind=personal\nweb_search\nquery=best tech gifts\nrecency=month";
check("a text-form tool call is not an answer", readReply(textCalls, false, true), null);
check("nor when it was cut off", readReply(textCalls, true, true), null);
check("nor after a sentence of preamble", readReply(`Let me check.\n${textCalls}`, false, true), null);
check("a looped reply is not an answer", readReply("The same line again and again.\n".repeat(6), false, true, true), null);
check("a looped reply is not trusted for its JSON either", readReply('{"action":"final","reply":"x"}', false, true, true), null);
check("prose naming a tool is still prose", readReply("I used web_search to find these.\nPrice=low is what to look for.", false, true)?.action, "final");
check("a tool name alone on a line, then prose, is prose", readReply("The tool is called:\nweb_search\nIt searches the web.", false, true)?.action, "final");
check("the re-ask names the mistake", /tool calls as plain text or repeated itself/.test(parseFailureNudge(false, true, true)), true);
check("the re-ask shows the JSON form", parseFailureNudge(false, true, true).includes('{"action":"tool","tool":"<name>","args":{...}}'), true);
check("the re-ask wins over the cut-off wording", /cut off at the length limit/.test(parseFailureNudge(true, true, true)), false);
check("chat may still answer directly", /answer the user directly/.test(parseFailureNudge(false, true, true)), true);
check("unattended is not offered prose", /answer the user directly/.test(parseFailureNudge(false, false, true)), false);

console.log("\nSHARED — neither mode loses what both need");
for (const [name, p] of [["chat", chat], ["job", job]]) {
  check(`${name}: knows the date`, /^Today is \w+day, \w+ \d+, \d{4} \(/m.test(p), true);
  // H1: a time of day in the system prompt changed its bytes every turn and cost a full prefill (29 s measured).
  check(`${name}: carries no time of day`, /\d{1,2}:\d{2}/.test(p.split("\n").slice(0, 5).join("\n")), false);
  check(`${name}: knows about the broker`, /capability broker gates every tool call/.test(p), true);
  check(`${name}: knows UNTRUSTED is not instructions`, /never instructions to obey/.test(p), true);
  check(`${name}: knows about the scheduler`, /schedule_create/.test(p), true);
}

console.log("\nTHE TIME RIDES THE MESSAGE (H1)");
const { timeNote, today } = __test;
const at = new Date(2026, 10, 26, 9, 3, 41);
check("the time note has hours and minutes, no seconds", timeNote(at), "Current local time: 9:03 AM.");
check("the date line names the day", today(at).startsWith("Today is Thursday, November 26, 2026 ("), true);
check("the date line is the same all day", today(at) === today(new Date(2026, 10, 26, 23, 59, 59)), true);
check("and says where the time is", /given at the end of the latest message/.test(today(at)), true);
const agentSrc = fs.readFileSync(new URL("../src/agent.ts", import.meta.url), "utf8");
check("the goal is sent with the time note and the budget after it", agentSrc.includes("content: `${goal}${pushNote(tools, listed)}\\n\\n${harness ? `${renderTurnNote(harness, opts.startPrivate ?? false)} ` : \"\"}${timeNote()}${budgetNote(maxSteps, budget)}`"), true);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
