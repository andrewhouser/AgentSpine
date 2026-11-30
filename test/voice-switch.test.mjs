/**
 * The Voice switch (PLAN-open-work section 17, V4): one table of cases for every client.
 *
 * The table is `test/fixtures/voice-switch.json`, not code, because the iPhone and the Mac follow the same rules in
 * Swift and the only way three clients agree is to be held to one list. Each case is a run of events from "off";
 * it names the effects of each event, the state at the end, and whether the reply is then read aloud.
 *
 * Run with `node test/voice-switch.test.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { speaksReply, stepSwitch, SWITCH_OFF } from "../web/src/lib/voiceSwitch.ts";

const cases = JSON.parse(readFileSync(new URL("./fixtures/voice-switch.json", import.meta.url), "utf8"));

let passed = 0;
for (const c of cases) {
  let state = SWITCH_OFF;
  const effects = [];
  for (const event of c.events) {
    const next = stepSwitch(state, event);
    effects.push(next.effects);
    state = next.state;
  }
  assert.deepEqual(effects, c.effects, `${c.name}: effects`);
  assert.deepEqual(state, c.state, `${c.name}: state`);
  assert.equal(speaksReply(state), c.speaks, `${c.name}: speaks`);
  console.log(`  PASS  ${c.name}`);
  passed++;
}

// No event may cancel the run: switching off is not talking over it (V2).
for (const c of cases) for (const e of c.effects.flat()) assert.ok(!/cancel/.test(e), `${c.name}: no effect cancels`);
assert.ok(cases.length >= 10, "the table has not been emptied");

console.log(`\n${passed} passed, 0 failed`);
