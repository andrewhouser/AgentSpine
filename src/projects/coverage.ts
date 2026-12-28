/**
 * How sound the material behind an answer was, checked in code when the answer was made (2026-12-28).
 *
 * Nothing reindexes by itself, and a try that could not read a folder leaves the old excerpts in place. So a
 * project could answer "4 May" from a copy of a file that had said "19 June" for a week, with nothing on the screen
 * to tell the two apart (reproduced for docs/CLAUDE_OpenJarvis_eval.md). This compares size and timestamp on
 * disk with what was stored when the file was indexed, just before the excerpts go to the model. No model and no
 * file contents, and a time limit: a volume that does not answer reads as "not checked", never as "fine".
 *
 * The result is kept with the run (`runs.coverage`) as fields, not a sentence, for two reasons. A later reindex must
 * not clear the warning from an answer that was given before it. And a sentence is what went wrong the first time:
 * the project page decided a source was healthy because its status did not begin with "error".
 *
 * The words are written here, once, and all three clients print them. Only sources the question could reach are ever
 * named: a project's chat says nothing about another project's folders.
 */
import fs from "node:fs";
import path from "node:path";

import { loadPolicy } from "../config.ts";
import { expand, insideReadable } from "../fs-scope.ts";
import { rawDb } from "../memory/store.ts";
import type { Policy } from "../types.ts";
import { stamp, walk } from "./ingest.ts";
import { ftsQuery } from "./search.ts";
import type { Hit } from "./search.ts";
import * as projects from "./store.ts";
import type { SourceRow } from "./store.ts";

/**
 * The most an answer waits for this check. A local folder at the 2,000-file limit takes well under half of it, and
 * the model's first word takes several times as long.
 */
export const CHECK_LIMIT_MS = 1500;
/** Files whose status is asked for at once. */
const STAT_BATCH = 32;
/** File names listed in one warning; the rest are counted. */
const NAMES_MAX = 2;
/** A question long enough to be about something, for files that changed but were not used. */
const QUESTION_TERMS = 3;

/** `current`: read, and nothing differs. The others say why the copy that was searched may not match the disk. */
export type SourceState = "changed" | "current" | "denied" | "missing" | "unchecked" | "unreadable";

export interface SourceCheck {
  /** Files with no excerpts yet. */
  added: number;
  changed: number;
  /** Files that are gone. */
  missing: number;
  /** Paths that changed or are gone, to match against the excerpts an answer used. Not stored. */
  paths: Map<string, "changed" | "missing">;
  state: SourceState;
  /** Files that could not be read when it was indexed, and have not changed since. */
  unread: number;
}

export interface SourceProblem {
  added: number;
  changed: number;
  /** Whether excerpts from this source went to the model. */
  hit: boolean;
  lastOk: null | string;
  missing: number;
  projectId: number;
  ref: string;
  /** Whether anything from it can be searched at all. */
  searchable: boolean;
  sourceId: number;
  state: Exclude<SourceState, "current">;
  unread: number;
  /** The excerpts' own files that changed or are gone. */
  used: { name: string; state: "changed" | "missing" }[];
}

export interface PassageScope {
  files: number;
  latestMeeting: null | string;
  meetings: number;
  /** A person, team or evidence filter was on, so not all of it was in play. */
  narrowed: boolean;
  /** Notes and other items added to the inbox. */
  notes: number;
  since?: string;
  until?: string;
}

export interface PassagesRecord {
  at: string;
  /** The search itself broke, which is not the same as finding nothing. */
  failed?: boolean;
  hits: number;
  how: "excerpts" | "search";
  problems: SourceProblem[];
  projectId: null | number;
  /** Set only when nothing matched a question. */
  searched: null | PassageScope;
}

export interface ClaimsRecord {
  at: string;
  found: boolean;
  how: "claims";
  projectId: null | number;
  searched: { asOf?: string; kind?: string; latest: null | string; meetings: number; narrowed: boolean; reviewed: number };
}

export type CoverageRecord = ClaimsRecord | PassagesRecord;

/** What the clients show under an answer. */
export interface CoverageView {
  /** The project whose documents page holds the sources, when there is one. */
  projectId: null | number;
  /** Sources a reindex might put right. A folder the policy refuses is not one: that is yours to allow. */
  refresh: { projectId: number; sourceId: number }[];
  searched: string[];
  warnings: string[];
}

