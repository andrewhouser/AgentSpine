/**
 * The Voice switch: one switch on a thread decides whether the microphone is open and whether replies are read
 * aloud (PLAN-open-work section 17, V4; decided 2026-11-29).
 *
 * Speech and typing are two ways into the same conversation, so the rules are about the switch and never about how
 * a message arrived:
 *
 *   - Switching on opens the microphone at once. No wake word; that is only for getting back in after the silence
 *     timeout.
 *   - A message sent while the switch is on has its reply read aloud, whether it was typed or spoken. Before V4 a
 *     typed message was answered on screen only, and "why did it not answer me" was the result.
 *   - Switching off stops the sound and closes the microphone. It does not cancel the run: the text keeps arriving.
 *     Talking over a reply (V2) is the thing that cancels, and it is a different act.
 *   - Switching on while a reply is being written does not start reading it halfway. The next reply is the first
 *     one spoken.
 *   - Speech that fails costs the sound for that reply and nothing else. The switch stays on, so listening goes on.
 *
 * This is the whole decision, kept free of the microphone and the player so that it can be tested, and so that the
 * Swift clients can be held to the same table: `test/fixtures/voice-switch.json` is read by
 * `test/voice-switch.test.mjs` here and mirrored by `VoiceSwitch` in `ios/AgentSpine/Core/ReadAloud.swift` (a file the Mac target also compiles). Change the table first.
 */

export interface SwitchState {
  /** The switch itself. */
  on: boolean;
  /** The reply now being written is read aloud. Settled when its message is sent, and only cleared after that. */
  speakReply: boolean;
}

export type SwitchEvent = "send" | "speech_failed" | "switch_off" | "switch_on";

/** What the client must do. There is no "cancel the run" here on purpose. */
export type SwitchEffect = "close_mic" | "open_mic" | "say_speech_failed" | "stop_sound";

export interface SwitchStep {
  effects: SwitchEffect[];
  state: SwitchState;
}

export const SWITCH_OFF: SwitchState = { on: false, speakReply: false };

export const stepSwitch = (state: SwitchState, event: SwitchEvent): SwitchStep => {
  switch (event) {
    case "send":
      return { effects: [], state: { ...state, speakReply: state.on } };
    case "speech_failed":
      return state.speakReply ? { effects: ["say_speech_failed"], state: { ...state, speakReply: false } } : { effects: [], state };
    case "switch_off":
      return state.on ? { effects: ["close_mic", "stop_sound"], state: SWITCH_OFF } : { effects: [], state };
    case "switch_on":
      // `speakReply` is left alone: a reply already under way was not asked for aloud.
      return state.on ? { effects: [], state } : { effects: ["open_mic"], state: { ...state, on: true } };
  }
};

/** Whether text of the current reply goes to the speaker. */
export const speaksReply = (state: SwitchState): boolean => state.on && state.speakReply;
