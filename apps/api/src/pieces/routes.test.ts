import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { fromBase64, toBase64, type Piece, type PieceVersion } from "@ink/schemas";
import * as Y from "yjs";
import { buildApp } from "../app.js";
import { memoryPicturesRepo } from "../pictures/repo.js";
import { memoryRelatedRepo } from "../related/repo.js";
import { memoryPictureStore } from "../pictures/store.js";
import { memoryAccountRepo } from "../account/repo.js";
import { memoryMailer } from "../account/mail.js";
import { memoryExportRepo } from "../export/repo.js";
import { openApiDocument } from "../docs.js";
import { withLiveSession, type VerifyToken } from "../auth.js";
import { fakeEmbeddingProvider } from "../embeddings/fake.js";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import type { EmbeddingQueue } from "../embeddings/queue.js";
import { memoryMeaningRepo } from "../search/meaning.js";
import { isLoose, searchText, searchWords } from "./fold.js";
import { applyRestoredVersion, mergeYdoc } from "./merge.js";
import { hasVersionableContent, versionContentHash } from "./versions.js";
import type { PiecesRepo } from "./repo.js";
import { decodeCursor, encodeCursor } from "./routes.js";
import type { MemoryEngine, SemanticMatch } from "../memory/runtime.js";

const ASHA = "11111111-1111-4111-8111-111111111111";
const RAVI = "22222222-2222-4222-8222-222222222222";

// Tokens in these tests are "token-<userId>".
const verify: VerifyToken = async (token) => {
  if (!token.startsWith("token-")) throw new Error("bad token");
  return { userId: token.slice("token-".length) };
};

type Row = Omit<Piece, "content" | "text"> & { userId: string; ydoc: Uint8Array; content: Piece["content"]; text: string };