// --- the check ---

const blank = (state: SourceState): SourceCheck => ({ added: 0, changed: 0, missing: 0, paths: new Map(), state, unread: 0 });

const stampOf = async (file: string): Promise<{ code: string } | { stamp: string }> => {
  try {
    return { stamp: stamp(await fs.promises.stat(file)) };
  } catch (err) {
    return { code: (err as NodeJS.ErrnoException).code ?? "" };
  }
};

const inBatches = async (files: string[], cancelled: () => boolean, each: (file: string, s: Awaited<ReturnType<typeof stampOf>>) => void): Promise<void> => {
  for (let i = 0; i < files.length && !cancelled(); i += STAT_BATCH) {
    const batch = files.slice(i, i + STAT_BATCH);
    const stamps = await Promise.all(batch.map(stampOf));
    batch.forEach((f, n) => each(f, stamps[n]));
  }
};

const checkSource = async (source: SourceRow, policy: Policy, cancelled: () => boolean): Promise<SourceCheck> => {
  const root = expand(source.ref);
  // The awaited stat comes first on purpose: everything after it may touch the disk synchronously, which on a volume
  // that has stopped answering would hold the whole server.
  let isDir: boolean;
  try {
    isDir = (await fs.promises.stat(root)).isDirectory();
  } catch (err) {
    return blank(["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "") ? "missing" : "unreadable");
  }
  if (cancelled()) return blank("unchecked");
  if (!insideReadable(policy, root)) return blank("denied");

  const walked = isDir ? await walk(root, policy, cancelled) : { capped: false, files: [root], unreadable: [] };
  if (walked.unreadable.includes(root)) return blank("unreadable");
  const known = projects.fingerprintsForSource(source.id);
  const skips = new Map(projects.skipsForSource(source.id).map((s) => [s.path, s]));
  // A pass from before skipped files were kept: a file with no excerpts may be new or may be one it could not read.
  const knowsSkips = projects.sourceDetail(source) !== null;
  const out = blank("current");

  await inBatches(walked.files, cancelled, (file, s) => {
    const now = "stamp" in s ? s.stamp : null;
    const was = known.get(file);
    if (was !== undefined) {
      if (now === was) return;
      out.paths.set(file, now === null ? "missing" : "changed");
      now === null ? out.missing++ : out.changed++;
      return;
    }
    const skip = skips.get(file);
    if (skip && skip.stamp === now) out.unread += skip.failed;
    else if (knowsSkips && now !== null) out.added++;
  });

  // Indexed once and not met on the walk. Past the file limit that proves nothing, so the file itself is asked.
  const met = new Set(walked.files);
  await inBatches([...known.keys()].filter((f) => !met.has(f)), cancelled, (file, s) => {
    if (walked.capped && "stamp" in s) return;
    out.paths.set(file, "missing");
    out.missing++;
  });
  if (cancelled()) return blank("unchecked");
  if (out.added || out.changed || out.missing || out.unread) out.state = "changed";
  return out;
};

/** Every `path` source against the disk, together, inside one time limit. Other kinds have no file to compare. */
export const checkSources = async (sources: SourceRow[], policy: null | Policy, limitMs = CHECK_LIMIT_MS): Promise<Map<number, SourceCheck>> => {
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      over = true;
      resolve(null);
    }, limitMs);
  });
  const out = new Map<number, SourceCheck>();
  await Promise.all(
    sources
      .filter((s) => s.kind === "path" && s.last_attempt !== null)
      .map(async (s) => {
        const one = !policy || limitMs <= 0 ? Promise.resolve(blank("unchecked")) : checkSource(s, policy, () => over).catch(() => blank("unchecked"));
        out.set(s.id, (await Promise.race([one, limit])) ?? blank("unchecked"));
      }),
  );
  clearTimeout(timer);
  return out;
};

// --- the record ---

/** null when it cannot be read: nothing is checked then, and the search itself goes on. */
const currentPolicy = (): null | Policy => {
  try {
    return loadPolicy();
  } catch {
    return null;
  }
};

/**
 * Whether a message asks about something, so that "thanks" in a project does not come back with a note about files
 * that changed. A changed file the answer USED is noted whatever the message was.
 */
