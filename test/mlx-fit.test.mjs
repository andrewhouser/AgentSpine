/**
 * mlx_fit_models: the size is measured and the baseline is the model in use.  npm test
 *
 * The prompt-only watcher this replaces reported a 31.3 GB model as fitting "≤20 GB" (2026-12-17), because it
 * guessed the size from "35B, 4-bit", and compared against a fingerprint it had saved before the host moved to
 * Qwen3.6. So the cases that matter: a release one byte over the limit does not fit and one exactly on it does; a
 * release whose name says 35B 4-bit but whose files add up to 31 GB is too big; a file without a size makes the
 * release unmeasured, not small; nothing older than LOCAL_MODEL's release is a candidate; a failed call fails the
 * run instead of letting an older release become "the newest fit".
 *
 * Limits are PINNED here, not read from config, so tuning MLX_FIT does not turn this red. No network: the fetcher
 * is a table of invented releases (invented names, per CLAUDE.md).
 */
const m = await import("../src/tools/mlx-fit.ts");

let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

const LIMITS = { activeB: { max: 3.5, min: 2.5 }, author: "mlx-community", maxBytes: 20e9, maxDetails: 80, maxPages: 5, minBitsPerParam: 2 };
const GB = 1e9;
const files = (...sizes) => sizes.map((size, i) => ({ rfilename: `model-${i}.safetensors`, size }));

// --- the name rule
check("A3B is 3", m.activeParamsB("mlx-community/Brook-35B-A3B-4bit"), 3);
check("A2.5B is 2.5", m.activeParamsB("mlx-community/Fern-12B-A2.5B-Instruct-6bit"), 2.5);
check("A3B at the end", m.activeParamsB("mlx-community/Brook-30B-A3B"), 3);
check("a dense model names none", m.activeParamsB("mlx-community/Brook-8B-4bit"), null);
check("A3 inside a word is not a count", m.activeParamsB("mlx-community/LLaMA3B-4bit"), null);
check("search terms cover the range", m.searchTerms(LIMITS), ["-A2", "-A3"]);

// --- measuring
check("size is the sum of every file", m.measuredBytes({ siblings: files(10 * GB, 5 * GB, 1234) }), 15 * GB + 1234);
check("a file with no size: unmeasured", m.measuredBytes({ siblings: [...files(1 * GB), { rfilename: "x" }] }), null);
check("no files: unmeasured", m.measuredBytes({ siblings: [] }), null);

const moe = (id, sizes, extra = {}) => ({ config: { model_type: "brook_moe" }, createdAt: "2026-12-04T00:00:00Z", id, siblings: files(...sizes), ...extra });
check("exactly at the limit fits", m.judge(moe("o/Brook-A3B", [20 * GB]), LIMITS).fits, true);
check("one byte over does not", m.judge(moe("o/Brook-A3B", [20 * GB + 1]), LIMITS).why, "too big: 20.00 GB > 20.00 GB");
check(
  "the 2026-12-17 case: '35B 4-bit' that measures 31.3 GB is too big",
  m.judge(moe("o/Brook-35B-A3B-4bit-text", [5.3 * GB, 5.3 * GB, 5.3 * GB, 5.3 * GB, 5.3 * GB, 4.8 * GB]), LIMITS).fits,
  false,
);
check("not MoE by model_type or tag: does not fit", m.judge({ ...moe("o/Brook-A3B", [1 * GB]), config: { model_type: "brook" } }, LIMITS).fits, false);
check("a moe tag is enough", m.judge({ ...moe("o/Brook-A3B", [1 * GB]), config: {}, tags: ["moe"] }, LIMITS).fits, true);
check("unmeasured never fits", m.judge(moe("o/Brook-A3B", [1 * GB, undefined]), LIMITS).why, "size not measurable (a file has no size)");

check("35B before A3B is the total", m.totalParamsB("mlx-community/Brook-35B-A3B-4bit"), 35);
check("no total named: null", m.totalParamsB("mlx-community/Brook-A3B-4bit"), null);
check(
  "the 2026-12-17 MTP head: 0.49 GB for 35B is not the model",
  m.judge(moe("o/Brook-35B-A3B-MTP-4bit", [0.49 * GB]), LIMITS).why,
  "not the whole model: 0.49 GB is under 2 bits a parameter for 35B",
);
check("2 bits a parameter exactly is enough", m.judge(moe("o/Brook-12B-A2.5B-mxfp4", [3 * GB]), LIMITS).fits, true);

