import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../app.js";
import type { VerifyToken } from "../auth.js";
import type { PiecesRepo } from "../pieces/repo.js";
import { PICTURE_MAX_BYTES, PICTURE_SPACE_BYTES, SMALL_MAX_BYTES, sniffPicture } from "./routes.js";
import { memoryPicturesRepo, SMALL_SPACE_BYTES, type PictureUse } from "./repo.js";
import { memoryRelatedRepo } from "../related/repo.js";
import { memoryPictureStore } from "./store.js";

const ASHA = "11111111-1111-4111-8111-111111111111";
const RAVI = "22222222-2222-4222-8222-222222222222";

const verify: VerifyToken = async (token) => {
  if (!token.startsWith("token-")) throw new Error("bad token");
  return { userId: token.slice("token-".length) };
};

// Picture routes never touch pieces.
const noPieces = {} as PiecesRepo;

// The first bytes are what count: a JPEG starts FF D8 FF, a WebP "RIFF....WEBP".
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(64, 2)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

async function setup(uses = new Map<string, PictureUse[]>()) {
  const pictures = memoryPicturesRepo(uses);
  const app = await buildApp({ repo: noPieces, related: memoryRelatedRepo(noPieces), pictures: { store: memoryPictureStore(), repo: pictures }, verify });
  const as = (userId: string, type = "image/jpeg") => ({ authorization: `Bearer token-${userId}`, "content-type": type });
  return { app, as, pictures };
}

test("pictures are recognised by their bytes, not by what the request claims", () => {
  assert.equal(sniffPicture(JPEG), "image/jpeg");
  assert.equal(sniffPicture(WEBP), "image/webp");
  assert.equal(sniffPicture(PNG), null);
  assert.equal(sniffPicture(Buffer.alloc(0)), null);
});

test("every pictures route needs a valid token", async () => {
  const { app } = await setup();
  const id = randomUUID();
  const put = await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: { "content-type": "image/jpeg" }, payload: JPEG });
  assert.equal(put.statusCode, 401);
  const get = await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: { authorization: "Bearer nope" } });
  assert.equal(get.statusCode, 401);
});

test("a writer uploads a picture and reads it back", async () => {
  const { app, as } = await setup();
  const id = randomUUID();
  const put = await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA, "image/webp"), payload: WEBP });
  assert.equal(put.statusCode, 204);

  const get = await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) });
  assert.equal(get.statusCode, 200);
  assert.equal(get.headers["content-type"], "image/webp");
  assert.match(String(get.headers["cache-control"]), /^private/);
  assert.deepEqual(get.rawPayload, WEBP);

  // A retried upload with the same id simply replaces it.
  const again = await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA, "image/webp"), payload: WEBP });
  assert.equal(again.statusCode, 204);
});

test("a writer can neither read nor overwrite another writer's picture", async () => {
  const { app, as } = await setup();
  const id = randomUUID();
  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: JPEG });

  const peek = await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(RAVI) });
  assert.equal(peek.statusCode, 404);

  // Ravi's upload with the same id lands in Ravi's own folder; Asha's picture is untouched.
  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(RAVI, "image/webp"), payload: WEBP });
  const mine = await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) });
  assert.deepEqual(mine.rawPayload, JPEG);
});

test("only JPEG and WebP are kept, and never too large", async () => {
  const { app, as } = await setup();
  const id = randomUUID();
  // Claims to be a JPEG, but is a PNG.
  const lying = await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: PNG });
  assert.equal(lying.statusCode, 415);
  const png = await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA, "image/png"), payload: PNG });
  assert.equal(png.statusCode, 415);
  const huge = Buffer.concat([JPEG, Buffer.alloc(PICTURE_MAX_BYTES)]);
  const big = await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: huge });
  assert.equal(big.statusCode, 413);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 404);
});

test("a picture address that isn't an id finds nothing", async () => {
  const { app, as } = await setup();
  const res = await app.inject({ method: "GET", url: "/api/pictures/..%2Fsomeone-else", headers: as(ASHA) });
  assert.equal(res.statusCode, 404);
});

