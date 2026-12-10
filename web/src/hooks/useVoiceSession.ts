/**
 * Voice on a thread: turn it on, talk, hear the answer, keep talking until you stop. Typing
 * still works throughout, and everything said and answered is on screen as well.
 *
 *     off ──enable──▶ idle ──wake word──▶ listening ──you speak──▶ thinking ──reply──▶ speaking
 *                      ▲                     ▲  │                                        │
 *                      │                     │  └─ you said nothing for the timeout ─────┤
 *                      └─────────────────────┴────────────────────────────────────────────┘
 *
 * Since V4 `enable` lands in **listening**, not idle: the diagram's first arrow is now the way back in after the
 * timeout, not the way in.
 *
 * **idle** hears the room and asks the server one question of each stretch of speech: was that
 * my name? **listening** is a conversation held open — everything you say is for the assistant,
 * no wake word needed. It closes after `timeoutSeconds` with nobody speaking, and that clock
 * starts when the assistant *finishes talking*, never when you sent your message, so a slow
 * answer cannot use up your turn.
 *
 * ## Why the microphone is deaf while the assistant speaks
 *
 * The speakers are in the same room as the microphone. Echo cancellation helps and does not
 * solve it, and what leaks through is clear speech, which is exactly what the VAD is built to
 * pick up — the assistant would transcribe itself, answer that, and talk to itself forever.
 * So frames are dropped from the moment a reply starts until a beat after it ends. The cost is
 * that you cannot interrupt by talking over it; the Stop button does that instead.
 *
 * The echo test (V1, off unless chosen in Settings) is what will say whether that has to stay. While a reply plays it
 * feeds the microphone to a second segmenter of its own and writes what came back to the console. It never reaches
 * `handleUtterance`, so nothing it hears can become a message.
 *
 * ## Why a reply starts before it is finished (V3)
 *
 * `notifyPartial` is given the answer as it streams. The server says which sentences can no longer change
 * (`planNext` in src/senses/speech.ts) and those are spoken while the rest is written. `notifyReply` then gives the
 * finished reply from the ledger and the rest of it follows. A stream that turns out not to be the answer is taken
 * back, so speech stops and the wait goes on.
 *
 * ## Voice is a switch on the thread (V4, 2026-11-29)
 *
 * Turning it on by hand opens the conversation at once: it goes straight to **listening**, with no wake word. The
 * wake word is only the way back in after the silence timeout has dropped it to **idle**.
 *
 * Whether a reply is read aloud is decided by the switch and by nothing else (`web/src/lib/voiceSwitch.ts`, one
 * table of cases shared with the iPhone and the Mac). Until V4 a reply was spoken only when the message had been
 * spoken ("speaking is a response to being spoken to"), so a message typed with voice on was answered in silence
 * and looked broken. Speech and typing are two ways into one conversation, so a typed message is now reported here
 * through `typed` and its reply is spoken like any other. Turning the switch off stops the sound and closes the
 * microphone and does not touch the run, which goes on writing to the screen; turned on again while that reply is
 * still being written, it starts with the next one rather than halfway through this.
 *
 * ## Why this needs a secure context
 *
 * `getUserMedia` exists only on localhost or HTTPS. That is a browser rule, so the hook reports
 * it up front (`unavailable`) rather than letting the toggle fail on press.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { VoiceSettings } from "../lib/voiceSettings.ts";

import { api } from "../lib/api.ts";
import { browserMicReason } from "../lib/mic.ts";
import { Downsampler, encodeWav, RATE, Segmenter } from "../lib/vad.ts";
import { splitAliases } from "../lib/voiceSettings.ts";
import { speaksReply, stepSwitch, SWITCH_OFF, type SwitchEvent, type SwitchState } from "../lib/voiceSwitch.ts";

export type VoiceState = "idle" | "listening" | "off" | "speaking" | "thinking";

export interface VoiceSession {
  disable: () => void;
  enable: () => Promise<void>;
  error: null | string;
  /** The last thing transcribed, shown so a missed wake word is diagnosable. */
  heard: string;
  /** Called by the chat with the reply so far as it streams; "" means what streamed was not the answer. */
  notifyPartial: (text: string) => void;
  /** Called by the chat when the reply to a voice message is in. */
  notifyReply: (summary: null | string) => void;
  /** Seconds left before the conversation closes, while listening and not mid-sentence. */
  remaining: null | number;
  /** What you said, from when it is transcribed until the thread has it as a message. "" otherwise. */
  sending: string;
  state: VoiceState;
  stopSpeaking: () => void;
  /** True while an utterance in an open conversation is with the server, before its words are known. */
  transcribing: boolean;
  /** Called by the chat with the send of a message that was typed, so its reply is spoken while voice is on. */
  typed: (sending: Promise<void>) => void;
  /** Why hands-free cannot start in this browser, or null. */
  unavailable: null | string;
  /** True while you are mid-sentence. */
  userSpeaking: boolean;
}