export const looksLikeQuestion = (task: string): boolean => {
  const terms = ftsQuery(task).split(" OR ").filter(Boolean).length;
  return terms >= QUESTION_TERMS || (terms > 0 && task.includes("?"));
};

const passageScope = (projectId: null | number, f: { narrowed?: boolean; since?: string; until?: string }): PassageScope => {
  const c = ["1"];
  const args: (number | string)[] = [];
  if (projectId !== null) (c.push("c.project_id = ?"), args.push(projectId));
  if (f.since) (c.push("c.mtime >= ?"), args.push(f.since));
  if (f.until) (c.push("c.mtime <= ?"), args.push(f.until));
  const row = rawDb
    .prepare(
      `SELECT COUNT(DISTINCT CASE WHEN COALESCE(s.kind, 'path') = 'path' THEN c.path END) AS files,
              COUNT(DISTINCT CASE WHEN s.kind = 'meeting' THEN c.source_id END) AS meetings,
              COUNT(DISTINCT CASE WHEN COALESCE(s.kind, 'path') NOT IN ('path', 'meeting') THEN c.source_id END) AS notes,
              MAX(CASE WHEN s.kind = 'meeting' THEN c.mtime END) AS latest
         FROM chunks c LEFT JOIN project_sources s ON s.id = c.source_id WHERE ${c.join(" AND ")}`,
    )
    .get(...args) as { files: number; latest: null | string; meetings: number; notes: number };
  return {
    files: row.files,
    latestMeeting: row.latest,
    meetings: row.meetings,
    narrowed: f.narrowed ?? false,
    notes: row.notes,
    ...(f.since ? { since: f.since } : {}),
    ...(f.until ? { until: f.until } : {}),
  };
};

export interface PassagesInput {
  hits: Hit[];
  how: "excerpts" | "search";
  limitMs?: number;
  narrowed?: boolean;
  /** Left out, the policy in force now, which is what the next reindex would be held to. */
  policy?: Policy;
  /** null searches every project. */
  projectId: null | number;
  /** False keeps to files the answer used. */
  question: boolean;
  since?: string;
  until?: string;
}

/**
 * What a passage search rested on. Inside a project every source counts, because the file that changed may be the one
 * that would have answered. Across all projects only the sources that were used do, or a question about one client
 * would report every other client's folders; when nothing matched, all of them were searched and all are checked.
 */
export const passagesRecord = async (i: PassagesInput): Promise<PassagesRecord> => {
  const hitIds = new Set(i.hits.map((h) => h.sourceId));
  const all =
    i.projectId !== null
      ? projects.listSources(i.projectId)
      : hitIds.size
        ? [...hitIds].map((id) => projects.getSource(id)).filter((s) => s !== undefined)
        : projects.listProjects().flatMap((p) => projects.listSources(p.id));
  const checks = await checkSources(all, i.policy ?? currentPolicy(), i.limitMs);
  const problems: SourceProblem[] = [];
  for (const s of all) {
    const check = checks.get(s.id);
    if (!check || check.state === "current") continue;
    const hit = hitIds.has(s.id);
    const used = new Map<string, "changed" | "missing">();
    for (const h of i.hits) {
      const state = h.sourceId === s.id ? check.paths.get(h.path) : undefined;
      if (state) used.set(h.path, state);
    }
    // A greeting is not a question: only what the answer drew on is worth a line then.
    if (!i.question && !used.size && !(hit && check.state !== "changed")) continue;
    problems.push({
      added: check.added,
      changed: check.changed,
      hit,
      lastOk: s.last_indexed,
      missing: check.missing,
      projectId: s.project_id,
      ref: s.ref,
      searchable: s.chunk_count > 0,
      sourceId: s.id,
      state: check.state,
      unread: check.unread,
      used: [...used].map(([file, state]) => ({ name: path.basename(file), state })),
    });
  }
  return {
    at: new Date().toISOString(),
    hits: i.hits.length,
    how: i.how,
    problems,
    projectId: i.projectId,
    searched: !i.hits.length && i.question ? passageScope(i.projectId, i) : null,
  };
};

