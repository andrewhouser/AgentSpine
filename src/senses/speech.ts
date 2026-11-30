/**
 * The text side of talking to the assistant — what to say out loud, and what counts as being
 * addressed. Pure functions only, so the two judgement calls that decide whether voice feels
 * right are testable without a microphone.
 *
 * ## Why the wake word is matched on a transcript
 *
 * The usual wake-word engines ship a model per phrase, trained offline, so "configurable"
 * means "go and train one". Matching Whisper's transcript instead makes any word work the
 * moment it is typed into Settings, at the price of the thing Whisper is bad at: spelling a
 * name the way you meant. `matchWake` therefore takes a list of aliases (the spellings it
 * actually produces) and tolerates one slip on a long word, and the wake model's output is
 * only ever used to decide *whether* to listen — what gets sent to the agent is transcribed
 * again by the accurate model.
 *
 * ## Why the wake word must be at the edge
 *
 * "…and then Gianna said she'd call" contains the wake word and is not addressed to anyone.
 * Spurious activation is worse than a missed one — it puts the assistant into listening
 * mode and then speaks to a room that wasn't talking to it — so the word only counts at the
 * start of an utterance (after an optional "hey") or at its very end.
 */

// --- speaking ---

/**
 * Markdown to something a voice can read.
 *
 * The reply is written for the screen: code fences, tables and URLs are exactly the parts a
 * synthesiser reads as noise ("backtick backtick backtick"). Code and tables are replaced by
 * a short pointer to the screen rather than dropped, so the listener knows something was
 * there; a URL becomes the word "link" because its characters are meaningless aloud.
 */
