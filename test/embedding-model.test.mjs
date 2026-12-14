/**
 * A vector carries the name of the model that made it, and two models' vectors are never compared
 * (docs/PLAN-open-work.md section 22, M1.12). Run with `node test/embedding-model.test.mjs`.
 *
 * Before this, changing EMBEDDINGS_MODEL left every stored vector in place, and `cosine` compared them with the
 * new model's queries over the shorter length: ranking went wrong and nothing said so.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentspine-embed-model-"));
process.env.SPINE_DB_PATH = path.join(root, "t.db");
process.env.EMBEDDINGS_URL = "";
process.env.SETTINGS_DIR = path.join(root, "no-settings");

const rag = await import("../src/memory/rag.ts");
const { cosine, fromBlob, toBlob, vectorModel, modelMarkFor, __setEmbedderForTests, getEmbedder } = rag;

let passed = 0;
let failed = 0;
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(70)} ${ok ? "" : `${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const unit = (...xs) => {
  const v = Float32Array.from(xs);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
const close = (a, b) => Math.abs(a - b) < 1e-6;

console.log("\nembeddings carry their model\n");

console.log("A VECTOR FROM THE EMBEDDER IS MARKED, AND THE MARK SURVIVES STORAGE");
__setEmbedderForTests(async () => unit(1, 2, 3), "model-a");
const embedA = await getEmbedder();
const a = await embedA("anything");
check("the embedder's vector carries model-a's mark", vectorModel(a), modelMarkFor("model-a"));
const blob = toBlob(a);
check("the stored blob is the 16-byte header plus the floats", blob.byteLength, 16 + 3 * 4);
const back = fromBlob(blob);
check("read back, it keeps the mark", vectorModel(back), modelMarkFor("model-a"));
check("  and the same numbers", [...back].every((x, i) => close(x, a[i])), true);
check("a vector compared with itself scores 1", close(cosine(a, back), 1), true);

console.log("\nANOTHER MODEL'S VECTOR IS NEVER COMPARED");
__setEmbedderForTests(async () => unit(1, 2, 3), "model-b");
const b = await (await getEmbedder())("anything");
check("same numbers from model-b score 0 against model-a's stored vector", cosine(b, back), 0);
check("  in either order", cosine(back, b), 0);
const longer = fromBlob(toBlob(await (async () => {
  __setEmbedderForTests(async () => unit(1, 2, 3, 4), "model-a");
  return (await getEmbedder())("x");
})()));
check("the same model at another length scores 0, not a dot over the shorter one", cosine(a, longer), 0);

console.log("\nA VECTOR STORED BEFORE MARKS EXISTED");
const legacy = Buffer.from(unit(1, 2, 3).buffer); // what toBlob wrote until 2026-12-13
const old = fromBlob(legacy);
check("it reads as unmarked", vectorModel(old), null);
check("  and is still compared with a marked one of the same length (no worse than before)", close(cosine(a, old), 1), true);
check("  but not with one of another length", cosine(longer, old), 0);
check("an unmarked vector is stored as plain floats, as before", toBlob(unit(1, 0)).byteLength, 8);

console.log("\nA BLOB AT AN ODD OFFSET STILL READS");
const padded = Buffer.concat([Buffer.from([0]), blob]).subarray(1);
check("a marked blob that does not start on a 4-byte boundary reads correctly", close(cosine(a, fromBlob(padded)), 1), true);

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(root, { force: true, recursive: true });
process.exit(failed ? 1 : 0);
