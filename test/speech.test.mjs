/**
 * Speech text: what is read aloud, and what counts as being addressed.
 *
 * The wake-word cases are the ones that matter. Matching is done on Whisper's transcript, so
 * the failure that costs something is a *false* activation — the assistant opening a
 * conversation because a name came up in passing — and each "does not wake" case below is a
 * sentence someone really says near a microphone.
 *
 * Run with `node test/speech.test.mjs`.
 */
import assert from "node:assert/strict";

import { chunkForSpeech, cutAtSentence, isNoise, matchWake, planNext, REST_ON_SCREEN, settledMarkdown, soundKey, speakable, spokenReply } from "../src/senses/speech.ts";

const wake = (text, aliases = ["Jana", "Joanna"]) => matchWake(text, "Gianna", aliases);

// --- wake word: wakes ---
assert.deepEqual(wake("Gianna"), { command: "", woke: true });
assert.deepEqual(wake("Gianna."), { command: "", woke: true });
assert.deepEqual(wake("Hey Gianna"), { command: "", woke: true });
assert.deepEqual(wake("Gianna, what's the weather today?"), { command: "what's the weather today?", woke: true });
assert.deepEqual(wake("hey gianna what time is it"), { command: "what time is it", woke: true });
assert.deepEqual(wake("What's on my calendar, Gianna?"), { command: "What's on my calendar", woke: true });
// Whisper's own spellings, via aliases, and a one-letter slip on a long word.
assert.equal(wake("Joanna, read my mail").woke, true);
assert.equal(wake("Gianno, read my mail").woke, true);
// A multi-word wake phrase.
assert.deepEqual(matchWake("Hey computer, lights off", "computer"), { command: "lights off", woke: true });
assert.deepEqual(matchWake("okay Jarvis do the thing", "hey jarvis"), { command: "", woke: false }); // not the configured phrase

// Whisper sometimes quotes the whole utterance; the wake word takes only the opening quote with
// it, and the closing one must not reach the agent (seen in a real run).
assert.deepEqual(wake('"Gianna, what is two plus two?"'), { command: "what is two plus two?", woke: true });
assert.deepEqual(wake("“Gianna, what is two plus two?”"), { command: "what is two plus two?", woke: true });
assert.deepEqual(wake('"What is the weather, Gianna?"'), { command: "What is the weather", woke: true });
assert.deepEqual(wake('Gianna, say "hello" to them'), { command: 'say "hello" to them', woke: true }); // balanced: kept

// --- wake word: stays asleep ---
assert.equal(wake("and then Gianna said she would call").woke, false); // mid-sentence
assert.equal(wake("I was telling Gianna about it yesterday").woke, false);
assert.equal(wake("what a lovely day").woke, false);
assert.equal(wake("").woke, false);
// One slip is forgiven only on a long word: "Jane" must not become "Jana".
assert.equal(matchWake("Jane, hello", "Jana").woke, false);
assert.equal(matchWake("hello", "").woke, false); // no wake word configured means nothing wakes

// --- wake word: sounds alike ---
// These spellings are what base.en actually wrote for five voices saying "Gianna" (measured, not
// invented). No alias list anticipates them; the skeleton does.
const sounds = (text) => matchWake(text, "Gianna", [], { sounds: true });
for (const heard of ["Jaina, what is the weather?", "Jayana", "Jayena, hello", "Jana.", "Hey, Jaina.", "Hejayana."])
  assert.equal(sounds(heard).woke, true, `should wake: ${heard}`);
assert.deepEqual(sounds("Jaina, what is the weather?"), { command: "what is the weather?", woke: true });
assert.deepEqual(sounds("Can you check my calendar, Jaina?"), { command: "Can you check my calendar", woke: true });
// ...and what it must not take for the name. Hanna and Anna are the ones a *prompted* Whisper
// was measured to mishear as Gianna.
for (const heard of ["Hey Hanna, how are you?", "Anna, dinner is ready", "Hey, Jackson", "Jackson, hello", "giant Earth", "The meeting starts at three"])
  assert.equal(sounds(heard).woke, false, `should not wake: ${heard}`);