test("the Pictures page lists the writer's own pictures, newest first, with the space they take", async () => {
  const { app, as } = await setup();
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  await app.inject({ method: "PUT", url: `/api/pictures/${a}`, headers: as(ASHA), payload: JPEG });
  await app.inject({ method: "PUT", url: `/api/pictures/${b}`, headers: as(ASHA, "image/webp"), payload: WEBP });
  await app.inject({ method: "PUT", url: `/api/pictures/${c}`, headers: as(RAVI), payload: JPEG });

  const list = await app.inject({ method: "GET", url: "/api/pictures", headers: as(ASHA) });
  assert.equal(list.statusCode, 200);
  const body = list.json();
  assert.deepEqual(body.items.map((item: { id: string }) => item.id), [b, a]);
  assert.equal(body.totalBytes, JPEG.length + WEBP.length);
  assert.equal(body.items[0].type, "image/webp");
});

test("deleting a picture removes it for good; another writer can't delete it", async () => {
  const id = randomUUID();
  const piece = randomUUID();
  const uses = new Map([[`${ASHA}/${id}`, [{ id: piece, title: null, text: "\nRain on the tin roof,\nthe whole house" }]]]);
  const { app, as } = await setup(uses);
  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: JPEG });

  const used = await app.inject({ method: "GET", url: `/api/pictures/${id}/uses`, headers: as(ASHA) });
  assert.deepEqual(used.json(), { items: [{ id: piece, title: null, firstLine: "Rain on the tin roof," }] });
  assert.deepEqual((await app.inject({ method: "GET", url: `/api/pictures/${id}/uses`, headers: as(RAVI) })).json(), { items: [] });

  const theirs = await app.inject({ method: "DELETE", url: `/api/pictures/${id}`, headers: as(RAVI) });
  assert.equal(theirs.statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 200);

  const mine = await app.inject({ method: "DELETE", url: `/api/pictures/${id}`, headers: as(ASHA) });
  assert.equal(mine.statusCode, 204);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 404);
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/pictures", headers: as(ASHA) })).json().items, []);
  assert.equal((await app.inject({ method: "DELETE", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 404);
});

test("a picture has a small copy for grids and a tiny preview in the list; delete removes both", async () => {
  const { app, as } = await setup();
  const id = randomUUID();
  const preview = "data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
  // A small copy comes after its picture: alone it would take space nobody can see or delete.
  const early = await app.inject({ method: "PUT", url: `/api/pictures/${id}?size=small`, headers: as(ASHA, "image/webp"), payload: WEBP });
  assert.equal(early.statusCode, 404);

  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: { ...as(ASHA), "ink-picture-preview": preview }, payload: JPEG });
  const small = await app.inject({ method: "PUT", url: `/api/pictures/${id}?size=small`, headers: as(ASHA, "image/webp"), payload: WEBP });
  assert.equal(small.statusCode, 204);
  // Another writer can't add a small copy to it.
  assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${id}?size=small`, headers: as(RAVI, "image/webp"), payload: WEBP })).statusCode, 404);
  const list = (await app.inject({ method: "GET", url: "/api/pictures", headers: as(ASHA) })).json();
  assert.equal(list.items[0].preview, preview);
  assert.equal(list.totalBytes, JPEG.length);

  const got = await app.inject({ method: "GET", url: `/api/pictures/${id}?size=small`, headers: as(ASHA) });
  assert.deepEqual(got.rawPayload, WEBP);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}?size=small`, headers: as(RAVI) })).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}?size=huge`, headers: as(ASHA) })).statusCode, 404);

  await app.inject({ method: "DELETE", url: `/api/pictures/${id}`, headers: as(ASHA) });
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}?size=small`, headers: as(ASHA) })).statusCode, 404);
});

test("a preview that isn't a short picture data URL is ignored", async () => {
  const { app, as } = await setup();
  const put = (id: string, preview: string) =>
    app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: { ...as(ASHA), "ink-picture-preview": preview }, payload: JPEG });
  await put(randomUUID(), "javascript:alert(1)");
  await put(randomUUID(), `data:image/webp;base64,${"A".repeat(5000)}`);
  const items = (await app.inject({ method: "GET", url: "/api/pictures", headers: as(ASHA) })).json().items;
  assert.deepEqual(items.map((item: { preview: string | null }) => item.preview), [null, null]);
});

