import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import * as Y from "yjs";
import { searchWords } from "../pieces/fold.js";
import { pgPiecesRepo } from "../pieces/repo.js";
import { db, piece, pieceUpdate, writer } from "./setup.js";

const repo = pgPiecesRepo(db);

test("a piece is created by its first sync and read back by its writer only", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const id = await piece(asha, [["Rain on the tin roof,", "the whole house listening"]], { title: "Monsoon" });

  const mine = await repo.get(asha, id);
  assert.equal(mine?.title, "Monsoon");
  assert.equal(mine?.text, "Rain on the tin roof,\nthe whole house listening");
  assert.equal(await repo.get(ravi, id), null);
  assert.deepEqual((await repo.list(ravi, { limit: 50 })).items, []);
  assert.deepEqual(await repo.library(ravi), []);
  assert.equal((await repo.library(asha)).length, 1);
});

test("another writer can neither sync into a piece nor take its id", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const id = await piece(asha, [["The kettle sang"]]);
  const theirs = await repo.sync(ravi, id, { update: pieceUpdate([["Ravi was here"]]), stateVector: new Uint8Array([0]) });
  assert.equal(theirs, null);
  assert.equal((await repo.get(asha, id))?.text, "The kettle sang");
  const { rows } = await db.query("select user_id from pieces where id = $1", [id]);
  assert.deepEqual(rows, [{ user_id: asha }]);
});

test("two devices' syncs merge, and a repeated sync changes nothing", async () => {
  const asha = await writer();
  const id = randomUUID();
  const first = pieceUpdate([["first line"]]);
  await repo.sync(asha, id, { update: first, stateVector: new Uint8Array([0]) });
  await repo.sync(asha, id, { update: pieceUpdate([["second device line"]]), stateVector: new Uint8Array([0]) });
  const once = (await repo.get(asha, id))?.text;
  await repo.sync(asha, id, { update: first, stateVector: new Uint8Array([0]) });
  assert.equal((await repo.get(asha, id))?.text, once);
  assert.ok(once?.includes("first line") && once.includes("second device line"));
});

test("a finished piece keeps its eligibility on a retry but actual writing reopens it", async () => {
  const user = await writer();
  const id = randomUUID();
  const update = pieceUpdate([["Synthetic short text"]]);
  await repo.sync(user, id, { update, stateVector: new Uint8Array([0]) });
  await repo.update(user, id, { status: "finished" });
  const before = (await db.query("select memory_revision, memory_changed_at::text from pieces where id = $1", [id])).rows[0];
  await repo.sync(user, id, { update, stateVector: new Uint8Array([0]) });
  assert.equal((await repo.get(user, id))?.status, "finished");
  assert.deepEqual((await db.query("select memory_revision, memory_changed_at::text from pieces where id = $1", [id])).rows[0], before);
  await repo.sync(user, id, { update: pieceUpdate([["Synthetic further writing"]]), stateVector: new Uint8Array([0]) });
  assert.equal((await repo.get(user, id))?.status, "draft");
  assert.notEqual((await db.query("select memory_revision from pieces where id = $1", [id])).rows[0].memory_revision, before.memory_revision);
});

test("search finds the writer's own words, never another writer's", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const mine = await piece(asha, [["A heron waits by the canal"]]);
  await piece(ravi, [["A heron waits by the canal too"]]);
  const found = await repo.search(asha, searchWords("heron canal"), 20);
  assert.deepEqual(found.map((p) => p.id), [mine]);
  assert.deepEqual(await repo.search(asha, searchWords("nothingtofindhere"), 20), []);
  assert.deepEqual((await repo.nearPool(asha, 1000)).map((p) => p.id), [mine]);
});

test("a deleted piece is gone for good, and a device's old copy cannot bring it back", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const id = await piece(asha, [["Delete me"]]);
  assert.equal(await repo.remove(ravi, id), false);
  assert.ok(await repo.get(asha, id));
  assert.equal(await repo.remove(asha, id), true);
  assert.equal(await repo.get(asha, id), null);
  const again = await repo.sync(asha, id, { update: pieceUpdate([["Delete me"]]), stateVector: new Uint8Array([0]) });
  assert.equal(again, null);
  assert.equal(await repo.get(asha, id), null);
});