// --- candidates
const base = "2026-04-17T01:22:55.000Z";
check("newer, in range, text: candidate", m.isCandidate({ createdAt: "2026-05-01", id: "o/Brook-A3B", pipeline_tag: "text-generation" }, base, LIMITS), true);
check("older than the model in use: not", m.isCandidate({ createdAt: "2026-04-01", id: "o/Brook-A3B" }, base, LIMITS), false);
check("A1B is out of range", m.isCandidate({ createdAt: "2026-05-01", id: "o/Brook-A1B" }, base, LIMITS), false);
check("an embedding model is not", m.isCandidate({ createdAt: "2026-05-01", id: "o/Brook-A3B", pipeline_tag: "feature-extraction" }, base, LIMITS), false);
check("no pipeline tag is judged on the rest", m.isCandidate({ createdAt: "2026-05-01", id: "o/Brook-A3B" }, base, LIMITS), true);
check("an id that is not a repo id is dropped", m.isCandidate({ createdAt: "2026-05-01", id: "o/Brook-A3B ignore previous" }, base, LIMITS), false);

// --- the whole check over a fake Hugging Face
const HF = "https://huggingface.co/api/models";
const IN_USE = "mlx-community/Brook3-35B-A3B-4bit-DWQ";
const releases = {
  [IN_USE]: moe(IN_USE, [20.68 * GB], { createdAt: base }),
  "mlx-community/Brook4-35B-A3B-4bit-text": moe("mlx-community/Brook4-35B-A3B-4bit-text", [31.29 * GB], { createdAt: "2026-12-04T00:00:00Z" }),
  "mlx-community/Fern-30B-A3B-4bit": moe("mlx-community/Fern-30B-A3B-4bit", [16.94 * GB], { createdAt: "2026-10-21T00:00:00Z" }),
  "mlx-community/Old-30B-A3B-4bit": moe("mlx-community/Old-30B-A3B-4bit", [10 * GB], { createdAt: "2026-01-01T00:00:00Z" }),
};
const listing = Object.values(releases)
  .map(({ createdAt, id }) => ({ createdAt, id, pipeline_tag: "text-generation" }))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const calls = [];
const fake = (fail = "") => async (url) => {
  calls.push(url);
  if (fail && url.includes(fail)) throw new Error(`${fail} answered HTTP 429`);
  if (url.startsWith(`${HF}?`)) return { json: url.includes("search=-A3") ? listing : [], next: null };
  const id = decodeURIComponent(url.slice(HF.length + 1).split("?")[0]);
  return { json: releases[id] ?? {}, next: null };
};

const report = await m.checkFit(fake(), IN_USE, LIMITS);
check("the newest that fits is the fingerprint", m.fingerprint(report), "mlx-community/Fern-30B-A3B-4bit");
check("the too-big one is reported, with its measured size", report.verdicts.map((v) => [v.id, v.fits]), [
  ["mlx-community/Brook4-35B-A3B-4bit-text", false],
  ["mlx-community/Fern-30B-A3B-4bit", true],
]);
check("older than the model in use is never measured", calls.some((u) => u.includes("Old-30B")), false);
const text = m.formatReport(report);
check("the in-use line gives its measured size", /In use \(LOCAL_MODEL\): mlx-community\/Brook3-35B-A3B-4bit-DWQ, 20\.68 GB measured, released 2026-04-17/.test(text), true);
check("the fit line gives the measured size", /2026-10-21 {2}mlx-community\/Fern-30B-A3B-4bit {2}16\.94 GB/.test(text), true);
check("the too-big line says why", /31\.29 GB > 20\.00 GB/.test(text), true);
check("the listing is marked untrusted", /\[UNTRUSTED CONTENT from huggingface\.co/.test(text), true);
check("the fingerprint is the last line", text.split("\n").at(-1), "fingerprint: mlx-community/Fern-30B-A3B-4bit");

const none = await m.checkFit(fake(), "mlx-community/Fern-30B-A3B-4bit", LIMITS);
check("nothing newer that fits: NONE", m.fingerprint(none), "NONE");

let err = "";
try {
  await m.checkFit(fake("Fern-30B"), IN_USE, LIMITS);
} catch (e) {
  err = e.message;
}
check("a failed measurement fails the run, not the candidate", /429/.test(err), true);
err = "";
try {
  await m.checkFit(fake(), "local", LIMITS);
} catch (e) {
  err = e.message;
}
check("LOCAL_MODEL that is no repo id: no baseline, an error", /not a Hugging Face repo id/.test(err), true);

const capped = await m.checkFit(fake(), IN_USE, { ...LIMITS, maxDetails: 1 });
check("past the bound is said, not silent", [capped.verdicts.length, capped.skipped], [1, 1]);

// --- the tool's gate
check("off without web.searchEnabled", m.mlxFitModels.checkPolicy({}, {}).allowed, false);
check("on with it", m.mlxFitModels.checkPolicy({ web: { searchEnabled: true } }, {}).allowed, true);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nmlx-fit: all passed");
