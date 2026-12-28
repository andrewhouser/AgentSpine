/**
 * An answer says when it rests on an old copy of a file, and what was searched when it finds nothing
 * (src/projects/coverage.ts, 2026-12-28).
 *
 * The case that started it: a file is edited, or its folder unmounts, and the project goes on answering from the old
 * excerpts with nothing on the screen to say so. The healthy cases matter as much: a warning on every answer is one
 * nobody reads.
 *
 * Temporary folder and database, no model. Run with `node test/answer-coverage.test.mjs`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-coverage-"));
const docs = path.join(tmp, "Decisions");
const other = path.join(tmp, "Otherclient");
fs.mkdirSync(docs);
fs.mkdirSync(other);
process.env.SPINE_DB_PATH = path.join(tmp, "test.db");
process.env.EMBEDDINGS_URL = "";

// A database from before the columns, so the migration runs on real old rows.
{
  const old = new DatabaseSync(process.env.SPINE_DB_PATH);
  old.exec(`CREATE TABLE project_sources (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'path',
    ref TEXT NOT NULL, added TEXT NOT NULL, last_indexed TEXT, status TEXT, file_count INTEGER NOT NULL DEFAULT 0, chunk_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, source_id INTEGER NOT NULL, path TEXT NOT NULL,
    ord INTEGER NOT NULL, mtime TEXT, text TEXT NOT NULL, embedding BLOB);
    INSERT INTO project_sources (project_id, ref, added, last_indexed, status, file_count, chunk_count) VALUES
      (900, '/a', '2026-01-01', '2026-12-01T10:00:00.000Z', '2 added, 0 updated, 0 unchanged', 2, 2),
      (900, '/b', '2026-01-01', '2026-12-02T10:00:00.000Z', 'error: path not found', 0, 0),
      (900, '/c', '2026-01-01', '2026-12-03T10:00:00.000Z', 'denied: /c is outside', 0, 0),
      (900, '/d', '2026-01-01', '2026-12-04T10:00:00.000Z', '1 added, 0 updated, 0 unchanged, skipped: binary content', 1, 1),
      (900, '/e', '2026-01-01', NULL, 'pending', 0, 0);
    INSERT INTO chunks (project_id, source_id, path, ord, mtime, text) VALUES (900, 2, '/b/x.md', 0, 's', 'one'), (900, 2, '/b/x.md', 1, 's', 'two'), (900, 2, '/b/y.md', 0, 's', 'three');`);
  old.close();
}

const store = await import("../src/memory/store.ts");
const projects = await import("../src/projects/store.ts");
const { indexSource } = await import("../src/projects/ingest.ts");
const { searchKnowledge } = await import("../src/projects/search.ts");
const cov = await import("../src/projects/coverage.ts");
const k = await import("../src/knowledge/store.ts");
const { knowledgeClaims } = await import("../src/tools/knowledge.ts");

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(70)}${ok ? "" : ` ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};
const has = (label, text, re) => check(label, re.test(text) ? true : text, true);

const policy = { fs: { readableDirs: [docs, other] } };
const write = (dir, name, body) => fs.writeFileSync(path.join(dir, name), body);
/** Ask the way a run does, and give back the record and what a client is sent. */
const ask = async (question, { limitMs, projectId = pid, p = policy } = {}) => {
  const hits = await searchKnowledge(question, { projectId: projectId ?? undefined });
  const record = await cov.passagesRecord({ hits, how: "excerpts", limitMs, policy: p, projectId, question: cov.looksLikeQuestion(question) });
  // Through JSON, because that is how it is kept.
  return { hits, record, view: cov.coverageView(JSON.parse(JSON.stringify([record]))) };
};

console.log("\nAN OLDER DATABASE — a failed try stops reading as a good one");
{
  const rows = Object.fromEntries(projects.listSources(900).map((s) => [s.ref, s]));
  check("a good pass keeps its time", [rows["/a"].outcome, rows["/a"].last_indexed, rows["/a"].last_attempt], ["ok", "2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.000Z"]);
  check("a failed one had no success on record: unknown, not invented", [rows["/b"].outcome, rows["/b"].last_indexed, rows["/b"].last_attempt], ["failed", null, "2026-12-02T10:00:00.000Z"]);
  check("and gets back the counts of what is still searched", [rows["/b"].file_count, rows["/b"].chunk_count], [2, 3]);
  check("denied, partial and never tried", [rows["/c"].outcome, rows["/d"].outcome, rows["/e"].outcome], ["denied", "partial", null]);
  has("its words do not claim a date", cov.sourceHealth(rows["/b"]).text, /Answers use an older copy/);
  projects.deleteProject(900);
}

