/**
 * The knowledge store (docs/PLAN-open-work.md, K4): what is KNOWN, kept apart from what was merely retrieved.
 *
 * Semantic memory and indexed chunks are evidence. This layer is judgement about that evidence: who and what the
 * work is about, and the decisions, commitments, risks, open questions, goals and facts found in it. Flow is
 * source artifact, passage, extracted claim, reviewed current knowledge. Three rules hold everywhere:
 *
 *   - A claim ALWAYS carries its citation: the source and the exact passage (and a meeting timestamp when there
 *     is one). A record without one is refused, not stored.
 *   - A machine-extracted claim is `proposed` and is not trusted until a person `reviewed` it, as meeting work
 *     items already queue for review. Nothing here promotes a retrieved chunk into a trusted fact by itself.
 *   - Time is explicit. A claim records when it was said, the period it applies to, and a status that is
 *     `active`, `resolved`, `retracted` or `superseded`, so "launch moved to August" replaces "launch is June"
 *     instead of sitting beside it. Only a person marks supersession (the K5 close-out).
 *
 * Do not call this a ledger: the Heads-up code already uses that word for something else.
 */
import crypto from "node:crypto";
import { selfNames } from "../meetings/settings.ts";
import { rawDb } from "../memory/store.ts";

export type ClaimKind = "claim" | "commitment" | "decision" | "goal" | "measure" | "question" | "risk" | "status";
export type ReviewState = "proposed" | "rejected" | "reviewed";
export type ClaimStatus = "active" | "resolved" | "retracted" | "superseded";
export type EntityKind = "person" | "team" | "topic";
export const CLAIM_KINDS: ClaimKind[] = ["claim", "commitment", "decision", "goal", "measure", "question", "risk", "status"];

rawDb.exec(`
  CREATE TABLE IF NOT EXISTS kn_entities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    aliases TEXT,
    created TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_kn_entities_name ON kn_entities (kind, name COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS kn_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    topic TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    status_changed TEXT,
    review_state TEXT NOT NULL DEFAULT 'proposed',
    reviewed TEXT,
    owner_id INTEGER,
    due TEXT,
    said_on TEXT,
    period_from TEXT,
    period_to TEXT,
    speaker TEXT,
    source_kind TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    passage TEXT NOT NULL,
    at_ms INTEGER,
    method TEXT NOT NULL,
    project_id INTEGER,
    supersedes_id INTEGER,
    fingerprint TEXT NOT NULL UNIQUE,
    created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_kn_claims_state ON kn_claims (review_state, status);
  CREATE INDEX IF NOT EXISTS idx_kn_claims_source ON kn_claims (source_kind, source_ref);
  CREATE TABLE IF NOT EXISTS kn_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_entity INTEGER NOT NULL,
    to_entity INTEGER NOT NULL,
    rel TEXT NOT NULL,
    created TEXT NOT NULL,
    UNIQUE (from_entity, to_entity, rel)
  );
  CREATE TABLE IF NOT EXISTS kn_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_claim INTEGER NOT NULL,
    to_claim INTEGER NOT NULL,
    rel TEXT NOT NULL,
    created TEXT NOT NULL,
    UNIQUE (from_claim, to_claim, rel)
  );
`);

const now = (): string => new Date().toISOString();

export interface Entity {
  aliases: string[];
  created: string;
  id: number;
  kind: EntityKind;
  name: string;
}

export interface Claim {
  at_ms: null | number;
  created: string;
  due: null | string;
  id: number;
  kind: ClaimKind;
  method: string;
  owner_id: null | number;
  ownerName?: null | string;
  passage: string;
  period_from: null | string;
  period_to: null | string;
  project_id: null | number;
  review_state: ReviewState;
  reviewed: null | string;
  said_on: null | string;
  /** 1 when a person marked it sensitive: withheld from briefs and answers, never deleted. */
  sensitive: 0 | 1;
  source_kind: string;
  source_ref: string;
  /** `available`, or `expired` once retention removed the raw source (the quote above is what remains). */
  source_state: "available" | "expired";
  speaker: null | string;
  status: ClaimStatus;
  status_changed: null | string;
  supersedes_id: null | number;
  text: string;
  /**
   * Which way a commitment runs (section 15, R7): owed to this person, or to you (`owed_to_me` 1). Both null
   * means not worked out yet; `directionOf` then infers it on read. Set at review and correctable.
   */
  owed_to_id?: null | number;
  owed_to_me?: null | number;
  /** The words the source or reviewer used. `topicName` is the one name those words resolve to. */
  topic: null | string;
  topic_id: null | number;
  topicName?: null | string;
}

// Whether the passage a claim cites can still be opened: `available`, or `expired` when the retention window
// removed the raw source while the reviewed claim was kept (K7). The claim's own quote stays as its citation.
try {
  rawDb.exec("ALTER TABLE kn_claims ADD COLUMN source_state TEXT NOT NULL DEFAULT 'available'");
} catch {
  // already there
}

