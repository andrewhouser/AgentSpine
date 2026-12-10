/**
 * Voiceprints (src/meetings/voiceprints.ts, docs/PLAN-open-work.md section 20).
 *
 * The diarizer is not run here (it needs its venv and models); voice vectors are made up: each invented person is a
 * fixed random direction, and each meeting's vector for them is that direction plus noise, so "the same voice" and
 * "a different voice" are known. What is checked is the bookkeeping: learning only from a name you gave, suggesting
 * and never applying, recurring meetings first, and deletion removing exactly what it should.
 *
 * Run with `node test/voiceprints.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-voiceprints-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";
process.env.VOICEPRINTS_ENABLED = "true";

const store = await import("../src/meetings/store.ts");
const vp = await import("../src/meetings/voiceprints.ts");
const { rawDb } = await import("../src/memory/store.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

// A seeded generator, so a failure reproduces.
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
const DIM = 192;
const person = () => Array.from({ length: DIM }, rand);
const heard = (base, noise = 0.35) => ({ seconds: 30, vector: base.map((x) => x + noise * rand()) });
const [ana, ben, cal, dee] = [person(), person(), person(), person()];

const meeting = (title, voices, speakers) => {
  const id = store.startMeeting("mic", null, title);
  store.replacePass(
    id,
    "final",
    Array.from({ length: speakers }, (_, i) => ({ end_ms: (i + 1) * 1000, speaker: i, start_ms: i * 1000, text: `line ${i}` })),
  );
  vp.saveMeetingVoices(id, voices);
  return id;
};
const hints = (id) => store.speakers(id).filter((s) => s.suggestion).map((s) => [s.index, s.suggestion.name]);

console.log("\nNOTHING IS LEARNED UNTIL YOU NAME SOMEONE");
const m1 = meeting("Sprint 41 standup", { 0: heard(ana), 1: heard(ben) }, 2);
{
  check("vectors are kept per speaker", rawDb.prepare("SELECT COUNT(*) AS n FROM meeting_voices WHERE meeting_id = ?").get(m1).n, 2);
  check("but no voice is known", vp.listVoices(), []);
  store.setSpeakerName(m1, 0, "Ana");
  store.setSpeakerName(m1, 1, "Ben");
  check("naming a speaker learns their voice", vp.listVoices().map((v) => [v.name, v.meetings]), [["Ana", 1], ["Ben", 1]]);
  store.setSpeakerName(m1, 1, "Speaker 2");
  check("typing the default label back is not a person", vp.listVoices().map((v) => v.name), ["Ana"]);
  store.setSpeakerName(m1, 1, "Ben");
  check("a meeting never suggests from its own samples", hints(m1), []);
}

console.log("\nA LATER MEETING GETS SUGGESTIONS, NOT NAMES");
const m2 = meeting("Sprint 42 standup", { 0: heard(ben), 1: heard(ana), 2: heard(cal) }, 3);
{
  check("each known voice is suggested for its speaker", hints(m2), [[0, "Ben"], [1, "Ana"]]);
  check("the stranger gets nothing", store.speakers(m2)[2].suggestion, undefined);
  check("nothing is applied: the names are still the defaults", store.speakers(m2).map((s) => s.name), ["Speaker 1", "Speaker 2", "Speaker 3"]);
  const score = store.speakers(m2)[0].suggestion.score;
  check("the score is a similarity", score > 0.6 && score <= 1, true);
  store.setSpeakerName(m2, 0, "Ben");
  check("confirming names the speaker and adds a sample", vp.listVoices().find((v) => v.name === "Ben").meetings, 2);
  check("a named speaker is not suggested again", hints(m2), [[1, "Ana"]]);
  vp.dismissSuggestion(m2, 1, "Ana");
  check("'not them' stops that suggestion", hints(m2), []);
  check("a name in use is not offered for a second speaker", vp.suggestVoices(m2, new Set([0])).some((s) => s.name === "Ben"), false);
}

console.log("\nONE SPEAKER PER NAME, AND CLOSE CALLS ARE LEFT OPEN");
{
  const twin = ana.map((x, i) => x + 0.02 * ben[i]);
  const m3 = meeting("Design review", { 0: heard(ana, 0.2), 1: heard(twin, 0.2) }, 2);
  const names = hints(m3).map(([, n]) => n);
  check("Ana is offered once, to the closer speaker", names.filter((n) => n === "Ana").length, 1);
  const tight = vp.suggestVoices(m3, new Set(), true, { minMargin: 0, minSimilarity: 0.99 });
  check("a high enough floor offers nothing", tight, []);
  rawDb.prepare("DELETE FROM voiceprint_samples WHERE name_key = 'dee'").run();
  const amb = Array.from({ length: DIM }, (_, i) => (ana[i] + ben[i]) / 2);
  const m4 = meeting("Ambiguous", { 0: { seconds: 30, vector: amb } }, 1);
  // Not exactly halfway (Ben has two samples, Ana one), so the margin rule is what is tested: with none, the nearer
  // one wins; with a margin wider than the gap between them, nobody is suggested.
  const loose = vp.suggestVoices(m4, new Set(), true, { minMargin: 0, minSimilarity: 0.3 });
  check("with no margin, the nearer of the two is suggested", loose.length, 1);
  check("a voice between two people, within the margin, gets none", vp.suggestVoices(m4, new Set(), true, { minMargin: 0.3, minSimilarity: 0.3 }), []);
}

console.log("\nRECURRING MEETINGS ARE TRIED FIRST");
{
  // Dee is only ever in the planning meeting, and Cal only in another; both sound alike here.
  const calDee = cal.map((x, i) => 0.5 * x + 0.5 * dee[i]);
  const p1 = meeting("Sprint 41 planning", { 0: heard(dee) }, 1);
  store.setSpeakerName(p1, 0, "Dee");
  const o1 = meeting("Vendor call", { 0: heard(cal) }, 1);
  store.setSpeakerName(o1, 0, "Cal");
  const p2 = meeting("Sprint 43 planning", { 0: { seconds: 30, vector: calDee.map((x, i) => x + 0.05 * dee[i]) } }, 1);
  const rules = { minMargin: 0.05, minSimilarity: 0.4 };
  check("among all voices it is too close to call", vp.suggestVoices(meeting("Other", { 0: { seconds: 30, vector: calDee } }, 1), new Set(), true, rules), []);
  check("in the recurring meeting, its own regular wins", vp.suggestVoices(p2, new Set(), true, rules).map((s) => s.name), ["Dee"]);
}

console.log("\nA NEW DETECTION RUN STARTS OVER FOR THAT MEETING");
{
  const before = vp.listVoices().find((v) => v.name === "Ben").meetings;
  vp.saveMeetingVoices(m2, { 0: heard(cal), 1: heard(ben) });
  check("its samples go (the people may be renumbered)", vp.listVoices().find((v) => v.name === "Ben").meetings, before - 1);
  check("and its dismissals", rawDb.prepare("SELECT COUNT(*) AS n FROM voiceprint_dismissed WHERE meeting_id = ?").get(m2).n, 0);
  check("off, nothing is stored", [vp.saveMeetingVoices(m2, { 0: heard(cal) }, false), rawDb.prepare("SELECT COUNT(*) AS n FROM meeting_voices WHERE meeting_id = ?").get(m2).n], [0, 0]);
  check("a malformed vector is skipped", vp.saveMeetingVoices(m2, { 0: { seconds: 30, vector: [] }, x: heard(cal), 1: heard(ben) }), 1);
}

console.log("\nDELETION REMOVES EXACTLY WHAT IT SHOULD");
{
  const before = vp.listVoices().find((v) => v.name === "Ana").meetings;
  store.deleteMeeting(m1);
  check("deleting a meeting removes its vectors", rawDb.prepare("SELECT COUNT(*) AS n FROM meeting_voices WHERE meeting_id = ?").get(m1).n, 0);
  check("and the samples it gave", vp.listVoices().find((v) => v.name === "Ana")?.meetings ?? 0, before - 1);
  const anaMeeting = meeting("Sprint 44 standup", { 0: heard(ana) }, 1);
  store.setSpeakerName(anaMeeting, 0, "ana ");
  check("case and spacing are one voice", vp.listVoices().filter((v) => v.name.toLowerCase().trim() === "ana").length, 1);
  check("forgetting a voice deletes its samples", vp.deleteVoice("ANA") > 0, true);
  check("it is gone from the list", vp.listVoices().some((v) => v.name.toLowerCase().trim() === "ana"), false);
  check("the name in the transcript stays", store.speakers(anaMeeting)[0].name, "ana");
  check("the deletion is logged without the name", rawDb.prepare("SELECT target, detail FROM data_events WHERE target = 'voiceprint' ORDER BY id DESC LIMIT 1").get()?.detail.includes("ana"), false);
}

console.log("\nOFF MEANS NO SUGGESTIONS AND NO LEARNING");
{
  const id = meeting("Sprint 45 standup", { 0: heard(ben) }, 1);
  check("no suggestion when off", vp.suggestVoices(id, new Set(), false), []);
  check("no learning when off", vp.learnFromName(id, 0, "Ben", false), false);
}

console.log("\nTHE EVAL COUNTS RIGHT, WRONG AND NONE");
{
  for (let i = 0; i < 3; i++) {
    const id = meeting(`Sprint ${50 + i} standup`, { 0: heard(ana), 1: heard(ben) }, 2);
    store.setSpeakerName(id, 0, "Ana");
    store.setSpeakerName(id, 1, "Ben");
  }
  const { rows, samples } = vp.evaluateVoices([0.5, 0.99]);
  check("every named speaker is a case", rows.every((r) => r.right + r.wrong + r.none === samples), true);
  check("at a sane floor most are right", rows[0].right > rows[0].wrong, true);
  check("at an absurd floor none are suggested", rows[1].right + rows[1].wrong, 0);
}

fs.rmSync(root, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