const pid = projects.createProject("Lantern");
write(docs, "launch.md", "The Lantern launch date is 4 May.\n");
write(docs, "budget.md", "The Lantern budget is 20 thousand.\n");
write(docs, "empty.md", "\n");
write(docs, "blob.txt", "a\u0000b");
const sid = projects.addSource(pid, docs);
await indexSource(sid, policy);
const src = () => projects.getSource(sid);

console.log("\nHEALTHY — nothing to say, so nothing is said");
{
  const { hits, view } = await ask("When is the Lantern launch date?");
  check("the answer is found", hits.some((h) => h.text.includes("4 May")), true);
  check("no warning, though one file is empty and one could not be converted", view, null);
  check("the project page still names the one it could not read", [cov.sourceHealth(src()).tone, /1 file not read: binary content/.test(cov.sourceHealth(src()).text)], ["warn", true]);
  check("the source is partial, as a field", src().outcome, "partial");
}

fs.rmSync(path.join(docs, "blob.txt"));
await indexSource(sid, policy);
check("with that file gone it is healthy again", [src().outcome, cov.sourceHealth(src()).tone], ["ok", "good"]);

console.log("\nCHANGED — the file says one thing and the answer another");
{
  write(docs, "launch.md", "The Lantern launch date is now 19 June.\n");
  const { hits, record, view } = await ask("When is the Lantern launch date?");
  check("the search still finds the old date", hits.some((h) => h.text.includes("4 May")), true);
  has("the answer says so, by file name", view.warnings.join(" "), /^This answer used an older copy of launch\.md, which has changed since it was indexed on /);
  check("and offers to reindex that source", view.refresh, [{ projectId: pid, sourceId: sid }]);
  has("the model is told which excerpt", cov.staleNote(record, hits.find((h) => h.path.endsWith("launch.md"))), /OLDER COPY/);
  check("and not told so of the other file", cov.staleNote(record, { path: path.join(docs, "budget.md"), sourceId: sid }), "");
  const thanks = await ask("thanks");
  check("a message that is not a question gets no note about it", thanks.view, null);
}
{
  write(docs, "notes.md", "Unrelated: the kettle was replaced.\n");
  const { view } = await ask("What is the budget in thousand?");
  has("files that changed but were not used are one line", view.warnings.join(" "), /^2 files differ from what is indexed \(1 changed, 1 added\), so this answer may not reflect them\.$/);
  await indexSource(sid, policy);
  const after = await ask("When is the Lantern launch date?");
  check("a reindex clears it for the next answer", [after.view, after.hits.some((h) => h.text.includes("19 June"))], [null, true]);
}