// A person can mark a claim sensitive (K6): it stays in the store and on the review screens, but briefs, their
// Markdown export and answers built from the store leave it out and count it as withheld.
try {
  rawDb.exec("ALTER TABLE kn_claims ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0");
} catch {
  // already there
}

// The topic a claim resolves to. The free-text `topic` stays as the words used; this link is what lets "ship date"
// and "launch date" count as one subject once a person teaches that they are.
try {
  rawDb.exec("ALTER TABLE kn_claims ADD COLUMN topic_id INTEGER");
} catch {
  // already there
}
rawDb.exec("CREATE INDEX IF NOT EXISTS idx_kn_claims_topic ON kn_claims (topic_id)");

// Which way a commitment runs (section 15, R7), and who is on your team. Added in place, so old rows read as
// "not worked out yet" and the person page infers them rather than guessing a stored answer.
for (const sql of [
  "ALTER TABLE kn_claims ADD COLUMN owed_to_id INTEGER",
  "ALTER TABLE kn_claims ADD COLUMN owed_to_me INTEGER",
  "ALTER TABLE kn_entities ADD COLUMN my_team INTEGER",
]) {
  try {
    rawDb.exec(sql);
  } catch {
    // already there
  }
}

/** Whether a name is you: none, "me", or one listed in selfNames (settings/meetings.json). The same rule as closeout.ts's isSelf. */
export const isSelfName = (name: null | string | undefined): boolean => {
  const n = String(name ?? "").trim().toLowerCase();
  return !n || selfNames().includes(n);
};

/**
 * The people named as speakers in a meeting, other than you. Empty when the source is not a meeting. With
 * `create`, a speaker you named who is not yet in the store becomes a person: only a review does this, because
 * you named them on the meeting; reading a page never adds anyone.
 */
export const othersInMeeting = (sourceKind: string, sourceRef: string, create = false): Entity[] => {
  if (sourceKind !== "meeting") return [];
  const id = Number(sourceRef.split(":")[1]);
  if (!Number.isInteger(id)) return [];
  let names: string[] = [];
  try {
    names = (rawDb.prepare("SELECT name FROM meeting_speakers WHERE meeting_id = ?").all(id) as { name: string }[]).map((r) => r.name);
  } catch {
    return []; // no meetings table in this database
  }
  const out = new Map<number, Entity>();
  for (const n of names) {
    if (isSelfName(n)) continue;
    const e = findEntity(n, ["person"]) ?? (create ? upsertEntity("person", n) : undefined);
    if (e) out.set(e.id, e);
  }
  return [...out.values()];
};

export type Direction = { owedToId: null | number; owedToMe: boolean };

/**
 * Which way a commitment runs, when nobody has said. Code only:
 *   - someone else owns it: it is owed to you (you were in the meeting it was said in);
 *   - you own it: owed to the one other person in the meeting, or to the speaker when that was not you,
 *     else unknown (a room full of people, and no one named).
 */
export const inferDirection = (c: Pick<Claim, "owner_id" | "ownerName" | "source_kind" | "source_ref" | "speaker">, create = false): Direction => {
  if (c.owner_id != null && !isSelfName(c.ownerName)) return { owedToId: null, owedToMe: true };
  const others = othersInMeeting(c.source_kind, c.source_ref, create);
  if (others.length === 1) return { owedToId: others[0].id, owedToMe: false };
  if (c.speaker && !isSelfName(c.speaker)) {
    const e = findEntity(c.speaker, ["person"]);
    if (e) return { owedToId: e.id, owedToMe: false };
  }
  return { owedToId: null, owedToMe: false };
};

/** The stored direction when a person (or a review) set one, else the inferred one. */
export const directionOf = (c: Claim): Direction & { inferred: boolean } =>
  c.owed_to_id != null || c.owed_to_me != null
    ? { inferred: false, owedToId: c.owed_to_id ?? null, owedToMe: c.owed_to_me === 1 }
    : { ...inferDirection(c), inferred: true };

/** Put someone on your team, or take them off. Only a person's click does this. */
export const setMyTeam = (entityId: number, on: boolean): boolean =>
  rawDb.prepare("UPDATE kn_entities SET my_team = ? WHERE id = ? AND kind = 'person'").run(on ? 1 : null, entityId).changes > 0;

export const myTeamIds = (): Set<number> =>
  new Set((rawDb.prepare("SELECT id FROM kn_entities WHERE my_team = 1").all() as { id: number }[]).map((r) => r.id));

const dropStoredBriefs = (): void => {
  try {
    rawDb.exec("DELETE FROM kn_briefs");
  } catch {
    // briefs have never been built in this database: nothing stored to drop
  }
};

// --- entities ---
const hydrateEntity = (r: { aliases: null | string; created: string; id: number; kind: string; name: string }): Entity => ({
  aliases: (() => {
    try {
      return (JSON.parse(r.aliases ?? "[]") as unknown[]).map(String);
    } catch {
      return [];
    }
  })(),
  created: r.created,
  id: r.id,
  kind: r.kind as EntityKind,
  name: r.name,
});

