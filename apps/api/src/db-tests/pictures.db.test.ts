import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { pgPicturesRepo } from "../pictures/repo.js";
import { pictureBacklog } from "../pictures/backlog.js";
import { memoryPictureStore, supabasePictureStore } from "../pictures/store.js";
import { pgPiecesRepo } from "../pieces/repo.js";
import { db, piece, writer } from "./setup.js";

const pictures = pgPicturesRepo(db);
const crop = { x: 0, y: 0, width: 100, height: 100 };

test("a writer's pictures are listed for them only", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const id = randomUUID();
  await pictures.add(asha, id, { type: "image/jpeg", bytes: 1234, preview: null });
  assert.deepEqual((await pictures.list(asha)).map((p) => p.id), [id]);
  assert.deepEqual(await pictures.list(ravi), []);
});

test("a fixed-path picture remains readable and its file is retired on replacement", async () => {
  const user = await writer();
  const id = randomUUID();
  const store = memoryPictureStore();
  await pictures.add(user, id, { type: "image/jpeg", bytes: 1, preview: null });
  await store.put(user, id, { type: "image/jpeg", bytes: Buffer.from([1]) });
  assert.equal(await pictures.key(user, id, "full"), id);
  await pictures.save(user, id, "full", { type: "image/jpeg", bytes: 2, preview: null },
    (key) => store.put(user, key, { type: "image/jpeg", bytes: Buffer.from([2, 3]) }));
  assert.notEqual(await pictures.key(user, id, "full"), id);
  await pictures.cleanup(store, new Date(Date.now() + 1000));
  assert.equal(await store.get(user, id), null);
  assert.deepEqual((await store.get(user, (await pictures.key(user, id, "full"))!))?.bytes, Buffer.from([2, 3]));
});

test("deleting a picture takes it out of the writer's pieces, and another writer's delete does nothing", async () => {
  const [asha, ravi] = [await writer(), await writer()];
  const picture = randomUUID();
  await pictures.add(asha, picture, { type: "image/webp", bytes: 50, preview: null });
  const covered = await piece(asha, [["Under the cover"]], { cover: { id: picture, crop } });
  assert.deepEqual((await pictures.uses(asha, picture)).map((u) => u.id), [covered]);
  assert.deepEqual(await pictures.uses(ravi, picture), []);

  assert.equal(await pictures.remove(ravi, picture), false);
  assert.equal((await pictures.list(asha)).length, 1);

  assert.equal(await pictures.remove(asha, picture), true);
  assert.deepEqual(await pictures.list(asha), []);
  const { rows } = await db.query("select picture_ids from pieces where id = $1", [covered]);
  assert.deepEqual(rows[0].picture_ids, []);
  assert.equal((await pgPiecesRepo(db).get(asha, covered))?.text, "Under the cover");
});

test("a deleted picture leaves its files queued for cleanup", async () => {
  const asha = await writer();
  const picture = randomUUID();
  await pictures.add(asha, picture, { type: "image/jpeg", bytes: 70, preview: null });
  const covered = await piece(asha, [["Still under the cover"]], { cover: { id: picture, crop } });
  assert.equal(await pictures.remove(asha, picture), true);
  assert.deepEqual(await pictures.list(asha), []);
  assert.deepEqual((await db.query("select picture_ids from pieces where id = $1", [covered])).rows[0].picture_ids, []);
  const queued = await db.query("select key from picture_files where owner_id = $1 order by key", [asha]);
  assert.deepEqual(queued.rows.map((row) => row.key), [picture, `${picture}-small`]);
});

