/**
 * Long-term memory (RAG), stored in the same SQLite db as the ledger.
 *
 * Embeddings are fully local. If a Transformers.js package is installed we compute
 * real vectors (all-MiniLM-L6-v2) and rank by cosine similarity. If it is NOT
 * installed, we degrade to a keyword LIKE match so the whole system still runs — with
 * a one-time warning telling you how to upgrade. Nothing here calls the cloud.
 *
 * `EMBEDDINGS_URL` can name any address, a cloud one included, so the embedder is behind the same rail
 * as the chat models (M1.2, PLAN-open-work section 22): `getEmbedder` is asked for a sensitivity, and
 * private text (a memory not marked `cloud_safe`, meeting text, project and inbox chunks, and every
 * recall query) gets no embedder from an address that is not this home's. The caller then does what it
 * already does with no embedder: keyword search, or a row stored without a vector. Never sent.
 *
 * The embedder is an OPT-IN dependency (it pulls a heavy native tree), so the core
 * install stays lean and vulnerability-free. Enable it with:
 *     npm i @huggingface/transformers
 */
import { createHash } from "node:crypto";

import { logDataEvent, memorySealed, rawDb } from "./store.ts";
import { EMBEDDINGS_URL, EMBEDDINGS_MODEL, EMBEDDINGS_API_KEY, MEMORY_DEDUPE_THRESHOLD } from "../config.ts";
import { mayCarry } from "../providers.ts";
import type { ProviderClass, SensitivityInput } from "../providers.ts";
import { classOfAddress } from "../tiers.ts";
import { isWorkContext, memoryKinds } from "../source-kinds.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    kind TEXT,
    text TEXT NOT NULL,
    embedding BLOB
  );
  CREATE INDEX IF NOT EXISTS idx_memories_kind ON memories (kind);
