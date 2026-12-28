/**
 * Projects: a focused workspace — standing instructions, a set of indexed documents, its
 * own conversations, and optionally a narrowed policy.
 *
 * Three tables in the same SQLite file as everything else:
 *
 *   projects         name, instructions, policy_overlay
 *   project_sources  where the documents came from (a path on disk)
 *   chunks           the embedded text, the thing actually retrieved
 *
 * `chunks` is deliberately separate from `memories` rather than a `project_id` column on
 * it. They are different kinds of thing and mixing them would blur a trust boundary that
 * matters: a memory is something the assistant concluded about *you*, injected as trusted
 * standing context; a chunk is verbatim text out of a file, injected UNTRUSTED. Sharing a
 * table would make it one query away from sharing an injection path.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { kvGet, kvSet, logDataEvent, rawDb } from "../memory/store.ts";
import type { PolicyOverlay } from "./narrow-policy.ts";

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    instructions TEXT,
    policy_overlay TEXT,
    created TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS project_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'path',
    ref TEXT NOT NULL,
    added TEXT NOT NULL,
    last_indexed TEXT,
    status TEXT,
    file_count INTEGER NOT NULL DEFAULT 0,
    chunk_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    source_id INTEGER NOT NULL,
    path TEXT NOT NULL,
    ord INTEGER NOT NULL,
    mtime TEXT,
    text TEXT NOT NULL,
    embedding BLOB
  );
  CREATE INDEX IF NOT EXISTS idx_chunks_project ON chunks (project_id);
  CREATE INDEX IF NOT EXISTS idx_sources_project ON project_sources (project_id);
`);

// Full-text index over chunk text (SQLite FTS5, built into node:sqlite, so no dependency). External
// content: the index holds only terms, the text stays in `chunks`, and triggers keep the two in step.
// It exists so exact names, acronyms, ticket numbers and quoted phrases are found by what they SAY,
// which a vector search is bad at (src/projects/search.ts fuses the two).
rawDb.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize='porter unicode61');
  CREATE TRIGGER IF NOT EXISTS chunks_fts_ai AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS chunks_fts_ad AFTER DELETE ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  CREATE TRIGGER IF NOT EXISTS chunks_fts_au AFTER UPDATE OF text ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text);
  END;
`);
// Chunks that existed before the index did are added once.
if (!kvGet("migrate:chunks_fts")) {
  rawDb.exec("INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')");
  kvSet("migrate:chunks_fts", "1");
}

// The one file the owner vouches for as trusted instructions (src/projects/workspace.ts).
try {
  rawDb.exec("ALTER TABLE projects ADD COLUMN instructions_file TEXT");
} catch {
  // already there
}

// A project's own raw-transcript window in days (K7): NULL follows TRANSCRIPT_RETENTION_DAYS, 0 keeps the
// project's transcripts until the meeting is deleted, a number shortens or lengthens the global window.
try {
  rawDb.exec("ALTER TABLE projects ADD COLUMN transcript_retention_days INTEGER");
} catch {
  // already there
}

// "Never leaves" (M1.4, PLAN-open-work section 22): this project's runs, meetings, sources and chunks go
// only to a local provider, and no acceptance of a cloud provider (M1.10) unlocks them. Every project
// starts marked: the existing ones by the column's default when it is added, and a new one by the same
// default, because a project is where workplace material lives and there is no workplace flag in the
// code to tell one from another. Unmarking is a person's click (POST /api/projects/:id/never-leaves,
// behind the dashboard token), never a tool: `updateProject` cannot change it.
try {
  rawDb.exec("ALTER TABLE projects ADD COLUMN never_leaves INTEGER NOT NULL DEFAULT 1");
} catch {
  // already there
}

// What a pass over a source did, apart from the sentence in `status` (2026-12-28). Until then `last_indexed` was
// written by a pass that failed too, and the counts were set to 0 while the old chunks went on answering, so a
// folder that had vanished read as "indexed just now, 0 files" on the phone. `last_indexed` is now the last pass
// that READ the source, `last_attempt` the last try, and `outcome` says how that try ended.
// One transaction, because a database left with the columns and not the correction would never get it.
if (!(rawDb.prepare("PRAGMA table_info(project_sources)").all() as { name: string }[]).some((c) => c.name === "outcome")) {
  rawDb.exec(`
    BEGIN;
    ALTER TABLE project_sources ADD COLUMN outcome TEXT;
    ALTER TABLE project_sources ADD COLUMN last_attempt TEXT;
    ALTER TABLE project_sources ADD COLUMN detail TEXT;
    UPDATE project_sources SET last_attempt = last_indexed, outcome = CASE
      WHEN last_indexed IS NULL THEN NULL
      WHEN status LIKE 'denied%' THEN 'denied'
      WHEN status LIKE 'error%' THEN 'failed'
      WHEN status LIKE '%skipped: %' THEN 'partial'
      ELSE 'ok' END;
    UPDATE project_sources SET last_indexed = NULL,
      chunk_count = (SELECT COUNT(*) FROM chunks c WHERE c.source_id = project_sources.id),
      file_count = (SELECT COUNT(DISTINCT c.path) FROM chunks c WHERE c.source_id = project_sources.id)
      WHERE outcome IN ('denied', 'failed');
    COMMIT;
  `);
}

// The files a pass saw and has no text from: unreadable, a format with no converter, or empty. They have no chunks,
// so without this the check for changed files (src/projects/coverage.ts) would call each one new, forever.
rawDb.exec(`
  CREATE TABLE IF NOT EXISTS source_skips (
    source_id INTEGER NOT NULL,
    path TEXT NOT NULL,
    stamp TEXT NOT NULL,
    reason TEXT NOT NULL,
    failed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (source_id, path)
  );
`);

const now = () => new Date().toISOString();

export interface ProjectRow {
  archived: number;
  created: string;
  id: number;
  instructions: null | string;
  /** Path of the trusted workspace file, validated when set and again whenever it is read. */
  instructions_file: null | string;
  name: string;
  /** 1 (the default) keeps everything from this project on local providers. Read it through `projectNeverLeaves`. */
  never_leaves: number;
  policy_overlay: null | string;
  /** Overrides the global raw-transcript window for meetings in this project; null follows it. */
  transcript_retention_days: null | number;
}

