/**
 * Voice carried from the Ask box into the conversation it starts.
 *
 * The rule worth a test is that it cannot leak: the note opens a microphone, so it must work once, for one
 * conversation, and for no other.
 *
 * Run with `node test/voice-handoff.test.mjs`.
 */
import assert from "node:assert/strict";

import { dropVoiceHandoff, handOffVoice, takeVoice } from "../web/src/lib/voiceHandoff.ts";

assert.equal(takeVoice(7), false, "nothing was handed off");

handOffVoice(7);
assert.equal(takeVoice(8), false, "another conversation does not get it");
assert.equal(takeVoice(7), true, "the conversation it names does");
assert.equal(takeVoice(7), false, "and only once");

handOffVoice(7);
handOffVoice(9);
assert.equal(takeVoice(7), false, "a newer hand-off replaces an older one");
assert.equal(takeVoice(9), true);

handOffVoice(11);
dropVoiceHandoff();
assert.equal(takeVoice(11), false, "a dropped hand-off opens nothing");

console.log("voice-handoff: ok");