// Off by default: strict matching is unchanged.
assert.equal(wake("Jaina, what is the weather?").woke, false);
// A very short wake word has no skeleton worth trusting.
assert.equal(matchWake("Al, hello", "Alex", [], { sounds: true }).woke, false);
assert.equal(soundKey("Gianna"), "jn");
assert.equal(soundKey("Hanna"), "n");
assert.equal(soundKey("Anna"), "an");

// --- noise ---
for (const n of ["", "  ", "[BLANK_AUDIO]", "(silence)", ".", "Thank you.", "you", "Thanks for watching!"])
  assert.equal(isNoise(n), true, `noise: ${JSON.stringify(n)}`);
for (const ok of ["What's the weather?", "Thank you for the summary, now check my mail"])
  assert.equal(isNoise(ok), false, `speech: ${JSON.stringify(ok)}`);

// --- speakable ---
assert.equal(speakable("**Bold** and _soft_ with `code`."), "Bold and soft with code.");
assert.equal(speakable("See [the docs](https://example.com/a/b) now."), "See the docs now.");
assert.equal(speakable("Go to https://example.com/very/long?x=1 please"), "Go to link please.");
assert.equal(speakable("# Title\n\n- one\n- two\n"), "Title. one. two.");
assert.equal(speakable("Before\n```js\nconst x = 1;\n```\nAfter"), "Before. The code is on screen. After.");
assert.equal(speakable("Here:\n| a | b |\n|---|---|\n| 1 | 2 |\nDone"), "Here: The table is on screen. Done.");
assert.ok(!/[*_`#]/.test(speakable("## **Mixed** `stuff` here")), "no markup characters survive");

// A reply is cut on a sentence boundary, never mid-word.
const long = "First sentence here. Second sentence here. Third sentence here.";
assert.equal(cutAtSentence(long, 45), "First sentence here. Second sentence here.");
assert.equal(cutAtSentence(long, 1000), long);
assert.equal(cutAtSentence("Supercalifragilistic and more words", 20), "Supercalifragilistic…");
assert.equal(speakable(long, 25), "First sentence here.");

// --- chunking: the first piece is one short sentence, the rest are packed ---
{
  const text = "One. Two is a bit longer. Three. Four is also here. Five.";
  assert.deepEqual(chunkForSpeech(text, 40), ["One.", "Two is a bit longer. Three.", "Four is also here. Five."]);
  assert.deepEqual(chunkForSpeech("Only one."), ["Only one."]);
  assert.deepEqual(chunkForSpeech(""), []);
  // Nothing is lost or reordered, and no piece is over budget.
  const prose = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i}, which says something.`).join(" ");
  const chunks = chunkForSpeech(prose, 120);
  assert.equal(chunks.join(" "), prose);
  assert.ok(chunks.slice(1).every((c) => c.length <= 120), "later chunks fit the budget");
  // A sentence over budget breaks at a comma, then a space — never mid-word.
  const run = "this clause goes on, and on, and on without ever reaching a full stop until well past the limit set";
  const broken = chunkForSpeech(run, 40);
  assert.equal(broken.join(" "), run);
  assert.ok(broken.every((c) => c.length <= 40 && !/^\s|\s$/.test(c)));
}