test("a small copy is never large", async () => {
  const { app, as } = await setup();
  const id = randomUUID();
  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: JPEG });
  const big = await app.inject({ method: "PUT", url: `/api/pictures/${id}?size=small`, headers: as(ASHA), payload: Buffer.concat([JPEG, Buffer.alloc(SMALL_MAX_BYTES)]) });
  assert.equal(big.statusCode, 413);
});

test("small picture space is separate and protected against concurrent uploads", async () => {
  const pictures = memoryPicturesRepo();
  const store = memoryPictureStore();
  const fixed = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  const picture = { type: "image/jpeg" as const, bytes: 1, preview: null };
  await pictures.add(ASHA, fixed, picture);
  await pictures.add(ASHA, first, picture);
  await pictures.add(ASHA, second, picture);
  assert.equal(await pictures.save(ASHA, fixed, "small", { ...picture, bytes: SMALL_SPACE_BYTES - JPEG.length }, async () => {}), "saved");
  const app = await buildApp({ repo: noPieces, related: memoryRelatedRepo(noPieces), pictures: { store, repo: pictures }, verify });
  const headers = { authorization: `Bearer token-${ASHA}`, "content-type": "image/jpeg" };
  try {
    const answers = await Promise.all([first, second].map((id) =>
      app.inject({ method: "PUT", url: `/api/pictures/${id}?size=small`, headers, payload: JPEG })
    ));
    assert.deepEqual(answers.map((response) => response.statusCode).sort(), [204, 413]);
    assert.equal(answers.find((response) => response.statusCode === 413)?.json().error, "picture_space_full");
  } finally {
    await app.close();
  }
});

test("a writer's pictures fit in their space; replacing one counts it once", async () => {
  const { app, as, pictures } = await setup();
  const kept = randomUUID();
  await pictures.add(ASHA, kept, { type: "image/jpeg", bytes: PICTURE_SPACE_BYTES - JPEG.length, preview: null });

  const full = await app.inject({ method: "PUT", url: `/api/pictures/${randomUUID()}`, headers: as(ASHA), payload: JPEG });
  assert.equal(full.statusCode, 204);
  const over = await app.inject({ method: "PUT", url: `/api/pictures/${randomUUID()}`, headers: as(ASHA), payload: JPEG });
  assert.equal(over.statusCode, 413);
  assert.equal(over.json().error, "picture_space_full");
  // Another writer's space is their own.
  assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${randomUUID()}`, headers: as(RAVI), payload: JPEG })).statusCode, 204);
});

test("uploads are limited per writer per minute", async () => {
  const { app, as } = await setup();
  const codes: number[] = [];
  for (let i = 0; i < 31; i++) {
    codes.push((await app.inject({ method: "PUT", url: `/api/pictures/${randomUUID()}`, headers: as(ASHA), payload: JPEG })).statusCode);
  }
  assert.equal(codes.filter((c) => c === 204).length, 30);
  assert.equal(codes.at(-1), 429);
  assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${randomUUID()}`, headers: as(RAVI), payload: JPEG })).statusCode, 204);
});

test("deletion hides a picture even while storage cleanup is unavailable", async () => {
  const id = randomUUID();
  const piece = randomUUID();
  const uses = new Map([[`${ASHA}/${id}`, [{ id: piece, title: null, text: "Rain on the tin roof" }]]]);
  const store = memoryPictureStore();
  let storageDown = true;
  const flaky = {
    ...store,
    deleteKey: async (userId: string, pictureId: string) => {
      if (storageDown) throw new Error("Storage could not delete the picture (503)");
      await store.deleteKey(userId, pictureId);
    }
  };
  const pictures = memoryPicturesRepo(uses);
  const app = await buildApp({ repo: noPieces, related: memoryRelatedRepo(noPieces), pictures: { store: flaky, repo: pictures }, verify });
  const as = (userId: string) => ({ authorization: `Bearer token-${userId}`, "content-type": "image/jpeg" });
  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: JPEG });
  const activeKey = (await pictures.key(ASHA, id, "full"))!;

  assert.equal((await app.inject({ method: "DELETE", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 204);
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/pictures", headers: as(ASHA) })).json().items, []);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 404);
  await assert.rejects(pictures.cleanup(flaky, new Date(Date.now() + 1000)));
  assert.ok(await store.get(ASHA, activeKey));

  storageDown = false;
  assert.ok(await pictures.cleanup(flaky, new Date(Date.now() + 1000)) > 0);
  assert.equal((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) })).statusCode, 404);
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/pictures", headers: as(ASHA) })).json().items, []);
});