function memoryRepo(): PiecesRepo {
  const rows = new Map<string, Row>();
  const versions = new Map<string, Array<PieceVersion & { userId: string; contentHash: string }>>();
  const deleted = new Set<string>();
  let clock = Date.parse("2026-09-27T10:00:00.000Z");
  const tick = () => new Date((clock += 1000)).toISOString();
  const strip = ({ userId: _u, ydoc: _y, ...piece }: Row): Piece => piece;
  const summary = ({ content: _content, ...rest }: Piece) => rest;
  const saveSnapshot = (row: Row, reason: PieceVersion["reason"]) => {
    if (!hasVersionableContent(row.title, row.text, row.content)) return;
    const contentHash = versionContentHash(row.title, row.content);
    const list = versions.get(row.id) ?? [];
    if (list[0]?.contentHash === contentHash) return;
    list.unshift({
      id: randomUUID(),
      userId: row.userId,
      title: row.title,
      content: structuredClone(row.content),
      text: row.text,
      reason,
      createdAt: tick(),
      contentHash
    });
    versions.set(row.id, list.slice(0, 30));
  };

  return {
    async sync(userId, id, request) {
      if (deleted.has(id)) return null;
      let row = rows.get(id);
      if (!row && request.update) {
        const now = tick();
        row = {
          id, userId, title: null, content: { type: "doc" }, text: "", status: "draft", language: null, style: null,
          isFragment: false, includeInMemory: true, createdAt: now, updatedAt: now, ydoc: new Uint8Array()
        };
        rows.set(id, row);
      }
      if (!row || row.userId !== userId) return null;
      const merged = mergeYdoc(row.ydoc, request.update, request.stateVector);
      if (request.update) {
        Object.assign(row, { ydoc: merged.state, content: merged.content, text: merged.text, status: "draft", ...merged.meta });
        row.updatedAt = tick();
      }
      return { piece: summary(strip(row)), update: merged.diff, stateVector: merged.stateVector };
    },
    async list(userId, { limit, after }) {
      const mine = [...rows.values()]
        .filter((row) => row.userId === userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
        .filter((row) => !after || row.updatedAt < after.updatedAt || (row.updatedAt === after.updatedAt && row.id < after.id));
      const page = mine.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: page.map((row) => summary(strip(row))),
        next: mine.length > limit && last ? { updatedAt: last.updatedAt, id: last.id } : null
      };
    },
    async get(userId, id) {
      const row = rows.get(id);
      return row && row.userId === userId ? strip(row) : null;
    },
    async library(userId) {
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .map((row) => summary(strip(row)));
    },
    // Matches the way the database does: every word in one of the two copies.
    async search(userId, words, limit) {
      const all = (list: string[], stored: string) => list.length > 0 && list.every((w) => w && stored.includes(w));
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .filter((row) => {
          const loose = isLoose(row.language);
          const stored = searchText(row.title, row.text, loose);
          return all(words.even, stored) || (loose && all(words.latin, stored));
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map((row) => summary(strip(row)));
    },
    async nearPool(userId, limit) {
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map((row) => summary(strip(row)));
    },
    async remove(userId, id) {
      const row = rows.get(id);
      if (!row || row.userId !== userId) return false;
      rows.delete(id);
      versions.delete(id);
      deleted.add(id);
      return true;
    },
    async update(userId, id, patch) {
      const row = rows.get(id);
      if (!row || row.userId !== userId) return null;
      // Flags only: the title is part of the document and changes by syncing.
      const next: Row = { ...row, ...patch, updatedAt: row.updatedAt };
      rows.set(id, next);
      if (patch.status === "finished") saveSnapshot(next, "finished");
      return strip(next);
    },
    async listVersions(userId, pieceId) {
      const row = rows.get(pieceId);
      if (!row || row.userId !== userId) return null;
      return (versions.get(pieceId) ?? [])
        .filter((v) => v.userId === userId)
        .map(({ userId: _u, contentHash: _h, ...v }) => v);
    },
    async snapshotVersion(userId, pieceId) {
      const row = rows.get(pieceId);
      if (!row || row.userId !== userId) return false;
      saveSnapshot(row, "pre_restore");
      return true;
    },
    async restoreVersion(userId, pieceId, versionId, clientVector = new Uint8Array([0])) {
      const row = rows.get(pieceId);
      if (!row || row.userId !== userId) return null;
      const target = (versions.get(pieceId) ?? []).find((v) => v.id === versionId && v.userId === userId);
      if (!target) return null;
      saveSnapshot(row, "pre_restore");
      const merged = applyRestoredVersion(row.ydoc, target.content, target.title, new Set(), clientVector);
      Object.assign(row, {
        ydoc: merged.state,
        content: merged.content,
        text: merged.text,
        status: "draft",
        ...merged.meta,
        updatedAt: tick()
      });
      return { piece: summary(strip(row)), update: merged.diff, stateVector: merged.stateVector };
    }
  };
}

// A device: a Yjs document shaped the way the editor stores a piece (stanza = paragraph,
// line break inside it = hardBreak).
function device() {
  const ydoc = new Y.Doc();
  const fragment = ydoc.getXmlFragment("default");
  return {
    ydoc,
    write(...stanzas: string[][]) {
      for (const lines of stanzas) {
        // Attach each part to the document before filling it, as the editor's binding does.
        const p = new Y.XmlElement("paragraph");
        fragment.push([p]);
        lines.forEach((line, i) => {
          if (i > 0) p.push([new Y.XmlElement("hardBreak")]);
          const t = new Y.XmlText();
          p.push([t]);
          t.insert(0, line);
        });
      }
    },
    // The piece's settings live in the document too.
    setMeta(values: { title?: string | null; language?: string }) {
      const meta = ydoc.getMap("meta");
      for (const [key, value] of Object.entries(values)) {
        if (value === null) meta.delete(key);
        else meta.set(key, value);
      }
    },
    // Adds a line at the end of the first stanza.
    append(text: string) {
      const first = fragment.get(0) as Y.XmlElement;
      const last = first.get(first.length - 1) as Y.XmlText;
      last.insert(last.length, text);
    },
    text: () => (fragment.toArray() as Y.XmlElement[]).map((p) => p.toString().replace(/<[^>]+>/g, "")).join("\n")
  };
}
type Device = ReturnType<typeof device>;

test("target search blends once, validates source excerpts and keeps private word fallback", async () => {
  const repo = memoryRepo();
  const add = async (userId: string, text: string) => {
    const client = device(), id = randomUUID();
    client.write([text]);
    await repo.sync(userId, id, { update: Y.encodeStateAsUpdate(client.ydoc), stateVector: new Uint8Array([0]) });
    await repo.update(userId, id, { status: "finished" });
    return (await repo.get(userId, id))!;
  };
  const lexical = await add(ASHA, "remembered words beside a river");
  const meaning = await add(ASHA, "Synthetic source\nदूर बहती नदी");
  const foreign = await add(RAVI, "Synthetic foreign private passage");
  const match = (piece: Piece): SemanticMatch => ({
    piece, evidence: { pieceId: piece.id, revision: "1", start: 0, end: piece.text.length, text: piece.text, similarity: 0.99 }
  });
  let results = [match(meaning), match(lexical), match(foreign)], calls = 0, broken = false;
  const memory: MemoryEngine = {
    fusion: { lexicalWeight: 1, semanticWeight: 2, rankOffset: 10, semanticMinimum: 0.9 },
    search: async (userId) => {
      assert.equal(userId, ASHA);
      calls++;
      if (broken) throw new Error("private payload");
      return results;
    },
    related: async () => null, noticed: async () => null,
    processPiece: async () => { throw new Error("reads must not index"); },
    findStale: async () => []
  };
  const app = await buildApp({
    repo, related: memoryRelatedRepo(repo), pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() }, verify, memory
  });
  try {
    const url = "/api/search?q=remembered";
    const headers = { authorization: `Bearer token-${ASHA}` };
    assert.equal((await app.inject({ method: "GET", url })).statusCode, 401);
    assert.equal(calls, 0);
    const words = await app.inject({ method: "GET", url: `${url}&part=words`, headers });
    assert.deepEqual(words.json().items.map((row: { id: string }) => row.id), [lexical.id]);
    assert.equal(calls, 0);
    const response = await app.inject({ method: "GET", url, headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    const blended = response.json().blended;
    assert.equal(blended.length, 2);
    assert.equal(new Set(blended.map((row: { id: string }) => row.id)).size, 2);
    assert.ok(!response.body.includes(foreign.text));
    assert.equal(blended.find((row: { id: string }) => row.id === meaning.id).firstLine.text, meaning.text);
    results = [{ ...match(meaning), evidence: { ...match(meaning).evidence, text: "not the source" } }];
    assert.deepEqual((await app.inject({ method: "GET", url, headers })).json().blended.map((row: { id: string }) => row.id), [lexical.id]);
    await repo.update(ASHA, meaning.id, { includeInMemory: false });
    results = [match(meaning)];
    assert.deepEqual((await app.inject({ method: "GET", url, headers })).json().close, []);
    broken = true;
    const fallback = await app.inject({ method: "GET", url, headers });
    assert.deepEqual(fallback.json().blended.map((row: { id: string }) => row.id), [lexical.id]);
    assert.ok(!fallback.body.includes("private payload"));
  } finally {
    await app.close();
  }
});

async function setup(repo: PiecesRepo = memoryRepo(), embedder: EmbeddingProvider = fakeEmbeddingProvider(), queue?: EmbeddingQueue) {
  const queued: string[] = [];
  const embeddings = queue ?? { enqueue: async (id: string) => void queued.push(id), stop: async () => {} };
  const meaning = { repo: memoryMeaningRepo(repo, embedder), embedder };
  const app = await buildApp({ repo, related: memoryRelatedRepo(repo), pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() }, verify, embeddings, meaning });
  const as = (userId: string) => ({ authorization: `Bearer token-${userId}` });
  return { app, as, queued };
}

test("every pieces route needs a valid token", async () => {
  const { app } = await setup();
  const missing = await app.inject({ method: "GET", url: "/api/pieces" });
  assert.equal(missing.statusCode, 401);
  const bad = await app.inject({ method: "GET", url: "/api/pieces", headers: { authorization: "Bearer nope" } });
  assert.equal(bad.statusCode, 401);
  const sessionMissing = await app.inject({ method: "GET", url: "/api/session" });
  assert.equal(sessionMissing.statusCode, 401);
  const sessionOk = await app.inject({ method: "GET", url: "/api/session", headers: { authorization: `Bearer token-${ASHA}` } });
  assert.equal(sessionOk.statusCode, 204);
  const health = await app.inject({ method: "GET", url: "/health" });
  assert.equal(health.statusCode, 200);
});

test("the log never keeps what the writer searched for", async () => {
  const lines: string[] = [];
  const repo = memoryRepo();
  const app = await buildApp({
    repo, related: memoryRelatedRepo(repo), pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() }, verify,
    logger: { write: (line) => void lines.push(line) }
  });
  const res = await app.inject({ method: "GET", url: "/api/search?q=missing%20you", headers: { authorization: `Bearer token-${ASHA}` } });
  assert.equal(res.statusCode, 200);
  const log = lines.join("");
  assert.match(log, /"url":"\/api\/search"/);
  assert.doesNotMatch(log, /missing/);
});

type App = Awaited<ReturnType<typeof setup>>;

// What a device does: send what changed since it last heard from the server, apply the answer.
async function syncFrom({ app, as }: App, user: string, id: string, d: Device, known: Uint8Array | null, extra: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: "POST",
    url: `/api/pieces/${id}/sync`,
    headers: as(user),
    payload: { update: toBase64(Y.encodeStateAsUpdate(d.ydoc, known ?? undefined)), stateVector: toBase64(Y.encodeStateVector(d.ydoc)), ...extra }
  });
  if (res.statusCode === 200) {
    const body = res.json();
    Y.applyUpdate(d.ydoc, fromBase64(body.update));
    return { res, body, known: fromBase64(body.stateVector) };
  }
  return { res, body: res.json(), known };
}

test("the first sync creates the piece and derives plain text", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const d = device();
  d.write(["पिता के हाथों में", "लोहे की गंध थी,"], ["और सर्दियों में"]);
  d.setMeta({ language: "hi" });
  const { res } = await syncFrom(ctx, ASHA, id, d, null);
  assert.equal(res.statusCode, 200);
  const { piece } = res.json();
  assert.equal(piece.id, id);
  assert.equal(piece.text, "पिता के हाथों में\nलोहे की गंध थी,\n\nऔर सर्दियों में");
  assert.equal(piece.language, "hi");
  assert.equal(piece.status, "draft");

  const got = await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) });
  assert.deepEqual(got.json().content.content[0].content.map((n: { type: string }) => n.type), ["text", "hardBreak", "text"]);
});

