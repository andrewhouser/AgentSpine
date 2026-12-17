/**
 * `mlx_fit_models`: which new mlx-community releases could replace the model host's `standard` tier.
 *
 * **Why this is a tool and not a prompt.** It began as a schedule whose task text told the model to search the web
 * for "an MoE model with about 3B active parameters and about 20 GB or less", then to store a fingerprint it chose
 * itself. On 2026-12-17 that reported Qwen4-35B-A3B-4bit-text, a 31.3 GB model, as fitting under 20 GB: the size was
 * guessed from "35B, 4-bit", never measured. It also compared against a fingerprint it had saved months before
 * (Qwen3-30B-A3B), not against the model actually in use (Qwen3.6-35B-A3B since 2026-09-08). Both are numbers, and
 * code owns the numbers. So the comparisons happen here, as `weather_alerts` does them: the limits are `MLX_FIT`
 * in config.ts, the size is the sum of every file Hugging Face lists for the repo (`?blobs=true`), the baseline
 * is `LOCAL_MODEL`, and the model's only job is to compare one `fingerprint:` line with the stored one and relay.
 *
 * **Why `LOCAL_MODEL` and not the host's `/v1/models`.** `mlx_lm.server` answers `/v1/models` with every model in
 * its Hugging Face cache, not the one it has loaded (measured 2026-12-17: Qwen3-Coder, a VL model and FLUX came
 * back first). `LOCAL_MODEL` is what this install asks the host for.
 *
 * **Active parameters come from the name.** The listing does not state them; `A3B` in `35B-A3B` is the convention
 * every MoE release in this size class follows. A release that does not name them is not considered. The MoE claim
 * itself is checked against the repo's `model_type` or its `moe` tag, so a name alone is not enough.
 *
 * No store import here, so a script can call `checkFit` without opening the live database.
 */
import { tagUntrusted } from "../audit.ts";
import { LOCAL_MODEL, MLX_FIT as defaults } from "../config.ts";
import type { ClassifiedAction, Policy, PolicyDecision, Tool } from "../types.ts";

const HF = "https://huggingface.co";

export type Limits = typeof defaults;

/** A release as the listing gives it. */
export interface Listing {
  createdAt?: string;
  id?: string;
  pipeline_tag?: string;
  tags?: string[];
}

/** A release as `/api/models/<id>?blobs=true` gives it. */
export interface Detail extends Listing {
  config?: { model_type?: string };
  siblings?: { rfilename?: string; size?: number }[];
}

/** One fetch: the parsed body and the `Link: rel="next"` address, if any. Injected so tests need no network. */
export type Fetcher = (url: string) => Promise<{ json: unknown; next: null | string }>;

/** A repo id we will print and store. Anything else is dropped, so a listing cannot put prose into the fingerprint. */
const REPO_ID = /^[\w.-]+\/[\w.-]+$/;

/** `A3B` in `Qwen4-35B-A3B-4bit` → 3. Null when the name does not say. */
export const activeParamsB = (id: string): null | number => {
  const m = /[-_]A(\d+(?:\.\d+)?)B(?=$|[-_.])/i.exec(id.split("/").pop() ?? "");
  return m ? Number(m[1]) : null;
};

/** `35B` in `Qwen4-35B-A3B-4bit` → 35: the total named just before the active count. Null when it is not. */
export const totalParamsB = (id: string): null | number => {
  const m = /(?:^|[-_])(\d+(?:\.\d+)?)B[-_]A\d+(?:\.\d+)?B(?=$|[-_.])/i.exec(id.split("/").pop() ?? "");
  return m ? Number(m[1]) : null;
};

/** The search terms that find every name in the active range: `-A2`, `-A3` for 2.5–3.5. */
export const searchTerms = (limits: Limits): string[] => {
  const out: string[] = [];
  for (let n = Math.floor(limits.activeB.min); n <= Math.floor(limits.activeB.max); n++) out.push(`-A${n}`);
  return out;
};

/**
 * Pipelines whose output is text, which is what the `standard` tier serves. A release with none stated is kept and
 * judged on the rest; embedding, speech, audio and image-output models are not.
 */
const TEXT_PIPELINES = new Set(["any-to-any", "image-text-to-text", "text-generation"]);
const textCapable = (r: Listing): boolean => !r.pipeline_tag || TEXT_PIPELINES.has(r.pipeline_tag);