test("flags change without touching last edited", async () => {
  const asha = await writer();
  const id = await piece(asha, [["Almost done"]]);
  const before = (await repo.get(asha, id))!.updatedAt;
  const after = await repo.update(asha, id, { status: "finished", includeInMemory: false });
  assert.equal(after?.status, "finished");
  assert.equal(after?.includeInMemory, false);
  assert.equal(after?.updatedAt, before);
  assert.equal(await repo.update(await writer(), id, { status: "draft" }), null);
});

test("piece versions snapshot on quiet gap and mark finished, restore forward without losing current words, and cascade on delete", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const id = await piece(asha, [["First morning lines"]], { title: "Morning" });

  // Backdate updated_at past the 5-minute gap so the next sync snapshots the first version.
  await db.query("update pieces set updated_at = now() - interval '10 minutes' where id = $1", [id]);

  // Build an incremental forward update from the stored doc.
  const { rows: storedRows } = await db.query<{ ydoc: Buffer }>("select ydoc from pieces where id = $1", [id]);
  const device = new Y.Doc();
  try {
    Y.applyUpdate(device, storedRows[0]!.ydoc);
    device.transact(() => {
      const frag = device.getXmlFragment("default");
      frag.delete(0, frag.length);
      const p = new Y.XmlElement("paragraph");
      frag.push([p]);
      p.push([new Y.XmlText("Afternoon rewrite")]);
      device.getMap("meta").set("title", "Afternoon");
      device.getMap("meta").set("style", "story");
    });
    await repo.sync(asha, id, { update: Y.encodeStateAsUpdate(device), stateVector: Y.encodeStateVector(device) });

    // Cross-writer isolation on listVersions and restoreVersion.
    assert.equal(await repo.listVersions(ravi, id), null);
    const versions = await repo.listVersions(asha, id);
    assert.ok(versions && versions.length === 1);
    assert.equal(versions[0]!.reason, "session");
    assert.equal(versions[0]!.title, "Morning");
    assert.equal(versions[0]!.text, "First morning lines");
    assert.equal(await repo.restoreVersion(ravi, id, versions[0]!.id), null);

    // Restoring snapshots the current Afternoon draft first and restores words + title while preserving style.
    const restored = await repo.restoreVersion(asha, id, versions[0]!.id, Y.encodeStateVector(device));
    assert.ok(restored);
    assert.equal(restored.piece.title, "Morning");
    assert.equal(restored.piece.text, "First morning lines");
    assert.equal(restored.piece.style, "story");

    // Merging the returned forward diff onto the open device converges to the restored content.
    Y.applyUpdate(device, restored.update);
    assert.equal(device.getMap("meta").get("title"), "Morning");
    assert.equal(device.getMap("meta").get("style"), "story");

    const afterRestore = await repo.listVersions(asha, id);
    assert.ok(afterRestore && afterRestore.length === 2);
    assert.equal(afterRestore[0]!.reason, "pre_restore");
    assert.equal(afterRestore[0]!.text, "Afternoon rewrite");

    // RLS is enabled and anon/authenticated have no table privileges on piece_versions.
    const { rows: rlsRows } = await db.query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where oid = 'public.piece_versions'::regclass"
    );
    assert.equal(rlsRows[0]?.relrowsecurity, true);
    const { rows: privRows } = await db.query<{ anon: boolean; auth: boolean }>(
      `select
         has_table_privilege('anon', 'public.piece_versions', 'select') as anon,
         has_table_privilege('authenticated', 'public.piece_versions', 'select') as auth`
    );
    assert.deepEqual(privRows[0], { anon: false, auth: false });

    // Deleting the piece cascades and removes all saved versions.
    assert.equal(await repo.remove(asha, id), true);
    const { rows: remaining } = await db.query("select 1 from piece_versions where piece_id = $1", [id]);
    assert.equal(remaining.length, 0);
  } finally {
    device.destroy();
  }
});