test("a stalled embedding queue does not block saving or reading", async () => {
  let queued = false;
  const queue: EmbeddingQueue = {
    enqueue: async () => { queued = true; await new Promise<void>(() => {}); },
    stop: async () => {}
  };
  const ctx = await setup(memoryRepo(), fakeEmbeddingProvider(), queue);
  const id = randomUUID();
  const d = device();
  d.write(["A synthetic line"]);
  try {
    const { res } = await syncFrom(ctx, ASHA, id, d, null);
    assert.equal(res.statusCode, 200);
    assert.equal(queued, true);
    const got = await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) });
    assert.equal(got.statusCode, 200);
    assert.equal(got.json().text, "A synthetic line");
  } finally {
    await ctx.app.close();
  }
});

test("word search stays available when the embedder rejects work", async () => {
  const embedder: EmbeddingProvider = {
    model: "unavailable",
    embed: async () => { throw new Error("synthetic capacity failure"); }
  };
  const ctx = await setup(memoryRepo(), embedder);
  const id = randomUUID();
  const d = device();
  d.write(["A synthetic river at dusk"]);
  try {
    assert.equal((await syncFrom(ctx, ASHA, id, d, null)).res.statusCode, 200);
    const result = await ctx.app.inject({ method: "GET", url: "/api/search?q=river", headers: ctx.as(ASHA) });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.json().items.map((item: { id: string }) => item.id), [id]);
    assert.deepEqual(result.json().close, []);
    const other = await ctx.app.inject({ method: "GET", url: "/api/search?q=river", headers: ctx.as(RAVI) });
    assert.equal(other.statusCode, 200);
    assert.deepEqual(other.json().items, []);
    assert.deepEqual(other.json().close, []);
  } finally {
    await ctx.app.close();
  }
});

test("two devices that both wrote keep both, nothing is overwritten", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const laptop = device();
  laptop.write(["The kettle clicks off"]);
  let laptopKnown = (await syncFrom(ctx, ASHA, id, laptop, null)).known;

  // The phone opens the piece: syncing with nothing brings everything.
  const phone = device();
  const opened = await ctx.app.inject({
    method: "POST",
    url: `/api/pieces/${id}/sync`,
    headers: ctx.as(ASHA),
    payload: { stateVector: toBase64(Y.encodeStateVector(phone.ydoc)) }
  });
  Y.applyUpdate(phone.ydoc, fromBase64(opened.json().update));
  assert.equal(phone.text(), "The kettle clicks off");
  let phoneKnown: Uint8Array | null = fromBase64(opened.json().stateVector);

  // Both write, the laptop is the forgotten one that saves last.
  phone.write(["from the phone"]);
  laptop.append(" and for a second");
  phoneKnown = (await syncFrom(ctx, ASHA, id, phone, phoneKnown)).known;
  laptopKnown = (await syncFrom(ctx, ASHA, id, laptop, laptopKnown)).known;
  await syncFrom(ctx, ASHA, id, phone, phoneKnown);

  const stored = (await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) })).json();
  assert.ok(stored.text.includes("and for a second"));
  assert.ok(stored.text.includes("from the phone"));
  assert.equal(laptop.text(), phone.text());
});

test("sending the same change again changes nothing", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const d = device();
  d.write(["one stanza"]);
  const first = await syncFrom(ctx, ASHA, id, d, null);
  const again = await syncFrom(ctx, ASHA, id, d, null);
  const third = await syncFrom(ctx, ASHA, id, d, null);
  assert.equal(first.body.piece.text, "one stanza");
  assert.equal(again.body.piece.text, "one stanza");
  assert.equal(third.body.piece.text, "one stanza");
});

test("a writer can neither read nor write into another writer's piece", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const mine = device();
  mine.write(["private"]);
  await syncFrom(ctx, ASHA, id, mine, null);

  assert.equal((await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(RAVI) })).statusCode, 404);
  assert.equal((await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(RAVI), payload: { status: "finished" } })).statusCode, 404);
  assert.deepEqual((await ctx.app.inject({ method: "GET", url: "/api/pieces", headers: ctx.as(RAVI) })).json().items, []);

  // Ravi tries to write to and to fetch from that id: both answer as if it did not exist.
  const theirs = device();
  theirs.write(["not yours"]);
  assert.equal((await syncFrom(ctx, RAVI, id, theirs, null)).res.statusCode, 404);
  const fetchOnly = await ctx.app.inject({ method: "POST", url: `/api/pieces/${id}/sync`, headers: ctx.as(RAVI), payload: { stateVector: "AA==" } });
  assert.equal(fetchOnly.statusCode, 404);

  const still = await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) });
  assert.equal(still.json().text, "private");
});

test("fetching a piece that does not exist is 404, and nothing is created", async () => {
  const ctx = await setup();
  const res = await ctx.app.inject({ method: "POST", url: `/api/pieces/${randomUUID()}/sync`, headers: ctx.as(ASHA), payload: { stateVector: "AA==" } });
  assert.equal(res.statusCode, 404);
  assert.deepEqual((await ctx.app.inject({ method: "GET", url: "/api/pieces", headers: ctx.as(ASHA) })).json().items, []);
});

test("bytes that are not a Yjs update are a 400", async () => {
  const ctx = await setup();
  const res = await ctx.app.inject({
    method: "POST",
    url: `/api/pieces/${randomUUID()}/sync`,
    headers: ctx.as(ASHA),
    payload: { update: toBase64(new Uint8Array([255, 255, 255, 255, 9, 9])), stateVector: "AA==" }
  });
  assert.equal(res.statusCode, 400);
  const notBase64 = await ctx.app.inject({ method: "POST", url: `/api/pieces/${randomUUID()}/sync`, headers: ctx.as(ASHA), payload: { update: "***", stateVector: "AA==" } });
  assert.equal(notBase64.statusCode, 400);
  for (const payload of [{ update: "hHW=", stateVector: "X=" }, { update: "X=", stateVector: "AA==" }]) {
    const malformed = await ctx.app.inject({ method: "POST", url: `/api/pieces/${randomUUID()}/sync`, headers: ctx.as(ASHA), payload });
    assert.equal(malformed.statusCode, 400);
    assert.equal(malformed.json().error, "invalid_request");
  }
  const badId = await ctx.app.inject({ method: "POST", url: "/api/pieces/not-a-uuid/sync", headers: ctx.as(ASHA), payload: { stateVector: "AA==" } });
  assert.equal(badId.statusCode, 404);
});

test("title and language are part of the document; patch changes only the flags", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const d = device();
  d.write(["The kettle clicks off"]);
  d.setMeta({ title: "Kettle", language: "en" });
  const { known } = await syncFrom(ctx, ASHA, id, d, null);
  const got = await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) });
  assert.equal(got.json().title, "Kettle");
  assert.equal(got.json().language, "en");

  d.setMeta({ title: null, language: "hi" });
  const cleared = await syncFrom(ctx, ASHA, id, d, known);
  assert.equal(cleared.body.piece.title, null);
  assert.equal(cleared.body.piece.language, "hi");

  const patched = await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { status: "finished", isFragment: true } });
  assert.equal(patched.statusCode, 200);
  assert.equal(patched.json().status, "finished");
  assert.equal(patched.json().text, "The kettle clicks off");

  // The words, the title and the language are not patchable: nothing is left to update.
  for (const payload of [{ content: { type: "doc" } }, { title: "Sneaky" }, { language: "hi" }, {}]) {
    const res = await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload });
    assert.equal(res.statusCode, 400);
  }
  const created = await ctx.app.inject({ method: "POST", url: "/api/pieces", headers: ctx.as(ASHA), payload: {} });
  assert.equal(created.statusCode, 404);
});

