import { META_FIELD, STUDY_DOCUMENTS_FIELD } from "@ink/schemas";
import * as Y from "yjs";
import { pgPiecesRepo } from "../pieces/repo.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { supabaseAccountAuth } from "../account/repo.js";
import { pgDocumentsRepo } from "../documents/repo.js";
import { supabaseDocumentStore, type DocumentStore } from "../documents/store.js";
import { pgPicturesRepo } from "../pictures/repo.js";
import { db, writer } from "./setup.js";

async function fixture() {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Synthetic study PDF");
  return Buffer.from(await pdf.save());
}

test("concurrent uploads reserve a single quota and owners may retry identical bytes", async () => {
  const user = await writer();
  const stranger = await writer();
  const files = new Map<string, Buffer>();
  const store: DocumentStore = {
    async put(_writer, key, bytes) { files.set(key, bytes); },
    async get(_writer, key) { return files.get(key) ?? null; },
    async deleteKey(_writer, key) { files.delete(key); }
  };
  const pdf = await fixture();
  const repo = pgDocumentsRepo(db, store, pdf.length);
  const ids = [randomUUID(), randomUUID()];
  const results = await Promise.all(ids.map((id) => repo.save(user, id, "Study.pdf", pdf)));
  assert.deepEqual([...results].sort(), ["full", "saved"]);
  const id = ids[results.indexOf("saved")]!;
  assert.equal(await repo.save(user, id, "Study.pdf", pdf), "saved");
  assert.equal(await repo.save(user, id, "Different.pdf", pdf), "conflict");
  assert.deepEqual(await repo.get(user, id), pdf);
  assert.equal(await repo.get(stranger, id), null);
  assert.equal(await repo.remove(stranger, id), false);
  assert.deepEqual(await repo.list(stranger), { items: [], usedBytes: 0 });
  assert.equal(files.size, 1);
  await repo.remove(user, id);
  assert.equal(await repo.get(user, id), null);
  assert.equal((await repo.list(user)).usedBytes, pdf.length);
  await repo.cleanup(user);
  assert.equal(files.size, 0);
  assert.equal((await repo.list(user)).usedBytes, 0);
});

test("disconnected uploads and transient deletes retain their ledger until the object is removed", async () => {
  const user = await writer();
  const id = randomUUID();
  const files = new Set<string>();
  let storageUnavailable = true;
  const repo = pgDocumentsRepo(db, {
    async put(_writer, key) { files.add(key); throw new Error("Lost the upload response"); },
    async get() { return null; },
    async deleteKey(_writer, key) {
      if (storageUnavailable) throw new Error("Storage unavailable");
      files.delete(key);
    }
  });
  const pdf = await fixture();
  await assert.rejects(repo.save(user, id, "Study.pdf", pdf), /Lost the upload response/);
  assert.deepEqual(await repo.list(user), { items: [], usedBytes: pdf.length });
  assert.equal(files.size, 1);
  await db.query("update document_files set reclaim_after = now() where owner_id = $1", [user]);
  assert.ok(await repo.cleanup(user) >= 1);
  assert.equal(files.size, 1);
  assert.equal((await repo.list(user)).usedBytes, pdf.length);
  storageUnavailable = false;
  await db.query("update document_files set retry_after = now() where owner_id = $1", [user]);
  await repo.cleanup(user);
  assert.equal(files.size, 0);
  assert.equal((await repo.list(user)).usedBytes, 0);
});

test("account deletion waits on the upload lock and queued object cleanup survives it", async () => {
  const user = await writer();
  const id = randomUUID();
  const pdf = await fixture();
  const files = new Set<string>();
  let notifyUpload!: () => void;
  let releaseUpload!: () => void;
  const entered = new Promise<void>((resolve) => { notifyUpload = resolve; });
  const release = new Promise<void>((resolve) => { releaseUpload = resolve; });
  const repo = pgDocumentsRepo(db, {
    async put(_writer, key) { files.add(key); notifyUpload(); await release; },
    async get() { return null; },
    async deleteKey(_writer, key) { files.delete(key); }
  });
  const upload = repo.save(user, id, "Study.pdf", pdf);
  await entered;
  let deleted = false;
  const deletion = pgPicturesRepo(db).deleteAccount(user, async () => {
    await db.query("delete from auth.users where id = $1", [user]);
    deleted = true;
  });
  assert.equal(deleted, false);
  releaseUpload();
  assert.equal(await upload, "saved");
  await deletion;
  assert.deepEqual((await repo.list(user)).items, []);
  assert.equal(await repo.save(user, randomUUID(), "Study.pdf", pdf), "missing");
  await repo.cleanup(user);
  assert.equal(files.size, 0);
});