/** How the last try at a source ended. `partial`: it was read, and some of its files were not. */
export type SourceOutcome = "denied" | "failed" | "ok" | "partial";

/** What a pass noted beside its counts, as fields, so no screen has to read it back out of a sentence. */
export interface SourceDetail {
  /** The walk stopped at the file limit, so there are files it never saw. */
  capped: boolean;
  /** No embeddings endpoint answered: exact words are found, meaning is not. */
  keywordOnly: boolean;
  /** Folders inside the source that could not be opened. */
  unreadableDirs: number;
}

export interface SourceRow {
  added: string;
  chunk_count: number;
  /** JSON `SourceDetail`; null for a pass from before it was kept, and for a source that is not a path. */
  detail: null | string;
  file_count: number;
  id: number;
  kind: string;
  last_attempt: null | string;
  /** The last pass that read the source. A failed try leaves it alone; null when that is not known. */
  last_indexed: null | string;
  outcome: null | SourceOutcome;
  project_id: number;
  ref: string;
  status: null | string;
}

export const createProject = (name: string, instructions = ""): number =>
  Number(
    rawDb
      .prepare("INSERT INTO projects (name, instructions, created) VALUES (?,?,?)")
      .run(name, instructions, now()).lastInsertRowid,
  );

export const listProjects = (): ProjectRow[] =>
  rawDb.prepare("SELECT * FROM projects WHERE archived = 0 ORDER BY name").all() as unknown as ProjectRow[];

/** Every project, archived or not. The hidden inbox project is archived, so listProjects never shows it. */
export const getAllProjectsIncludingArchived = (): ProjectRow[] =>
  rawDb.prepare("SELECT * FROM projects ORDER BY id").all() as unknown as ProjectRow[];

/** Sources with this exact ref, in any project. An inbox item's source moves between projects. */
export const listSourcesAnyProject = (ref: string): SourceRow[] =>
  rawDb.prepare("SELECT * FROM project_sources WHERE ref = ?").all(ref) as unknown as SourceRow[];

