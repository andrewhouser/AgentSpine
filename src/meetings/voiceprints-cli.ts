/**
 * `npm run voiceprints:eval`: how often a voice suggestion would have been right (docs/PLAN-open-work.md section 20).
 *
 * It replays the speakers you have named: each one is matched against the voices from every other meeting, its own
 * left out, at several similarity floors. Prints counts only. Use it to set VOICEPRINT_MIN_SIMILARITY: the highest
 * floor where "wrong" is near zero, because a wrong name is worse than none. Read-only, no model call.
 */
import "./store.ts";
import { VOICEPRINT_MIN_MARGIN, VOICEPRINT_MIN_SIMILARITY, VOICEPRINTS_ENABLED } from "../config.ts";
import { evaluateVoices, listVoices } from "./voiceprints.ts";

const voices = listVoices();
const { rows, samples } = evaluateVoices();
console.log(`Voiceprints are ${VOICEPRINTS_ENABLED ? "on" : "off (VOICEPRINTS_ENABLED)"}. Known voices: ${voices.length}, named speakers: ${samples}.`);
if (voices.length < 2 || samples < 4) {
  console.log("Too few to judge: name the speakers in a few more meetings first (at least two people, four named speakers).");
  process.exit(0);
}
console.log(`Margin over the next voice: ${VOICEPRINT_MIN_MARGIN}. Current floor: ${VOICEPRINT_MIN_SIMILARITY}.\n`);
console.log("  floor   right   wrong   no suggestion");
for (const r of rows) {
  console.log(`  ${r.minSimilarity.toFixed(2)}    ${String(r.right).padStart(5)}   ${String(r.wrong).padStart(5)}   ${String(r.none).padStart(5)}`);
}
console.log("\nA named speaker whose only sample is from one meeting has nothing to match against; it counts as no suggestion.");
