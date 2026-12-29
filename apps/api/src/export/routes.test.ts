import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { buildApp } from "../app.js";
import { withLiveSession, type VerifyToken } from "../auth.js";
import { openApiDocument } from "../docs.js";
import { memoryPicturesRepo } from "../pictures/repo.js";
import { memoryPictureStore } from "../pictures/store.js";
import type { PiecesRepo } from "../pieces/repo.js";
import { decodeCursor } from "../pieces/routes.js";
import { memoryRelatedRepo } from "../related/repo.js";
import { memoryExportRepo } from "./repo.js";

const ASHA = "11111111-1111-4111-8111-111111111111";
const RAVI = "22222222-2222-4222-8222-222222222222";

const unusedPiecesRepo = {} as PiecesRepo;

async function setupExportApp() {
  const liveSessions = new Set(["sess-asha", "sess-ravi"]);
  const baseVerify: VerifyToken = async (token) => {
    if (token === "expired-token") throw new Error("JWTExpired");
    const match = /^token-([^:]+):(.+)$/.exec(token);
    if (!match) throw new Error("malformed token");
    return { userId: match[1]!, sessionId: match[2]! };
  };
  const verify = withLiveSession(baseVerify, async (sessionId) => liveSessions.has(sessionId));

  const ashaPieceId = randomUUID();
  const raviPieceId = randomUUID();
  const ashaSecret = "private-monsoon-verse-asha";
  const raviSecret = "private-winter-note-ravi";

  const app = await buildApp({
    repo: unusedPiecesRepo,
    related: memoryRelatedRepo(unusedPiecesRepo),
    pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() },
    verify,
    exports: memoryExportRepo([
      {
        userId: ASHA,
        id: ashaPieceId,
        title: "Monsoon draft",
        status: "draft",
        style: "poem",
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: ashaSecret }] }] },
        cover: null,
        createdAt: "2026-10-01T10:00:00.000Z",
        updatedAt: "2026-10-01T10:00:00.000Z"
      },
      {
        userId: RAVI,
        id: raviPieceId,
        title: "Winter note",
        status: "draft",
        style: "notes",
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: raviSecret }] }] },
        cover: null,
        createdAt: "2026-10-02T10:00:00.000Z",
        updatedAt: "2026-10-02T10:00:00.000Z"
      }
    ])
  });

  return { app, liveSessions, ashaPieceId, raviPieceId, ashaSecret, raviSecret };
}

test("GET /api/export rejects missing, malformed, expired, and signed-out bearer tokens without leaking writer data", async () => {
  const { app, liveSessions, ashaPieceId, raviPieceId, ashaSecret, raviSecret } = await setupExportApp();
  try {
    // Positive control: a live token receives only the signed-in writer's export.
    const ok = await app.inject({
      method: "GET",
      url: "/api/export",
      headers: { authorization: `Bearer token-${ASHA}:sess-asha` }
    });
    assert.equal(ok.statusCode, 200);
    assert.ok(ok.body.includes(ashaPieceId));
    assert.ok(ok.body.includes(ashaSecret));
    assert.ok(!ok.body.includes(raviPieceId));
    assert.ok(!ok.body.includes(raviSecret));

    // Missing Authorization header.
    const missing = await app.inject({ method: "GET", url: "/api/export" });
    assert.equal(missing.statusCode, 401);
    assert.deepEqual(missing.json(), { error: "unauthorized", message: "Sign in to continue." });

    // Malformed Authorization headers and invalid tokens.
    for (const header of ["", "Bearer ", "Basic dXNlcjpwYXNz", `Token token-${ASHA}:sess-asha`, "Bearer not-a-jwt"]) {
      const res = await app.inject({ method: "GET", url: "/api/export", headers: { authorization: header } });
      assert.equal(res.statusCode, 401, `expected 401 for header: ${header}`);
      assert.equal(res.json().error, "unauthorized");
      assert.ok(!res.body.includes(ashaPieceId));
      assert.ok(!res.body.includes(ashaSecret));
      assert.ok(!res.body.includes(raviPieceId));
      assert.ok(!res.body.includes(raviSecret));
    }

    // Expired token.
    const expired = await app.inject({
      method: "GET",
      url: "/api/export",
      headers: { authorization: "Bearer expired-token" }
    });
    assert.equal(expired.statusCode, 401);
    assert.deepEqual(expired.json(), { error: "unauthorized", message: "Your session has expired. Sign in again." });
    assert.ok(!expired.body.includes(ashaPieceId));
    assert.ok(!expired.body.includes(ashaSecret));

    // Signed-out token: signature is valid, but the session has ended.
    liveSessions.delete("sess-asha");
    const signedOut = await app.inject({
      method: "GET",
      url: "/api/export",
      headers: { authorization: `Bearer token-${ASHA}:sess-asha` }
    });
    assert.equal(signedOut.statusCode, 401);
    assert.deepEqual(signedOut.json(), { error: "unauthorized", message: "Your session has expired. Sign in again." });
    assert.ok(!signedOut.body.includes(ashaPieceId));
    assert.ok(!signedOut.body.includes(ashaSecret));
  } finally {
    await app.close();
  }
});

test("GET /api/export OpenAPI cursor example decodes cleanly and succeeds without leaking another writer's pieces", async () => {
  const cursorParam = openApiDocument.paths["/api/export"].get.parameters.find((param) => param.name === "cursor");
  assert.ok(cursorParam, "cursor parameter is documented");
  assert.equal(typeof cursorParam.example, "string");
  assert.ok(cursorParam.example.length >= 1 && cursorParam.example.length <= 200);
  const decoded = decodeCursor(cursorParam.example);
  assert.ok(decoded, "documented cursor example satisfies decodeCursor");

  const { app, raviPieceId, raviSecret } = await setupExportApp();
  try {
    const res = await app.inject({
      method: "GET",
      url: `/api/export?cursor=${encodeURIComponent(cursorParam.example)}`,
      headers: { authorization: `Bearer token-${ASHA}:sess-asha` }
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(Array.isArray(body.items));
    assert.equal(body.nextCursor, null);
    assert.ok(!res.body.includes(raviPieceId));
    assert.ok(!res.body.includes(raviSecret));
  } finally {
    await app.close();
  }
});