/** The sum of every file's size, or null when any file's size is missing (then it was not measured). */
export const measuredBytes = (d: Detail): null | number => {
  const files = d.siblings ?? [];
  if (!files.length || files.some((f) => typeof f.size !== "number" || !Number.isFinite(f.size))) return null;
  return files.reduce((sum, f) => sum + (f.size as number), 0);
};

export const isMoe = (d: Detail): boolean =>
  /moe/i.test(d.config?.model_type ?? "") || (d.tags ?? []).some((t) => t.toLowerCase() === "moe");

export const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(2)} GB`;
const day = (iso?: string): string => String(iso ?? "").slice(0, 10) || "????-??-??";

/** Whether a listed release is worth measuring: named in the active range, text-capable, newer than the baseline. */
export const isCandidate = (r: Listing, baselineCreatedAt: string, limits: Limits): boolean => {
  if (!r.id || !REPO_ID.test(r.id) || !r.createdAt) return false;
  const active = activeParamsB(r.id);
  return (
    active !== null &&
    active >= limits.activeB.min &&
    active <= limits.activeB.max &&
    textCapable(r) &&
    r.createdAt > baselineCreatedAt
  );
};

export interface Verdict {
  active: number;
  bytes: null | number;
  createdAt: string;
  fits: boolean;
  id: string;
  pipeline: string;
  /** Why it does not fit; empty when it does. */
  why: string;
}

export const judge = (d: Detail, limits: Limits): Verdict => {
  const bytes = measuredBytes(d);
  const base = {
    active: activeParamsB(d.id ?? "") ?? 0,
    bytes,
    createdAt: d.createdAt ?? "",
    id: d.id ?? "",
    pipeline: d.pipeline_tag ?? "no pipeline tag",
  };
  const total = totalParamsB(d.id ?? "");
  const floor = total === null ? 0 : (total * 1e9 * limits.minBitsPerParam) / 8;
  const why = !isMoe(d)
    ? `not confirmed MoE (model_type ${d.config?.model_type ?? "unknown"})`
    : bytes === null
      ? "size not measurable (a file has no size)"
      : bytes > limits.maxBytes
        ? `too big: ${gb(bytes)} > ${gb(limits.maxBytes)}`
        : bytes < floor
          ? `not the whole model: ${gb(bytes)} is under ${limits.minBitsPerParam} bits a parameter for ${total}B`
          : "";
  return { ...base, fits: !why, why };
};

export interface Report {
  /** Candidates named in range but not measured, because of `maxDetails`. */
  skipped: number;
  inUse: { bytes: null | number; createdAt: string; id: string };
  limits: Limits;
  notes: string[];
  verdicts: Verdict[];
}

/** The newest release that fits, or NONE. What the watcher stores and compares. */
export const fingerprint = (report: Report): string => report.verdicts.find((v) => v.fits)?.id ?? "NONE";

const line = (v: Verdict): string =>
  `  ${day(v.createdAt)}  ${v.id}  ${v.bytes === null ? "size unknown" : gb(v.bytes)}  A${v.active}B  ${v.pipeline}`;

export const formatReport = (r: Report): string => {
  const fits = r.verdicts.filter((v) => v.fits);
  const rest = r.verdicts.filter((v) => !v.fits);
  const L = r.limits;
  const body = [
    `FITS (${fits.length}), newest first:`,
    ...(fits.length ? fits.map(line) : ["  none"]),
    `Does not fit (${rest.length}), newest first:`,
    ...rest.slice(0, 8).map((v) => `${line(v)}  (${v.why})`),
    ...(rest.length > 8 ? [`  …and ${rest.length - 8} more`] : []),
  ].join("\n");
  return [
    `MLX FIT CHECK: ${L.author} releases newer than the model in use`,
    `In use (LOCAL_MODEL): ${r.inUse.id}, ${r.inUse.bytes === null ? "size unknown" : gb(r.inUse.bytes)} measured, released ${day(r.inUse.createdAt)}`,
    `Limits (MLX_FIT, src/config.ts): MoE, ${L.activeB.min}–${L.activeB.max}B active (the A<n>B in the name), at most ${gb(L.maxBytes)} measured (sum of all files).`,
    `Measured ${r.verdicts.length} release(s) named in range and newer than it.`,
    ...r.notes,
    ...(r.skipped ? [`Not measured: ${r.skipped} older candidate(s), past the ${L.maxDetails}-release bound.`] : []),
    "",
    tagUntrusted(`huggingface.co (${L.author} model listings)`, body),
    "",
    `fingerprint: ${fingerprint(r)}`,
  ].join("\n");
};

const asDetail = (json: unknown): Detail => (json && typeof json === "object" ? (json as Detail) : {});

/**
 * The whole check, network through `get`. Throws on any failed call: a candidate that could not be measured must not
 * let an older one become "the newest fit" for a run, or the watcher would notify, then notify again when it returns.
 */
export const checkFit = async (get: Fetcher, localModel: string, limits: Limits = defaults): Promise<Report> => {
  if (!REPO_ID.test(localModel))
    throw new Error(`LOCAL_MODEL (${JSON.stringify(localModel)}) is not a Hugging Face repo id, so there is no model in use to compare against`);
  const inUse = asDetail((await get(`${HF}/api/models/${localModel}?blobs=true`)).json);
  if (!inUse.createdAt) throw new Error(`Hugging Face has no release date for ${localModel}`);
  const baseline = inUse.createdAt;

  const notes: string[] = [];
  const seen = new Map<string, Listing>();
  for (const term of searchTerms(limits)) {
    let url: null | string =
      `${HF}/api/models?author=${encodeURIComponent(limits.author)}&search=${encodeURIComponent(term)}&sort=createdAt&direction=-1&limit=1000`;
    let pages = 0;
    while (url) {
      if (pages === limits.maxPages) {
        notes.push(`Listing for "${term}" stopped at ${limits.maxPages} pages; older releases were not read.`);
        break;
      }
      const page: { json: unknown; next: null | string } = await get(url);
      pages++;
      const rows = Array.isArray(page.json) ? (page.json as Listing[]) : [];
      for (const r of rows) if (r.id && !seen.has(r.id)) seen.set(r.id, r);
      // Newest first, so once a page reaches the baseline nothing after it can be newer.
      const oldest = rows.at(-1)?.createdAt;
      url = rows.length && oldest && oldest > baseline ? page.next : null;
    }
  }

  const candidates = [...seen.values()]
    .filter((r) => isCandidate(r, baseline, limits))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const measured = candidates.slice(0, limits.maxDetails);
  const verdicts: Verdict[] = [];
  // The id and date are the listing's, already checked against REPO_ID: the fingerprint never comes from a second body.
  for (const c of measured)
    verdicts.push(judge({ ...asDetail((await get(`${HF}/api/models/${c.id}?blobs=true`)).json), createdAt: c.createdAt, id: c.id }, limits));
  verdicts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    inUse: { bytes: measuredBytes(inUse), createdAt: baseline, id: localModel },
    limits,
    notes,
    skipped: candidates.length - measured.length,
    verdicts,
  };
};

/** The real fetcher: JSON, and the `Link: <…>; rel="next"` cursor Hugging Face pages with. */
export const hfFetch: Fetcher = async (url) => {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url.replace(HF, "huggingface.co")} answered HTTP ${res.status}`);
  const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1] ?? null;
  return { json: await res.json(), next };
};