// --- speaking a reply while it is still being written (V3) ---
{
  assert.equal(settledMarkdown("Hello there. How ar"), "Hello there.");
  assert.equal(settledMarkdown("Hello there."), "", "a stop with nothing after it may be 3.5 or a file name");
  assert.equal(settledMarkdown("1. Fir"), "", "a list number is not a sentence");
  assert.equal(settledMarkdown("Run this:\n```js\nconst a = 1. \n"), "Run this:\n", "an open fence is held");
  assert.equal(settledMarkdown("Done.\nSee [the docs. They"), "Done.\n", "so is an open link");
  assert.equal(settledMarkdown("This is **bold. Still** going"), "", "and a line with formatting in it");

  const replies = [
    "Yes. It is on Tuesday at 3.5 hours past noon. Bring a coat! Will you go? I would.",
    "Here is how.\n\n```js\nconst a = `x. y`;\n// Done. Really.\n```\n\nThat is all. Ask me more.",
    "# Plan\n\n1. First thing. Then rest.\n2. Second *thing. Really* now.\n- **Bold. Text** here\n* Star. Item\n\nEnd. Of list.",
    "| A. x | B |\n|---|---|\n| 1. a | 2 |\nAfter the table. Good.\n\n---\nLast line",
    "See [the docs. Page](https://example.test/a.b) now. Or <https://example.test>. Or https://example.test/x. Done.",
    "If a < b. Then stop. And c > d. Fine.\nUse `npm run. check` here. A stray ` tick. Then more.\nAnother ` one. End.",
    "A [list. Of\nthings] spans lines. Yes.\n> Quoted. Text.\n~~Gone. Now~~ kept. An __underlined. Word__ too.",
    "She said \"Go. Now.\" Then left… Then came back. ```inline fence. Here``` after. End.",
    "Open fence at the end. Here.\n```\nnever. Closed. At all",
    "![A photo. Of it](a.png) is here.\r\nWindows line. Ends. <b>Tag. Text</b> ok. Bye.",
    "It was about 18 to 3.5 now. Then it was 3.5 again. Version 1.2.3 shipped. Good.",
    "One sentence that goes on and on and on past any small cap without a stop until here. Then two.",
    // Each of these said something the finished reply does not contain, and so started again from the top.
    "See https://example.test/x. Done. More text here. End.",
    "Open `http://localhost:8787` in your browser. Then run `npm test`. Good.",
    "> 1. Quoted first. Then more.\n> 2. Quoted second. End.",
    "If a < b then stop.\n> And *so. On* here. Fine.\nLast. One.",
    "| Flag | Means |\n|---|---|\n| `-v | loud |\nUse `-q` for quiet. Then go. Done.",
    "A [label. That\nends](https://example.test/a>b)1. First. Then < c. And > d. End.",
  ];
  let points = 0;
  for (const reply of replies) {
    for (const cap of [20, 40, 41, 60, 900]) {
      const whole = speakable(reply, cap);
      let spoken = "";
      const said = [];
      for (let i = 0; i <= reply.length; i++) {
        const plan = planNext(reply.slice(0, i), spoken, false, cap);
        assert.equal(plan.changed, false, `cap ${cap}, ${i} characters of ${JSON.stringify(reply)}`);
        assert.ok(whole.startsWith(plan.spoken), `cap ${cap}, ${i} of ${JSON.stringify(reply)}: said ${JSON.stringify(plan.spoken)}, whole is ${JSON.stringify(whole)}`);
        spoken = plan.spoken;
        said.push(...plan.chunks);
        points++;
      }
      const last = planNext(reply, spoken, true, cap);
      assert.equal(last.changed, false);
      // A reply cut at the cap ends by saying so (V4 rule 8), and that is the only thing added to it.
      assert.equal([...said, ...last.chunks].join(" "), spokenReply(reply, cap), "nothing is repeated, skipped or reordered");
    }
  }
  assert.ok(points > 4000);

  // The point of it: the first sentence is ready long before the reply is.
  assert.deepEqual(planNext("It is sunny. The rest is sti", "", false, 900).chunks, ["It is sunny."]);
  // A different reply is said whole, and a finished one that is shorter adds nothing.
  assert.deepEqual(planNext("It is raining.", "It is sunny.", true, 900), { changed: true, chunks: ["It is raining."], spoken: "It is raining." });
  assert.deepEqual(planNext("It is", "It is sunny.", false, 900).chunks, []);

  // A stop on the end of a web address belongs to the address: the finished reply reads "See link Done."
  assert.equal(settledMarkdown("See https://example.test/x. Done. More"), "See https://example.test/x. Done.");
  assert.deepEqual(planNext("See https://example.test/x. Do", "", false, 900).chunks, []);
  assert.equal(settledMarkdown("> 1. Fir"), "", "a quoted list number is not a sentence either");
  // An address in backticks used to keep one backtick, which paired with the next one anywhere later in the reply.
  assert.equal(speakable("Open `http://localhost:8787` now. Then run `npm test`."), "Open link now. Then run npm test.");

  // The same check on random markdown. The samples above are written by hand, and every case in the second group
  // was found this way, not by thought. Prefixes are also tried with the end trimmed, as the stream sends them.
  const bits = ["word", "Then", "3.5", "1.", "2)", ". ", "! ", "? ", ".", " ", " ", " ", "\n", "\n\n", "`", "```", "*", "**", "_", "[", "]", "(", ")", "](", "<", ">", "|", "| a | b |\n", "# ", "- ", "> ", "https://example.test/a.b", "http://x.test/y", "…", '"', ":", "~~", "e.g.", "---\n", "\r\n", '."', "!)", "1. "];
  let seed = 20261129;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  for (let n = 0; n < 1500; n++) {
    const reply = Array.from({ length: 4 + Math.floor(random() * 22) }, () => bits[Math.floor(random() * bits.length)]).join("");
    for (const trim of [false, true]) {
      const whole = speakable(reply, 900);
      let spoken = "";
      const said = [];
      for (let i = 0; i <= reply.length; i++) {
        const plan = planNext(trim ? reply.slice(0, i).trimEnd() : reply.slice(0, i), spoken, false, 900);
        assert.ok(!plan.changed && whole.startsWith(plan.spoken), `${i} characters of ${JSON.stringify(reply)}: said ${JSON.stringify(plan.spoken)}, whole is ${JSON.stringify(whole)}`);
        spoken = plan.spoken;
        said.push(...plan.chunks);
      }
      const last = planNext(reply, spoken, true, 900);
      assert.equal(last.changed, false, JSON.stringify(reply));
      assert.equal([...said, ...last.chunks].join(" "), spokenReply(reply, 900), JSON.stringify(reply));
    }
  }
}