interface Options {
  /** Send what was said as a message. Rejecting returns the conversation to listening. */
  onSend: (text: string) => Promise<void>;
  settings: VoiceSettings;
  /** Whether the server can speak replies. When false the loop still works, in silence. */
  speakReady: boolean;
}

/**
 * Wake-word spotting runs on short clips; a conversation turn can be a paragraph. Both are cut
 * by the segmenter, so these only bound how long a single request can be.
 */
const WAKE_MAX_MS = 6000;
const TURN_MAX_MS = 60_000;
/** Pause after the reply before listening resumes, so its tail is not heard as speech. */
const SETTLE_MS = 350;
/** More idle clips than this waiting on Whisper means it is not keeping up; the oldest go. */
const MAX_QUEUED = 3;

/** A reply being spoken: the latest text, whether it is finished, and how to wake the loop when either changes. */
interface SpokenReply {
  done: boolean;
  text: string;
  wake: () => void;
}

/** One thing the echo test's segmenter took for speech while a reply played. */
interface EchoHeard {
  heard: string;
  /** Loudness (RMS), to compare with a real interruption's. */
  level: number;
  seconds: number;
}

const CAPTURE_WORKLET = `
class Capture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(channel.slice(0));
    return true;
  }
}
registerProcessor("spine-capture", Capture);
`;


