import type { PictureListResponse, PictureUsesResponse } from "@ink/schemas";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { tooMany, type RateLimits } from "../rate-limit.js";
import type { PicturesRepo } from "./repo.js";
export { PICTURE_SPACE_BYTES } from "./repo.js";
import type { PictureStore, PictureType } from "./store.js";

// The web app resizes pictures before sending them (longest side 2400px), so real ones are far
// smaller than this.
export const PICTURE_MAX_BYTES = 5 * 1024 * 1024;
// The small copy is 480px on its longest side, so it is far smaller than this.
export const SMALL_MAX_BYTES = 1024 * 1024;

const idParams = z.object({ id: z.string().uuid() });
// `?size=small`: the small copy grids show. Without it, the picture as it is.
const sizeQuery = z.object({ size: z.enum(["small"]).optional() });
// The tiny blurred preview, sent with the picture as a header: a short data: URL, nothing else.
export const PREVIEW_HEADER = "ink-picture-preview";
const PREVIEW = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
export const PREVIEW_MAX = 4000;

/** What the bytes really are, whatever the request says: only JPEG and WebP are kept. */
export function sniffPicture(bytes: Buffer): PictureType | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: "not_found", message: "This picture doesn't exist." });
const tooLarge = (reply: FastifyReply) => reply.code(413).send({ error: "too_large", message: "This is too large to save." });

export function registerPictureRoutes(app: FastifyInstance, store: PictureStore, repo: PicturesRepo, limits: RateLimits) {
  // Pictures arrive as their raw bytes, not JSON.
  app.addContentTypeParser(["image/jpeg", "image/webp"], { parseAs: "buffer", bodyLimit: PICTURE_MAX_BYTES }, (_request, body, done) =>
    done(null, body)
  );

  for (const base of ["/api/files/pictures", "/api/pictures"]) {
    // The picture id is stable on the device; each upload gets a separate storage object.
    app.put(base + "/:id", async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return notFound(reply);
      const bytes = request.body;
      const type = Buffer.isBuffer(bytes) ? sniffPicture(bytes) : null;
      if (!Buffer.isBuffer(bytes) || !type) {
        return reply.code(415).send({ error: "unsupported_media_type", message: "Send the picture as JPEG or WebP." });
      }
      const query = sizeQuery.safeParse(request.query);
      if (!query.success) return notFound(reply);
      if (!(await limits.allow(request.userId, "uploads"))) return tooMany(reply);
      // The small copy is stored next to the picture, so it comes after the picture: a small copy
      // with no picture would take space that is never listed and never deleted.
      if (query.data.size === "small") {
        if (bytes.length > SMALL_MAX_BYTES) return tooLarge(reply);
        const result = await repo.save(request.userId, params.data.id, "small", { type, bytes: bytes.length, preview: null },
          (key) => store.put(request.userId, key, { bytes, type }));
        if (result === "missing") return notFound(reply);
        if (result === "full") return reply.code(413).send({ error: "picture_space_full", message: "Your pictures have used all their space." });
        return reply.code(204).send();
      }
      const header = request.headers[PREVIEW_HEADER];
      const preview = typeof header === "string" && header.length <= PREVIEW_MAX && PREVIEW.test(header) ? header : null;
      const result = await repo.save(request.userId, params.data.id, "full", { type, bytes: bytes.length, preview },
        (key) => store.put(request.userId, key, { bytes, type }));
      if (result === "missing") return notFound(reply);
      if (result === "full") return reply.code(413).send({ error: "picture_space_full", message: "Your pictures have used all their space." });
      return reply.code(204).send();
    });

    app.get(base, async (request) => listPictures(repo, request.userId));

    // Where a picture is used: the writer's own pieces only.
    app.get(base + "/:id/uses", async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return notFound(reply);
      const uses = await repo.uses(request.userId, params.data.id);
      const response: PictureUsesResponse = {
        items: uses.map(({ id, title, text }) => ({ id, title, firstLine: text.split("\n").find((line) => line.trim())?.trim() ?? "" }))
      };
      return response;
    });

    // Deletion removes the record and its uses atomically; storage cleanup follows from the durable queue.
    app.delete(base + "/:id", async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return notFound(reply);
      const found = await repo.remove(request.userId, params.data.id);
      if (!found) return notFound(reply);
      return reply.code(204).send();
    });

    // Only ever from the signed-in writer's own folder: another writer's id finds nothing.
    app.get(base + "/:id", async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return notFound(reply);
      const query = sizeQuery.safeParse(request.query);
      if (!query.success) return notFound(reply);
      const key = await repo.key(request.userId, params.data.id, query.data.size === "small" ? "small" : "full");
      if (!key) return notFound(reply);
      const picture = await store.get(request.userId, key);
      if (!picture) return notFound(reply);
      return reply
        .header("Content-Type", picture.type)
        .header("Cache-Control", "private, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .send(picture.bytes);
    });
  }
}

export async function listPictures(repo: PicturesRepo, userId: string): Promise<PictureListResponse> {
  const items = await repo.list(userId);
  return { items, totalBytes: items.reduce((sum, item) => sum + item.bytes, 0) };
}