`);

// `friction` memories (LEARNING Phase 1.2) carry the tool they concern, so the per-tool
// lookup in `store.frictionForTool` is an exact match rather than a text sniff. Best-effort
// ALTER, the same pattern the ledger uses: harmless if the column already exists.
try {
  rawDb.exec("ALTER TABLE memories ADD COLUMN tool TEXT");
} catch {
  /* column already exists */
}

// Provenance (Nod N1): which run wrote a memory, and by which route. Both are set by code, never by
// the model, so a poisoned fact cannot claim to have come from you. NULL means the row predates this
// column, which is why the UI says "before provenance" and does not guess.
//
// `cloud_safe` is 1 only when code could show the writer saw nothing private. NULL means local-only, which is what every
// row from before this column gets: a fact learned in a project run was measured reaching the cloud tier through a later
// ordinary run's recall (2026-11-22), and an old row cannot prove it did not come from one.
//
// `sealed` (M1.4, M1.10) is 0 only when code saw the writer's run was not sealed by a project marked "never leaves". NULL,
// and so every row from before the column, reads as sealed: recalling it seals the run, which no acceptance of a cloud
// provider for memories then opens. Never read for a `cloud_safe` row, which is free to leave anyway.
//
// `kinds` (2026-12-14) is a JSON list of the source kinds the writer's run held, set by code for a row that is not
// cloud-safe. C7 made the profile private, and the profile is in nearly every run, so nearly every learned memory became
// private, and recalling one marked the next run's drafts work-private (no Gmail). With the kinds recorded, a memory
// learned from a run that held only the profile or a picture pins a later run with those kinds, and is not work context.
// NULL, and so every row from before the column, reads as the generic `memories` kind and as work context, as before.
// Never read for a `cloud_safe` row.
for (const col of ["run_id INTEGER", "origin TEXT", "cloud_safe INTEGER", "sealed INTEGER", "kinds TEXT"]) {
  try {
    rawDb.exec(`ALTER TABLE memories ADD COLUMN ${col}`);
  } catch {
    /* column already exists */
  }
}

/**
 * The routes a memory can be written by. A closed set, checked at write time: anything else is stored
 * as NULL rather than as free text, because the point of provenance is that it is trustworthy.
 *   reflection   a fact reflect.ts extracted after a run        reviewed_recipe  a learned procedure you read and kept
 *   rejection    a rejected proposal, with or without a reason
 *   interrupt    a dismissed proactive notification             conversation  a summary of a finished conversation
 *   profile      facts you approved in chat (profile_remember)  tool          the model chose to remember (memory_save)
 *   date         a date you approved for Heads-up               friction      a tool failure, recorded by the broker's error path
 *   review       something you wished you had been told, typed into the weekly review
 *   reviewed_memory  a memory_save or reflection from an unattended run that you read and kept (learn/lessons.ts)
 *   reviewed_lesson  a self-critique you read and kept. The old unreviewed `lesson` route is gone on purpose
 */
export const ORIGINS = ["conversation", "date", "friction", "interrupt", "profile", "reflection", "rejection", "review", "reviewed_lesson", "reviewed_memory", "reviewed_recipe", "tool"] as const;
export type Origin = (typeof ORIGINS)[number];

/**
 * SQL for "this row may reach a prompt". A lesson or learned recipe counts only once a person kept it (learn/lessons.ts).
 * In every recall query rather than one, because a procedure nobody read must fail closed on any path.
 */
const RECALLABLE = "(kind IS NOT 'lesson' OR origin = 'reviewed_lesson') AND (kind IS NOT 'recipe' OR origin = 'reviewed_recipe')";

export interface MemorySource {
  /** True only when code showed the writer saw nothing private. Anything else is stored as local-only. */
  cloudSafe?: boolean;
  /**
   * The source kinds the writer's run held, from the runner's record of its pins. Set by code, never by the model.
   * Stored only on a row that is not cloud-safe, and only when every entry is a known kind (`memoryKinds`).
   */
  kinds?: null | readonly string[];
  /**
   * For a writer with no run (a conversation summary): whether what it read was sealed, from code's record of it (the
   * thread's pin). Only `false` unseals; anything else stores the row sealed, as every run-less private row was before.
   * Ignored when `runId` is set, where the run's own pin decides.
   */
  neverLeaves?: boolean;
  origin: Origin;
  /** The run that wrote it, when there is one. Many writers (a summary, a dismissal) have none. */
  runId?: null | number;
}

/** Filled in by recall for a caller that must pin itself local when a returned memory is not cloud-safe. */
export interface RecallSeen {
  /** The kinds the recalled private memories came from; `memories` for one that cannot say. Accumulates across recalls. */
  kinds?: string[];
  /** A recalled memory was sealed (M1.4): the run that recalled it is sealed too. */
  neverLeaves?: boolean;
  private: boolean;
  /**
   * A recalled private memory carried work context (`isWorkContext`), so the run's drafts stay files (CP2). Sticky: once
   * true it stays true. A caller treats anything but an explicit `false` on a private recall as work context.
   */
  work?: boolean;
}

/** The `kinds` column for a new row: null for a cloud-safe row, or when the kinds cannot be shown. */
const kindsColumn = (source?: MemorySource): null | string => {
  if (source?.cloudSafe === true) return null;
  const kinds = memoryKinds(source?.kinds ?? null);
  return kinds ? JSON.stringify(kinds) : null;
};

/*
 * Memory you can read (PLAN-open-work section 15, R6). `uses` and `last_used` count a memory each time recall
 * puts it into a run (a recall with a `seen` tracker; the duplicate check in `remember` passes none and does not
 * count). `confirmed` is 1 once a person has confirmed or corrected it. A memory written by a route a person did
 * not take (a reflection, a summary, the model's own save) and not confirmed is shown as a guess.
 */
for (const col of ["uses INTEGER NOT NULL DEFAULT 0", "last_used TEXT", "confirmed INTEGER"]) {
  try {
    rawDb.exec(`ALTER TABLE memories ADD COLUMN ${col}`);
  } catch {
    /* column already exists */
  }
}

/** Routes where a person chose the words or kept them: never a guess. */
export const PERSON_ORIGINS: readonly string[] = ["date", "profile", "rejection", "review", "reviewed_lesson", "reviewed_memory", "reviewed_recipe"];

const noteRecalled = (rows: { cloud_safe?: null | number; id?: number }[], seen?: RecallSeen): void => {
  if (seen && rows.some((r) => r.cloud_safe !== 1)) {
    seen.private = true;
    // Asked by id rather than carried in every recall query: only the rows that were not cloud-safe matter.
    const ids = rows.filter((r) => r.cloud_safe !== 1 && typeof r.id === "number").map((r) => r.id as number);
    // Every unknown fails closed: a row with no id, a record that cannot be read, or a failed query is the generic
    // `memories` kind, work context and sealed, which is what every private recall was before kinds were recorded.
    const kinds = new Set<string>(seen.kinds ?? []);
    let work = false;
    try {
      if (ids.length < rows.filter((r) => r.cloud_safe !== 1).length) {
        seen.neverLeaves = true;
        kinds.add("memories");
        work = true;
      }
      const found = ids.length
        ? (rawDb.prepare(`SELECT id, sealed, kinds FROM memories WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as { id: number; kinds: null | string; sealed: null | number }[])
        : [];
      if (found.length < new Set(ids).size) {
        seen.neverLeaves = true;
        kinds.add("memories");
        work = true;
      }
      for (const r of found) {
        if (r.sealed !== 0) seen.neverLeaves = true;
        const k = memoryKinds(r.kinds);
        if (isWorkContext(k)) work = true;
        for (const kind of k ?? ["memories"]) kinds.add(kind);
      }
    } catch {
      seen.neverLeaves = true;
      kinds.add("memories");
      work = true;
    }
    seen.kinds = [...kinds].sort();
    seen.work = seen.work === true || work;
  }
  // Counted only for a recall into a run, and never allowed to fail the recall.
  if (!seen) return;
  try {
    const stamp = new Date().toISOString();
    const bump = rawDb.prepare("UPDATE memories SET uses = uses + 1, last_used = ? WHERE id = ?");
    for (const r of rows) if (typeof r.id === "number") bump.run(stamp, r.id);
  } catch {
    /* a counter must not cost a run its memories */
  }
};