/** What a question to the reviewed records looked through. Sensitive records are left out of the count, as they are of the answer. */
export const claimsRecord = (i: { asOf?: string; found: boolean; kind?: string; narrowed: boolean; projectId: null | number }): ClaimsRecord => {
  const c = ["sensitive = 0", "review_state = 'reviewed'", "status IN ('active', 'resolved')"];
  const args: (number | string)[] = [];
  if (i.projectId !== null) (c.push("project_id = ?"), args.push(i.projectId));
  if (i.kind) (c.push("kind = ?"), args.push(i.kind));
  if (i.asOf) (c.push("COALESCE(said_on, substr(created,1,10)) <= ?"), args.push(i.asOf));
  const row = rawDb
    .prepare(
      `SELECT COUNT(*) AS reviewed, COUNT(DISTINCT CASE WHEN source_kind = 'meeting' THEN source_ref END) AS meetings,
              MAX(COALESCE(said_on, substr(created,1,10))) AS latest FROM kn_claims WHERE ${c.join(" AND ")}`,
    )
    .get(...args) as { latest: null | string; meetings: number; reviewed: number };
  return {
    at: new Date().toISOString(),
    found: i.found,
    how: "claims",
    projectId: i.projectId,
    searched: { ...(i.asOf ? { asOf: i.asOf } : {}), ...(i.kind ? { kind: i.kind } : {}), latest: row.latest, meetings: row.meetings, narrowed: i.narrowed, reviewed: row.reviewed },
  };
};

// --- the words ---

/** A name off the disk, on one line and not too long: it goes into a prompt and onto a phone. */
const tidy = (s: string): string => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 59)}…` : one;
};
const nameOf = (ref: string): string => tidy(path.basename(ref) || ref);
const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "Dec 3", or with the time for a full timestamp. A bare day is a day, so it is not moved by the time zone. */
const when = (iso: null | string): string => {
  if (!iso) return "";
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = new Date(bare ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return "";
  const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const };
  const day = d.toLocaleDateString("en-US", { day: "numeric", month: "short", ...year });
  return bare ? day : `${day}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
};
const dayOf = (iso: null | string): string => (iso ? when(iso).replace(/, \d+:\d\d.*$/, "") : "");

const list = (names: string[]): string => {
  const shown = names.slice(0, NAMES_MAX).map(tidy);
  const rest = names.length - shown.length;
  if (rest) return `${shown.join(", ")} and ${count(rest, "other file")}`;
  return shown.join(" and ");
};

const since = (lastOk: null | string): string => (lastOk ? ` since it was indexed on ${when(lastOk)}` : " since it was indexed");

/** One source's warning, or nothing when all it has are differences the caller adds up (see `warningsOf`). */
const problemLines = (p: SourceProblem): string[] => {
  const name = nameOf(p.ref);
  if (p.state === "changed") {
    const out: string[] = [];
    for (const state of ["changed", "missing"] as const) {
      const names = [...new Set(p.used.filter((u) => u.state === state).map((u) => u.name))];
      if (!names.length) continue;
      const many = names.length > 1;
      out.push(
        `This answer used ${many ? "older copies" : "an older copy"} of ${list(names)}, which ${state === "changed" ? (many ? "have changed" : "has changed") : many ? "are gone" : "is gone"}${since(p.lastOk).replace(" it was", many ? " they were" : " it was")}.`,
      );
    }
    return out;
  }
  const why = {
    denied: `${name} is outside the folders AgentSpine may read`,
    missing: `${name} can't be found`,
    unchecked: `${name} didn't answer in time, so it wasn't checked for changes`,
    unreadable: `${name} can't be opened`,
  }[p.state];
  if (p.state === "unchecked") return [`${why}.`];
  if (!p.searchable) return [`${why}, so nothing from it was searched.`];
  const copy = p.lastOk ? `the copy from ${when(p.lastOk)}` : "an older copy";
  return [p.hit ? `${why}. This answer used ${copy}.` : `${why}. ${copy[0].toUpperCase()}${copy.slice(1)} was searched.`];
};

const passages = (records: CoverageRecord[]): PassagesRecord[] => records.filter((r) => r.how !== "claims");

/** One entry per source over all of a turn's searches, with every used file any of them named. */
const problemsOf = (records: CoverageRecord[]): SourceProblem[] => {
  const by = new Map<number, SourceProblem>();
  for (const p of passages(records).flatMap((r) => r.problems)) {
    const was = by.get(p.sourceId);
    const used = [...(was?.used ?? []), ...p.used].filter((u, i, a) => a.findIndex((x) => x.name === u.name && x.state === u.state) === i);
    by.set(p.sourceId, { ...p, hit: p.hit || (was?.hit ?? false), used });
  }
  return [...by.values()];
};