export const getProject = (id: number): ProjectRow | undefined =>
  rawDb.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;

export interface ProjectFields {
  archived?: boolean;
  instructions?: string;
  instructionsFile?: null | string;
  name?: string;
  policyOverlay?: null | PolicyOverlay;
  /** null clears the override; 0 keeps transcripts until the meeting is deleted. */
  transcriptRetentionDays?: null | number;
}

export const updateProject = (id: number, fields: ProjectFields): void => {
  const cur = getProject(id);
  if (!cur) return;
  rawDb.prepare("UPDATE projects SET name=?, instructions=?, policy_overlay=?, archived=?, instructions_file=?, transcript_retention_days=? WHERE id=?").run(
    fields.name ?? cur.name,
    fields.instructions ?? cur.instructions,
    fields.policyOverlay !== undefined
      ? fields.policyOverlay
        ? JSON.stringify(fields.policyOverlay)
        : null
      : cur.policy_overlay,
    (fields.archived ?? cur.archived) ? 1 : 0,
    fields.instructionsFile !== undefined ? fields.instructionsFile : cur.instructions_file,
    fields.transcriptRetentionDays !== undefined ? fields.transcriptRetentionDays : cur.transcript_retention_days,
    id,
  );
};

/**
 * Whether a project's material must stay on local providers (M1.4). Fails closed: anything but an
 * explicit 0, and a project id that no longer exists (deleted with its conversations left pointing at
 * it), count as marked. `null` is "no project", which is not marked.
 */
export const projectNeverLeaves = (id: null | number | undefined): boolean => {
  if (id == null) return false;
  try {
    const row = rawDb.prepare("SELECT never_leaves FROM projects WHERE id = ?").get(id) as undefined | { never_leaves: unknown };
    return row?.never_leaves !== 0;
  } catch {
    return true;
  }
};

/**
 * A meeting's mark (M1.4): its project's, and sealed when it is filed under no project. A meeting is work
 * material by default, and one nobody has filed yet could belong to any project, marked ones included, so
 * it is treated as if it did; filing it under an unmarked project is what lets an acceptance reach it.
 * Not `projectNeverLeaves(null)`, which is "no project" for a run and must stay unmarked there.
 */
export const meetingNeverLeaves = (projectId: null | number | undefined): boolean => projectId == null || projectNeverLeaves(projectId);

/** Whether any project is marked: for a tool whose results can span every project. */
export const anyMarkedProject = (): boolean => {
  try {
    return rawDb.prepare("SELECT 1 FROM projects WHERE never_leaves IS NOT 0 LIMIT 1").get() !== undefined;
  } catch {
    return true;
  }
};

/** Whether any recorded meeting is sealed (filed under no project, or under a marked one): for a listing of them all. */
export const anyMeetingSealed = (): boolean => {
  try {
    return (
      rawDb
        .prepare("SELECT 1 FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.project_id IS NULL OR p.never_leaves IS NOT 0 LIMIT 1")
        .get() !== undefined
    );
  } catch {
    return true;
  }
};

const realish = (p: string): string => {
  const abs = path.resolve(p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
};
const overlaps = (a: string, b: string): boolean => a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);

/**
 * What reading a path on disk holds (M1.4, M1.10): files, and a project's sources as well when the path is
 * inside a project's source folder or contains one (a listing or a search over a parent folder reaches it).
 * Sealed when any such project is marked "never leaves". Anything that cannot be checked is sealed.
 */
export const pathMark = (raw: string): { kinds: string[]; neverLeaves: boolean } => {
  try {
    const target = realish(raw);
    const rows = rawDb
      .prepare("SELECT s.ref, p.never_leaves FROM project_sources s LEFT JOIN projects p ON p.id = s.project_id WHERE s.kind = 'path'")
      .all() as { never_leaves: unknown; ref: string }[];
    const hit = rows.filter((r) => overlaps(target, realish(String(r.ref))));
    return { kinds: hit.length ? ["files", "sources"] : ["files"], neverLeaves: hit.some((r) => r.never_leaves !== 0) };
  } catch {
    return { kinds: ["files"], neverLeaves: true };
  }
};