const sourceColumns = (source?: MemorySource): { origin: null | string; runId: null | number } => ({
  origin: source && (ORIGINS as readonly string[]).includes(source.origin) ? source.origin : null,
  runId: Number.isInteger(source?.runId) && (source?.runId as number) > 0 ? (source?.runId as number) : null,
});

// --- embedder (lazy, optional) ---
type Embedder = (text: string) => Promise<Float32Array>;
let embedderPromise: Promise<Embedder | null> | null = null;
let warnedNoDep = false;

/**
 * Which model made a vector (M1.12, PLAN-open-work section 22, 2026-12-13).
 *
 * Two models' vectors are not comparable, even at the same length: the numbers mean different things. Before
 * this, changing `EMBEDDINGS_MODEL` left every stored vector in place and `cosine` compared them with the new
 * model's queries (over the shorter length, if the lengths differed), and ranking went quietly wrong. Now each
 * vector the embedder makes is marked with a short hash of the model's name, `toBlob` stores the mark in a
 * 16-byte header, and `cosine` scores two vectors from different models, or of different lengths, as 0, so a
 * stale vector never outranks a fresh one. It is a mark on the vector, not a column, so the four tables that hold
 * vectors (memories, lesson cards, project chunks, inbox chunks) and every reader keep working unchanged.
 *
 * A vector stored before this has no mark. It is still compared, as before, unless its length differs. Changing
 * the model without changing the length is the one case that is not caught for those old rows: re-embed them
 * (projects: re-index with force) after a model change.
 */
const MARK = Buffer.from("ASEMBv1\0", "latin1"); // 8 bytes; then 8 bytes of the model hash; then the floats
const HEADER = 16;
const modelOf = new WeakMap<Float32Array, string>();
const modelHash = (name: string): string => createHash("sha256").update(name).digest("hex").slice(0, 16);
/** Mark a vector as made by this model. */
const marked = (v: Float32Array, model: string): Float32Array => {
  modelOf.set(v, modelHash(model));
  return v;
};
/** An embedder whose every vector carries its model's mark. */
const marking = (fn: Embedder, model: string): Embedder => async (text) => marked(await fn(text), model);
let warnedMismatch = false;

const normalize = (v: Float32Array): Float32Array => {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
};

/** Embed via any OpenAI-spec /v1/embeddings endpoint (local Ollama, cloud, etc.). */
const httpEmbedder = (): Embedder => async (text: string) => {
  const res = await fetch(EMBEDDINGS_URL.replace(/\/$/, "") + "/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(EMBEDDINGS_API_KEY ? { Authorization: `Bearer ${EMBEDDINGS_API_KEY}` } : {}),
    },
    body: JSON.stringify({ model: EMBEDDINGS_MODEL, input: text }),
    // Not followed (M1.15): the rail classed EMBEDDINGS_URL, and a 307 would re-send the text somewhere it did not.
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`embeddings endpoint HTTP ${res.status}`);
  const j: any = await res.json();
  return normalize(Float32Array.from(j.data[0].embedding as number[]));
};

/**
 * Where the loaded embedder sends text: the class of `EMBEDDINGS_URL` (a host this home owns, or the
 * model host, is local; anything else is cloud), or local for Transformers.js, which runs in-process.
 */
let embedderClass: ProviderClass = "local";
let warnedRefused = false;

const loadEmbedder = async (): Promise<Embedder | null> => {
  // 1. An OpenAI-spec embeddings endpoint (preferred — no vulnerable native deps).
  if (EMBEDDINGS_URL) {
    embedderClass = classOfAddress(EMBEDDINGS_URL);
    console.log(`[rag] embeddings via ${EMBEDDINGS_URL} (${EMBEDDINGS_MODEL})`);
    return marking(httpEmbedder(), EMBEDDINGS_MODEL);
  }
  // 2. A locally installed Transformers.js package (pulls a heavy native tree).
  for (const pkg of ["@huggingface/transformers", "@xenova/transformers"]) {
    try {
      const mod: any = await import(/* @vite-ignore */ pkg);
      const pipe = await mod.pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
      console.log(`[rag] embeddings via ${pkg} (local)`);
      return marking(async (text: string) => {
        const out = await pipe(text, { pooling: "mean", normalize: true });
        return Float32Array.from(out.data as number[]);
      }, "Xenova/all-MiniLM-L6-v2");
    } catch {
      /* try next package name */
    }
  }
  // 3. Keyword fallback.
  if (!warnedNoDep) {
    console.warn(
      "[rag] no embeddings endpoint or Transformers.js — using keyword fallback. " +
        "Set EMBEDDINGS_URL (e.g. a local Ollama) for semantic recall without native deps.",
    );
    warnedNoDep = true;
  }
  return null;
};