export const getEntity = (id: number): Entity | undefined => {
  const r = rawDb.prepare("SELECT * FROM kn_entities WHERE id = ?").get(id) as undefined | Parameters<typeof hydrateEntity>[0];
  return r ? hydrateEntity(r) : undefined;
};

export const listEntities = (kind?: EntityKind): Entity[] =>
  (kind
    ? rawDb.prepare("SELECT * FROM kn_entities WHERE kind = ? ORDER BY name COLLATE NOCASE").all(kind)
    : rawDb.prepare("SELECT * FROM kn_entities ORDER BY kind, name COLLATE NOCASE").all()
  ).map((r) => hydrateEntity(r as Parameters<typeof hydrateEntity>[0]));

const MAX_ALIASES = 20;

/** Find an entity by its name or any alias, case-insensitively, or create it. A correction teaches an alias. */
export const upsertEntity = (kind: EntityKind, name: string): Entity => {
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!clean) throw new Error("an entity needs a name");
  const lower = clean.toLowerCase();
  for (const e of listEntities(kind)) {
    if (e.name.toLowerCase() === lower || e.aliases.some((a) => a.toLowerCase() === lower)) return e;
  }
  const id = Number(rawDb.prepare("INSERT INTO kn_entities (kind, name, aliases, created) VALUES (?,?,?,?)").run(kind, clean, "[]", now()).lastInsertRowid);
  return getEntity(id) as Entity;
};

/**
 * "Priya R." and "Priya Rao" are the same person: record the second name as an alias of the first. If an entity
 * already exists under that second name, the two are merged, so the claims owned by either now belong to one person.
 */
export const addAlias = (entityId: number, alias: string): void => {
  const e = getEntity(entityId);
  const a = alias.trim();
  if (!e || !a || e.name.toLowerCase() === a.toLowerCase() || e.aliases.some((x) => x.toLowerCase() === a.toLowerCase())) return;
  const clash = listEntities(e.kind).find((o) => o.id !== entityId && (o.name.toLowerCase() === a.toLowerCase() || o.aliases.some((x) => x.toLowerCase() === a.toLowerCase())));
  const aliases = [...e.aliases, a, ...(clash ? [clash.name, ...clash.aliases] : [])];
  if (clash) {
    rawDb.prepare("UPDATE kn_claims SET owner_id = ? WHERE owner_id = ?").run(entityId, clash.id);
    rawDb.prepare("UPDATE kn_claims SET topic_id = ? WHERE topic_id = ?").run(entityId, clash.id);
    // Relations follow the merge. A row that would now duplicate one, or relate an entity to itself, is dropped.
    rawDb.prepare("UPDATE OR IGNORE kn_relations SET from_entity = ? WHERE from_entity = ?").run(entityId, clash.id);
    rawDb.prepare("UPDATE OR IGNORE kn_relations SET to_entity = ? WHERE to_entity = ?").run(entityId, clash.id);
    rawDb.prepare("DELETE FROM kn_relations WHERE from_entity = ? OR to_entity = ? OR from_entity = to_entity").run(clash.id, clash.id);
    rawDb.prepare("DELETE FROM kn_entities WHERE id = ?").run(clash.id);
  }
  const unique = [...new Map(aliases.map((x) => [x.toLowerCase(), x])).values()].filter((x) => x.toLowerCase() !== e.name.toLowerCase());
  rawDb.prepare("UPDATE kn_entities SET aliases = ? WHERE id = ?").run(JSON.stringify(unique.slice(0, MAX_ALIASES)), entityId);
  if (e.kind === "topic") {
    linkTopicWords(getEntity(entityId) as Entity);
    // A stored brief was grouped under the old names.
    dropStoredBriefs();
  }
};

/** Point every claim still unlinked at this topic if its words are the topic's name or one of its aliases. */
const linkTopicWords = (e: Entity): void => {
  const names = new Set([e.name, ...e.aliases].map(norm));
  const unlinked = rawDb.prepare("SELECT DISTINCT topic FROM kn_claims WHERE topic IS NOT NULL AND topic_id IS NULL").all() as { topic: string }[];
  const set = rawDb.prepare("UPDATE kn_claims SET topic_id = ? WHERE topic = ? AND topic_id IS NULL");
  for (const { topic } of unlinked) if (names.has(norm(topic))) set.run(e.id, topic);
};

/** The existing topic these words name, without creating one: a model's proposal must not grow the topic list. */
const existingTopicId = (words: null | string | undefined): null | number => {
  const lower = words ? norm(words) : "";
  if (!lower) return null;
  return listEntities("topic").find((e) => norm(e.name) === lower || e.aliases.some((a) => norm(a) === lower))?.id ?? null;
};

/** A person accepted these words as a topic. Other claims already using them join it, so their count is right. */
const acceptedTopicId = (words: null | string | undefined): null | number => {
  if (!words?.trim()) return null;
  const e = upsertEntity("topic", words);
  linkTopicWords(e);
  return e.id;
};

/**
 * A topic's name can come straight from a meeting, so it must not outlive the last claim that used it when that source
 * is deleted. A topic a person taught another name to is their own record and stays.
 */
