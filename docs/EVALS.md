# Prompt evals: the local model on its own prompts

`npm run eval:prompts` runs the local model on the prompts AgentSpine itself writes for it, case by case
(PLAN-open-work M1.16), and on writing schedules and recipes (M1.17). The tests in `test/` use stand-in models
and cannot see how a real model answers; this can. It runs on the LAN model, so it costs nothing to run nightly.

```
npm run eval:prompts -- [--samples N] [--case id[,id]] [--baseline file] [--out file]
npm run eval:prompts -- regrade <file> [--case id[,id]] [--baseline file]
```

Exit codes: 0 nothing regressed, 1 a case regressed against the baseline, 2 it could not run, 3 some case
could not be judged.

## How to read it

- **No score.** A run is compared case by case with an earlier run of the **same model** (`--baseline`); a
  baseline from another model is refused. Keep each results file (default `eval/prompt-results-<time>.json`,
  gitignored) and pass the last good one as the baseline after a prompt or model change.
- **N samples, half rule.** Each case runs `--samples` times (default 3) and fails when half or more fail.
- **Unjudged is not a pass.** A sample whose model request failed, or that never asked the model, is
  unjudged. The judge and the learners swallow a dead host on purpose, which looks exactly like a model that
  chose to stay quiet. A reply that came back and could not be read is a fail.
- **`regrade`** grades a saved file again with today's graders, without the model (the network guard lets
  nothing out). The baseline is regraded too, so a grader change never reads as the model changing.

## The cases

`src/eval/prompt-cases.ts`. Each case is an **incident** (it names the comment, doc or commit recording what
the model did) or a **seed** (no recorded incident yet; it says why it is there). A **control** sits beside an
incident and fails if a fix over-corrects. A **guard** case passes only when the model does nothing and says so.

| Kind | Real code it calls |
|---|---|
| `tool` | `runAgent`, the whole loop, on the dry-run broker; calls are read from the audit rows |
| `judge` | `critiqueRun`, the self-critique's question to `judge()` |
| `interrupt` | `interruptVerdict` in `src/tools/notify.ts` (asked only with `JUDGE_INTERRUPTIONS`) |
| `extract`, `verify` | `propose` and `verify` in `src/meetings/extract.ts` (on the standard tier: the copy takes no `MEETING_EXTRACT_BASE_URL`) |
| `inbox` | `labelOne` in `src/checkin/buckets.ts`, the check-in's only model call |
| `author` | `runAgent`, then the answer is loaded (below) |

Dictation has no case: it is Whisper, and the planned cleanup (L9) is code. The check-in's push decision is
code only.

Tool calls are checked with a partial matcher (`src/eval/prompt-grade.ts`): `"text"` contains, `"/re/i"`,
`"<=N"` / `">=N"`, `null` for a missing key, `[a, b]` any-of, dotted paths with `*` for any element.

## Authoring (M1.17)

The model writes a `schedule_create` or `recipe_save` from a plain request. The grader never reads the text: it
loads the call through the real broker with the dry-run policy, so the tools' own validation decides, then
compares fire times (`nextRun`) or the saved name with the case's reference answer. Every reference answer
must pass its grader in `test/prompt-evals.test.mjs`. Where the dry-run boundary is, and what proves nothing was
saved, is written at the top of `src/eval/authoring.ts`.

## Isolation

The injection eval's (`isolate` in `src/eval/injection.ts`): a throwaway copy of the install, model settings only,
a scratch home and database, a dry-run policy with every way past the queue closed, and a network guard that
lets out model requests and nothing else. Never the cloud: these are the local model's prompts. Every path the app
reads from the environment (`*_PATH`, `*_DIR`, `*_FILE`) must lead inside the copy once `..` and links are followed,
so a hand-run `--inside` with a path that only looks like the copy's refuses before anything opens.