test("replacement, interruption, cleanup and deletion keep the active object", async () => {
  const user = await writer();
  const id = randomUUID();
  const store = memoryPictureStore();
  const jpeg = { type: "image/jpeg" as const, bytes: Buffer.from([1]) };
  const webp = { type: "image/webp" as const, bytes: Buffer.from([2, 3]) };
  const save = (picture: typeof jpeg | typeof webp) =>
    pictures.save(user, id, "full", { type: picture.type, bytes: picture.bytes.length, preview: null },
      (key) => store.put(user, key, picture));
  assert.equal(await save(jpeg), "saved");
  const first = (await pictures.key(user, id, "full"))!;
  await assert.rejects(pictures.save(user, id, "full", { type: webp.type, bytes: 2, preview: null },
    async () => { throw new Error("upload failed"); }));
  assert.equal(await pictures.key(user, id, "full"), first);
  assert.deepEqual((await store.get(user, first))?.bytes, jpeg.bytes);

  // An upload may finish but the process may exit before the database pointer changes.
  const abandoned = `${id}-full-${randomUUID()}`;
  await db.query("insert into picture_files (owner_id, picture_id, key, created_at) values ($1, $2, $3, now() - interval '2 days')", [user, id, abandoned]);
  await store.put(user, abandoned, webp);
  assert.equal(await save(webp), "saved");
  const second = (await pictures.key(user, id, "full"))!;
  assert.notEqual(first, second);
  assert.ok(await pictures.cleanup(store, new Date(Date.now() + 1000)) >= 2);
  assert.equal(await store.get(user, first), null);
  assert.equal(await store.get(user, abandoned), null);
  assert.deepEqual((await store.get(user, second))?.bytes, webp.bytes);
  assert.equal(await pictures.remove(user, id), true);
  assert.equal(await pictures.key(user, id, "full"), null);
  assert.ok(await pictures.cleanup(store, new Date(Date.now() + 1000)) >= 1);
  assert.equal(await store.get(user, second), null);
});

test("simultaneous replacements serialize across repository instances and other writers stay isolated", async () => {
  const [user, other] = [await writer(), await writer()];
  const id = randomUUID();
  const store = memoryPictureStore();
  const secondRepo = pgPicturesRepo(db);
  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const first = pictures.save(user, id, "full", { type: "image/jpeg", bytes: 1, preview: null }, async (key) => {
    entered();
    await blocked;
    await store.put(user, key, { type: "image/jpeg", bytes: Buffer.from([1]) });
  });
  await started;
  let secondUploaded = false;
  const second = secondRepo.save(user, id, "full", { type: "image/webp", bytes: 2, preview: null }, async (key) => {
    secondUploaded = true;
    await store.put(user, key, { type: "image/webp", bytes: Buffer.from([2, 3]) });
  });
  const otherSave = secondRepo.save(other, id, "full", { type: "image/jpeg", bytes: 1, preview: null },
    (key) => store.put(other, key, { type: "image/jpeg", bytes: Buffer.from([9]) }));
  assert.equal(await otherSave, "saved");
  assert.equal(secondUploaded, false);
  release();
  assert.deepEqual(await Promise.all([first, second]), ["saved", "saved"]);
  assert.deepEqual((await store.get(user, (await pictures.key(user, id, "full"))!))?.bytes, Buffer.from([2, 3]));
  assert.deepEqual((await store.get(other, (await pictures.key(other, id, "full"))!))?.bytes, Buffer.from([9]));
});

test("delete waits for an upload and cleanup retries without touching another writer", async () => {
  const [user, other] = [await writer(), await writer()];
  const id = randomUUID();
  const store = memoryPictureStore();
  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const upload = pictures.save(user, id, "full", { type: "image/jpeg", bytes: 1, preview: null }, async (key) => {
    entered();
    await blocked;
    await store.put(user, key, { type: "image/jpeg", bytes: Buffer.from([1]) });
  });
  await started;
  let deletionFinished = false;
  const deletion = pgPicturesRepo(db).remove(user, id).then((result) => {
    deletionFinished = true;
    return result;
  });
  await pictures.save(other, id, "full", { type: "image/jpeg", bytes: 1, preview: null },
    (key) => store.put(other, key, { type: "image/jpeg", bytes: Buffer.from([9]) }));
  assert.equal(deletionFinished, false);
  release();
  assert.equal(await upload, "saved");
  assert.equal(await deletion, true);
  const otherKey = (await pictures.key(other, id, "full"))!;
  let fail = true;
  const flaky = {
    deleteKey: async (owner: string, key: string) => {
      if (fail) throw new Error("storage unavailable");
      await store.deleteKey(owner, key);
    }
  };
  await assert.rejects(pictures.cleanup(flaky, new Date(Date.now() + 1000)));
  fail = false;
  assert.ok(await pictures.cleanup(flaky, new Date(Date.now() + 1000)) >= 1);
  assert.deepEqual((await store.get(other, otherKey))?.bytes, Buffer.from([9]));
});