/**
 * Set or clear the mark. Called only from the dashboard route a person clicks; no tool imports it
 * (test/architecture.test.mjs), and `updateProject` has no field for it, so no model call can change it.
 */
export const setProjectNeverLeaves = (id: number, on: boolean): boolean => {
  const changed = rawDb.prepare("UPDATE projects SET never_leaves = ? WHERE id = ?").run(on ? 1 : 0, id).changes > 0;
  if (changed) logDataEvent("project_never_leaves", `project #${id}`, on ? "marked never leaves" : "never-leaves mark removed");
  return changed;
};

/**
 * Delete a project and everything indexed for it. Its *conversations* survive with a
 * dangling `project_id` — same reasoning as deleting a conversation leaves its runs: the
 * record of what the assistant did is not something a tidy-up should erase.
 */
export const deleteProject = (id: number): void => {
  const was = rawDb.prepare("SELECT name FROM projects WHERE id = ?").get(id) as undefined | { name: string };
  if (was) logDataEvent("project_deleted", `project #${id}`, `${was.name}; its sources and indexed chunks were removed`);
  rawDb.prepare("DELETE FROM chunks WHERE project_id = ?").run(id);
  rawDb.prepare("DELETE FROM source_skips WHERE source_id IN (SELECT id FROM project_sources WHERE project_id = ?)").run(id);
  rawDb.prepare("DELETE FROM project_sources WHERE project_id = ?").run(id);
  rawDb.prepare("DELETE FROM projects WHERE id = ?").run(id);
};

/** The overlay, parsed. A corrupt one is treated as absent rather than throwing mid-run. */
export const projectOverlay = (project: ProjectRow): null | PolicyOverlay => {
  if (!project.policy_overlay) return null;
  try {
    return JSON.parse(project.policy_overlay) as PolicyOverlay;
  } catch {
    console.warn(`[projects] project ${project.id} has an unparseable policy overlay; ignoring it`);
    return null;
  }
};

// --- sources ---
export const addSource = (projectId: number, ref: string, kind = "path"): number =>
  Number(
    rawDb
      .prepare("INSERT INTO project_sources (project_id, kind, ref, added, status) VALUES (?,?,?,?,'pending')")
      .run(projectId, kind, ref, now()).lastInsertRowid,
  );

export const listSources = (projectId: number): SourceRow[] =>
  rawDb
    .prepare("SELECT * FROM project_sources WHERE project_id = ? ORDER BY id")
    .all(projectId) as unknown as SourceRow[];

export const getSource = (id: number): SourceRow | undefined =>
  rawDb.prepare("SELECT * FROM project_sources WHERE id = ?").get(id) as SourceRow | undefined;

/** Record a pass that read the source. */
export const setSourceStatus = (
  id: number,
  status: string,
  counts: { chunks: number; files: number },
  pass: { detail?: SourceDetail; outcome: "ok" | "partial" } = { outcome: "ok" },
): void => {
  const at = now();
  rawDb
    .prepare("UPDATE project_sources SET status=?, last_indexed=?, last_attempt=?, outcome=?, detail=?, file_count=?, chunk_count=? WHERE id=?")
    .run(status, at, at, pass.outcome, pass.detail ? JSON.stringify(pass.detail) : null, counts.files, counts.chunks, id);
};

/**
 * Record a try that could not read the source at all. The time of the last good pass and the counts stay, because
 * the chunks do: what is still being searched is the copy from then.
 */
export const setSourceFailure = (id: number, outcome: "denied" | "failed", status: string): void => {
  rawDb.prepare("UPDATE project_sources SET status=?, last_attempt=?, outcome=? WHERE id=?").run(status, now(), outcome, id);
};

export const sourceDetail = (s: SourceRow): null | SourceDetail => {
  try {
    return s.detail ? (JSON.parse(s.detail) as SourceDetail) : null;
  } catch {
    return null;
  }
};

export interface SourceSkip {
  /** 1 when reading it went wrong; 0 when there is nothing to read (a format with no converter, an empty file). */
  failed: number;
  path: string;
  reason: string;
  stamp: string;
}