const pruneTopic = (id: null | number): void => {
  if (id == null || rawDb.prepare("SELECT 1 FROM kn_claims WHERE topic_id = ? LIMIT 1").get(id)) return;
  const e = getEntity(id);
  if (e?.kind === "topic" && e.aliases.length === 0) rawDb.prepare("DELETE FROM kn_entities WHERE id = ?").run(id);
};

/** What groups claims about one subject: the topic when there is one, otherwise the words. */
export const topicKey = (c: Pick<Claim, "topic" | "topic_id">): string => (c.topic_id == null ? `words:${norm(c.topic ?? "")}` : `topic:${c.topic_id}`);

/**
 * Teach an alias from a screen. A merge cannot be undone (the other entity's row is deleted and its claims move), so
 * a name that already belongs to someone else changes nothing and comes back as `clash` until a person says `merge`.
 * The cap is checked first because `addAlias` would otherwise merge and then silently cut names past it.
 */
export const teachAlias = (entityId: number, alias: string, opts: { merge?: boolean } = {}): { clash: Entity | null; entity: Entity; taught: boolean } => {
  const e = getEntity(entityId);
  if (!e) throw new Error("no such entity");
  const clean = alias.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!clean) throw new Error("an alias needs a name");
  const lower = clean.toLowerCase();
  if (e.name.toLowerCase() === lower || e.aliases.some((a) => a.toLowerCase() === lower)) return { clash: null, entity: e, taught: false };
  const clash = listEntities(e.kind).find((o) => o.id !== entityId && (o.name.toLowerCase() === lower || o.aliases.some((a) => a.toLowerCase() === lower))) ?? null;
  if (clash && !opts.merge) return { clash, entity: e, taught: false };
  const names = new Set([...e.aliases, clean, ...(clash ? [clash.name, ...clash.aliases] : [])].map((a) => a.toLowerCase()));
  names.delete(e.name.toLowerCase());
  if (names.size > MAX_ALIASES) throw new Error(`${e.name} would have more than ${MAX_ALIASES} other names`);
  addAlias(entityId, clean);
  return { clash: null, entity: getEntity(entityId) as Entity, taught: true };
};

// --- relationships between people and teams (K4) ---
/** What one entity is to another. A person is in a team, reports to a person, or works with one. */
export const RELATIONS = ["member_of", "reports_to", "works_with"] as const;
export type Relation = (typeof RELATIONS)[number];

export interface RelationRow {
  from: Entity;
  rel: Relation;
  to: Entity;
}

/**
 * Record that `from` is `rel` to `to`. Only a person does this (it is read, never inferred): `member_of` needs a
 * team on the right, `reports_to` and `works_with` need people on both sides, and nothing relates to itself.
 */
export const relate = (fromId: number, toId: number, rel: Relation): void => {
  if (!RELATIONS.includes(rel)) throw new Error(`unknown relation "${rel}"`);
  const from = getEntity(fromId);
  const to = getEntity(toId);
  if (!from || !to) throw new Error("no such entity");
  if (fromId === toId) throw new Error("an entity cannot relate to itself");
  if (rel === "member_of" && !(from.kind === "person" && to.kind === "team")) throw new Error("member_of relates a person to a team");
  if (rel !== "member_of" && !(from.kind === "person" && to.kind === "person")) throw new Error(`${rel} relates a person to a person`);
  rawDb.prepare("INSERT OR IGNORE INTO kn_relations (from_entity, to_entity, rel, created) VALUES (?,?,?,?)").run(fromId, toId, rel, now());
};

export const unrelate = (fromId: number, toId: number, rel: Relation): void => {
  rawDb.prepare("DELETE FROM kn_relations WHERE from_entity = ? AND to_entity = ? AND rel = ?").run(fromId, toId, rel);
};

/** Every relation an entity is part of, in either direction. */
export const relationsOf = (entityId: number): RelationRow[] =>
  (rawDb.prepare("SELECT from_entity, to_entity, rel FROM kn_relations WHERE from_entity = ? OR to_entity = ? ORDER BY id").all(entityId, entityId) as { from_entity: number; rel: string; to_entity: number }[])
    .map((r) => ({ from: getEntity(r.from_entity) as Entity, rel: r.rel as Relation, to: getEntity(r.to_entity) as Entity }))
    .filter((r) => r.from && r.to);

/** The person or team with this name or alias, case-insensitively, without creating one. A number is taken as an id. */
export const findEntity = (nameOrId: number | string, kinds: EntityKind[] = ["person", "team"]): Entity | undefined => {
  const asId = typeof nameOrId === "number" ? nameOrId : /^\d+$/.test(nameOrId.trim()) ? Number(nameOrId) : null;
  if (asId != null) {
    const e = getEntity(asId);
    return e && kinds.includes(e.kind) ? e : undefined;
  }
  const lower = String(nameOrId).trim().replace(/\s+/g, " ").toLowerCase();
  if (!lower) return undefined;
  for (const kind of kinds) {
    const e = listEntities(kind).find((x) => x.name.toLowerCase() === lower || x.aliases.some((a) => a.toLowerCase() === lower));
    if (e) return e;
  }
  return undefined;
};