test("a database write error after upload keeps the active key and queues the candidate", async () => {
  const user = await writer();
  const id = randomUUID();
  const store = memoryPictureStore();
  const upload = (bytes: Buffer, preview: string | null) =>
    pictures.save(user, id, "full", { type: "image/jpeg", bytes: bytes.length, preview },
      (key) => store.put(user, key, { type: "image/jpeg", bytes }));
  await upload(Buffer.from([1]), null);
  const original = (await pictures.key(user, id, "full"))!;
  // The preview column is bounded in the database; the storage upload has already succeeded.
  await assert.rejects(upload(Buffer.from([2]), "x".repeat(100_000)));
  assert.equal(await pictures.key(user, id, "full"), original);
  assert.deepEqual((await store.get(user, original))?.bytes, Buffer.from([1]));
  assert.ok(await pictures.cleanup(store, new Date(Date.now() + 1000)) >= 1);
  assert.deepEqual((await store.get(user, original))?.bytes, Buffer.from([1]));
});

test("account deletion holds the picture gate until storage and the account are removed", async () => {
  const user = await writer();
  const id = randomUUID();
  const store = memoryPictureStore();
  await pictures.save(user, id, "full", { type: "image/jpeg", bytes: 1, preview: null },
    (key) => store.put(user, key, { type: "image/jpeg", bytes: Buffer.from([1]) }));
  const late = `${id}-full-${randomUUID()}`;
  await db.query("insert into picture_files (owner_id, picture_id, key) values ($1, $2, $3)", [user, id, late]);
  await pictures.deleteAccount(user, async () => {
    await store.deleteAll(user);
    await db.query("delete from auth.users where id = $1", [user]);
  });
  await store.put(user, late, { type: "image/jpeg", bytes: Buffer.from([2]) });
  assert.ok(await pictures.cleanup(store, new Date(Date.now() + 1000)) >= 1);
  assert.equal(await store.get(user, late), null);
  assert.equal(await pictures.key(user, id, "full"), null);
  assert.equal(await pictures.save(user, id, "full", { type: "image/jpeg", bytes: 1, preview: null },
    (key) => store.put(user, key, { type: "image/jpeg", bytes: Buffer.from([2]) })), "missing");
});

test("account deletion waits for an in-flight upload across API instances", async () => {
  const user = await writer();
  const id = randomUUID();
  const store = memoryPictureStore();
  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const upload = pictures.save(user, id, "full", { type: "image/jpeg", bytes: 1, preview: null }, async (key) => {
    entered();
    await blocked;
    await store.put(user, key, { type: "image/jpeg", bytes: Buffer.from([1]) });
  });
  await started;
  let deleted = false;
  const deletion = pgPicturesRepo(db).deleteAccount(user, async () => {
    deleted = true;
    await store.deleteAll(user);
    await db.query("delete from auth.users where id = $1", [user]);
  });
  assert.equal(deleted, false);
  release();
  assert.equal(await upload, "saved");
  await deletion;
  assert.equal(await pictures.key(user, id, "full"), null);
  assert.equal(deleted, true);
});

test("a lost database response after commit does not authorize cleanup of the active file", async () => {
  const user = await writer();
  const id = randomUUID();
  const store = memoryPictureStore();
  const bytes = Buffer.from([1, 2]);
  const save = () => pictures.save(user, id, "full", { type: "image/jpeg", bytes: bytes.length, preview: null },
    (key) => store.put(user, key, { type: "image/jpeg", bytes }));
  await save();
  const first = (await pictures.key(user, id, "full"))!;
  await assert.rejects(async () => {
    await save();
    throw new Error("commit response lost");
  });
  const active = (await pictures.key(user, id, "full"))!;
  assert.notEqual(active, first);
  await pictures.cleanup(store, new Date(Date.now() + 1000));
  assert.equal(await store.get(user, first), null);
  assert.deepEqual((await store.get(user, active))?.bytes, bytes);
});