export const warningsOf = (records: CoverageRecord[]): string[] => {
  const problems = problemsOf(records);
  const out = problems.flatMap(problemLines);
  // The rest is one line however many folders it is spread over: files that differ but were not drawn on.
  const changed = problems.filter((p) => p.state === "changed");
  const usedOf = (state: "changed" | "missing"): number => changed.reduce((n, p) => n + p.used.filter((u) => u.state === state).length, 0);
  const total = (of: "added" | "changed" | "missing"): number => changed.reduce((n, p) => n + p[of], 0);
  const drawnOn = usedOf("changed") + usedOf("missing");
  const kinds = [
    { n: total("changed") - usedOf("changed"), verb: "changed" },
    { n: total("added"), verb: "added" },
    { n: total("missing") - usedOf("missing"), verb: "gone" },
  ].filter((x) => x.n > 0);
  if (kinds.length) {
    const n = kinds.reduce((sum, x) => sum + x.n, 0);
    const what = kinds.length === 1 ? kinds[0].verb : kinds.map((x) => `${x.n} ${x.verb}`).join(", ");
    out.push(`${count(n, drawnOn ? "other file" : "file")} differ${n === 1 ? "s" : ""} from what is indexed (${what}), so this answer may not reflect ${n === 1 ? "it" : "them"}.`);
  }
  const unread = changed.reduce((n, p) => n + p.unread, 0);
  if (unread) out.push(`${count(unread, "file")} couldn't be read when ${unread === 1 ? "it was" : "they were"} indexed, so ${unread === 1 ? "it wasn't" : "they weren't"} searched.`);
  if (passages(records).some((r) => r.failed)) out.push("The project's documents couldn't be searched for this answer.");
  return out;
};

const range = (s: { since?: string; until?: string }): string =>
  s.since && s.until ? ` dated ${when(s.since)} to ${when(s.until)}` : s.since ? ` dated ${when(s.since)} or later` : s.until ? ` dated ${when(s.until)} or earlier` : "";

/**
 * What was looked through when nothing answered. "I found nothing" means little without it: nothing in 40 meetings up
 * to yesterday is an answer, and nothing in an empty project is not. Silent as soon as one search of the turn matched.
 */
export const searchedLines = (records: CoverageRecord[]): string[] => {
  const out: string[] = [];
  const found = passages(records);
  if (found.length && found.every((r) => !r.hits && !r.failed)) {
    // The widest search of the turn, by what it covered.
    const s = found.map((r) => r.searched).filter((x) => x !== null).sort((a, b) => b.files + b.meetings + b.notes - (a.files + a.meetings + a.notes))[0];
    if (s) {
      const parts = [
        s.files ? count(s.files, "file") : "",
        s.meetings ? `${count(s.meetings, "meeting")}${s.latestMeeting ? ` (latest ${dayOf(s.latestMeeting)})` : ""}` : "",
        s.notes ? count(s.notes, "added item") : "",
      ].filter(Boolean);
      out.push(
        parts.length
          ? `No matching passage found. Searched ${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}${range(s)}${s.narrowed ? ", with a filter on" : ""}.`
          : `Nothing${range(s)} is indexed here, so there was nothing to search.`,
      );
    }
  }
  const claims = records.filter((r) => r.how === "claims");
  if (claims.length && claims.every((r) => !r.found)) {
    const s = claims.map((r) => r.searched).sort((a, b) => b.reviewed - a.reviewed)[0];
    const kind = s.kind ? `${s.kind} records` : "records";
    out.push(
      s.reviewed
        ? `No reviewed record answers this. Checked ${count(s.reviewed, s.kind ? `reviewed ${s.kind} record` : "reviewed record")}${s.meetings ? ` from ${count(s.meetings, "meeting")}` : ""}${s.latest ? ` (latest ${when(s.latest)})` : ""}${s.narrowed ? ", with a filter on" : ""}.`
        : `No ${kind} have been reviewed here yet, so there was nothing to check.`,
    );
  }
  return out;
};