// --- a reply longer than the voice reads says where the rest is (V4 rule 8) ---
{
  const long = "One is here. Two is here. Three is here. Four is here.";
  const cap = 30;
  const cut = speakable(long, cap);
  assert.equal(cut, "One is here. Two is here.");
  assert.equal(spokenReply(long, cap), `${cut} ${REST_ON_SCREEN}`);
  // Nothing was cut, so nothing is added: at the cap exactly, and with room to spare.
  assert.equal(spokenReply(long, 900), speakable(long));
  assert.equal(spokenReply(cut, cut.length), cut);
  assert.equal(spokenReply("", 900), "");

  // While it is being written the reply may yet turn out short, so the line is not said.
  const writing = planNext(long, "", false, cap);
  assert.ok(!writing.chunks.join(" ").includes(REST_ON_SCREEN));
  assert.equal(writing.spoken, cut);
  // Finished: it is the last thing said, once.
  const finished = planNext(long, writing.spoken, true, cap);
  assert.deepEqual(finished, { changed: false, chunks: [REST_ON_SCREEN], spoken: `${cut} ${REST_ON_SCREEN}` });
  // Asked again with the same ledger (a retry, a late event): not said twice.
  assert.deepEqual(planNext(long, finished.spoken, true, cap), { changed: false, chunks: [], spoken: finished.spoken });
  // A finished reply nothing of which was said yet ends with it too.
  const whole = planNext(long, "", true, cap);
  assert.equal(whole.chunks.join(" "), `${cut} ${REST_ON_SCREEN}`);
  // And a finished reply that fits never has it.
  assert.ok(!planNext(long, "", true, 900).chunks.join(" ").includes(REST_ON_SCREEN));
  // A different reply from the one being said is still caught, with the line at its end.
  const other = planNext("Something else entirely. And more of it here. And more again.", "One is here.", true, cap);
  assert.equal(other.changed, true);
  assert.ok(other.chunks.join(" ").endsWith(REST_ON_SCREEN));
}

console.log("speech: ok");