/** The people an entity stands for: a person is themselves, a team is everyone recorded as `member_of` it. */
export const peopleOf = (e: Entity): Entity[] =>
  e.kind === "person" ? [e] : e.kind === "team" ? relationsOf(e.id).filter((r) => r.rel === "member_of" && r.to.id === e.id).map((r) => r.from) : [];

/** Every name a passage could use for this entity: its own and its aliases, and for a team its members' as well. */
export const namesOf = (e: Entity): string[] => {
  const all = [e, ...(e.kind === "team" ? peopleOf(e) : [])].flatMap((x) => [x.name, ...x.aliases]);
  return [...new Map(all.map((n) => [n.toLowerCase(), n])).values()];
};

// --- claims ---
export interface NewClaim {
  atMs?: null | number;
  due?: null | string;
  kind: ClaimKind;
  /** How it was found: `manual`, `meeting-extraction`, `model` (local), or `inferred`. */
  method: string;
  owner?: null | string;
  /** The exact words in the source. Required: a claim without its citation is refused. */
  passage: string;
  periodFrom?: null | string;
  periodTo?: null | string;
  projectId?: null | number;
  /** A person entering it by hand is already the review. Everything else starts `proposed`. */
  reviewState?: ReviewState;
  saidOn?: null | string;
  sourceKind: string;
  sourceRef: string;
  speaker?: null | string;
  text: string;
  /** A short subject ("launch date"), used to notice two claims about the same thing. */
  topic?: null | string;
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();
const fingerprintOf = (c: Pick<NewClaim, "kind" | "sourceKind" | "sourceRef" | "text">): string =>
  crypto.createHash("sha256").update(`${c.kind}|${c.sourceKind}|${c.sourceRef}|${norm(c.text)}`).digest("hex");

const iso = (s: null | string | undefined): null | string => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};

type ClaimRow = Claim & { owner_name?: null | string; topic_name?: null | string };
const hydrateClaim = (r: ClaimRow): Claim => ({ ...r, ownerName: r.owner_name ?? null, topicName: r.topic_name ?? null });

const SELECT = "SELECT c.*, e.name AS owner_name, t.name AS topic_name FROM kn_claims c LEFT JOIN kn_entities e ON e.id = c.owner_id LEFT JOIN kn_entities t ON t.id = c.topic_id";

export const getClaim = (id: number): Claim | undefined => {
  const r = rawDb.prepare(`${SELECT} WHERE c.id = ?`).get(id) as ClaimRow | undefined;
  return r ? hydrateClaim(r) : undefined;
};

/**
 * Record a claim. The same claim from the same source is one claim, however many times extraction runs:
 * the existing id is returned. Throws if the citation is missing or the kind is unknown.
 */