/**
 * Exported so project indexing embeds through exactly the same path memories do. Two
 * embedders in one process would be two chances to disagree about the model — and mixing
 * vector dimensions corrupts cosine ranking silently, which is the failure mode this
 * project already warns about in the README.
 */
export const getEmbedder = async (rail: SensitivityInput): Promise<Embedder | null> => {
  const embed = await (embedderPromise ??= loadEmbedder());
  if (!embed) return null;
  // The rail (M1.2). Same `mayCarry` as the router: private text reaches a cloud embedder only once a
  // home has accepted it (M1.10; none has), and never-leaves text never does. Refused, the caller gets
  // no embedder and falls back exactly as it does when none is installed; nothing is sent.
  // `endpoint:` as in guardEndpoint: the embedder is not a provider a person accepts, so private text stays local.
  if (mayCarry({ class: embedderClass, provider: "endpoint:embeddings" }, rail, "embeddings")) return embed;
  if (!warnedRefused) {
    console.warn(
      `[rag] EMBEDDINGS_URL is not this home's address, so private text is not embedded there; those rows use keyword ` +
        `matching. Point it at a local embedder for semantic recall over private material.`,
    );
    warnedRefused = true;
  }
  return null;
};
export type { Embedder };

/** The sensitivity of a memory's text, from how it was written: private unless code showed the writer saw nothing private. */
const memoryRail = (cloudSafe?: boolean): SensitivityInput => (cloudSafe === true ? "normal" : "private");

/**
 * Test hook: replace the embedder with a deterministic one, so retrieval can be tested without a model.
 * `cls` is where the stand-in pretends to send text, so the rail can be tested too.
 */
export const __setEmbedderForTests = (fn: Embedder | null, model = "test-embedder", cls: ProviderClass = "local"): void => {
  embedderPromise = Promise.resolve(fn ? marking(fn, model) : null);
  embedderClass = cls;
  warnedRefused = false;
};

export const toBlob = (v: Float32Array): Buffer => {
  const floats = Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  const model = modelOf.get(v);
  return model ? Buffer.concat([MARK, Buffer.from(model, "hex"), floats]) : Buffer.from(floats);
};
export const fromBlob = (stored: Buffer | Uint8Array): Float32Array => {
  // node:sqlite returns a Uint8Array, not a Buffer; wrapped (not copied) for `equals` and `toString("hex")`.
  const b = Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength);
  if (b.byteLength >= HEADER && b.subarray(0, MARK.length).equals(MARK)) {
    // Copied rather than viewed: the floats start 16 bytes in, and a view needs a 4-byte-aligned offset.
    const v = new Float32Array(b.buffer.slice(b.byteOffset + HEADER, b.byteOffset + b.byteLength));
    modelOf.set(v, b.subarray(MARK.length, HEADER).toString("hex"));
    return v;
  }
  return b.byteOffset % 4 === 0 ? new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4) : new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
/** The model mark a vector carries, as stored; null for one made before vectors were marked. Exported for tests. */
export const vectorModel = (v: Float32Array): null | string => modelOf.get(v) ?? null;
export const modelMarkFor = modelHash;

export const cosine = (a: Float32Array, b: Float32Array): number => {
  const [ma, mb] = [modelOf.get(a), modelOf.get(b)];
  if (a.length !== b.length || (ma && mb && ma !== mb)) {
    if (!warnedMismatch) {
      warnedMismatch = true;
      console.warn("[rag] a stored vector was made by another embedding model; it scores 0 until it is embedded again (M1.12)");
    }
    return 0;
  }
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // vectors are normalized, so dot product IS cosine similarity
};

const now = () => new Date().toISOString();