export const coverageView = (records: CoverageRecord[]): CoverageView | null => {
  const warnings = warningsOf(records);
  const searched = searchedLines(records);
  if (!warnings.length && !searched.length) return null;
  const problems = problemsOf(records);
  const ids = new Set([...problems.map((p) => p.projectId), ...records.map((r) => r.projectId).filter((p) => p !== null)]);
  return {
    projectId: ids.size === 1 ? [...ids][0] : null,
    refresh: problems.filter((p) => p.state !== "denied").map((p) => ({ projectId: p.projectId, sourceId: p.sourceId })),
    searched,
    warnings,
  };
};

/** The mark on one excerpt in the prompt, so the model knows which passages may be out of date. */
export const staleNote = (r: PassagesRecord, h: { path: string; sourceId: number }): string => {
  const p = r.problems.find((x) => x.sourceId === h.sourceId);
  if (!p) return "";
  if (p.state === "changed") {
    const u = p.used.find((x) => x.name === path.basename(h.path));
    return u ? `; OLDER COPY: the file ${u.state === "changed" ? "has changed" : "is gone"} since this was indexed` : "";
  }
  return p.state === "unchecked" ? "" : "; OLDER COPY: the file can no longer be read";
};

// --- the project page ---

export interface SourceHealth {
  text: string;
  tone: "bad" | "good" | "warn";
}

/** One source's state in words, from its fields and a look at the disk. */
export const sourceHealth = (s: SourceRow, check?: SourceCheck): SourceHealth => {
  if (s.kind !== "path") return { text: s.status ?? "", tone: "good" };
  if (s.last_attempt === null) return { text: "Not indexed yet.", tone: "warn" };
  const at = s.last_indexed ? when(s.last_indexed) : "";
  const kept = s.chunk_count === 0 ? "Nothing from it can be searched." : at ? `Answers use the copy from ${at}.` : "Answers use an older copy.";
  const state = check && !["changed", "current", "unchecked"].includes(check.state) ? check.state : s.outcome === "denied" ? "denied" : null;
  if (state === "denied") return { text: `Outside the folders AgentSpine may read. ${kept} To allow it, add it to policy.fs.readableDirs in policy.json.`, tone: "bad" };
  if (state) return { text: `${state === "missing" ? "Can't be found" : "Can't be opened"} (checked just now). ${kept}`, tone: "bad" };
  // The disk is fine now but the last try was not, so what is indexed is still from before it.
  if (s.outcome === "failed") return { text: `The last try${s.last_attempt ? `, ${when(s.last_attempt)},` : ""} couldn't read it. ${kept} Reindex to try again.`, tone: "bad" };

  const parts = [at ? `Indexed ${at}.` : "Indexed."];
  let warn = false;
  if (check?.state === "unchecked") (parts.push("Didn't answer in time, so not checked for changes since."), (warn = true));
  const differ = check ? check.added + check.changed + check.missing : 0;
  if (differ) (parts.push(`${count(differ, "file")} changed, added or gone since. Reindex to catch up.`), (warn = true));
  const skips = projects.skipsForSource(s.id).filter((k) => k.reason);
  if (skips.length) {
    const reasons = [...new Set(skips.map((k) => tidy(k.reason)))];
    parts.push(`${count(skips.length, "file")} not read: ${reasons.slice(0, NAMES_MAX).join("; ")}${reasons.length > NAMES_MAX ? "; and more" : ""}.`);
    warn = true;
  } else if (s.outcome === "partial" && !projects.sourceDetail(s)) (parts.push("Some files weren't read. Reindex to see which."), (warn = true));
  const detail = projects.sourceDetail(s);
  if (detail?.unreadableDirs) (parts.push(`${count(detail.unreadableDirs, "folder")} inside it couldn't be opened.`), (warn = true));
  if (detail?.capped) (parts.push("It has more files than the limit, so some were left out."), (warn = true));
  // Not a warning: exact words still work, and this is how a machine with no embeddings endpoint is meant to run.
  if (detail?.keywordOnly) parts.push("Found by exact words only (no embeddings endpoint).");
  return { text: parts.join(" "), tone: warn ? "warn" : "good" };
};

export const sourcesWithHealth = async (sources: SourceRow[], policy: Policy): Promise<(SourceRow & { health: SourceHealth })[]> => {
  const checks = await checkSources(sources, policy);
  return sources.map((s) => ({ ...s, health: sourceHealth(s, checks.get(s.id)) }));
};