test("marking a piece finished, or changing its memory flags, keeps its last-edited time; writing in it again reopens it", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const d = device();
  d.write(["The last train left without us"]);
  const { known } = await syncFrom(ctx, ASHA, id, d, null);
  const before = (await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) })).json();
  assert.equal(before.status, "draft");

  const patched = await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { status: "finished" } });
  assert.equal(patched.json().status, "finished");
  assert.equal(patched.json().updatedAt, before.updatedAt);

  const flagged = await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { includeInMemory: false } });
  assert.equal(flagged.json().updatedAt, before.updatedAt);
  await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { includeInMemory: true } });

  const reopened = await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { status: "draft" } });
  assert.equal(reopened.json().updatedAt, before.updatedAt);
  await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { status: "finished" } });

  // Reading it again (a sync with nothing to send) leaves it finished.
  const read = await ctx.app.inject({ method: "POST", url: `/api/pieces/${id}/sync`, headers: ctx.as(ASHA), payload: { stateVector: toBase64(Y.encodeStateVector(d.ydoc)) } });
  assert.equal(read.json().piece.status, "finished");

  d.write(["I kept the ticket anyway"]);
  const wrote = await syncFrom(ctx, ASHA, id, d, known);
  assert.equal(wrote.body.piece.status, "draft");
});

test("two devices renaming the same piece: each setting merges on its own", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const laptop = device();
  laptop.write(["one stanza"]);
  laptop.setMeta({ language: "en" });
  let laptopKnown = (await syncFrom(ctx, ASHA, id, laptop, null)).known;

  const phone = device();
  const opened = await ctx.app.inject({ method: "POST", url: `/api/pieces/${id}/sync`, headers: ctx.as(ASHA), payload: { stateVector: toBase64(Y.encodeStateVector(phone.ydoc)) } });
  Y.applyUpdate(phone.ydoc, fromBase64(opened.json().update));
  const phoneKnown = fromBase64(opened.json().stateVector);

  laptop.setMeta({ title: "From the laptop" });
  phone.setMeta({ language: "hi" });
  await syncFrom(ctx, ASHA, id, phone, phoneKnown);
  laptopKnown = (await syncFrom(ctx, ASHA, id, laptop, laptopKnown)).known;

  const stored = (await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) })).json();
  assert.equal(stored.title, "From the laptop");
  assert.equal(stored.language, "hi");
});

test("a nonsense language or an overlong title in the document never reaches the columns", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const d = device();
  d.write(["x"]);
  d.setMeta({ language: "klingon", title: "y".repeat(500) });
  const { body } = await syncFrom(ctx, ASHA, id, d, null);
  assert.equal(body.piece.language, null);
  assert.equal(body.piece.title.length, 200);
});

test("list is newest first and pages with a cursor", async () => {
  const ctx = await setup();
  for (const line of ["one", "two", "three"]) {
    const d = device();
    d.write([line]);
    await syncFrom(ctx, ASHA, randomUUID(), d, null);
  }
  const first = await ctx.app.inject({ method: "GET", url: "/api/pieces?limit=2", headers: ctx.as(ASHA) });
  const page1 = first.json();
  assert.deepEqual(page1.items.map((p: Piece) => p.text), ["three", "two"]);
  assert.equal("content" in page1.items[0], false);
  assert.ok(page1.nextCursor);

  const second = await ctx.app.inject({ method: "GET", url: `/api/pieces?limit=2&cursor=${page1.nextCursor}`, headers: ctx.as(ASHA) });
  const page2 = second.json();
  assert.deepEqual(page2.items.map((p: Piece) => p.text), ["one"]);
  assert.equal(page2.nextCursor, null);

  assert.equal((await ctx.app.inject({ method: "GET", url: "/api/pieces?cursor=nonsense", headers: ctx.as(ASHA) })).statusCode, 400);
  assert.equal((await ctx.app.inject({ method: "GET", url: "/api/pieces?limit=500", headers: ctx.as(ASHA) })).statusCode, 400);
});

test("cursors round-trip Postgres timestamps with microseconds", () => {
  const cursor = { updatedAt: "2026-09-27 10:00:01.123456+00", id: ASHA };
  assert.deepEqual(decodeCursor(encodeCursor(cursor)), cursor);
  assert.equal(decodeCursor(Buffer.from(JSON.stringify(["drop table", ASHA])).toString("base64url")), null);
});

test("malformed JSON, unknown routes and server errors all use { error, message }", async () => {
  const failing: PiecesRepo = {
    ...memoryRepo(),
    async list() {
      throw new Error('connection to "db.internal" failed: password authentication failed for user "postgres"');
    }
  };
  const { app, as } = await setup(failing);
  const url = `/api/pieces/${randomUUID()}/sync`;

  const badJson = await app.inject({ method: "POST", url, headers: { ...as(ASHA), "content-type": "application/json" }, payload: "{ not json" });
  assert.equal(badJson.statusCode, 400);
  assert.deepEqual(badJson.json(), { error: "invalid_request", message: "The request body is not valid JSON." });

  const wrongType = await app.inject({ method: "POST", url, headers: { ...as(ASHA), "content-type": "application/xml" }, payload: "<piece/>" });
  assert.equal(wrongType.statusCode, 415);
  assert.equal(wrongType.json().error, "unsupported_media_type");

  const unknown = await app.inject({ method: "GET", url: "/api/nothing-here", headers: as(ASHA) });
  assert.equal(unknown.statusCode, 404);
  assert.deepEqual(Object.keys(unknown.json()).sort(), ["error", "message"]);

  const crash = await app.inject({ method: "GET", url: "/api/pieces", headers: as(ASHA) });
  assert.equal(crash.statusCode, 500);
  assert.deepEqual(crash.json(), { error: "server_error", message: "Something went wrong on our side. Try again in a moment." });
  assert.equal(crash.body.includes("password"), false);
});

test("the docs page and its OpenAPI document load when docs are on", async () => {
  const repo = memoryRepo();
  const app = await buildApp({ repo, related: memoryRelatedRepo(repo), pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() }, verify, docs: true });
  const page = await app.inject({ method: "GET", url: "/docs" });
  assert.ok(page.statusCode === 200 || page.statusCode === 302);
  const spec = await app.inject({ method: "GET", url: "/docs/json" });
  assert.equal(spec.statusCode, 200);
  const doc = spec.json();
  assert.deepEqual(Object.keys(doc.paths).sort(), [
    "/api/account/delete-link", "/api/account/deletion", "/api/account/deletion/check", "/api/account/onboarding", "/api/documents", "/api/documents/{id}", "/api/export",
    "/api/feedback", "/api/files", "/api/files/pdfs", "/api/files/pdfs/{id}",
    "/api/files/pdfs/{id}/uses", "/api/files/pictures", "/api/files/pictures/{id}", "/api/files/pictures/{id}/uses", "/api/library", "/api/noticed", "/api/pictures", "/api/pictures/{id}", "/api/pictures/{id}/uses",
    "/api/pieces", "/api/pieces/{id}", "/api/pieces/{id}/related",
    "/api/pieces/{id}/related/{otherId}/dismissed", "/api/pieces/{id}/sync",
    "/api/pieces/{id}/versions", "/api/pieces/{id}/versions/{versionId}/restore",
    "/api/search", "/api/session", "/health"
  ]);
  assert.ok(doc.paths["/api/pieces/{id}/sync"].post.requestBody.content["application/json"].schema.properties.stateVector);
});