/**
 * Save a fact to long-term memory, unless we already know it. Returns false when skipped.
 *
 * ## Why the dedupe lives HERE and not in the caller
 *
 * It used to live in `reflect.ts`, which checked the nearest memory before saving and
 * skipped anything too similar. That worked — reflections have no duplicates. But it left
 * the check in the *caller*, so every other writer bypassed it, and the `memory_save` tool
 * is a writer. Observed: 20 identical copies of "User's full name is Dana Whitfield. Married
 * to Sam Okafor…" written in under two minutes, one per run, because nothing on that
 * path looked first.
 *
 * The cost was not disk. `MEMORY_RECALL_K` is 5, and every one of those five slots came back
 * holding the same sentence — a run asking "what is my son's birthday" spent its entire
 * memory budget on one fact repeated five times, and genuinely relevant memories could not
 * get in. A duplicate does not sit quietly next to the original; it evicts something else.
 *
 * So the guard belongs in the function every writer must call, not in the one caller that
 * happened to remember. A safety check that each new caller has to opt into is a safety
 * check that new callers will forget.
 *
 * ## Two checks, because the embedder is optional
 *
 * Exact text match runs in SQL and works with no embedder at all — it is the floor. Vector
 * similarity above `MEMORY_DEDUPE_THRESHOLD` catches the rephrasings a model produces when
 * asked the same thing twice, and is skipped silently under the keyword fallback, where
 * scores are NaN and every comparison is false anyway.
 *
 * Deliberately NOT scoped by kind: the same sentence saved as a `note` and as a
 * `reflection` is the same sentence, and it will crowd recall exactly as hard either way.
 */