test("a failed picture replacement leaves the active file untouched", async () => {
  const id = randomUUID();
  const store = memoryPictureStore();
  const pictures = memoryPicturesRepo();
  let fail = false;
  const repo = {
    ...pictures,
    save: async (...args: Parameters<typeof pictures.save>) => {
      if (fail) throw new Error("Database unavailable");
      return pictures.save(...args);
    }
  };
  const app = await buildApp({ repo: noPieces, related: memoryRelatedRepo(noPieces), pictures: { store, repo }, verify });
  const headers = { authorization: `Bearer token-${ASHA}`, "content-type": "image/jpeg" };
  try {
    assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers, payload: JPEG })).statusCode, 204);
    fail = true;
    assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers, payload: WEBP })).statusCode, 500);
    assert.deepEqual((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers })).rawPayload, JPEG);
  } finally {
    await app.close();
  }
});

test("a failed replacement preserves the original even if storage fails after the upload", async () => {
  const id = randomUUID();
  const storage = memoryPictureStore();
  const pictures = memoryPicturesRepo();
  let databaseDown = false;
  let uploads = 0;
  const store = {
    ...storage,
    put: async (...args: Parameters<typeof storage.put>) => {
      uploads += 1;
      if (uploads > 2) throw new Error("Storage unavailable");
      await storage.put(...args);
    }
  };
  const repo = {
    ...pictures,
    save: async (...args: Parameters<typeof pictures.save>) => {
      if (databaseDown) throw new Error("Database unavailable");
      return pictures.save(...args);
    }
  };
  const app = await buildApp({ repo: noPieces, related: memoryRelatedRepo(noPieces), pictures: { store, repo }, verify });
  const headers = { authorization: `Bearer token-${ASHA}`, "content-type": "image/jpeg" };
  try {
    assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers, payload: JPEG })).statusCode, 204);
    databaseDown = true;
    assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers, payload: WEBP })).statusCode, 500);
    assert.deepEqual((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers })).rawPayload, JPEG);
  } finally {
    await app.close();
  }
});

test("an uncertain database result never leaves picture metadata and bytes inconsistent", async () => {
  const id = randomUUID();
  const store = memoryPictureStore();
  const pictures = memoryPicturesRepo();
  let loseResponse = false;
  const repo = {
    ...pictures,
    save: async (...args: Parameters<typeof pictures.save>) => {
      const result = await pictures.save(...args);
      if (loseResponse) throw new Error("Database response lost");
      return result;
    }
  };
  const app = await buildApp({ repo: noPieces, related: memoryRelatedRepo(noPieces), pictures: { store, repo }, verify });
  const headers = { authorization: `Bearer token-${ASHA}`, "content-type": "image/jpeg" };
  try {
    assert.equal((await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers, payload: JPEG })).statusCode, 204);
    loseResponse = true;
    await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers, payload: WEBP });
    const list = (await app.inject({ method: "GET", url: "/api/pictures", headers })).json();
    const got = await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers });
    assert.equal(got.statusCode, 200);
    assert.equal(got.headers["content-type"], list.items[0].type);
    assert.equal(got.rawPayload.length, list.items[0].bytes);
  } finally {
    await app.close();
  }
});

test("another writer's delete never touches the files", async () => {
  const { app, as } = await setup();
  const id = randomUUID();
  await app.inject({ method: "PUT", url: `/api/pictures/${id}`, headers: as(ASHA), payload: JPEG });
  assert.equal((await app.inject({ method: "DELETE", url: `/api/pictures/${id}`, headers: as(RAVI) })).statusCode, 404);
  assert.deepEqual((await app.inject({ method: "GET", url: `/api/pictures/${id}`, headers: as(ASHA) })).rawPayload, JPEG);
});