test("the OpenAPI document covers every registered API operation", async () => {
  const repo = memoryRepo();
  const store = memoryPictureStore();
  const routes: string[] = [];
  const app = await buildApp({
    repo,
    related: memoryRelatedRepo(repo),
    pictures: { store, repo: memoryPicturesRepo() },
    verify,
    account: {
      repo: memoryAccountRepo({}),
      auth: { async deleteUser() {} },
      pictures: store,
      pictureRepo: memoryPicturesRepo(),
      mailer: memoryMailer(),
      appUrl: "https://app.example"
    },
    documents: {
      list: async () => ({ items: [], usedBytes: 0 }),
      get: async () => null,
      save: async () => "missing",
      uses: async () => [],
      remove: async () => false,
      cleanup: async () => 0
    },
    exports: memoryExportRepo([]),
    feedback: { mailer: memoryMailer(), emailOf: async () => null },
    onRoute(method, url) {
      for (const item of Array.isArray(method) ? method : [method]) {
        if ((url.startsWith("/api/") || url === "/health") && item !== "HEAD" && item !== "OPTIONS") {
          routes.push(`${item} ${url.replace(/:([^/]+)/g, "{$1}")}`);
        }
      }
    }
  });
  await app.ready();
  const documented = Object.entries(openApiDocument.paths).flatMap(([path, operations]) =>
    Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`)
  );
  assert.deepEqual(routes.sort(), documented.sort());
  await app.close();
});

test("the library lists every piece's first two lines, newest first, only the writer's own", async () => {
  const ctx = await setup();
  const d1 = device();
  d1.write(["The kettle clicks off", "and for a second the house"], ["remembers you"]);
  await syncFrom(ctx, ASHA, randomUUID(), d1, null);
  const d2 = device();
  d2.write(["बारिश के बाद"]);
  d2.setMeta({ language: "hi" });
  await syncFrom(ctx, ASHA, randomUUID(), d2, null);
  const other = device();
  other.write(["not yours"]);
  await syncFrom(ctx, RAVI, randomUUID(), other, null);

  const res = await ctx.app.inject({ method: "GET", url: "/api/library", headers: ctx.as(ASHA) });
  assert.equal(res.statusCode, 200);
  const items = res.json().items;
  assert.deepEqual(items.map((i: { lines: string[] }) => i.lines), [["बारिश के बाद"], ["The kettle clicks off", "and for a second the house"]]);
  assert.equal(items[0].language, "hi");
  assert.equal("text" in items[0], false);
});

test("the library tells which pieces are drafts and which are finished", async () => {
  const ctx = await setup();
  const [a, b] = [randomUUID(), randomUUID()];
  for (const id of [a, b]) {
    const d = device();
    d.write(["A line to find later"]);
    await syncFrom(ctx, ASHA, id, d, null);
  }
  await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${b}`, headers: ctx.as(ASHA), payload: { status: "finished" } });
  const items = (await ctx.app.inject({ method: "GET", url: "/api/library", headers: ctx.as(ASHA) })).json().items;
  assert.equal(items.find((i: { id: string }) => i.id === a).status, "draft");
  assert.equal(items.find((i: { id: string }) => i.id === b).status, "finished");
});

test("search finds the writer's own pieces by the words they remember", async () => {
  const ctx = await setup();
  const poem = device();
  poem.write(["पहली पंक्ति"], ["छत पर बैठा चाँद देखता रहा"]);
  const poemId = randomUUID();
  await syncFrom(ctx, ASHA, poemId, poem, null);
  const theirs = device();
  theirs.write(["चाँद chand moon"]);
  await syncFrom(ctx, RAVI, randomUUID(), theirs, null);

  const search = (q: string, user = ASHA) =>
    ctx.app.inject({ method: "GET", url: `/api/search?q=${encodeURIComponent(q)}`, headers: ctx.as(user) });

  const found = (await search("chaand")).json().items;
  assert.equal(found.length, 1);
  assert.equal(found[0].id, poemId);
  assert.equal(found[0].firstLine.text, "पहली पंक्ति");
  assert.deepEqual(found[0].match, { text: "छत पर बैठा चाँद देखता रहा", marks: [[11, 15]] });

  assert.equal((await search("चांद देख")).json().items.length, 1);
  assert.deepEqual((await search("moon")).json().items, []);
  assert.deepEqual((await search("!!")).json().items, []);
  assert.equal((await search("   ")).statusCode, 400);
  assert.equal((await ctx.app.inject({ method: "GET", url: "/api/search", headers: ctx.as(ASHA) })).statusCode, 400);
});

test("search forgives a typo only when the exact words find nothing, and only in the writer's own pieces", async () => {
  const ctx = await setup();
  const save = async (user: string, ...lines: string[]) => {
    const d = device();
    d.write(lines);
    const id = randomUUID();
    await syncFrom(ctx, user, id, d, null);
    return id;
  };
  const moon = await save(ASHA, "First line", "Sitting under the moonlight again");
  await save(RAVI, "moonlight on the roof");
  const search = async (q: string) => (await ctx.app.inject({ method: "GET", url: `/api/search?q=${encodeURIComponent(q)}&part=words`, headers: ctx.as(ASHA) })).json().items;

  const found = await search("moonlihgt");
  assert.deepEqual(found.map((i: { id: string }) => i.id), [moon]);
  assert.deepEqual(found[0].match, { text: "Sitting under the moonlight again", marks: [[18, 27]] });
  assert.equal((await search("moonligth again")).length, 1);
  // Short words are never guessed at, and a word that is not close finds nothing.
  assert.deepEqual(await search("mon"), []);
  assert.deepEqual(await search("moonbeam"), []);
  // When the exact words are found, nothing else is added.
  assert.equal((await search("moonlight")).length, 1);
});

test("search shows a matching title only to its writer, including typo matches", async () => {
  const ctx = await setup();
  const d = device();
  d.write(["The rain gathers on the glass"]);
  d.setMeta({ title: "Morning by the window", language: "en" });
  const id = randomUUID();
  await syncFrom(ctx, ASHA, id, d, null);
  const search = async (q: string, user: string) => (await ctx.app.inject({ method: "GET", url: `/api/search?q=${q}&part=words`, headers: ctx.as(user) })).json().items;
  const exact = await search("morning", ASHA);
  assert.equal(exact[0].id, id);
  assert.deepEqual(exact[0].titleMatch, { text: "Morning by the window", marks: [[0, 7]] });
  assert.equal(exact[0].firstLine.text, "The rain gathers on the glass");
  assert.deepEqual((await search("mornnig", ASHA))[0].titleMatch, exact[0].titleMatch);
  assert.equal((await search("gathers", ASHA))[0].titleMatch, null);
  assert.deepEqual(await search("morning", RAVI), []);
});