export const addClaim = (c: NewClaim): number => {
  if (!CLAIM_KINDS.includes(c.kind)) throw new Error(`unknown claim kind "${c.kind}"`);
  const text = c.text.trim();
  const passage = c.passage.trim();
  if (!text) throw new Error("a claim needs text");
  if (!passage || !c.sourceKind || !c.sourceRef) throw new Error("a claim needs its source and the exact passage it came from");
  const fingerprint = fingerprintOf({ ...c, text });
  const existing = rawDb.prepare("SELECT id FROM kn_claims WHERE fingerprint = ?").get(fingerprint) as undefined | { id: number };
  if (existing) return existing.id;
  const owner = c.owner?.trim() ? upsertEntity("person", c.owner).id : null;
  const state: ReviewState = c.reviewState ?? "proposed";
  const topic = c.topic?.trim().slice(0, 120) || null;
  const topicId = state === "reviewed" ? acceptedTopicId(topic) : existingTopicId(topic);
  return Number(
    rawDb
      .prepare(
        `INSERT INTO kn_claims (kind, text, topic, topic_id, review_state, reviewed, owner_id, due, said_on, period_from, period_to, speaker,
           source_kind, source_ref, passage, at_ms, method, project_id, fingerprint, created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        c.kind, text.slice(0, 1000), topic, topicId, state, state === "reviewed" ? now() : null, owner, iso(c.due), iso(c.saidOn),
        iso(c.periodFrom), iso(c.periodTo), c.speaker?.trim() || null, c.sourceKind, c.sourceRef, passage.slice(0, 2000), c.atMs ?? null, c.method,
        c.projectId ?? null, fingerprint, now(),
      ).lastInsertRowid,
  );
};

/**
 * Every reviewed, active, not-sensitive claim, with no row cap: the person page (section 15, R7) counts what is
 * open between you, and a cap would quietly drop the oldest promises, which are the ones that matter most.
 */
export const reviewedActiveClaims = (): Claim[] =>
  (rawDb.prepare(`${SELECT} WHERE c.review_state = 'reviewed' AND c.status = 'active' AND c.sensitive != 1 ORDER BY c.id`).all() as unknown as ClaimRow[]).map(
    hydrateClaim,
  );

export interface ClaimFilter {
  /** Leave out claims a person marked sensitive. Briefs and answers always set this. */
  excludeSensitive?: boolean;
  /** Only the sensitive ones, so a brief can say how many it withheld. */
  onlySensitive?: boolean;
  /** Claims as they stood on this date (YYYY-MM-DD): said by then, and not yet superseded or retracted. */
  asOf?: string;
  kind?: ClaimKind;
  limit?: number;
  ownerId?: number;
  projectId?: number;
  reviewState?: ReviewState;
  since?: string;
  sourceKind?: string;
  sourceRef?: string;
  status?: ClaimStatus;
  topicId?: number;
}

export const listClaims = (f: ClaimFilter = {}): Claim[] => {
  const c: string[] = [];
  const a: (number | string)[] = [];
  const add = (sql: string, v: number | string | undefined): void => {
    if (v !== undefined) {
      c.push(sql);
      a.push(v);
    }
  };
  if (f.excludeSensitive) c.push("c.sensitive = 0");
  if (f.onlySensitive) c.push("c.sensitive = 1");
  add("c.kind = ?", f.kind);
  add("c.status = ?", f.status);
  add("c.review_state = ?", f.reviewState);
  add("c.owner_id = ?", f.ownerId);
  add("c.project_id = ?", f.projectId);
  add("c.source_kind = ?", f.sourceKind);
  add("c.source_ref = ?", f.sourceRef);
  add("c.topic_id = ?", f.topicId);
  add("COALESCE(c.said_on, substr(c.created,1,10)) >= ?", f.since);
  if (f.asOf) {
    c.push("COALESCE(c.said_on, substr(c.created,1,10)) <= ?");
    a.push(f.asOf);
    // Still open on that date: active now, or it only stopped being active (resolved, superseded, retracted) after it.
    c.push("(c.status = 'active' OR substr(c.status_changed,1,10) > ?)");
    a.push(f.asOf);
  }
  const rows = rawDb
    .prepare(`${SELECT} ${c.length ? `WHERE ${c.join(" AND ")}` : ""} ORDER BY c.id DESC LIMIT ?`)
    .all(...a, Math.min(500, f.limit ?? 100)) as unknown as ClaimRow[];
  return rows.map(hydrateClaim);
};

export interface ClaimEdit {
  due?: null | string;
  owner?: null | string;
  /** Who a commitment is owed to: "me", a person's name, or null for nobody in particular (section 15, R7). */
  owedTo?: null | string;
  /** Who said it, as a person confirmed it in a close-out (K5): never set from speaker detection alone. */
  speaker?: null | string;
  text?: string;
  topic?: null | string;
}

/** A person's decision about a proposed claim: accept it (optionally corrected), or reject it. */
export const reviewClaim = (id: number, decision: "accept" | "reject", edit: ClaimEdit = {}): Claim | undefined => {
  const cur = getClaim(id);
  if (!cur) return undefined;
  if (decision === "reject") {
    rawDb.prepare("UPDATE kn_claims SET review_state = 'rejected', reviewed = ?, topic_id = NULL WHERE id = ?").run(now(), id);
    pruneTopic(cur.topic_id);
    return getClaim(id);
  }
  const owner = edit.owner === undefined ? cur.owner_id : edit.owner?.trim() ? upsertEntity("person", edit.owner).id : null;
  const topic = edit.topic === undefined ? cur.topic : edit.topic?.trim().slice(0, 120) || null;
  const topicId = acceptedTopicId(topic);
  rawDb
    .prepare("UPDATE kn_claims SET review_state = 'reviewed', reviewed = ?, text = ?, topic = ?, topic_id = ?, due = ?, owner_id = ?, speaker = ? WHERE id = ?")
    .run(
      now(),
      (edit.text ?? cur.text).trim().slice(0, 1000),
      topic,
      topicId,
      edit.due === undefined ? cur.due : iso(edit.due),
      owner,
      edit.speaker === undefined ? cur.speaker : edit.speaker?.trim().slice(0, 80) || null,
      id,
    );
  if (cur.topic_id !== topicId) pruneTopic(cur.topic_id);
  // Which way it runs: what the reviewer said, else worked out now from the owner and the meeting, and kept.
  const after = getClaim(id);
  if (after && after.kind === "commitment") {
    let d: Direction | null = null;
    if (edit.owedTo !== undefined) {
      const t = String(edit.owedTo ?? "").trim();
      d = !t ? { owedToId: null, owedToMe: false } : isSelfName(t) ? { owedToId: null, owedToMe: true } : { owedToId: upsertEntity("person", t).id, owedToMe: false };
    } else if (after.owed_to_id == null && after.owed_to_me == null) d = inferDirection(after, true);
    if (d) rawDb.prepare("UPDATE kn_claims SET owed_to_id = ?, owed_to_me = ? WHERE id = ?").run(d.owedToId, d.owedToMe ? 1 : 0, id);
  }
  return getClaim(id);
};

/** Mark a claim sensitive, or clear it. Only a person does this; it hides, never deletes. */
export const setClaimSensitive = (id: number, sensitive: boolean): Claim | undefined => {
  if (!getClaim(id)) return undefined;
  rawDb.prepare("UPDATE kn_claims SET sensitive = ? WHERE id = ?").run(sensitive ? 1 : 0, id);
  // A stored brief may already hold the claim (or have left it out). Rebuild them rather than wait out the hour.
  try {
    rawDb.exec("DELETE FROM kn_briefs");
  } catch {
    // briefs have never been built in this database: nothing stored to drop
  }
  return getClaim(id);
};

/** Mark a claim resolved (a commitment done, a question answered) or retracted (it was wrong). */
export const setClaimStatus = (id: number, status: "active" | "resolved" | "retracted"): Claim | undefined => {
  const cur = getClaim(id);
  if (!cur) return undefined;
  if (cur.status === "superseded") throw new Error("this claim was superseded; supersede the newer one instead");
  rawDb.prepare("UPDATE kn_claims SET status = ?, status_changed = ? WHERE id = ?").run(status, now(), id);
  return getClaim(id);
};

/**
 * `newer` replaces `older`: the older claim becomes `superseded`, the newer records what it replaced, and a link is
 * kept so the history can be traced. Only a person calls this (the close-out), never extraction. Both claims must
 * be the same kind, neither may be rejected, and a claim cannot replace itself or something that already replaced it.
 */
export const supersede = (olderId: number, newerId: number): void => {
  if (olderId === newerId) throw new Error("a claim cannot replace itself");
  const older = getClaim(olderId);
  const newer = getClaim(newerId);
  if (!older || !newer) throw new Error("no such claim");
  if (older.kind !== newer.kind) throw new Error(`a ${newer.kind} cannot replace a ${older.kind}`);
  if (older.review_state === "rejected" || newer.review_state === "rejected") throw new Error("a rejected claim cannot take part in a supersession");
  if (newer.status === "superseded" || chain(newerId).includes(olderId)) throw new Error("that would make the history circular");
  rawDb.prepare("UPDATE kn_claims SET status = 'superseded', status_changed = ? WHERE id = ?").run(now(), olderId);
  rawDb.prepare("UPDATE kn_claims SET supersedes_id = ? WHERE id = ?").run(olderId, newerId);
  link(newerId, olderId, "supersedes");
};

/**
 * The ids a claim replaced, oldest last: the trail of how a decision evolved. Read from `kn_links`, because
 * `supersedes_id` holds one id and one decision in a meeting can replace two earlier ones. Following the column lost
 * the first from the trail, and deleting the newer claim left it superseded by nothing.
 */
export const chain = (id: number): number[] => {
  const out: number[] = [];
  const next = rawDb.prepare("SELECT to_claim FROM kn_links WHERE from_claim = ? AND rel = 'supersedes' ORDER BY id DESC");
  const queue = [id];
  while (queue.length && out.length < 50) {
    for (const { to_claim: older } of next.all(queue.shift() as number) as { to_claim: number }[]) {
      if (older === id || out.includes(older)) continue;
      out.push(older);
      queue.push(older);
    }
  }
  return out;
};

/**
 * Delete one claim and its links. Anything it replaced comes back into force, unless another claim still replaces it.
 * The one path for every removal, so a retention sweep cannot leave a decision superseded by something that is gone.
 */
const removeClaim = (id: number): void => {
  const replaced = (rawDb.prepare("SELECT to_claim FROM kn_links WHERE from_claim = ? AND rel = 'supersedes'").all(id) as { to_claim: number }[]).map((r) => r.to_claim);
  rawDb.prepare("DELETE FROM kn_links WHERE from_claim = ? OR to_claim = ?").run(id, id);
  const stillReplaced = rawDb.prepare("SELECT 1 FROM kn_links WHERE to_claim = ? AND rel = 'supersedes' LIMIT 1");
  const restore = rawDb.prepare("UPDATE kn_claims SET status = 'active', status_changed = ? WHERE id = ? AND status = 'superseded'");
  for (const older of replaced) if (!stillReplaced.get(older)) restore.run(now(), older);
  rawDb.prepare("UPDATE kn_claims SET supersedes_id = NULL WHERE supersedes_id = ?").run(id);
  const topicId = (rawDb.prepare("SELECT topic_id FROM kn_claims WHERE id = ?").get(id) as undefined | { topic_id: null | number })?.topic_id ?? null;
  rawDb.prepare("DELETE FROM kn_claims WHERE id = ?").run(id);
  pruneTopic(topicId);
};

/**
 * Move every claim from one source to a project. Filing a meeting after the fact used to leave its claims where they
 * started, so the project's brief never showed them. Stored briefs are dropped because they may hold the old placement.
 */
export const setSourceProject = (sourceKind: string, sourceRef: string, projectId: null | number): void => {
  rawDb.prepare("UPDATE kn_claims SET project_id = ? WHERE source_kind = ? AND source_ref = ?").run(projectId, sourceKind, sourceRef);
  try {
    rawDb.exec("DELETE FROM kn_briefs");
  } catch {
    // briefs have never been built in this database: nothing stored to drop
  }
};

export const link = (from: number, to: number, rel: string): void => {
  rawDb.prepare("INSERT OR IGNORE INTO kn_links (from_claim, to_claim, rel, created) VALUES (?,?,?,?)").run(from, to, rel, now());
};

export const linksOf = (id: number): { from_claim: number; rel: string; to_claim: number }[] =>
  rawDb.prepare("SELECT from_claim, to_claim, rel FROM kn_links WHERE from_claim = ? OR to_claim = ? ORDER BY id").all(id, id) as unknown as {
    from_claim: number;
    rel: string;
    to_claim: number;
  }[];

/**
 * Active, reviewed claims of one kind that say different things about the same topic: two teams working from
 * conflicting assumptions. Reported, never resolved; picking a side is a person's job (supersede or retract).
 */
export const findConflicts = (): { claims: Claim[]; kind: ClaimKind; topic: string }[] => {
  const groups = new Map<string, Claim[]>();
  for (const c of listClaims({ limit: 500, reviewState: "reviewed", status: "active" })) {
    if (!c.topic) continue;
    const key = `${c.kind}|${topicKey(c)}|${c.project_id ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()]
    .filter((g) => new Set(g.map((c) => norm(c.text))).size > 1)
    .map((g) => ({ claims: g, kind: g[0].kind, topic: g[0].topicName ?? (g[0].topic as string) }));
};

export type EvidenceLevel = "conflicting" | "inferred" | "machine-extracted" | "reviewed" | "retracted" | "superseded";

/**
 * What kind of knowledge supports a claim (section 9, S7): known from reviewed evidence, machine-extracted but
 * unreviewed, inferred from several cited sources, or in conflict with another. An answer must say which, so an
 * inference never presents itself as a reviewed fact.
 */
export const evidenceLevel = (c: Claim): EvidenceLevel => {
  if (c.status === "superseded") return "superseded";
  if (c.status === "retracted") return "retracted";
  if (c.review_state === "proposed" || c.review_state === "rejected") return "machine-extracted";
  if (findConflicts().some((g) => g.claims.some((x) => x.id === c.id))) return "conflicting";
  return c.method === "inferred" ? "inferred" : "reviewed";
};

/** The same words on every brief, on every client (S7), so a reader never has to decode an internal label. */
export const EVIDENCE_WORDS: Record<EvidenceLevel, string> = {
  conflicting: "conflicting evidence",
  inferred: "inferred from cited sources",
  "machine-extracted": "machine-extracted, not reviewed",
  retracted: "retracted",
  reviewed: "known from reviewed evidence",
  superseded: "replaced by a later claim",
};

/**
 * The raw sources of these claims aged out of their retention window. Reviewed knowledge outlives its evidence: the
 * claim is kept, marked `expired`, and still shows the exact words it cited. A claim nobody reviewed (proposed or
 * rejected) has nothing left to stand on, so it goes. Returns how many of each.
 */
export const expireSources = (sourceKind: string, refs: string[]): { kept: number; removed: number } => {
  let kept = 0;
  let removed = 0;
  for (const ref of refs) {
    kept += Number(rawDb.prepare("UPDATE kn_claims SET source_state = 'expired' WHERE source_kind = ? AND source_ref = ? AND review_state = 'reviewed' AND source_state != 'expired'").run(sourceKind, ref).changes);
    const gone = (rawDb.prepare("SELECT id FROM kn_claims WHERE source_kind = ? AND source_ref = ? AND review_state != 'reviewed'").all(sourceKind, ref) as { id: number }[]).map((r) => r.id);
    for (const id of gone) removeClaim(id);
    removed += gone.length;
  }
  return { kept, removed };
};

export const counts = (): { proposed: number; reviewed: number } => ({
  proposed: (rawDb.prepare("SELECT COUNT(*) AS n FROM kn_claims WHERE review_state = 'proposed'").get() as { n: number }).n,
  reviewed: (rawDb.prepare("SELECT COUNT(*) AS n FROM kn_claims WHERE review_state = 'reviewed'").get() as { n: number }).n,
});

/** Remove every claim that came from one source (the source was deleted). Returns how many went. */
export const deleteClaimsFromSource = (sourceKind: string, sourceRef: string): number => {
  const ids = (rawDb.prepare("SELECT id FROM kn_claims WHERE source_kind = ? AND source_ref = ?").all(sourceKind, sourceRef) as { id: number }[]).map((r) => r.id);
  for (const id of ids) removeClaim(id);
  return ids.length;
};

// Claims reviewed before topics were linked. Only reviewed words become topics, for the same reason as `addClaim`.
// Safe to repeat: it touches unlinked rows only, so a start that dies part way finishes on the next one.
for (const { topic } of rawDb.prepare("SELECT DISTINCT topic FROM kn_claims WHERE topic IS NOT NULL AND topic_id IS NULL AND review_state = 'reviewed'").all() as { topic: string }[]) {
  acceptedTopicId(topic);
}
for (const e of listEntities("topic")) linkTopicWords(e);