console.log("\nMISSING — the folder goes away, and a failed try does not hide it");
{
  const before = src();
  const away = path.join(tmp, "away");
  fs.renameSync(docs, away);
  const first = await ask("When is the Lantern launch date?");
  has("noticed before anyone reindexes", first.view.warnings.join(" "), /^Decisions can't be found\. This answer used the copy from /);
  for (const t = Date.now(); Date.now() === t; ); // the try must be able to carry a later time
  const r = await indexSource(sid, policy);
  const s = src();
  check("the try fails", [r.error, s.outcome], ["path not found", "failed"]);
  check("the time of the last good pass does not move", s.last_indexed, before.last_indexed);
  check("the time of the try does", s.last_attempt > before.last_attempt, true);
  check("and the counts still say what is searched", [s.file_count, s.chunk_count], [before.file_count, before.chunk_count]);
  check("the project page calls it bad", cov.sourceHealth(s, (await cov.checkSources([s], policy)).get(sid)).tone, "bad");
  fs.renameSync(away, docs);
  await indexSource(sid, policy);
  check("back again, and quiet", (await ask("When is the Lantern launch date?")).view, null);
  has("the earlier answer keeps its warning", cov.coverageView([first.record]).warnings.join(" "), /can't be found/);
}
{
  fs.rmSync(path.join(docs, "launch.md"));
  const { view } = await ask("When is the Lantern launch date?");
  has("one deleted file is named", view.warnings.join(" "), /older copy of launch\.md, which is gone since/);
  write(docs, "launch.md", "The Lantern launch date is now 19 June.\n");
  await indexSource(sid, policy);
}

console.log("\nREFUSED, OR TOO SLOW");
{
  const { view } = await ask("When is the Lantern launch date?", { p: { fs: { readableDirs: [other] } } });
  has("a folder the policy no longer allows", view.warnings.join(" "), /Decisions is outside the folders AgentSpine may read/);
  check("a reindex cannot fix that, so it is not offered", view.refresh, []);
  const slow = await ask("When is the Lantern launch date?", { limitMs: 0 });
  has("out of time is not checked, never fine", slow.view.warnings.join(" "), /didn't answer in time/);
}
if (process.getuid?.() !== 0) {
  const before = src();
  fs.chmodSync(docs, 0o000);
  const r = await indexSource(sid, policy);
  fs.chmodSync(docs, 0o755);
  check("a folder that will not open is a failure, not an empty folder", [Boolean(r.error), src().chunk_count], [true, before.chunk_count]);
} else console.log("  SKIP  the permission case: root opens everything");

console.log("\nSCOPE — a project never hints at another");
{
  const secret = projects.createProject("Otherclient");
  write(other, "plan.md", "The Otherclient plan is secret pelican.\n");
  const osid = projects.addSource(secret, other);
  await indexSource(osid, policy);
  write(other, "plan.md", "The Otherclient plan changed, still pelican.\n");
  check("asked in Lantern, another project's changed folder is not mentioned", (await ask("When is the Lantern launch date?")).view, null);
  check("nor asked everywhere, when the answer did not use it", (await ask("When is the Lantern launch date?", { projectId: null })).view, null);
  has("asked everywhere and used, it is", (await ask("What is the pelican plan about?", { projectId: null })).view.warnings.join(" "), /plan\.md/);
  projects.removeSource(osid);
}

console.log("\nNOTHING FOUND — what was looked through");
{
  const none = await ask("What colour is the zeppelin hangar?");
  check("files are counted", none.view.searched, ["No matching passage found. Searched 3 files."]);
  const msid = projects.addSource(pid, "meeting:7", "meeting");
  projects.insertChunk(pid, msid, "meeting:7", 0, "2026-12-03T15:00:00.000Z", "We talked about hiring.", null);
  projects.setSourceStatus(msid, "meeting transcript, 1 chunks", { chunks: 1, files: 1 });
  has("meetings too, with the latest", (await ask("What colour is the zeppelin hangar?")).view.searched[0], /^No matching passage found\. Searched 3 files and 1 meeting \(latest Dec \d(, 2026)?\)\.$/);
  check("a search that found something says nothing", (await ask("When is the Lantern launch date?")).view, null);
  const bare = projects.createProject("Bare");
  check("an empty project says it is empty", (await ask("What colour is the zeppelin hangar?", { projectId: bare })).view.searched, ["Nothing is indexed here, so there was nothing to search."]);
  const two = [none.record, { ...none.record, hits: 2, searched: null }];
  check("one search of the turn finding something is enough", cov.coverageView(two), null);
  has("a search that broke is not a search that found nothing", cov.coverageView([{ ...none.record, failed: true, searched: null }]).warnings[0], /couldn't be searched/);
}

console.log("\nREVIEWED RECORDS — through the tool, kept with the run");
{
  const run = store.startRun({ kind: "chat", task: "q" });
  const ctx = { run: { projectId: pid }, runId: run };
  const empty = await knowledgeClaims.run({ question: "Who owns the zeppelin hangar?" }, ctx);
  has("none reviewed yet", empty, /No records have been reviewed here yet/);
  const c = k.addClaim({ kind: "decision", method: "manual", passage: "Ship it.", projectId: pid, saidOn: "2026-12-03", sourceKind: "meeting", sourceRef: "meeting:7", text: "The Lantern ships in June" });
  k.reviewClaim(c, "accept");
  const out = await knowledgeClaims.run({ question: "Who owns the zeppelin hangar?" }, ctx);
  has("the model is told what was checked", out, /No reviewed record answers this\. Checked 1 reviewed record from 1 meeting/);
  has("and so is the person", cov.coverageView(store.runCoverage(run)).searched.join(" "), /Checked 1 reviewed record/);
  await knowledgeClaims.run({ question: "When does the Lantern ship in June?" }, ctx);
  check("an answer later in the turn clears it", cov.coverageView(store.runCoverage(run)), null);
}

console.log("\nLEFT BEHIND — removing a source takes its notes with it");
{
  write(docs, "blob.txt", "a\u0000b");
  await indexSource(sid, policy);
  check("there was one", projects.skipsForSource(sid).some((s) => s.path.endsWith("blob.txt")), true);
  projects.deleteProject(pid);
  check("and none after", projects.skipsForSource(sid).length, 0);
}

fs.rmSync(tmp, { force: true, recursive: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
