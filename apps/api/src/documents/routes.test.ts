import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PDF_FILE_BYTES } from "@ink/schemas";
import Fastify from "fastify";
import { PDFDocument } from "pdf-lib";
import { registerErrorHandling } from "../errors.js";
import { registerDocumentRoutes } from "./routes.js";

test("PDF routes enforce byte, format and name limits and return precise storage errors", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerErrorHandling(app);
  app.decorateRequest("userId", "writer");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = Buffer.from(await pdf.save());
  let answer: "saved" | "full" | "conflict" = "saved";
  let saves = 0;
  registerDocumentRoutes(app, {
    list: async () => ({ items: [], usedBytes: 0 }),
    get: async () => bytes,
    uses: async () => [],
    remove: async () => true,
    cleanup: async () => 0,
    async save(user, _id, name, body) {
      assert.equal(user, "writer");
      assert.equal(name, "Sample.pdf");
      assert.deepEqual(body, bytes);
      saves++;
      return answer;
    }
  });
  const path = "/api/documents/" + randomUUID();
  const upload = (payload: Buffer, name = "Sample.pdf", type = "application/pdf") => app.inject({
    method: "PUT", url: path + "?" + new URLSearchParams({ name }), payload, headers: { "content-type": type }
  });
  assert.equal((await upload(Buffer.from("%PDF-1.7\nnot a PDF"))).statusCode, 400);
  assert.equal((await upload(bytes, "../Sample.pdf")).statusCode, 400);
  assert.equal((await upload(bytes, "Sample.pdf", "application/octet-stream")).statusCode, 415);
  assert.equal((await upload(Buffer.alloc(PDF_FILE_BYTES + 1))).statusCode, 413);
  assert.equal(saves, 0);
  assert.equal((await upload(bytes)).statusCode, 204);
  answer = "full";
  assert.equal((await upload(bytes)).json().error, "document_space_full");
  answer = "conflict";
  assert.equal((await upload(bytes)).statusCode, 409);
  const download = await app.inject({ method: "GET", url: path });
  assert.equal(download.headers["cache-control"], "private, no-store");
  assert.equal(download.headers["content-type"], "application/pdf");
  assert.deepEqual(download.rawPayload, bytes);
});