export const skipsForSource = (sourceId: number): SourceSkip[] =>
  rawDb.prepare("SELECT path, stamp, reason, failed FROM source_skips WHERE source_id = ? ORDER BY path").all(sourceId) as unknown as SourceSkip[];

export const replaceSkips = (sourceId: number, skips: SourceSkip[]): void => {
  rawDb.prepare("DELETE FROM source_skips WHERE source_id = ?").run(sourceId);
  const put = rawDb.prepare("INSERT OR REPLACE INTO source_skips (source_id, path, stamp, reason, failed) VALUES (?,?,?,?,?)");
  for (const s of skips) put.run(sourceId, s.path, s.stamp, s.reason, s.failed);
};

export const removeSource = (id: number, audit = true): void => {
  const src = rawDb.prepare("SELECT ref, kind, project_id FROM project_sources WHERE id = ?").get(id) as undefined | { kind: string; project_id: number; ref: string };
  if (src && audit) logDataEvent("project_source_removed", `${src.kind} source ${src.ref}`, `from project #${src.project_id}; its indexed chunks were removed`);
  rawDb.prepare("DELETE FROM chunks WHERE source_id = ?").run(id);
  rawDb.prepare("DELETE FROM source_skips WHERE source_id = ?").run(id);
  rawDb.prepare("DELETE FROM project_sources WHERE id = ?").run(id);
};

// --- chunks ---
export interface ChunkRow {
  embedding: Buffer | null;
  id: number;
  /**
   * The kind of source this chunk came from — `path` for an indexed file, `meeting` for a
   * transcript. Joined in rather than inferred from `path`, which for a meeting is the
   * synthetic ref `meeting:12`: a prefix check would work today and would silently start
   * misfiling the day someone indexes a directory called `meeting:`.
   */
  kind: string;
  path: string;
  text: string;
}

export const clearSourceChunks = (sourceId: number): void => {
  rawDb.prepare("DELETE FROM chunks WHERE source_id = ?").run(sourceId);
};

/**
 * One fingerprint per already-indexed file, for deciding what actually needs re-reading.
 *
 * `MAX(mtime)` because every chunk of a file carries the same stamp; MAX just picks it
 * without a separate table. A file whose chunks somehow disagree looks changed, which is
 * the safe direction to be wrong in.
 */
export const fingerprintsForSource = (sourceId: number): Map<string, string> => {
  const rows = rawDb
    .prepare("SELECT path, MAX(mtime) AS mtime FROM chunks WHERE source_id = ? GROUP BY path")
    .all(sourceId) as unknown as { mtime: string; path: string }[];
  return new Map(rows.map((r) => [r.path, r.mtime]));
};

export const deleteChunksForPath = (sourceId: number, filePath: string): void => {
  rawDb.prepare("DELETE FROM chunks WHERE source_id = ? AND path = ?").run(sourceId, filePath);
};

export const countChunksForPath = (sourceId: number, filePath: string): number =>
  (
    rawDb
      .prepare("SELECT COUNT(*) AS n FROM chunks WHERE source_id = ? AND path = ?")
      .get(sourceId, filePath) as { n: number }
  ).n;

export const insertChunk = (
  projectId: number,
  sourceId: number,
  filePath: string,
  ord: number,
  mtime: string,
  text: string,
  embedding: Buffer | null,
): void => {
  rawDb
    .prepare("INSERT INTO chunks (project_id, source_id, path, ord, mtime, text, embedding) VALUES (?,?,?,?,?,?,?)")
    .run(projectId, sourceId, filePath, ord, mtime, text, embedding);
};

export const chunksForProject = (projectId: number): ChunkRow[] =>
  rawDb
    .prepare(
      `SELECT c.id, c.path, c.text, c.embedding, COALESCE(s.kind, 'path') AS kind
       FROM chunks c LEFT JOIN project_sources s ON s.id = c.source_id
       WHERE c.project_id = ?`,
    )
    .all(projectId) as unknown as ChunkRow[];

export const countChunks = (projectId: number): number =>
  (rawDb.prepare("SELECT COUNT(*) AS n FROM chunks WHERE project_id = ?").get(projectId) as { n: number }).n;