export const remember = async (text: string, kind = "note", source?: MemorySource): Promise<boolean> => {
  const trimmed = text.trim();
  if (!trimmed) return false;

  // A duplicate returns before anything is written, so it never overwrites or adds to the
  // original's provenance: the row that exists keeps the run and route that made it.
  const { known, vec } = await checkKnown(trimmed, source?.cloudSafe);
  if (known) return false;

  const { origin, runId } = sourceColumns(source);
  rawDb
    .prepare("INSERT INTO memories (ts, kind, text, embedding, origin, run_id, cloud_safe, sealed, kinds) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(now(), kind, trimmed, vec ? toBlob(vec) : null, origin, runId, source?.cloudSafe === true ? 1 : null, source?.cloudSafe === true ? 0 : runId == null && source?.neverLeaves === false ? 0 : memorySealed(runId), kindsColumn(source));
  return true;
};

/**
 * Both checks above, without the write, so the review queue (learn/lessons.ts) does not ask about a memory you already
 * have. Returns the vector too, so a caller that goes on to store the text does not embed it twice.
 */
export const checkKnown = async (text: string, cloudSafe?: boolean): Promise<{ known: boolean; vec: Float32Array | null }> => {
  const trimmed = text.trim();
  const exact = rawDb
    .prepare("SELECT id FROM memories WHERE lower(trim(text)) = ? LIMIT 1")
    .get(trimmed.toLowerCase());
  if (exact) return { known: true, vec: null };

  // A memory is private unless its writer showed otherwise, so it is embedded only where private text may go.
  const embedder = await getEmbedder(memoryRail(cloudSafe));
  // An unreachable embeddings endpoint must not lose the fact. It is stored without a vector
  // (recall's keyword fallback still finds it) and the failure is logged rather than thrown.
  // Before this, every memory_save errored with "fetch failed" whenever Ollama was down.
  let vec: Float32Array | null = null;
  if (embedder) {
    try {
      vec = await embedder(trimmed);
    } catch (err) {
      console.warn(`[rag] embedding failed, saving without a vector: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (vec) {
    // Reuses the vector we already computed rather than embedding the same text twice.
    const [nearest] = await recallScored(trimmed, 1, vec);
    if (nearest && nearest.score > MEMORY_DEDUPE_THRESHOLD) return { known: true, vec };
  }
  return { known: false, vec };
};

/** A memory as Settings shows it: what it says, and where it came from. */
export interface MemoryRow {
  /** True only when code showed the writer saw nothing private (`cloud_safe` 1). A person may clear it, never set it. */
  cloudSafe: boolean;
  confirmed: boolean;
  /** Written by a route no person took, and not confirmed since. */
  guess: boolean;
  id: number;
  lastUsed: null | string;
  uses: number;
  kind: null | string;
  /** The route that wrote it, or null for a row that predates provenance. */
  origin: null | string;
  /** The run that wrote it, or null (no run, or predates provenance). */
  runId: null | number;
  /** True when `runId` is set but that run's trace has since been pruned (runs are kept 90 days, memories are not). */
  runPruned: boolean;
  text: string;
  ts: string;
}

/**
 * Newest first, optionally only those containing `query`. `runPruned` is worked out here, in one
 * query, so every client says "run pruned" the same way instead of each one finding out by following
 * a link to a 404.
 */
export const listMemories = (limit: number, query?: string, opts: { unusedDays?: number; now?: Date } = {}): MemoryRow[] => {
  const where: string[] = [];
  const params: (number | string)[] = [];
  if (query) {
    where.push("m.text LIKE ?");
    params.push(`%${query}%`);
  }
  if (opts.unusedDays && opts.unusedDays > 0) {
    // Not recalled into a run for that long: never used and older than that, or last used before it.
    const cutoff = new Date((opts.now ?? new Date()).getTime() - opts.unusedDays * 86_400_000).toISOString();
    where.push("COALESCE(m.last_used, m.ts) < ?");
    params.push(cutoff);
  }
  const rows = rawDb
    .prepare(
      `SELECT m.id, m.ts, m.kind, m.text, m.origin, m.run_id AS runId, m.uses, m.last_used AS lastUsed, m.confirmed, m.cloud_safe AS cloudSafe,
              (m.run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.id = m.run_id)) AS runPruned
         FROM memories m
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY m.id DESC LIMIT ?`,
    )
    .all(...params, limit) as unknown as Array<{ cloudSafe: null | number; confirmed: null | number; id: number; kind: null | string; lastUsed: null | string; origin: null | string; runId: null | number; runPruned: number; text: string; ts: string; uses: null | number }>;
  return rows.map((r) => ({
    ...r,
    cloudSafe: r.cloudSafe === 1,
    confirmed: r.confirmed === 1,
    guess: r.confirmed !== 1 && !PERSON_ORIGINS.includes(r.origin ?? ""),
    runPruned: r.runPruned === 1,
    uses: r.uses ?? 0,
  }));
};

/** A person confirms a memory is right. It stops being a guess. */
export const confirmMemory = (id: number): boolean => rawDb.prepare("UPDATE memories SET confirmed = 1 WHERE id = ?").run(id).changes > 0;

/**
 * "Never use for the cloud": clears `cloud_safe`, so recall pins any run it reaches to the local model. There is
 * deliberately no inverse: only code that saw the writer stay off private material may set it (section 15, R6).
 * `kinds` is cleared with it, so the row reads as the generic `memories` kind and as work context: a person who asked
 * for this should not find it leaving under an acceptance of the profile kind.
 */
export const keepMemoryLocal = (id: number): boolean => {
  if (!rawDb.prepare("SELECT 1 FROM memories WHERE id = ?").get(id)) return false;
  rawDb.prepare("UPDATE memories SET cloud_safe = NULL, kinds = NULL WHERE id = ?").run(id);
  return true;
};

/**
 * A person corrects a memory's words. The text is theirs now, so it is confirmed; it is embedded again so recall
 * finds it by what it now says. `cloud_safe` is cleared: the new words were never checked, so a fix keeps it local.
 */
export const fixMemory = async (id: number, text: string): Promise<boolean> => {
  const t = String(text ?? "").trim().slice(0, 2000);
  if (!t || !rawDb.prepare("SELECT 1 FROM memories WHERE id = ?").get(id)) return false;
  let vec: Buffer | null = null;
  try {
    // Private: the fix clears `cloud_safe` below.
    const embed = await getEmbedder("private");
    if (embed) vec = toBlob(await embed(t));
  } catch (err) {
    console.warn(`[rag] embedding failed on a fix, keeping the old vector: ${err instanceof Error ? err.message : String(err)}`);
  }
  // The new words are typed by a person on a screen, and nothing checked them for private material, so a fixed
  // memory is local-only from here (security review, 2026-11-26): code never saw these words stay clean. For the same
  // reason its recorded kinds are dropped: they described the old words, so the new ones read as unknown (`memories`).
  if (vec) rawDb.prepare("UPDATE memories SET text = ?, embedding = ?, confirmed = 1, cloud_safe = NULL, kinds = NULL WHERE id = ?").run(t, vec, id);
  else rawDb.prepare("UPDATE memories SET text = ?, confirmed = 1, cloud_safe = NULL, kinds = NULL WHERE id = ?").run(t, id);
  return true;
};

/**
 * Record a tool failure as a `friction` memory (LEARNING Phase 1.2).
 *
 * Deliberately NOT routed through `remember`: friction is recalled by exact SQL into a
 * tool's own description, never by cosine into a goal, so it needs no embedding — and it
 * carries a `tool` column `remember` knows nothing about. Dedupe is exact-text and scoped
 * to the tool, so the same failure recorded twice does not take two of the tool's slots.
 * Trims the tool's oldest friction past `max` in the same call, so the ceiling is enforced
 * at write time rather than only by `prune`.
 *
 * Never throws — this runs off the broker's error path and must not turn a tool error into
 * a second failure.
 */
export const rememberFriction = (tool: string, detail: string, max: number, runId: null | number = null): boolean => {
  try {
    const text = detail.trim().slice(0, 300);
    if (!tool || !text) return false;

    const dup = rawDb
      .prepare("SELECT id FROM memories WHERE kind = 'friction' AND tool = ? AND lower(trim(text)) = ? LIMIT 1")
      .get(tool, text.toLowerCase());
    if (dup) return false;

    rawDb
      .prepare("INSERT INTO memories (ts, kind, tool, text, embedding, origin, run_id) VALUES (?, 'friction', ?, ?, NULL, 'friction', ?)")
      .run(now(), tool, text, Number.isInteger(runId) && (runId as number) > 0 ? runId : null);

    if (max > 0) {
      rawDb
        .prepare(
          `DELETE FROM memories WHERE kind = 'friction' AND tool = ? AND id NOT IN (
             SELECT id FROM memories WHERE kind = 'friction' AND tool = ? ORDER BY id DESC LIMIT ?
           )`,
        )
        .run(tool, tool, max);
    }
    return true;
  } catch (err) {
    console.warn(`[learn] friction not recorded: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
};

/**
 * Collapse memories that are already duplicated, keeping the oldest of each exact-text
 * group. For the backlog that accumulated before `remember` started checking.
 *
 * Exact-text only, on purpose. Near-duplicate collapsing needs a threshold, and a threshold
 * applied retroactively to everything you have ever learned is a good way to silently delete
 * a fact that merely *resembled* another one. New writes are guarded by similarity; existing
 * rows only go when they are provably the same sentence.
 */
export const dedupeMemories = (dryRun = false): number => {
  const sql = `SELECT id FROM memories WHERE id NOT IN (
                 SELECT MIN(id) FROM memories GROUP BY lower(trim(text))
               )`;
  const doomed = rawDb.prepare(sql).all() as { id: number }[];
  if (dryRun || !doomed.length) return doomed.length;
  rawDb.prepare(`DELETE FROM memories WHERE id IN (${doomed.map((r) => r.id).join(",")})`).run();
  return doomed.length;
};

interface MemRow {
  id: number;
  text: string;
  embedding: Buffer | null;
}

export interface Recalled {
  text: string;
  /** Cosine similarity in [0,1]. NaN under the keyword fallback, which cannot score. */
  score: number;
}

/**
 * Recall with similarity scores attached. Callers that need to *judge* closeness —
 * dedupe, thresholding — need the score, not just the ranking.
 *
 * Under the keyword fallback there is no meaningful similarity, so `score` is NaN.
 * Compare against it accordingly: `NaN > threshold` is false, so a scoreless hit is
 * never mistaken for a confident match.
 *
 * `vector` supplies an already-embedded query. Embedding costs ~63ms against ~101ms to score
 * 50,000 chunks, so a caller ranking several corpora against one question — the live meeting
 * sidecar does exactly this — should pay for the embed once and pass the vector to each.
 */
export const recallScored = async (
  query: string,
  k = 5,
  vector?: Float32Array,
  minScore = 0,
  seen?: RecallSeen,
): Promise<Recalled[]> => {
  // A query is whatever the run is about, so it is private: a cloud embedder never sees it (keyword search instead).
  const embedder = vector ? null : await getEmbedder("private");

  if (!embedder && !vector) {
    const rows = rawDb
      .prepare(`SELECT id, text, cloud_safe FROM memories WHERE text LIKE ? AND ${RECALLABLE} ORDER BY id DESC LIMIT ?`)
      .all(`%${query}%`, k) as { cloud_safe: null | number; id: number; text: string }[];
    noteRecalled(rows, seen);
    // Keyword fallback has no meaningful similarity (score is NaN), so the floor cannot apply
    // here — filtering by `NaN >= minScore` would drop every row and turn recall into nothing.
    // A weak keyword match still beats no recall at all.
    return rows.map((r) => ({ text: r.text, score: NaN }));
  }

  const q = vector ?? (await embedder!(query));
  const rows = rawDb.prepare(`SELECT id, text, embedding, cloud_safe FROM memories WHERE ${RECALLABLE}`).all() as unknown as (MemRow & { cloud_safe: null | number })[];
  const hits = rows
    .filter((r) => r.embedding)
    .map((r) => ({ cloud_safe: r.cloud_safe, id: r.id, text: r.text, score: cosine(q, fromBlob(r.embedding as Buffer)) }))
    // Drop matches below the floor BEFORE the top-k cut, so a weak hit does not take a slot a
    // stronger one could have used. `minScore <= 0` is a fast no-op that keeps rank-only order.
    .filter((r) => minScore <= 0 || r.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
  noteRecalled(hits, seen);
  return hits.map(({ text, score }) => ({ text, score }));
};

/**
 * Recall the k most relevant memories for a query, optionally dropping anything below
 * `minScore` (cosine). The floor is ignored under the keyword fallback — see `recallScored`.
 */
export const recall = async (query: string, k = 5, minScore = 0, seen?: RecallSeen): Promise<string[]> =>
  (await recallScored(query, k, undefined, minScore, seen)).map((r) => r.text);

/**
 * Recall the k most relevant memories OF ONE KIND for a query (LEARNING Phase 3). Recipes
 * and lessons are recalled separately from facts so they can be injected under their own
 * heading and capped independently of the general recall budget. Same embedder, same cosine;
 * the only difference is the `WHERE kind = ?` filter, and the keyword fallback honours it too.
 */
export const recallOfKind = async (kind: string, query: string, k = 3, minScore = 0, seen?: RecallSeen): Promise<string[]> => {
  const embedder = await getEmbedder("private");
  if (!embedder) {
    const rows = rawDb
      .prepare(`SELECT id, text, cloud_safe FROM memories WHERE kind = ? AND text LIKE ? AND ${RECALLABLE} ORDER BY id DESC LIMIT ?`)
      .all(kind, `%${query}%`, k) as { cloud_safe: null | number; id: number; text: string }[];
    noteRecalled(rows, seen);
    return rows.map((r) => r.text);
  }
  const q = await embedder(query);
  const rows = rawDb.prepare(`SELECT id, text, embedding, cloud_safe FROM memories WHERE kind = ? AND ${RECALLABLE}`).all(kind) as unknown as (MemRow & { cloud_safe: null | number })[];
  const hits = rows
    .filter((r) => r.embedding)
    .map((r) => ({ cloud_safe: r.cloud_safe, id: r.id, score: cosine(q, fromBlob(r.embedding as Buffer)), text: r.text }))
    .filter((r) => r.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
  noteRecalled(hits, seen);
  return hits.map((r) => r.text);
};

/**
 * Delete one memory by id. Returns true if a row was removed, false if the id was unknown.
 *
 * Unlike `pruneMemories` (bulk, by kind and age, run unattended), this is the single-row
 * correction a human makes from Settings → Memory when the assistant has learned something
 * wrong or stale. It is deliberately kind-agnostic: a human deleting a fact they can see is
 * the one writer allowed to remove anything, including a `note` the automated prune leaves
 * alone. The profile is still the trusted ground truth; this just lets you retract a
 * model-generated memory without hand-editing the database.
 */
export const deleteMemory = (id: number): boolean => {
  const kind = (rawDb.prepare("SELECT kind FROM memories WHERE id = ?").get(id) as undefined | { kind: string })?.kind;
  const res = rawDb.prepare("DELETE FROM memories WHERE id = ?").run(id);
  const removed = Number(res.changes ?? 0) > 0;
  if (removed) logDataEvent("memory_deleted", `memory #${id}`, `kind ${kind ?? "unknown"}`);
  return removed;
};

/** How many memories are stored, optionally of one kind. */
export const countMemories = (kind?: string): number => {
  const row = kind
    ? (rawDb.prepare("SELECT COUNT(*) AS n FROM memories WHERE kind = ?").get(kind) as { n: number })
    : (rawDb.prepare("SELECT COUNT(*) AS n FROM memories").get() as { n: number });
  return row.n;
};

/**
 * Prune `friction` memories to at most `max` PER TOOL (LEARNING Phase 1.2).
 *
 * `pruneMemories("friction", max)` would be wrong here: friction's ceiling is per tool, so a
 * global cap would let one chatty tool's failures evict another tool's entirely. Write-time
 * trimming in `rememberFriction` already enforces this; this is the backstop `prune` runs,
 * and the path that catches rows written before a lower `max` was set. Returns rows removed.
 */
export const pruneFriction = (max: number): number => {
  if (max <= 0) return 0;
  const tools = rawDb
    .prepare("SELECT DISTINCT tool FROM memories WHERE kind = 'friction' AND tool IS NOT NULL")
    .all() as { tool: string }[];
  let removed = 0;
  for (const { tool } of tools) {
    const res = rawDb
      .prepare(
        `DELETE FROM memories WHERE kind = 'friction' AND tool = ? AND id NOT IN (
           SELECT id FROM memories WHERE kind = 'friction' AND tool = ? ORDER BY id DESC LIMIT ?
         )`,
      )
      .run(tool, tool, max);
    removed += Number(res.changes ?? 0);
  }
  return removed;
};

/**
 * Drop the oldest memories of one kind until at most `max` remain. Only ever called
 * against auto-generated kinds — hand-saved notes are not pruned out from under you.
 */
export const pruneMemories = (kind: string, max: number): number => {
  const res = rawDb
    .prepare(
      `DELETE FROM memories WHERE id IN (
         SELECT id FROM memories WHERE kind = ? ORDER BY id DESC LIMIT -1 OFFSET ?
       )`,
    )
    .run(kind, max);
  return Number(res.changes ?? 0);
};
