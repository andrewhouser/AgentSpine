/**
 * Voice carried from the Ask box into the conversation it starts (2026-11-29).
 *
 * The Voice switch first shipped only in the composer of an open conversation, and the first thing asked was where
 * it was: Ask is where a conversation starts, so it has to be possible to start one by speaking. The microphone
 * belongs to one screen at a time, though. Ask closes its own when it is left, and this is the note it leaves so
 * the conversation opens with the switch already on and reads the first reply aloud.
 *
 * It names one conversation and is taken once. A note that outlived its conversation would switch voice on in
 * whichever one was opened next, which is a microphone opening that nobody asked for.
 */
let pending: null | number = null;

export const handOffVoice = (conversationId: number): void => {
  pending = conversationId;
};

/** True once, for the conversation the note names. Any other conversation leaves it alone. */
export const takeVoice = (conversationId: number): boolean => {
  if (pending !== conversationId) return false;
  pending = null;
  return true;
};

/** Dropped when the conversation it names is never opened. */
export const dropVoiceHandoff = (): void => {
  pending = null;
};
