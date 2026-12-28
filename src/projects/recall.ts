/**
 * Retrieving a project's knowledge for a task, and — the part that matters — deciding how
 * it enters the prompt.
 *
 * ## Two kinds of project context, two different trust tiers
 *
 * A project carries two things, and they must not be injected the same way:
 *
 *   **Instructions** are written by you, in the project settings. Same provenance as
 *   `profile.md`, so they go in as a SYSTEM message and are trusted standing context.
 *
 *   **Document chunks** are verbatim text out of files on disk. `read_file` already treats
 *   local files as hostile — a file may be something you downloaded, a repo you cloned, a
 *   PDF someone mailed you — so chunks are `tagUntrusted`-wrapped and enter as a USER
 *   message. Never system.
 *
 * That split is the whole reason `AgentOpts` has both `context` and `knowledge`. Putting
 * indexed file contents into the system prompt would mean any document you index can issue
 * instructions to the agent for every step of every run in that project, which is a
 * remarkably efficient way to lose the injection argument.
 */
import { tagUntrusted } from "../audit.ts";
import { cosine, fromBlob, getEmbedder } from "../memory/rag.ts";
import * as projects from "./store.ts";
import { annotateHits, describeEvidence } from "../knowledge/retrieval.ts";
import type { SourceEvidence } from "../knowledge/retrieval.ts";
import { looksLikeQuestion, passagesRecord, staleNote, warningsOf } from "./coverage.ts";
import type { PassagesRecord } from "./coverage.ts";
import { searchKnowledge } from "./search.ts";
import type { Hit } from "./search.ts";
import { addRunCoverage } from "../memory/store.ts";

export interface Retrieved {
  /** What the source is backed by in the claim store; absent for a caller that scores chunks itself. */
  evidence?: SourceEvidence;
  /** `path` for an indexed file, `meeting` for a transcript. */
  kind: string;
  path: string;
  score: number;
  text: string;
}

/**
 * Every chunk in a project, scored against a query and sorted. No slice.
 *
 * Split out from `recallChunks` for callers that need to partition before taking a top-k —
 * the live meeting sidecar shows past transcripts and indexed documents as separate cards,
 * and slicing first would let a run of good document hits starve the meetings card of a
 * relevant transcript sitting at rank twelve.
 *
 * `vector` lets a caller supply an already-embedded query. Embedding costs ~63ms and scoring
 * ~101ms over 50,000 chunks, so a caller scoring several corpora against one question should
 * pay for the embed once. Omit it and this embeds the query itself, as it always did.
 */
export const scoreChunks = async (
  projectId: number,
  query: string,
  vector?: Float32Array,
): Promise<Retrieved[]> => {
  const rows = projects.chunksForProject(projectId);
  if (!rows.length) return [];

  // Private, and sealed for a project marked "never leaves" (M1.2, M1.4).
  const q = vector ?? (await (async () => (await getEmbedder({ neverLeaves: projects.projectNeverLeaves(projectId), sensitivity: "private" }))?.(query))());
  if (!q) {
    const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
    return rows
      .map((r) => ({
        kind: r.kind,
        path: r.path,
        // Crude overlap count. NaN would be more honest about "no real score" but this
        // fallback needs to rank, and every caller here only uses the ordering.
        score: words.filter((w) => r.text.toLowerCase().includes(w)).length,
        text: r.text,
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  return rows
    .filter((r) => r.embedding)
    .map((r) => ({
      kind: r.kind,
      path: r.path,
      score: cosine(q, fromBlob(r.embedding as Buffer)),
      text: r.text,
    }))
    .sort((a, b) => b.score - a.score);
};

/**
 * The k chunks most relevant to a task, by full-text and vector search fused (src/projects/search.ts), at
 * most two from any one source. With no embedder the full-text path alone still finds exact terms.
 */
export const recallChunks = async (projectId: number, query: string, k = 6): Promise<Retrieved[]> =>
  annotateHits(await searchKnowledge(query, { k, projectId })).map((h) => ({ evidence: h.evidence, kind: h.kind, path: h.path, score: h.score, text: h.text }));

/**
 * The knowledge block for a run, already UNTRUSTED-tagged and ready to be passed as
 * `AgentOpts.knowledge`. Returns empty string when the project has nothing relevant, so
 * the caller can pass it through unconditionally.
 *
 * With a `runId`, what the search rested on is kept with the run (src/projects/coverage.ts): files that changed or
 * vanished since they were indexed, and what was searched when nothing matched. The person sees it under the answer,
 * and the model is told which excerpts are an older copy.
 */
export const knowledgeFor = async (projectId: number, task: string, k = 6, runId?: number): Promise<string> => {
  const keep = (r: PassagesRecord): void => {
    if (runId === undefined) return;
    try {
      addRunCoverage(runId, r);
    } catch {
      /* a note under the answer must never fail the run */
    }
  };
  let hits: (Hit & { evidence: SourceEvidence })[];
  try {
    hits = annotateHits(await searchKnowledge(task, { k, projectId }));
  } catch (err) {
    // A run with no project knowledge beats no run at all — same posture as memory recall. But it is said: silence
    // here read as "the documents had nothing on it".
    console.warn(`[projects] recall skipped: ${err instanceof Error ? err.message : String(err)}`);
    keep({ at: new Date().toISOString(), failed: true, hits: 0, how: "excerpts", problems: [], projectId, searched: null });
    return "";
  }
  const record = await passagesRecord({ hits, how: "excerpts", projectId, question: looksLikeQuestion(task) });
  keep(record);
  if (!hits.length) return "";

  const body = hits
    .map((h, i) => `--- excerpt ${i + 1} (${h.path}; ${describeEvidence(h.evidence)}${staleNote(record, h)}) ---\n${h.text}`)
    .join("\n\n");

  return tagUntrusted(
    "project documents",
    `These excerpts were retrieved from this project's indexed files because they look relevant ` +
      `to the request. Use them as reference material and cite the file when you rely on one.` +
      `${warningsOf([record]).length ? " Where an excerpt is marked as an older copy, say so if your answer depends on it." : ""}\n\n${body}`,
  );
};

/** The project's own instructions, as trusted standing context. Empty when unset. */
export const instructionsFor = (projectId: number): string => {
  const project = projects.getProject(projectId);
  const text = project?.instructions?.trim();
  if (!text) return "";
  return (
    `Standing instructions for the "${project!.name}" project. These are the user's own ` +
    `words and take precedence over your general defaults:\n\n${text}`
  );
};