export const speakable = (markdown: string, maxChars = Infinity): string => {
  let text = markdown.replace(/\r\n?/g, "\n");

  // Fenced code, then tables — block-level things first, before line rules mangle them.
  text = text.replace(/```[\s\S]*?(?:```|$)/g, "\nThe code is on screen.\n");
  text = text.replace(/(?:^[ \t]*\|.*\|[ \t]*\n?)+/gm, "\nThe table is on screen.\n");

  text = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1") // image: keep its alt text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // link: keep its label
    .replace(/<https?:\/\/[^>]+>/g, "link")
    // An address stops at a backtick or an angle bracket. Taking them into the address left `http://localhost:8787`
    // with one stray backtick, which then paired with the next one in the reply, however far on.
    .replace(/https?:\/\/[^\s`<>]+/g, "link")
    .replace(/<[^>]+>/g, "") // stray HTML
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1");

  // Each remaining line becomes its own sentence, so a bullet list is paced rather than run
  // together into one breathless clause.
  text = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/[.!?:;]["')\]]?$/.test(line) ? line : `${line}.`))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  return cutAtSentence(text, maxChars);
};

/**
 * Trim to `max` characters on a sentence boundary.
 *
 * Falls back to a word boundary only when the very first sentence is longer than the budget —
 * cutting mid-word to hit a number is the one outcome worse than a slightly long reply.
 */
export const cutAtSentence = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (end > 0) return head.slice(0, end + 1);
  const space = head.lastIndexOf(" ");
  return `${space > 0 ? head.slice(0, space) : head}…`;
};

/**
 * Split cleaned speech into pieces to synthesise one at a time.
 *
 * The synthesiser is only a little faster than real time, so one request for a whole reply
 * means silence for as long as the reply is long. Cutting it up lets the first sentence start
 * almost immediately and the rest be made while it plays — the listener hears one continuous
 * voice and never waits more than the first sentence.
 *
 * The first piece is a single sentence on purpose (that is the wait the listener feels); the
 * rest are packed up to `restMax` characters so each request amortises its fixed cost over more
 * speech. A sentence longer than the budget is broken at a comma, then a space, never mid-word.
 */
export const chunkForSpeech = (text: string, restMax = 240): string[] => {
  const sentences = text.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const pieces = sentences.flatMap((sentence) => breakLong(sentence, restMax));
  if (!pieces.length) return [];

  const [first, ...rest] = pieces as [string, ...string[]];
  const chunks = [first];
  for (const piece of rest) {
    const last = chunks.length > 1 ? (chunks[chunks.length - 1] as string) : "";
    if (last && last.length + 1 + piece.length <= restMax) chunks[chunks.length - 1] = `${last} ${piece}`;
    else chunks.push(piece);
  }
  return chunks;
};

const breakLong = (sentence: string, max: number): string[] => {
  if (sentence.length <= max) return [sentence];
  const head = sentence.slice(0, max);
  const at = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "));
  const cut = at > max / 3 ? at + 1 : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : max;
  return [sentence.slice(0, cut).trim(), ...breakLong(sentence.slice(cut).trim(), max)].filter(Boolean);
};

/**
 * The part of a reply still being written that nothing written later can change the reading of (V3).
 *
 * `speakable` works on finished markdown, and some of its rules reach across lines: a code fence, inline code, a
 * link or a tag is not known to be one until it closes. So anything open is held back from the start of its line. On
 * the line still being written, a finished sentence counts only when the line has no formatting in it, and a list
 * number ("1.") is not a sentence. Holding too much only costs a moment. Letting go too early says the wrong thing
 * aloud, so every doubt holds. `test/speech.test.mjs` checks every prefix of its sample replies.
 */
export const settledMarkdown = (markdown: string): string => {
  let text = markdown.replace(/\r\n?/g, "\n");
  // Holding a line back can take away the mark that closed something earlier (a stray backtick paired with one on the
  // line being written), so the rules run until they change nothing. Each pass only shortens the text, so it ends.
  for (let cut = false; ; cut = true) {
    const next = settleOnce(text, cut);
    if (next === text) return text;
    text = next;
  }
};

const settleOnce = (input: string, cut: boolean): string => {
  let text = input;
  // Closed fences and table rows are blanked at the same length, in the order `speakable` takes them out, so the
  // checks below do not read code or a cell as prose. A backtick in a cell is not there to pair with a later one.
  const blank = (t: string): string =>
    t.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, "x")).replace(/^[ \t]*\|.*\|[ \t]*$/gm, (row) => "x".repeat(row.length));
  // A link's address goes before tags are looked for, so a ">" inside one closes nothing.
  const noAddresses = (t: string): string =>
    t.replace(/(!\[[^\]]*\]|\[[^\]]+\])(\([^)]*\))/g, (_, label: string, address: string) => label + address.replace(/[^\n]/g, "x"));
  const holdFrom = (at: number): void => {
    if (at >= 0) text = text.slice(0, text.lastIndexOf("\n", at - 1) + 1);
  };
  holdFrom(blank(text).indexOf("```"));

  const ticks = [...blank(text).matchAll(/`/g)];
  if (ticks.length % 2) holdFrom(ticks[ticks.length - 1]!.index);
  for (const [open, close] of [["<", ">"], ["[", "]"], ["](", ")"]] as const) {
    const seen = open === "<" ? noAddresses(blank(text)) : blank(text);
    const lastBreak = seen.lastIndexOf("\n");
    for (let at = seen.indexOf(open); at >= 0; ) {
      const end = seen.indexOf(close, at + open.length);
      // Held while it is open, and also when it opened on an earlier line and closes on the line still being written.
      // `speakable` takes a tag or a link's address out, line break and all, so the two lines become one and the
      // earlier line's formatting reaches into this one. A link's label is kept, but where it ends decides what
      // the rest of the line starts with (a list number, say).
      if (end < 0 || (at < lastBreak && end > lastBreak)) {
        holdFrom(at);
        break;
      }
      at = seen.indexOf(open, end + close.length);
    }
  }

  const lineStart = text.lastIndexOf("\n") + 1;
  const line = text.slice(lineStart);
  if (/[*_~`<[|#]/.test(line)) return text.slice(0, lineStart);
  let end = 0;
  // Not "…": `speakable` adds a full stop after one at the end of a line, and this line may go on.
  // The stop has to be followed by something, which the first pass checks. A later pass sees the text already cut
  // there, so the end of the line counts for it.
  for (const m of line.matchAll(cut ? /[.!?]["')\]]?(?=\s|$)/g : /[.!?]["')\]]?(?=\s)/g)) {
    const stop = m.index + m[0].length;
    // A stop on the end of a web address is part of the address to `speakable` ("link"), so the sentence has not
    // ended there. Cut at it and the piece is said as "See link." when the whole reply reads "See link Done.", and
    // the reply then starts again from the top (found by fuzzing, 216 of 3,000 random replies).
    if (!/https?:\/\/[^\s`<>]*$/.test(line.slice(0, stop))) end = stop;
  }
  return text.slice(0, lineStart) + (/^[\s>]*\d+[.)]$/.test(line.slice(0, end)) ? "" : line.slice(0, end));
};

export interface SpeechPlan {
  /** What was already said is not how this reply begins, so it is a different reply. */
  changed: boolean;
  /** What to say next, in order. */
  chunks: string[];
  /** Everything said once those are played. Sent back with the next request. */
  spoken: string;
}

/**
 * The text up to its last plain stop whose following space is also inside `max`, which is where `cutAtSentence` can
 * cut. The closing space is added before the cut, so the "3." of "3.5" at the edge is never taken for a stop.
 */
const throughLastStop = (text: string, max: number): string => {
  const head = `${text} `.slice(0, max);
  const end = Math.max(...[". ", "! ", "? "].map((stop) => head.lastIndexOf(stop)));
  return end > 0 ? head.slice(0, end + 1) : "";
};

/** Said after a reply that was cut at the cap. The screen always has all of it; this says so (V4 rule 8). */
export const REST_ON_SCREEN = "The rest is on the screen.";

/**
 * A finished reply as it is spoken: cut at `maxChars`, and when that cut anything, ending with where the rest is.
 * Before this a long answer simply stopped, and across a room that is indistinguishable from an answer that ended.
 * The line is outside the cap, since it is about the cap. It is one sentence, so the reply is never much longer for it.
 */
export const spokenReply = (markdown: string, maxChars: number): string => {
  const cut = speakable(markdown, maxChars);
  return cut && cut.length < speakable(markdown).length ? `${cut} ${REST_ON_SCREEN}` : cut;
};

/**
 * What to say next of a reply that may still be being written, given what has already been said. The cap holds over
 * the whole reply. `cutAtSentence` cuts only after a plain stop followed by a space, so while the reply is being
 * written nothing past the last such stop is said. The finished reply then never
 * turns out to be shorter than what was said.
 *
 * Only the finished reply can end with `REST_ON_SCREEN`: until then it is not known that anything will be cut. It
 * goes through the same `spoken` ledger as every other sentence, so asking again does not say it twice.
 */
export const planNext = (markdown: string, spoken: string, done: boolean, maxChars: number): SpeechPlan => {
  const ready = done ? spokenReply(markdown, maxChars) : throughLastStop(speakable(settledMarkdown(markdown)), maxChars);
  if (ready.startsWith(spoken)) {
    const rest = ready.slice(spoken.length).trim();
    return { changed: false, chunks: chunkForSpeech(rest), spoken: rest ? ready : spoken };
  }
  if (spoken.startsWith(ready)) return { changed: false, chunks: [], spoken };
  return { changed: true, chunks: done ? chunkForSpeech(ready) : [], spoken: done ? ready : "" };
};

// --- listening ---

/**
 * What Whisper writes when there was nothing to write.
 *
 * It does not return empty on silence or room noise; it returns a bracketed marker, or a
 * stock phrase learned from the subtitles it was trained on. Sending "Thank you." to an
 * agent that can call tools as though it were an instruction is a real failure mode, so these
 * are dropped before they can become one.
 */
const NOISE = [
  /^\[.*\]$/,
  /^\(.*\)$/,
  /^[\s.,!?…-]*$/,
  /^(?:you|thank you|thanks|thanks for watching|thank you for watching|bye|okay|ok|uh|um|hmm|mm)[\s.,!?]*$/i,
];

export const isNoise = (text: string): boolean => {
  const t = text.trim();
  return !t || NOISE.some((pattern) => pattern.test(t));
};

const GREETINGS = new Set(["hey", "hi", "hello", "okay", "ok", "yo", "hay"]);

const norm = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");

/** Edit distance, capped: all this needs to know is "equal", "one slip", or "different". */
const slips = (a: string, b: string): number => {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] as number;
      row[j] = Math.min(above + 1, (row[j - 1] as number) + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length] as number;
};

/**
 * A rough "how does this sound" key: the consonant skeleton of a word.
 *
 * This exists because of a measurement, not a guess. Five synthetic voices saying "Gianna" were
 * transcribed by `base.en` as "Jaina", "Jayana", "Jayena", "Jana" and "Hejayana" — never the
 * configured spelling, and never the same one twice — so an alias list can only ever chase
 * what Whisper wrote last time. They share one thing, which is that they are all J-N: so
 * compare *that*. Vowels, `y`, `w` and `h` are what Whisper varies and what a person's accent
 * varies, so they are dropped; `gi/ge/gy` is folded to `j` because that is how it is said.
 *
 * Telling Whisper the word in its prompt looked like the principled fix and was measured to be
 * a trap: it fixes the spelling (15/15) and also makes it hear "Hanna", "Gina" and "Anna" as
 * "Gianna" (9/26 false wakes unprompted-speech) — the prompt is a prior, and the prior wins.
 * Matching sounds on an *unprompted* transcript has neither problem.
 *
 * What it costs: near-homophones wake it too — a "Gianna" skeleton is J-N, and so is "Jane".
 * That is inherent to hearing a name through a transcript, which is why a distinctive wake
 * word wakes less by accident, and why this is a setting rather than a hard-wired behaviour.
 */
export const soundKey = (word: string): string => {
  const w = norm(word)
    .replace(/'/g, "")
    .replace(/^kn/, "n")
    .replace(/^wr/, "r")
    .replace(/ph/g, "f")
    .replace(/dg/g, "j")
    .replace(/g(?=[iey])/g, "j")
    .replace(/[ck]+/g, "k")
    .replace(/q/g, "k")
    .replace(/z/g, "s")
    .replace(/x/g, "ks");
  // A leading vowel is kept — "Anna" must not collapse into "Hanna" — everything else is dropped.
  const lead = /^[aeiou]/.test(w) ? "a" : "";
  const skeleton = w.replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
  return lead + skeleton;
};

export interface WakeOptions {
  /** Also accept words that sound like the wake word. See `soundKey`. */
  sounds?: boolean;
}

/**
 * Drop a quotation mark left dangling at one end.
 *
 * The decoder prompt asks Whisper for "a clearly punctuated transcript", and it sometimes
 * answers by quoting the whole utterance — `"Gianna, what is two plus two?"`. Removing the
 * wake word takes the opening quote with it and leaves the closing one on the end of the
 * command, which was seen on screen as `what is two plus two?"` in the sent message. A pair
 * that is actually balanced inside the command is left alone.
 */
const unquote = (text: string): string => {
  let t = text;
  const straight = (t.match(/"/g) ?? []).length;
  if (straight % 2 === 1) t = t.replace(/^"/, "").replace(/"$/, "");
  if (/^“/.test(t) && !t.includes("”")) t = t.slice(1);
  if (/”$/.test(t) && !t.includes("“")) t = t.slice(0, -1);
  return t.trim();
};

export interface WakeMatch {
  /** What was said besides the wake word, with its original casing and punctuation. */
  command: string;
  woke: boolean;
}

/**
 * Was this utterance addressed to the assistant, and if so, what followed?
 *
 * `command` is empty for a bare "Gianna" — the caller's cue to open the conversation and wait,
 * rather than send nothing to the agent.
 */
export const matchWake = (
  transcript: string,
  wake: string,
  aliases: readonly string[] = [],
  options: WakeOptions = {},
): WakeMatch => {
  const tokens = transcript.trim().split(/\s+/).filter(Boolean);
  const words = tokens.map(norm);
  const none: WakeMatch = { command: "", woke: false };
  if (!tokens.length || !wake.trim()) return none;

  const variants = [wake, ...aliases]
    .map((v) => v.trim().split(/\s+/).map(norm).filter(Boolean))
    .filter((v) => v.length > 0);

  // Whether the words at `at` spell a variant. One slip is forgiven only on a word long
  // enough that it cannot plausibly be a different word ("jana" vs "jane" must not match).
  const matchesAt = (at: number, toEnd = false): number => {
    for (const variant of variants) {
      if (at + variant.length > words.length) continue;
      if (toEnd && at + variant.length !== words.length) continue;
      const ok = variant.every((v, i) => {
        const heard = words[at + i] as string;
        if (heard === v || (v.length >= 5 && slips(heard, v) <= 1)) return true;
        if (!options.sounds || v.length < 4) return false;
        // Sounds alike: same skeleton, and not a wildly different length — "Jayana" for
        // "Gianna" yes, "Jackson" no. Too-short skeletons say nothing and are not trusted.
        const key = soundKey(v);
        return key.length >= 2 && soundKey(heard) === key && Math.abs(heard.length - v.length) <= 2;
      });
      if (ok) return variant.length;
    }
    return 0;
  };

  const tidy = (list: string[]): string => unquote(list.join(" ").replace(/^[\s,.:;!?–—-]+/, "").trim());

  // At the start: "Gianna, ...", "Hey Gianna ...". One greeting is skipped, no more.
  const lead = words[0] !== undefined && GREETINGS.has(words[0]) ? 1 : 0;
  const hit = matchesAt(lead);
  if (hit) return { command: tidy(tokens.slice(lead + hit)), woke: true };

  // At the end: "what's the weather, Gianna".
  for (const variant of variants) {
    const at = words.length - variant.length;
    if (at > 0 && matchesAt(at, true)) {
      return { command: tidy(tokens.slice(0, at)).replace(/[\s,;:–—-]+$/, ""), woke: true };
    }
  }

  return none;
};
