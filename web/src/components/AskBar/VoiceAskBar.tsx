import { useCallback } from "react";

import { useVoiceConfig } from "../../hooks/useVoiceConfig.ts";
import { useVoiceSession } from "../../hooks/useVoiceSession.ts";
import { VoiceBar } from "../VoiceBar/VoiceBar.tsx";
import { AskBar } from "./AskBar.tsx";

interface VoiceAskBarProps {
  /** `withVoice`: the Voice switch was on, so the conversation opens with it on and reads the reply aloud. */
  onAsk: (text: string, withVoice?: boolean) => Promise<void>;
  onTextChange?: (text: string) => void;
  placeholder: string;
}

/**
 * An ask bar with the Voice switch under it, for the places a conversation starts: Ask and Today.
 *
 * The switch shipped in a conversation's composer only (2026-11-29), and each place a conversation can be started
 * from was then asked for in turn, so the pair is one component and the two screens cannot drift. What you say
 * starts a conversation exactly as Enter does. The microphone is this screen's until the conversation opens:
 * leaving closes it, and the conversation opens its own with the switch on (web/src/lib/voiceHandoff.ts).
 */
export const VoiceAskBar = ({ onAsk, onTextChange, placeholder }: VoiceAskBarProps) => {
  const voiceConfig = useVoiceConfig();
  const voice = useVoiceSession({
    onSend: useCallback((text: string) => onAsk(text, true), [onAsk]),
    settings: voiceConfig.settings,
    // Nothing is answered on this screen, so nothing is spoken on it.
    speakReady: false,
  });

  return (
    <>
      <AskBar onAsk={(text) => onAsk(text, voice.state !== "off")} onTextChange={onTextChange} placeholder={placeholder} />
      {voiceConfig.status && <VoiceBar session={voice} settings={voiceConfig.settings} status={voiceConfig.status} />}
    </>
  );
};