test("all pieces match both exact and loose folded spellings regardless of language label", async () => {
  const ctx = await setup();
  const save = async (language: string | null, ...lines: string[]) => {
    const d = device();
    d.write(lines);
    if (language) d.setMeta({ language });
    const id = randomUUID();
    await syncFrom(ctx, ASHA, id, d, null);
    return id;
  };
  const renew = await save("en", "Renew the passport before March");
  const never = await save("en", "She never talks to me");
  const wah = await save("hi-Latn", "wah wah, kya baat hai");
  const unlabelled = await save(null, "vah, kya baat");
  const search = async (q: string) => (await ctx.app.inject({ method: "GET", url: `/api/search?q=${encodeURIComponent(q)}`, headers: ctx.as(ASHA) })).json().items;

  // Loose folding applies to every piece regardless of its stored language label.
  const found = await search("new");
  assert.deepEqual(found.map((i: { id: string }) => i.id).sort(), [never, renew].sort());
  const renewHit = found.find((i: { id: string }) => i.id === renew);
  assert.deepEqual(renewHit.firstLine.marks, [[0, 5]]);
  // Hinglish and unlabelled pieces keep loose spellings: w and v meet.
  assert.deepEqual((await search("vah")).map((i: { id: string }) => i.id).sort(), [unlabelled, wah].sort());
});

test("search adds pieces close in meaning after the words, never repeats one, and stays the writer's own", async () => {
  const embedder = fakeEmbeddingProvider();
  const ctx = await setup(memoryRepo(), embedder);
  const save = async (user: string, ...lines: string[]) => {
    const d = device();
    d.write(lines);
    if (lines[0]?.startsWith("hinglish:")) d.setMeta({ language: "hi-Latn" });
    const id = randomUUID();
    await syncFrom(ctx, user, id, d, null);
    return id;
  };
  const hit = await save(ASHA, "kettle cold tea");
  const near = await save(ASHA, "kettle cold tonight again");
  await save(ASHA, "kettle cold"); // very close, but too short to count
  await save(ASHA, "hinglish: kettle cold tonight again"); // labelled Hinglish: words only, never by meaning
  await save(ASHA, "taxes receipts");
  await save(RAVI, "kettle cold tonight again");

  const res = await ctx.app.inject({ method: "GET", url: "/api/search?q=kettle%20cold%20tea", headers: ctx.as(ASHA) });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().items.map((i: { id: string }) => i.id), [hit]);
  const close = res.json().close;
  assert.deepEqual(close.map((i: { id: string }) => i.id), [near]);
  assert.deepEqual(close[0].firstLine, { text: "kettle cold tonight again", marks: [] });
  assert.equal(close[0].match, null);

  // The dialog can ask for each half alone: the quick words, then the slow meaning.
  const wordsOnly = await ctx.app.inject({ method: "GET", url: "/api/search?q=kettle%20cold%20tea&part=words", headers: ctx.as(ASHA) });
  assert.deepEqual(wordsOnly.json().items.map((i: { id: string }) => i.id), [hit]);
  assert.deepEqual(wordsOnly.json().close, []);
  const closeOnly = await ctx.app.inject({ method: "GET", url: "/api/search?q=kettle%20cold%20tea&part=close", headers: ctx.as(ASHA) });
  assert.deepEqual(closeOnly.json().items, []);
  assert.deepEqual(closeOnly.json().close.map((i: { id: string }) => i.id), [near]);
  assert.equal((await ctx.app.inject({ method: "GET", url: "/api/search?q=kettle&part=nonsense", headers: ctx.as(ASHA) })).statusCode, 400);

  // The embedder being down must not break word search.
  const broken: EmbeddingProvider = { model: "down", embed: async () => { throw new Error("down"); } };
  const down = await setup(memoryRepo(), broken);
  const d = device();
  d.write(["kettle cold"]);
  await syncFrom(down, ASHA, randomUUID(), d, null);
  const fallback = await down.app.inject({ method: "GET", url: "/api/search?q=kettle", headers: down.as(ASHA) });
  assert.equal(fallback.statusCode, 200);
  assert.equal(fallback.json().items.length, 1);
  assert.deepEqual(fallback.json().close, []);

  // Not a word at all: nothing is embedded.
  const before = embedder.calls.length;
  assert.deepEqual((await ctx.app.inject({ method: "GET", url: "/api/search?q=!!", headers: ctx.as(ASHA) })).json(), { items: [], close: [] });
  assert.equal(embedder.calls.length, before);
});

test("meaning search matches a piece through its title when the body has no matching words", async () => {
  const embedder = fakeEmbeddingProvider();
  const ctx = await setup(memoryRepo(), embedder);
  const save = async (user: string, title: string, line: string) => {
    const d = device();
    d.write([line]);
    d.setMeta({ title });
    const id = randomUUID();
    await syncFrom(ctx, user, id, d, null);
    return id;
  };
  const titleMatch = await save(ASHA, "amber lantern harbour fog", "quiet wooden bench today");
  await save(RAVI, "amber lantern harbour fog", "quiet wooden bench today");

  const res = await ctx.app.inject({
    method: "GET",
    url: "/api/search?q=amber%20lantern%20harbour%20fog%20willow",
    headers: ctx.as(ASHA)
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().items, []);
  assert.deepEqual(res.json().close.map((i: { id: string }) => i.id), [titleMatch]);
});

test("a save that writes queues the piece for embedding; a read or a refused save does not", async () => {
  const ctx = await setup();
  const id = randomUUID();
  const d = device();
  d.write(["The kettle clicks off"]);
  await syncFrom(ctx, ASHA, id, d, null);
  assert.deepEqual(ctx.queued, [id]);

  await ctx.app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: ctx.as(ASHA) });
  await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(RAVI), payload: { isFragment: true } }); // not his piece
  assert.deepEqual(ctx.queued, [id]);

  await ctx.app.inject({ method: "PATCH", url: `/api/pieces/${id}`, headers: ctx.as(ASHA), payload: { includeInMemory: false } });
  assert.deepEqual(ctx.queued, [id, id]);
});

test("a writer can delete their piece for good; another writer's delete changes nothing; a stale device cannot bring it back", async () => {
  const ctx = await setup();
  const { app, as } = ctx;
  const id = randomUUID();
  const phone = device();
  phone.write(["the rain kept"]);
  const first = await syncFrom(ctx, ASHA, id, phone, null);
  assert.equal(first.res.statusCode, 200);

  const other = await app.inject({ method: "DELETE", url: `/api/pieces/${id}`, headers: as(RAVI) });
  assert.equal(other.statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: as(ASHA) })).statusCode, 200);

  const gone = await app.inject({ method: "DELETE", url: `/api/pieces/${id}`, headers: as(ASHA) });
  assert.equal(gone.statusCode, 204);
  assert.equal((await app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: as(ASHA) })).statusCode, 404);
  const library = await app.inject({ method: "GET", url: "/api/library", headers: as(ASHA) });
  assert.deepEqual(library.json().items, []);
  assert.equal((await app.inject({ method: "DELETE", url: `/api/pieces/${id}`, headers: as(ASHA) })).statusCode, 404);

  // A device that still has the piece open writes again: it is refused, not recreated.
  phone.append(" asking for names");
  const stale = await syncFrom(ctx, ASHA, id, phone, first.known);
  assert.equal(stale.res.statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: `/api/pieces/${id}`, headers: as(ASHA) })).statusCode, 404);
});