// Public model listings only; it shares the web-search switch because it is the same kind of reach (a public read,
// no account), and a new policy key would be off by default on an install that already runs this watcher.
const available = (policy: Policy): PolicyDecision =>
  policy.web?.searchEnabled
    ? { allowed: true, reason: "public model listings, under web.searchEnabled" }
    : { allowed: false, reason: "web search is disabled in policy.json (mlx_fit_models reads huggingface.co under the same switch)" };

export const mlxFitModels: Tool = {
  name: "mlx_fit_models",
  // Stated, not left out (M1.15): public model listings are none of the private kinds.
  privateOutput: false,
  // Short on purpose: every chat prompt carries it, and only the model-releases watcher calls it.
  description:
    "New mlx-community MoE models that would fit the model host, measured in code against LOCAL_MODEL. Report " +
    "exactly what this returns. Output ends with a 'fingerprint:' line (the newest fit, or NONE) to store with " +
    "state_set and compare against.",
  argsSchema: "{}",
  classify: (): ClassifiedAction => ({
    reversibility: "reversible",
    target: "huggingface.co",
    summary: "Check mlx-community for models that fit the model host",
  }),
  available,
  checkPolicy: (policy: Policy): PolicyDecision => available(policy),
  run: async () => {
    try {
      return formatReport(await checkFit(hfFetch, LOCAL_MODEL));
    } catch (err) {
      return `ERROR: MLX fit check failed, nothing was compared: ${err instanceof Error ? err.message : String(err)}`;
    }
  },
};
