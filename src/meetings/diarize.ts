/**
 * Who spoke when, from the recording. Shells out to services/diarize/diarize.py (sherpa-onnx
 * in its own venv) so none of its dependencies touch the Node side.
 *
 * Returns null — never throws — when speaker detection is off or unavailable, with the
 * reason, because a transcript without speaker labels is a degraded result and not a failure.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

import { DIARIZE_ENABLED, DIARIZE_MAX_SPEAKERS, DIARIZE_MODEL_DIR, DIARIZE_PYTHON, DIARIZE_SCRIPT, DIARIZE_SPEAKERS, VOICEPRINTS_ENABLED } from "../config.ts";
import type { Turn } from "./utterances.ts";
import type { Voice } from "./voiceprints.ts";

export interface Diarization {
  speakers: number;
  turns: Turn[];
  /** One voice vector per speaker index, only when voiceprints are on (src/meetings/voiceprints.ts). */
  voices?: Record<string, Voice>;
}

export type DiarizeResult = { ok: false; reason: string } | ({ ok: true } & Diarization);

/** `speakers` pins the head count for this run (0 or omitted: use the setting, else detect). */
export const diarize = (wav: string, speakers = 0): Promise<DiarizeResult> =>
  new Promise((resolve) => {
    if (!DIARIZE_ENABLED) return resolve({ ok: false, reason: "speaker detection is turned off" });
    if (!fs.existsSync(DIARIZE_PYTHON) || !fs.existsSync(DIARIZE_SCRIPT)) {
      return resolve({ ok: false, reason: "speaker detection is not set up (see services/diarize/README.md)" });
    }
    const args = [DIARIZE_SCRIPT, wav, "--models", DIARIZE_MODEL_DIR];
    args.push("--max-speakers", String(DIARIZE_MAX_SPEAKERS));
    const pinned = speakers > 0 ? speakers : DIARIZE_SPEAKERS;
    if (pinned > 0) args.push("--speakers", String(pinned));
    // Asked for only when kept: a vector nobody stores is biometric data computed for nothing.
    if (VOICEPRINTS_ENABLED) args.push("--voices");

    const proc = spawn(DIARIZE_PYTHON, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    proc.stdout.on("data", (d: Buffer) => (out += d.toString()));
    proc.stderr.on("data", (d: Buffer) => (err += d.toString()));
    proc.on("error", (e) => resolve({ ok: false, reason: `speaker detection failed to start: ${e.message}` }));
    proc.on("close", (code) => {
      if (code !== 0) return resolve({ ok: false, reason: `speaker detection failed: ${err.trim().slice(-300) || `exit ${code}`}` });
      try {
        const parsed = JSON.parse(out) as Diarization;
        resolve({ ok: true, speakers: parsed.speakers ?? 0, turns: parsed.turns ?? [], voices: parsed.voices });
      } catch {
        resolve({ ok: false, reason: "speaker detection returned unreadable output" });
      }
    });
  });