test("Study Space preserves concurrent revisions and layout without reviving a deleted attachment", () => {
  const id = randomUUID();
  const initial = new Y.Doc();
  const left = new Y.Doc();
  const right = new Y.Doc();
  try {
    initial.getMap("studySheets").set(id, { id, name: "Rough sheet" });
    const base = `${id}/scene/${randomUUID()}`;
    initial.getMap("studyEdits").set(base, { kind: "scene", value: JSON.stringify({ elements: [] }) });
    const state = Y.encodeStateAsUpdate(initial);
    const vector = Y.encodeStateVector(initial);
    Y.applyUpdate(left, state);
    Y.applyUpdate(right, state);
    const scene = (x: number) => JSON.stringify({
      elements: [{ id: "rect", type: "rectangle", x, y: 0, width: 10, height: 10 }],
    });
    const first = `${id}/scene/${randomUUID()}`;
    const second = `${id}/scene/${randomUUID()}`;
    left.getMap("studyEdits").delete(base);
    right.getMap("studyEdits").delete(base);
    right.getMap("studyEdits").set(first, { kind: "scene", value: scene(0) });
    left.getMap("studyEdits").set(second, { kind: "scene", value: scene(10) });
    left.getMap("studyEdits").set(`${id}/layout/previewWidth`, { kind: "layout", value: { previewWidth: 75 } });

    const mergedLeft = mergeYdoc(state, Y.encodeStateAsUpdate(left, vector), vector);
    const merged = mergeYdoc(mergedLeft.state, Y.encodeStateAsUpdate(right, vector), vector);
    Y.applyUpdate(left, merged.diff);
    assert.equal(left.getMap("studyEdits").size, 3);
    assert.equal(left.getMap("studyEdits").has(base), false);
    assert.equal(left.getMap("studyEdits").has(first), true);
    assert.equal(left.getMap("studyEdits").has(second), true);

    left.getMap("studySheets").delete(id);
    right.getMap("studyEdits").set(`${id}/scene/${randomUUID()}`, { kind: "scene", value: scene(20) });
    Y.applyUpdate(left, Y.encodeStateAsUpdate(right, vector));
    assert.equal(left.getMap("studySheets").has(id), false);
  } finally {
    initial.destroy();
    left.destroy();
    right.destroy();
  }
});

test("Study Space rejects cumulative oversized state and preserves legacy pulls", async () => {
  const { StudyLimitError } = await import("./merge.js");
  const id = randomUUID();
  const doc = new Y.Doc();
  try {
    doc.getMap("studySheets").set(id, { id, name: "Rough sheet" });
    const element = (index: number) => ({ id: String(index), type: "text", x: 0, y: 0, width: 10, height: 10, text: "a".repeat(19_000) });
    const put = () => doc.getMap("studyEdits").set(`${id}/scene/${randomUUID()}`, {
      kind: "scene", value: JSON.stringify({ elements: Array.from({ length: 21 }, (_, index) => element(index)) }),
    });
    put();
    const before = Y.encodeStateAsUpdate(doc);
    const vector = Y.encodeStateVector(doc);
    put();
    const patch = Y.encodeStateAsUpdate(doc, vector);
    assert.ok(patch.length < 750_000);
    assert.throws(() => mergeYdoc(before, patch, vector), StudyLimitError);
    const legacy = Y.encodeStateAsUpdate(doc);
    assert.ok(mergeYdoc(legacy, null, new Uint8Array([0])).diff.length > 750_000);
  } finally {
    doc.destroy();
  }
});

