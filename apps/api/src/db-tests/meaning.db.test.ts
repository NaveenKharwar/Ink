import assert from "node:assert/strict";
import { test } from "node:test";
import { pgEmbeddingsRepo } from "../embeddings/repo.js";
import { pgPiecesRepo } from "../pieces/repo.js";
import { MIN_CLOSE_SIMILARITY, pgMeaningRepo } from "../search/meaning.js";
import { db, piece, vector, writer } from "./setup.js";

const meaning = pgMeaningRepo(db);
const embeddings = pgEmbeddingsRepo(db);
const pieces = pgPiecesRepo(db);
const save = async (id: string, userId: string, v: number[]) => {
  const source = await embeddings.load(id);
  return embeddings.save(id, userId, "test", v, "hash", source?.sourceUpdatedAt, source?.sourceRevision);
};

test("an edit invalidates a semantic vector before its replacement exists", async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic meaning fixture with enough words"]]);
  assert.equal(await save(id, user, vector(0)), true);
  assert.ok((await meaning.closeTo(user, vector(0), [], 0.5, 20)).some((row) => row.id === id));
  await db.query("update pieces set text = 'Synthetic changed unrelated content' where id = $1", [id]);
  assert.ok(!(await meaning.closeTo(user, vector(0), [], 0.5, 20)).some((row) => row.id === id));
});

/** Unit vector in the (axis, orth) plane with exact cosine similarity `sim` to `unit(axis)`. */
function vectorWithCosine(axis: number, orth: number, sim: number): number[] {
  const v = new Array<number>(1024).fill(0);
  v[axis] = sim;
  v[orth] = Math.sqrt(Math.max(0, 1 - sim * sim));
  return v;
}

test("pgMeaningRepo includes NULL-language, English, and Hindi pieces and enforces all exclusions", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const queryVec = vectorWithCosine(10, 11, 1.0);

  // Eligible pieces: NULL language (unlabelled), English, and Hindi.
  const nullLang = await piece(asha, [["Lantern light across the quiet stone courtyard"]]);
  const english = await piece(asha, [["Warm rain falling on the quiet garden path"]], { language: "en" });
  const hindi = await piece(asha, [["खामोश आँगन में शाम की हल्की बारिश"]], { language: "hi" });

  // Confirm the unlabelled piece truly persisted with language IS NULL in PostgreSQL.
  const { rows: nullCheck } = await db.query<{ language: string | null }>("select language from pieces where id = $1", [nullLang]);
  assert.equal(nullCheck[0]?.language, null);

  // Ineligible pieces: Hinglish, under 4 words, opted out of memory, word-match excluded, and another writer's.
  const hinglish = await piece(asha, [["Khamosh aangan mein shaam ki halki baarish"]], { language: "hi-Latn" });
  const tooShort = await piece(asha, [["Only three words"]], { language: "en" });
  const optedOut = await piece(asha, [["Kept out of memory even though it is close"]], { language: "en" });
  await pieces.update(asha, optedOut, { includeInMemory: false });
  const wordHit = await piece(asha, [["Already shown under your words for this search"]], { language: "en" });
  const otherWriter = await piece(ravi, [["Another writer piece with the exact same vector"]], { language: "en" });

  // Give eligible pieces distinct descending similarities above MIN_CLOSE_SIMILARITY; give all excluded pieces similarity 1.0.
  await save(nullLang, asha, vectorWithCosine(10, 11, 0.95));
  await save(english, asha, vectorWithCosine(10, 11, 0.85));
  await save(hindi, asha, vectorWithCosine(10, 11, 0.75));
  await save(hinglish, asha, queryVec);
  await save(tooShort, asha, queryVec);
  await save(optedOut, asha, queryVec);
  await save(wordHit, asha, queryVec);
  await save(otherWriter, ravi, queryVec);

  const found = await meaning.closeTo(asha, queryVec, [wordHit], MIN_CLOSE_SIMILARITY, 5);
  assert.deepEqual(
    found.map((p) => ({ id: p.id, language: p.language })),
    [
      { id: nullLang, language: null },
      { id: english, language: "en" },
      { id: hindi, language: "hi" }
    ]
  );

  // Another writer never sees Asha's pieces, including NULL-language ones.
  const raviFound = await meaning.closeTo(ravi, queryVec, [], MIN_CLOSE_SIMILARITY, 5);
  assert.deepEqual(raviFound.map((p) => p.id), [otherWriter]);
});

test("pgMeaningRepo enforces the similarity floor and maximum result limit in closest-first order", async () => {
  const asha = await writer();
  const queryVec = vectorWithCosine(20, 21, 1.0);

  // One piece just below the 0.53 floor and six eligible pieces above it (mix of NULL, en, hi).
  const belowFloor = await piece(asha, [["Just below the semantic similarity cutoff line"]], { language: "en" });
  await save(belowFloor, asha, vectorWithCosine(20, 21, 0.52));

  const sims = [0.55, 0.92, 0.68, 0.81, 0.74, 0.61];
  const metas: Record<string, unknown>[] = [{}, { language: "en" }, { language: "hi" }, {}, { language: "en" }, { language: "hi" }];
  const created: Array<{ id: string; sim: number }> = [];
  for (let i = 0; i < sims.length; i++) {
    const id = await piece(asha, [[`Synthetic close piece number ${i} with enough words`]], metas[i]);
    await save(id, asha, vectorWithCosine(20, 21, sims[i]!));
    created.push({ id, sim: sims[i]! });
  }

  const expectedTop5 = created
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 5)
    .map((x) => x.id);

  const found = await meaning.closeTo(asha, queryVec, [], MIN_CLOSE_SIMILARITY, 5);
  assert.equal(found.length, 5);
  assert.deepEqual(found.map((p) => p.id), expectedTop5);
  assert.ok(!found.some((p) => p.id === belowFloor));

  // Sanity check that the shared vector helper from setup.js still behaves consistently for a NULL-language piece.
  const extra = await piece(asha, [["Quiet afternoon light resting on an empty wooden table"]]);
  await save(extra, asha, vector(40));
  const byAxis = await meaning.closeTo(asha, vector(40), [], MIN_CLOSE_SIMILARITY, 5);
  assert.deepEqual(byAxis.map((p) => p.id), [extra]);
});
