import { documentList, PDF_FILE_BYTES, pdfName, pictureUsesResponse } from "@ink/schemas";
import type { FastifyInstance, FastifyReply } from "fastify";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import type { DocumentsRepo } from "./repo.js";

const idParams = z.object({ id: z.string().uuid().transform((id) => id.toLowerCase()) });
const uploadQuery = z.object({ name: pdfName }).strict();
const missing = (reply: FastifyReply) => reply.code(404).send({ error: "not_found", message: "PDF not found." });

export function registerDocumentRoutes(app: FastifyInstance, repo: DocumentsRepo) {
  app.addContentTypeParser("application/pdf", { parseAs: "buffer", bodyLimit: PDF_FILE_BYTES }, (_request, body, done) => done(null, body));
  app.get("/api/files/pdfs/:id/uses", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return missing(reply);
    const items = await repo.uses(request.userId, params.data.id);
    return reply.header("Cache-Control", "no-store").send(pictureUsesResponse.parse({ items }));
  });
  for (const base of ["/api/files/pdfs", "/api/documents"]) {
    app.get(base, async (request, reply) =>
      reply.header("Cache-Control", "no-store").send(documentList.parse(await repo.list(request.userId))));

    app.put(base + "/:id", { bodyLimit: PDF_FILE_BYTES }, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return missing(reply);
      if (request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/pdf") {
        return reply.code(415).send({ error: "unsupported_media_type", message: "Send a PDF file." });
      }
      const query = uploadQuery.safeParse(request.query);
      const body = request.body;
      if (!query.success || !Buffer.isBuffer(body) || body.length < 8 || !/^%PDF-\d\.\d/.test(body.toString("ascii", 0, 8))) {
        return reply.code(400).send({ error: "invalid_pdf", message: "Choose a valid PDF with a .pdf filename." });
      }
      try {
        const pdf = await PDFDocument.load(body, { updateMetadata: false, throwOnInvalidObject: true });
        if (!pdf.getPageCount()) throw new Error("Empty PDF");
      } catch {
        return reply.code(400).send({ error: "invalid_pdf", message: "This PDF is damaged or password-protected." });
      }
      const result = await repo.save(request.userId, params.data.id, query.data.name, body);
      if (result === "missing") return missing(reply);
      if (result === "conflict") return reply.code(409).send({ error: "document_exists", message: "A different PDF already uses this ID." });
      if (result === "full") return reply.code(413).send({ error: "document_space_full", message: "Your PDFs have used their 200 MiB of space. Deleted files can take a few minutes to free space." });
      return reply.code(204).send();
    });

    app.get(base + "/:id", { exposeHeadRoute: false }, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return missing(reply);
      const body = await repo.get(request.userId, params.data.id);
      if (!body) return missing(reply);
      return reply.type("application/pdf")
        .header("Content-Disposition", "attachment")
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(body);
    });

    app.delete(base + "/:id", async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success || !await repo.remove(request.userId, params.data.id)) return missing(reply);
      return reply.code(204).send();
    });
  }
}