test("Study Space rejects unsupported scene files and distinguishes corrupt stored bytes", async () => {
  const { InvalidStoredDocumentError, InvalidUpdateError, StudyLimitError } = await import("./merge.js");
  const id = randomUUID();
  const doc = new Y.Doc();
  try {
    const vector = Y.encodeStateVector(doc);
    const invalid = Uint8Array.of(255);
    assert.throws(() => mergeYdoc(invalid, null, vector), InvalidStoredDocumentError);
    assert.throws(() => mergeYdoc(null, invalid, vector), InvalidUpdateError);
    doc.getMap("studySheets").set(id, {
      id, name: "Rough sheet", scene: JSON.stringify({ elements: [], files: {
        raster: { id: "raster", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" },
      } }),
    });
    const state = Y.encodeStateAsUpdate(doc);
    assert.throws(() => mergeYdoc(null, state, vector), StudyLimitError);
    assert.doesNotThrow(() => mergeYdoc(state, null, vector));
  } finally {
    doc.destroy();
  }
});

test("the sync route rejects an unsupported scene without overwriting the saved writing", async () => {
  const fixture = await setup();
  const writer = device();
  const id = randomUUID(), sheet = randomUUID();
  try {
    writer.write(["Writing stays available."]);
    const initial = await syncFrom(fixture, ASHA, id, writer, null);
    assert.equal(initial.res.statusCode, 200);
    writer.ydoc.getMap("studySheets").set(sheet, { id: sheet, name: "Rough sheet", scene: "{" });
    const refused = await syncFrom(fixture, ASHA, id, writer, initial.known);
    assert.equal(refused.res.statusCode, 413);
    const fresh = device();
    try {
      const pulled = await fixture.app.inject({
        method: "POST", url: `/api/pieces/${id}/sync`, headers: fixture.as(ASHA),
        payload: { stateVector: "AA==" },
      });
      assert.equal(pulled.statusCode, 200);
      Y.applyUpdate(fresh.ydoc, fromBase64(pulled.json().update));
      assert.equal(fresh.text(), "Writing stays available.");
      assert.equal(fresh.ydoc.getMap("studySheets").size, 0);
    } finally {
      fresh.ydoc.destroy();
    }
  } finally {
    writer.ydoc.destroy();
    await fixture.app.close();
  }
});

test("piece versions list and restore stay private per writer and restore via forward Yjs update", async () => {
  const embedded: string[] = [];
  const queue: EmbeddingQueue = { enqueue: async (id) => { embedded.push(id); }, stop: async () => undefined };
  const fixture = await setup(memoryRepo(), fakeEmbeddingProvider(), queue);
  const writer = device();
  const id = randomUUID();
  try {
    writer.setMeta({ title: "First draft", language: "en" });
    writer.write(["A cup beside the window."]);
    const initial = await syncFrom(fixture, ASHA, id, writer, null);
    assert.equal(initial.res.statusCode, 200);

    // Mark finished snapshots the first draft.
    const mark = await fixture.app.inject({
      method: "PATCH",
      url: `/api/pieces/${id}`,
      headers: fixture.as(ASHA),
      payload: { status: "finished" }
    });
    assert.equal(mark.statusCode, 200);

    // Edit the draft on the device and sync again.
    writer.setMeta({ title: "Rewritten draft" });
    writer.append(" Afternoon rain.");
    const edited = await syncFrom(fixture, ASHA, id, writer, initial.known);
    assert.equal(edited.res.statusCode, 200);

    // Unauthenticated and bad token are rejected with 401.
    assert.equal((await fixture.app.inject({ method: "GET", url: `/api/pieces/${id}/versions` })).statusCode, 401);
    assert.equal((await fixture.app.inject({ method: "GET", url: `/api/pieces/${id}/versions`, headers: { authorization: "Bearer nope" } })).statusCode, 401);

    // Another writer gets 404 for listing or snapshotting versions.
    assert.equal((await fixture.app.inject({ method: "GET", url: `/api/pieces/${id}/versions`, headers: fixture.as(RAVI) })).statusCode, 404);
    assert.equal((await fixture.app.inject({ method: "POST", url: `/api/pieces/${id}/versions`, headers: fixture.as(RAVI) })).statusCode, 404);
    assert.equal((await fixture.app.inject({ method: "POST", url: `/api/pieces/${id}/versions` })).statusCode, 401);
    assert.equal((await fixture.app.inject({ method: "GET", url: "/api/pieces/not-a-uuid/versions", headers: fixture.as(ASHA) })).statusCode, 404);

    // Owner can explicitly save a pre_restore safety snapshot (e.g. before single-part restore).
    const snapRes = await fixture.app.inject({ method: "POST", url: `/api/pieces/${id}/versions`, headers: fixture.as(ASHA) });
    assert.equal(snapRes.statusCode, 204);

    // Owner sees both the finished version and the pre_restore snapshot.
    const listRes = await fixture.app.inject({ method: "GET", url: `/api/pieces/${id}/versions`, headers: fixture.as(ASHA) });
    assert.equal(listRes.statusCode, 200);
    const versions = listRes.json().items as PieceVersion[];
    assert.equal(versions.length, 2);
    const finishedVer = versions.find((v) => v.reason === "finished")!;
    assert.equal(finishedVer.title, "First draft");
    assert.equal(finishedVer.text, "A cup beside the window.");

    // Another writer cannot restore Asha's version.
    assert.equal(
      (await fixture.app.inject({
        method: "POST",
        url: `/api/pieces/${id}/versions/${versions[0]!.id}/restore`,
        headers: fixture.as(RAVI),
        payload: {}
      })).statusCode,
      404
    );

    // Invalid base64 or malformed Yjs stateVector bytes return 400 (never 500).
    assert.equal(
      (await fixture.app.inject({
        method: "POST",
        url: `/api/pieces/${id}/versions/${versions[0]!.id}/restore`,
        headers: fixture.as(ASHA),
        payload: { stateVector: "not base64!!!" }
      })).statusCode,
      400
    );
    assert.equal(
      (await fixture.app.inject({
        method: "POST",
        url: `/api/pieces/${id}/versions/${versions[0]!.id}/restore`,
        headers: fixture.as(ASHA),
        payload: { stateVector: "////" }
      })).statusCode,
      400
    );

    // Owner restores the earlier version; current draft is snapshotted first and forward Yjs diff merges cleanly.
    const restoreRes = await fixture.app.inject({
      method: "POST",
      url: `/api/pieces/${id}/versions/${finishedVer.id}/restore`,
      headers: fixture.as(ASHA),
      payload: { stateVector: toBase64(Y.encodeStateVector(writer.ydoc)) }
    });
    assert.equal(restoreRes.statusCode, 200);
    const restored = restoreRes.json();
    assert.equal(restored.piece.title, "First draft");
    assert.equal(restored.piece.text, "A cup beside the window.");
    assert.equal(restored.piece.status, "draft");
    assert.ok(embedded.includes(id));

    // Applying the returned delta onto the open device converges to the restored version.
    Y.applyUpdate(writer.ydoc, fromBase64(restored.update));
    assert.equal(writer.text(), "A cup beside the window.");
    assert.equal(writer.ydoc.getMap("meta").get("title"), "First draft");
    assert.equal(writer.ydoc.getMap("meta").get("language"), "en");

    // Pre-restore snapshot saved the rewritten draft so nothing was lost.
    const afterList = (await fixture.app.inject({ method: "GET", url: `/api/pieces/${id}/versions`, headers: fixture.as(ASHA) })).json().items as PieceVersion[];
    assert.equal(afterList.length, 2);
    assert.equal(afterList[0]!.reason, "pre_restore");
    assert.equal(afterList[0]!.title, "Rewritten draft");
    assert.equal(afterList[0]!.text, "A cup beside the window. Afternoon rain.");
  } finally {
    writer.ydoc.destroy();
    await fixture.app.close();
  }
});

test("POST /api/pieces/:id/sync rejects missing, malformed, expired, and signed-out bearer tokens without revealing or altering writing", async () => {
  const repo = memoryRepo();
  const liveSessions = new Set(["sess-asha"]);
  const sessionVerify = withLiveSession(
    async (token) => {
      if (token === "expired-token") throw new Error("JWTExpired");
      const match = /^token-([^:]+):(.+)$/.exec(token);
      if (!match) throw new Error("malformed token");
      return { userId: match[1]!, sessionId: match[2]! };
    },
    async (sessionId) => liveSessions.has(sessionId)
  );
  const app = await buildApp({
    repo,
    related: memoryRelatedRepo(repo),
    pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() },
    verify: sessionVerify
  });

  const owner = device();
  const intruder = device();
  const id = randomUUID();
  const secretLine = "private-sync-line-asha";
  try {
    owner.write([secretLine]);
    const initial = await app.inject({
      method: "POST",
      url: `/api/pieces/${id}/sync`,
      headers: { authorization: `Bearer token-${ASHA}:sess-asha` },
      payload: { update: toBase64(Y.encodeStateAsUpdate(owner.ydoc)), stateVector: toBase64(Y.encodeStateVector(owner.ydoc)) }
    });
    assert.equal(initial.statusCode, 200);

    intruder.write(["tampered-sync-payload"]);
    const intruderPayload = { update: toBase64(Y.encodeStateAsUpdate(intruder.ydoc)), stateVector: "AA==" };

    // Missing Authorization header.
    const missing = await app.inject({ method: "POST", url: `/api/pieces/${id}/sync`, payload: intruderPayload });
    assert.equal(missing.statusCode, 401);
    assert.deepEqual(missing.json(), { error: "unauthorized", message: "Sign in to continue." });
    assert.ok(!missing.body.includes(id) && !missing.body.includes(secretLine));

    // Malformed Authorization headers and invalid tokens.
    for (const header of ["", "Bearer ", "Basic dXNlcjpwYXNz", `Token token-${ASHA}:sess-asha`, "Bearer not-a-jwt"]) {
      const res = await app.inject({
        method: "POST",
        url: `/api/pieces/${id}/sync`,
        headers: { authorization: header },
        payload: intruderPayload
      });
      assert.equal(res.statusCode, 401, `expected 401 for header: ${header}`);
      assert.equal(res.json().error, "unauthorized");
      assert.ok(!res.body.includes(id) && !res.body.includes(secretLine) && !res.body.includes("update"));
    }

    // Expired token.
    const expired = await app.inject({
      method: "POST",
      url: `/api/pieces/${id}/sync`,
      headers: { authorization: "Bearer expired-token" },
      payload: intruderPayload
    });
    assert.equal(expired.statusCode, 401);
    assert.deepEqual(expired.json(), { error: "unauthorized", message: "Your session has expired. Sign in again." });
    assert.ok(!expired.body.includes(id) && !expired.body.includes(secretLine));

    // Signed-out token: signature is valid, but session was revoked.
    liveSessions.delete("sess-asha");
    const signedOut = await app.inject({
      method: "POST",
      url: `/api/pieces/${id}/sync`,
      headers: { authorization: `Bearer token-${ASHA}:sess-asha` },
      payload: intruderPayload
    });
    assert.equal(signedOut.statusCode, 401);
    assert.deepEqual(signedOut.json(), { error: "unauthorized", message: "Your session has expired. Sign in again." });
    assert.ok(!signedOut.body.includes(id) && !signedOut.body.includes(secretLine));

    // Confirm the stored piece is completely unchanged after all unauthorized sync attempts.
    const stored = await repo.get(ASHA, id);
    assert.equal(stored?.text, secretLine);
  } finally {
    owner.ydoc.destroy();
    intruder.ydoc.destroy();
    await app.close();
  }
});