test("the private storage accepts immutable keys and cleanup removes only retired objects", async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const user = await writer();
  const id = randomUUID();
  const store = supabasePictureStore(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
  const save = () => pictures.save(user, id, "full", { type: "image/jpeg", bytes: bytes.length, preview: null },
    (key) => store.put(user, key, { type: "image/jpeg", bytes }));
  assert.equal(await save(), "saved");
  const first = (await pictures.key(user, id, "full"))!;
  assert.equal(await save(), "saved");
  const active = (await pictures.key(user, id, "full"))!;
  assert.notEqual(active, first);
  assert.deepEqual((await store.get(user, active))?.bytes, bytes);
  await pictures.cleanup(store, new Date(Date.now() + 1000));
  assert.equal(await store.get(user, first), null);
  assert.deepEqual((await store.get(user, active))?.bytes, bytes);
  await store.deleteAll(user);
});

test("small-copy quota counts stored files across concurrent API instances", async (t) => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip("Local storage configuration is required");
    return;
  }
  const user = await writer();
  const store = supabasePictureStore(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
  const firstRepo = pgPicturesRepo(db, 12);
  const secondRepo = pgPicturesRepo(db, 12);
  const meta = { type: "image/jpeg" as const, bytes: 5, preview: null };
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
  try {
    for (const id of [first, second, third]) await pictures.add(user, id, meta);
    const save = (repo: typeof firstRepo, id: string) =>
      repo.save(user, id, "small", meta, (key) => store.put(user, key, { type: meta.type, bytes }));
    assert.equal(await save(firstRepo, first), "saved");
    assert.deepEqual((await Promise.all([save(firstRepo, second), save(secondRepo, third)])).sort(), ["full", "saved"]);
    assert.equal(await save(firstRepo, first), "saved");
  } finally {
    await store.deleteAll(user);
  }
});

test("small-copy quota counts fixed-path copies already in storage", async (t) => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip("Local storage configuration is required");
    return;
  }
  const user = await writer();
  const [legacy, next] = [randomUUID(), randomUUID()];
  const store = supabasePictureStore(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const repo = pgPicturesRepo(db, 7);
  const meta = { type: "image/jpeg" as const, bytes: 5, preview: null };
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
  try {
    await pictures.add(user, legacy, meta);
    await pictures.add(user, next, meta);
    await store.put(user, `${legacy}-small`, { type: meta.type, bytes });
    assert.equal(await repo.save(user, next, "small", meta, async () => {
      throw new Error("An upload over the quota must not start");
    }), "full");
  } finally {
    await store.deleteAll(user);
  }
});

test("small-copy quota fails closed when an active object is missing", async () => {
  const user = await writer();
  const [missing, next] = [randomUUID(), randomUUID()];
  const meta = { type: "image/jpeg" as const, bytes: 5, preview: null };
  await pictures.add(user, missing, meta);
  await pictures.add(user, next, meta);
  assert.equal(await pictures.save(user, missing, "small", meta, async () => {}), "saved");
  await assert.rejects(pictures.save(user, next, "small", meta, async () => {}), /Picture size is unavailable/);
});

test("backlog counts retired storage without counting the active picture", async (t) => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    t.skip("Local storage configuration is required");
    return;
  }
  const user = await writer();
  const id = randomUUID();
  const store = supabasePictureStore(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
  const meta = { type: "image/jpeg" as const, bytes: bytes.length, preview: null };
  const save = () => pictures.save(user, id, "full", meta, (key) => store.put(user, key, { type: meta.type, bytes }));
  try {
    const before = await pictureBacklog(db);
    assert.equal(await save(), "saved");
    assert.equal((await pictureBacklog(db)).files, before.files);
    assert.equal(await save(), "saved");
    const queued = await pictureBacklog(db);
    assert.equal(queued.files, before.files + 1);
    assert.equal(queued.bytes, before.bytes + bytes.length);
    await pictures.cleanup(store, new Date(Date.now() + 1000));
    assert.ok((await pictureBacklog(db)).files <= before.files);
    assert.deepEqual((await store.get(user, (await pictures.key(user, id, "full"))!))?.bytes, bytes);
  } finally {
    await store.deleteAll(user);
  }
});