export const useVoiceSession = ({ onSend, settings, speakReady }: Options): VoiceSession => {
  const [state, setStateRaw] = useState<VoiceState>("off");
  const [error, setError] = useState<null | string>(null);
  const [heard, setHeard] = useState("");
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [remaining, setRemaining] = useState<null | number>(null);
  const [sending, setSending] = useState("");
  const [transcribing, setTranscribing] = useState(false);

  // The audio graph and the machine's bookkeeping live in refs: none of it is rendered, and the
  // audio callbacks must always read the current value, not the one from the render they were
  // created in.
  const stateRef = useRef<VoiceState>("off");
  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const segmenter = useRef<null | Segmenter>(null);
  const downsampler = useRef<Downsampler | null>(null);
  // The clip currently playing, with the means to cut it short. `speechRun` is bumped whenever
  // speech is cancelled, so a loop that is mid-synthesis notices it has been stopped.
  const player = useRef<{ stop: () => void } | null>(null);
  const speechRun = useRef(0);
  const deadline = useRef<null | number>(null);
  const timer = useRef<number | undefined>(undefined);
  const ticker = useRef<number | undefined>(undefined);
  // A reply is on its way and the loop is waiting on it. Whether it is read aloud is the switch's decision.
  const awaitingReply = useRef(false);
  const voiceSwitch = useRef<SwitchState>(SWITCH_OFF);
  /** Counts sends, so the outcome of an earlier one cannot be taken for the latest. */
  const sendRun = useRef(0);
  // The reply being spoken, or null. `sent` is false until the message is accepted, so an earlier turn still on screen
  // cannot be read out as the answer to it, as it streams or when it ends.
  const reply = useRef<null | SpokenReply>(null);
  const sent = useRef(false);
  /** When the last utterance ended, for the time-to-first-sound line (V3). */
  const utteranceAt = useRef(0);
  // The reply being timed answers a typed message: its clock started at Send, and there was no Whisper pass to count.
  const typedTurn = useRef(false);
  const echo = useRef<{ down: Downsampler; heard: Promise<EchoHeard>[]; seg: Segmenter; startedAt: number; test: string } | null>(null);
  const queued = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve());

  // Latest props for callbacks that outlive a render.
  const latest = useRef({ onSend, settings, speakReady });
  useEffect(() => {
    latest.current = { onSend, settings, speakReady };
  }, [onSend, settings, speakReady]);

  const setState = useCallback((next: VoiceState): void => {
    stateRef.current = next;
    setStateRaw(next);
  }, []);

  /** Move the switch. The effects are carried out by the callers, which are the only places they can happen. */
  const flip = useCallback((event: SwitchEvent): void => {
    voiceSwitch.current = stepSwitch(voiceSwitch.current, event).state;
  }, []);

  const chime = useCallback((kind: "end" | "wake"): void => {
    const ctx = context.current;
    if (!ctx) return;
    // Two short tones, rising on wake and falling on close — the only feedback available when
    // you are across the room and not looking at the screen.
    const [a, b] = kind === "wake" ? [660, 880] : [660, 440];
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.26);
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(a, ctx.currentTime);
    osc.frequency.setValueAtTime(b, ctx.currentTime + 0.12);
    osc.connect(gain);
    osc.start();
    osc.stop(ctx.currentTime + 0.28);
  }, []);

  const clearTimers = useCallback((): void => {
    window.clearTimeout(timer.current);
    window.clearInterval(ticker.current);
    timer.current = undefined;
    ticker.current = undefined;
    deadline.current = null;
    setRemaining(null);
  }, []);

  /** Write down what the echo test heard during one reply. A reply with no echo is logged too: it is the denominator. */
  const endEcho = useCallback((): void => {
    const run = echo.current;
    if (!run) return;
    echo.current = null;
    const seconds = (Date.now() - run.startedAt) / 1000;
    // A second of silence closes anything the segmenter was still collecting.
    run.seg.push(new Float32Array(RATE));
    void Promise.all(run.heard).then((utterances) => {
      console.info("[voice echo]", JSON.stringify({ count: utterances.length, replySeconds: Number(seconds.toFixed(1)), test: run.test, utterances }));
    });
  }, []);

  /** Start the echo test for this reply, if it is on. */
  const startEcho = useCallback((): void => {
    const { aliases, echoTest, wakeWord } = latest.current.settings;
    const ctx = context.current;
    if (echoTest === "off" || !ctx || echo.current) return;
    const heard: Promise<EchoHeard>[] = [];
    const collect = (pcm: Float32Array): void => {
      const level = Number(Math.sqrt(pcm.reduce((sum, x) => sum + x * x, 0) / Math.max(1, pcm.length)).toFixed(4));
      heard.push(
        api
          .listenForTurn(encodeWav(pcm), wakeWord, splitAliases(aliases), false)
          .then(({ text }) => text, (err: unknown) => `(not transcribed: ${(err as Error).message})`)
          .then((text) => ({ heard: text, level, seconds: Number((pcm.length / RATE).toFixed(1)) })),
      );
    };
    const none = (): void => {};
    const seg = new Segmenter({ maxMs: TURN_MAX_MS }, collect, none, none);
    // It starts from the room the listening segmenter learned, as an open microphone would (V2). Left to learn the
    // room from its own first frame, it can take a reply that is already sounding for the room and count no echo.
    const floor = segmenter.current?.floor;
    if (floor != null) seg.startFrom(floor);
    echo.current = {
      down: new Downsampler(ctx.sampleRate),
      heard,
      seg,
      startedAt: Date.now(),
      test: echoTest,
    };
  }, []);

  /** Stop speaking and forget the reply. The loop checks `speechRun` after every await and stands down. */
  const cancelSpeech = useCallback((): void => {
    speechRun.current++;
    reply.current?.wake();
    reply.current = null;
    player.current?.stop();
    player.current = null;
    endEcho();
  }, [endEcho]);

  /** Close the conversation and go back to waiting for the wake word. */
  const goIdle = useCallback(
    (announce: boolean): void => {
      clearTimers();
      awaitingReply.current = false;
      segmenter.current?.reset();
      setUserSpeaking(false);
      setState("idle");
      if (announce) chime("end");
    },
    [chime, clearTimers, setState],
  );

  /** Start (or restart) the silence clock for an open conversation. */
  const startTimeout = useCallback((): void => {
    clearTimers();
    const ms = latest.current.settings.timeoutSeconds * 1000;
    deadline.current = Date.now() + ms;
    setRemaining(Math.ceil(ms / 1000));
    timer.current = window.setTimeout(() => {
      if (stateRef.current === "listening") goIdle(true);
    }, ms);
    ticker.current = window.setInterval(() => {
      if (deadline.current !== null) setRemaining(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000)));
    }, 1000);
  }, [clearTimers, goIdle]);

  /** Listen again after the assistant has finished — the clock restarts here, not at send. */
  const resumeListening = useCallback((): void => {
    segmenter.current?.reset();
    segmenter.current?.setMaxMs(TURN_MAX_MS);
    setState("listening");
    startTimeout();
  }, [setState, startTimeout]);

  /**
   * A message is going out, spoken or typed: wait for its reply, deaf, and read it aloud if the switch says so.
   * `sending` settles when the thread has accepted it.
   */
  const awaitReply = useCallback(
    async (sending: Promise<void>): Promise<void> => {
      const run = ++sendRun.current;
      clearTimers();
      setState("thinking");
      cancelSpeech();
      flip("send");
      awaitingReply.current = true;
      sent.current = false;
      segmenter.current?.reset();
      try {
        await sending;
        if (run === sendRun.current) sent.current = true;
      } catch (err) {
        if (run !== sendRun.current || stateRef.current === "off") return;
        awaitingReply.current = false;
        setError((err as Error).message);
        resumeListening();
      }
    },
    [cancelSpeech, clearTimers, flip, resumeListening, setState],
  );

  const send = useCallback(
    async (text: string): Promise<void> => {
      setHeard(text);
      // On screen from here until the thread shows it as a message, so what was heard is never out of sight.
      setSending(text);
      try {
        await awaitReply(latest.current.onSend(text));
      } finally {
        setSending("");
      }
    },
    [awaitReply],
  );

  const typed = useCallback(
    (sending: Promise<void>): void => {
      if (stateRef.current === "off") {
        // Off: nothing is spoken. The switch still hears of the send, so that turning voice on while this reply
        // is being written starts with the next one.
        flip("send");
        void sending;
        return;
      }
      utteranceAt.current = Date.now();
      typedTurn.current = true;
      void awaitReply(sending);
    },
    [awaitReply, flip],
  );

  const handleUtterance = useCallback(
    async (pcm: Float32Array): Promise<void> => {
      const phase = stateRef.current;
      if (phase !== "idle" && phase !== "listening") return; // the room moved on while this queued
      const wav = encodeWav(pcm);
      const { aliases, soundsAlike, wakeWord } = latest.current.settings;
      const spellings = splitAliases(aliases);
      try {
        if (phase === "idle") {
          const result = await api.listenForWake(wav, wakeWord, spellings, soundsAlike);
          setHeard(result.heard);
          if (stateRef.current !== "idle" || !result.woke) return;
          if (result.command) {
            chime("wake");
            await send(result.command);
          } else {
            // Just the name: open the conversation and wait for the rest.
            chime("wake");
            resumeListening();
          }
          return;
        }

        setTranscribing(true);
        const { text } = await api.listenForTurn(wav, wakeWord, spellings, soundsAlike).finally(() => setTranscribing(false));
        if (stateRef.current !== "listening") return;
        if (text) {
          setHeard(text);
          await send(text);
        } else if (deadline.current === null) {
          // It was noise, not words. The clock was stopped when speech began; put it back so
          // a cough does not hold the conversation open forever.
          startTimeout();
        }
      } catch (err) {
        setError((err as Error).message);
        if (stateRef.current === "listening" && deadline.current === null) startTimeout();
      }
    },
    [chime, resumeListening, send, startTimeout],
  );

  const onUtterance = useCallback(
    (pcm: Float32Array): void => {
      setUserSpeaking(false);
      utteranceAt.current = Date.now();
      typedTurn.current = false;
      // One transcription at a time, in order. Idle clips are cheap to drop and costly to pile
      // up — a backlog means the wake word is answered seconds late — so the queue is bounded.
      if (stateRef.current === "idle" && queued.current >= MAX_QUEUED) return;
      queued.current++;
      chain.current = chain.current
        .then(() => handleUtterance(pcm))
        .finally(() => {
          queued.current--;
        });
    },
    [handleUtterance],
  );

  const disable = useCallback((): void => {
    clearTimers();
    // The sound stops and the microphone closes. The run is not this hook's to cancel: it goes on writing to the
    // screen, and that reply stays silent even if voice is turned on again before it ends.
    flip("switch_off");
    awaitingReply.current = false;
    cancelSpeech();
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
    void context.current?.close();
    context.current = null;
    segmenter.current = null;
    downsampler.current = null;
    setUserSpeaking(false);
    setSending("");
    setState("off");
  }, [cancelSpeech, clearTimers, flip, setState]);

  const enable = useCallback(async (): Promise<void> => {
    if (stateRef.current !== "off") return;
    setError(null);
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { autoGainControl: true, channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const ctx = new AudioContext();
      await ctx.resume();
      const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "text/javascript" }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const node = new AudioWorkletNode(ctx, "spine-capture");
      const down = new Downsampler(ctx.sampleRate);
      const seg = new Segmenter(
        { maxMs: WAKE_MAX_MS },
        onUtterance,
        () => {
          setUserSpeaking(true);
          // Someone is talking: the silence clock stops until they finish.
          if (stateRef.current === "listening") clearTimers();
        },
        () => {
          // A click or a cough: it was never speech, so the silence clock it stopped must run on.
          setUserSpeaking(false);
          if (stateRef.current === "listening" && deadline.current === null) startTimeout();
        },
      );

      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        // Deaf unless waiting to be spoken to. See the note at the top of the file.
        const phase = stateRef.current;
        if (phase === "speaking" && echo.current) echo.current.seg.push(echo.current.down.push(event.data));
        if (phase !== "idle" && phase !== "listening") return;
        seg.setMaxMs(phase === "idle" ? WAKE_MAX_MS : TURN_MAX_MS);
        seg.push(down.push(event.data));
      };

      // A node only runs while it is pulled by the graph, so it is routed through a muted gain.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      ctx.createMediaStreamSource(media).connect(node);
      node.connect(mute).connect(ctx.destination);

      stream.current = media;
      context.current = ctx;
      segmenter.current = seg;
      downsampler.current = down;
      flip("switch_on");
      // Turned on by hand, so the conversation is open: no wake word to say first (V4).
      resumeListening();
    } catch (err) {
      setError((err as Error).message || "microphone refused");
      disable();
    }
  }, [clearTimers, disable, flip, onUtterance, resumeListening, startTimeout]);

  const stopSpeaking = useCallback((): void => {
    // Stop is only on screen while speaking. A press that lands as a draft is withdrawn finds "thinking", and
    // dropping the wait there would leave the loop in "thinking" for good: nothing would ever resume it.
    if (stateRef.current !== "speaking") return;
    // The rest of this reply is not wanted either, including what has not been written yet.
    awaitingReply.current = false;
    cancelSpeech();
    window.setTimeout(() => {
      if (stateRef.current === "speaking") resumeListening();
    }, SETTLE_MS);
  }, [cancelSpeech, resumeListening]);

  /**
   * Play one clip to its end, or until `stop` is called. Never rejects.
   *
   * Through the same AudioContext the microphone and the chimes use, not an <audio> element.
   * That context was resumed by the click that turned hands-free on, so playback is allowed;
   * an element's `play()` has to be tied to a gesture in Safari, and a reply arrives seconds
   * after the last one.
   */
  const playClip = useCallback(async (blob: Blob): Promise<void> => {
    const ctx = context.current;
    if (!ctx) return;
    let buffer: AudioBuffer;
    try {
      buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      return; // an undecodable clip is skipped rather than ending the reply
    }
    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const stop = (): void => {
        source.onended = null;
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
        if (player.current?.stop === stop) player.current = null;
        resolve();
      };
      source.onended = stop;
      player.current = { stop };
      source.start();
    });
  }, []);

  /** Listen again once the reply's last sound has died away. */
  const finishReply = useCallback((): void => {
    reply.current = null;
    endEcho();
    window.setTimeout(() => {
      if (stateRef.current === "speaking" || stateRef.current === "thinking") resumeListening();
    }, SETTLE_MS);
  }, [endEcho, resumeListening]);

  /** Speak a reply to its end, waiting for more of it when what there is has been said. */
  const startSpeaking = useCallback(
    (current: SpokenReply): void => {
      reply.current = current;
      const run = ++speechRun.current;
      const stale = (): boolean => run !== speechRun.current;
      const chunks: string[] = [];
      let spoken = "";

      /** The next piece's sound, or null when the reply is over. Called one at a time. */
      const nextClip = async (): Promise<Blob | null> => {
        while (!chunks.length) {
          if (stale()) return null;
          // Armed before the request, so text that arrives while it is out is not missed.
          const more = new Promise<void>((resolve) => {
            current.wake = resolve;
          });
          const { done, text } = current;
          const plan = await api.planSpeechNext(text, spoken, done);
          if (stale()) return null;
          spoken = plan.spoken;
          chunks.push(...plan.chunks);
          if (chunks.length) break;
          if (done) return null;
          await more;
        }
        return api.speak(chunks.shift() as string);
      };

      void (async () => {
        try {
          // The next piece is being synthesised while this one plays. The synthesiser is only
          // a little faster than real time, so without the overlap every sentence boundary
          // would be a gap — and without chunking at all, the first word would wait for the last.
          let upcoming = nextClip();
          for (let first = true; ; first = false) {
            const blob = await upcoming;
            if (stale()) return;
            if (!blob) return finishReply(); // also a reply that is all code or links: it is on screen
            if (first) {
              setState("speaking");
              startEcho();
              const ms = Date.now() - utteranceAt.current;
              console.info(`[voice] first sound ${ms} ms after you stopped (${current.done ? "reply finished" : "reply still being written"})`);
              // Kept on the server beside the iPhone's and the Mac's (`npm run voice:timings`). Losing one is harmless.
              void api.voiceTiming({ client: "web", ms, streamed: !current.done, typed: typedTurn.current }).catch(() => {});
            }
            upcoming = nextClip();
            // A rejection that lands after a Stop has nobody left to hear it.
            upcoming.catch(() => {});
            await playClip(blob);
            if (stale()) return;
          }
        } catch (err) {
          if (stale()) return;
          // The rest stays on screen: text still arriving must not start this again. The switch stays on.
          flip("speech_failed");
          awaitingReply.current = false;
          setError((err as Error).message);
          finishReply();
        }
      })();
    },
    [finishReply, flip, playClip, setState, startEcho],
  );

  const notifyPartial = useCallback(
    (text: string): void => {
      if (!awaitingReply.current || !sent.current || !latest.current.speakReady || !speaksReply(voiceSwitch.current)) return;
      const current = reply.current;
      if (current) {
        if (current.done) return;
        if (text) {
          current.text = text;
          current.wake();
          return;
        }
        // What streamed was not the answer (a tool call, say). Stop, and go back to waiting for the real one.
        cancelSpeech();
        if (stateRef.current === "speaking") setState("thinking");
      } else if (text && stateRef.current === "thinking") {
        startSpeaking({ done: false, text, wake: () => {} });
      }
    },
    [cancelSpeech, setState, startSpeaking],
  );

  const notifyReply = useCallback(
    (summary: null | string): void => {
      // `sent` for the same reason as in notifyPartial: until the message is accepted, a run that ends is an earlier one.
      if (!awaitingReply.current || !sent.current || (stateRef.current !== "thinking" && stateRef.current !== "speaking")) return;
      awaitingReply.current = false;

      if (!summary || !latest.current.speakReady || !speaksReply(voiceSwitch.current)) {
        // A failed run, or no voice to answer with: the answer is on screen, and the
        // conversation stays open so a follow-up still works.
        cancelSpeech();
        finishReply();
        return;
      }

      if (reply.current) {
        reply.current.text = summary;
        reply.current.done = true;
        reply.current.wake();
      } else {
        startSpeaking({ done: true, text: summary, wake: () => {} });
      }
    },
    [cancelSpeech, finishReply, startSpeaking],
  );

  // Leaving the page must release the microphone, or the browser's recording indicator stays
  // lit with nothing listening.
  useEffect(() => disable, [disable]);

  return {
    disable,
    enable,
    error,
    heard,
    notifyPartial,
    notifyReply,
    remaining,
    sending,
    state,
    stopSpeaking,
    transcribing,
    typed,
    unavailable: browserMicReason(),
    userSpeaking,
  };
};