test("private Supabase Storage serves exact bytes through the service role and supports cleanup", async (t) => {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, SUPABASE_ANON_KEY: anon } = process.env;
  if (!url || !key) return t.skip("Local Supabase Storage credentials are unavailable");
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname));
  const created = await fetch(new URL("/auth/v1/admin/users", url), {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ email: randomUUID() + "@db-tests.test", email_confirm: true })
  });
  assert.equal(created.status, 200);
  const { id: user } = await created.json() as { id: string };
  const account = supabaseAccountAuth(url, key);
  t.after(() => account.deleteUser(user));
  const id = randomUUID();
  const store = supabaseDocumentStore(url, key);
  const repo = pgDocumentsRepo(db, store);
  const pdf = await fixture();
  assert.equal(await repo.save(user, id, "Study.pdf", pdf), "saved");
  const { rows } = await db.query<{ storage_key: string }>("select storage_key from documents where user_id = $1 and id = $2", [user, id]);
  const object = rows[0]!.storage_key;
  try {
    assert.deepEqual(await repo.get(user, id), pdf);
    const publicRead = await fetch(new URL("/storage/v1/object/public/documents/" + user + "/" + object, url), {
      headers: anon ? { apikey: anon } : {}
    });
    assert.equal(publicRead.ok, false);
  } finally {
    await repo.remove(user, id);
    await repo.cleanup(user);
  }
  assert.equal(await store.get(user, object), null);
  assert.equal(await repo.save(user, id, "Keep until account deletion.pdf", pdf), "saved");
  const active = await db.query<{ storage_key: string }>("select storage_key from documents where user_id = $1 and id = $2", [user, id]);
  const activeKey = active.rows[0]!.storage_key;
  try {
    await pgPicturesRepo(db).deleteAccount(user, () => account.deleteUser(user));
    assert.equal(await repo.get(user, id), null);
  } finally {
    await repo.remove(user, id);
    await repo.cleanup(user);
  }
  assert.equal(await store.get(user, activeKey), null);
});

test("PDF uses include indexed and earlier attachments only for the file owner", async () => {
  const owner = await writer();
  const other = await writer();
  const id = randomUUID();
  const repo = pgDocumentsRepo(db, {
    async put() {},
    async get() { return null; },
    async deleteKey() {}
  });
  const pdf = await fixture();
  await repo.save(owner, id, "Study.pdf", pdf);

  const attach = async (writerId: string, title: string) => {
    const document = new Y.Doc();
    const attached = document.getMap(STUDY_DOCUMENTS_FIELD);
    for (const key of ["first", "second"]) attached.set(key, { id, name: "Study.pdf", bytes: pdf.length });
    document.getMap(META_FIELD).set("title", title);
    const pieceId = randomUUID();
    try {
      await pgPiecesRepo(db).sync(writerId, pieceId, { update: Y.encodeStateAsUpdate(document), stateVector: Uint8Array.of(0) });
      return pieceId;
    } finally {
      document.destroy();
    }
  };

  try {
    const indexed = await attach(owner, "Indexed note");
    const legacy = await attach(owner, "Earlier note");
    const unrelated = await attach(other, "Other writer's note");
    await db.query("update pieces set document_ids = null where id = $1", [legacy]);
    assert.deepEqual((await repo.uses(owner, id)).map((use) => use.id).sort(), [indexed, legacy].sort());
    assert.deepEqual(await repo.uses(other, id), []);
    assert.equal((await repo.list(owner, true)).items[0]?.usedIn, 2);
    await repo.save(other, id, "Study.pdf", pdf);
    assert.deepEqual((await repo.uses(other, id)).map((use) => use.id), [unrelated]);
    await pgPiecesRepo(db).remove(owner, indexed);
    assert.deepEqual((await repo.uses(owner, id)).map((use) => use.id), [legacy]);
  } finally {
    await repo.remove(owner, id);
    await repo.remove(other, id);
    await repo.cleanup(owner);
    await repo.cleanup(other);
  }
});
