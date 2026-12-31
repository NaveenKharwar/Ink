import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  completeOnboardingInput,
  deletionTokenInput,
  documentList,
  fileLibraryResponse,
  pdfName,
  feedbackInput,
  listPiecesQuery,
  onboardingStateResponse,
  pictureListResponse,
  pictureUsesResponse,
  piece,
  pieceVersionsResponse,
  restorePieceVersionInput,
  searchQuery,
  syncPieceInput,
  syncPieceOutput,
  updatePieceInput
} from "@ink/schemas";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { encodeCursor } from "./pieces/routes.js";

// Shared Zod schemas describe the common request and response shapes.
const toSchema = (schema: z.ZodTypeAny) =>
  zodToJsonSchema(schema, { target: "openApi3", $refStrategy: "none", definitionPath: "components" }) as Record<string, unknown>;

const errorBody = z.object({ error: z.string(), message: z.string() });
const validationBody = z.object({
  error: z.literal("invalid_request"),
  issues: z.array(z.object({ path: z.string(), message: z.string() }))
});
const pieceSummary = piece.omit({ content: true });
const listBody = z.object({ items: z.array(pieceSummary), nextCursor: z.string().nullable() });
const libraryBody = z.object({
  items: z.array(
    piece.pick({ id: true, title: true, status: true, style: true, language: true, isFragment: true, includeInMemory: true, createdAt: true, updatedAt: true }).extend({ lines: z.array(z.string()) })
  )
});
const markedLine = z.object({ text: z.string(), marks: z.array(z.tuple([z.number().int(), z.number().int()])) });
const searchResult = piece
  .pick({ id: true, language: true, style: true, isFragment: true, createdAt: true, updatedAt: true })
  .extend({ status: piece.shape.status.optional(), firstLine: markedLine, match: markedLine.nullable(), titleMatch: markedLine.nullable(), evidence: z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive(), revision: z.string() }).optional() });
const searchBody = z.object({ items: z.array(searchResult), close: z.array(searchResult), blended: z.array(searchResult).optional() });
const relatedNote = piece.pick({ id: true, title: true, language: true, style: true, createdAt: true, updatedAt: true }).extend({ lines: z.array(z.string()) });
const relatedBody = z.object({
  related: z.array(relatedNote),
  forgotten: z.array(relatedNote),
  loose: z.array(relatedNote),
  looked: z.boolean(),
  keptOut: z.boolean(),
  usingWords: z.boolean().optional()
});
const noticedBody = z.object({ noticed: z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("returns"), note: relatedNote }),
  z.object({ kind: z.literal("repeats"), note: relatedNote, dates: z.array(z.string()) }),
  z.object({ kind: z.literal("crosses"), note: relatedNote, other: z.object({ language: z.enum(["hi", "en"]), createdAt: z.string() }) })
]).nullable() });
const exportBody = z.object({
  items: z.array(piece.pick({ id: true, title: true, status: true, style: true, createdAt: true, updatedAt: true, content: true }).extend({ cover: z.string().nullable() })),
  nextCursor: z.string().nullable()
});

const json = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { "application/json": { schema: toSchema(schema) } }
});

const errors = {
  "401": json(errorBody, "Not signed in, or the session has expired."),
  "500": json(errorBody, "Something went wrong on the server. No internal details are included.")
};

const idParam = { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } };
const versionIdParam = { ...idParam, name: "versionId" };
const pdfContent = { "application/pdf": { schema: { type: "string", format: "binary" } } };
const otherIdParam = { ...idParam, name: "otherId" };
const empty = { description: "Done." };
const missing = json(errorBody, "Not found.");
const limited = json(errorBody, "Too many requests.");
const exportCursorExample = encodeCursor({
  updatedAt: "2026-01-01T00:00:00.000Z",
  id: "00000000-0000-4000-8000-000000000000"
});

const existingPaths = {
    "/health": {
      get: { summary: "Is the API running?", security: [], responses: { "200": json(z.object({ ok: z.boolean() }), "Running.") } }
    },
    "/api/session": {
      get: { summary: "Check the current session", responses: { "204": empty, ...errors } }
    },
    "/api/documents": {
      get: {
        summary: "List your saved PDFs and reserved bytes",
        responses: { "200": json(documentList, "Your PDF library."), "429": limited, ...errors }
      }
    },
    "/api/documents/{id}": {
      get: {
        summary: "Download one of your PDFs",
        parameters: [idParam],
        responses: { "200": { description: "The PDF.", content: pdfContent }, "404": missing, "429": limited, ...errors }
      },
      put: {
        summary: "Save a PDF under a client-generated ID",
        description: "The same name and bytes under the same ID are safe to retry. PDFs have a 25 MiB file limit and a separate 200 MiB account quota.",
        parameters: [idParam, { name: "name", in: "query", required: true, schema: toSchema(pdfName) }],
        requestBody: { required: true, content: pdfContent },
        responses: {
          "204": empty, "400": json(errorBody, "Invalid PDF or filename."), "404": missing,
          "409": json(errorBody, "ID already in use for another PDF."),
          "413": json(errorBody, "File size or account quota exceeded."),
          "415": json(errorBody, "Unsupported content type."), "429": limited, ...errors
        }
      },
      delete: {
        summary: "Delete one of your PDFs and queue its file for removal",
        parameters: [idParam],
        responses: { "204": empty, "404": missing, "429": limited, ...errors }
      }
    },
    "/api/export": {
      get: {
        summary: "Download your writing",
        parameters: [{ name: "cursor", in: "query", required: false, example: exportCursorExample, schema: { type: "string", minLength: 1, maxLength: 200 } }],
        responses: { "200": json(exportBody, "One page."), "400": json(errorBody, "Invalid cursor."), "429": limited, ...errors }
      }
    },
    "/api/account/onboarding": {
      get: {
        summary: "Read the writer's onboarding completion state",
        responses: {
          "200": json(onboardingStateResponse, "Onboarding state for the signed-in writer."),
          "429": limited,
          ...errors
        }
      },
      put: {
        summary: "Record onboarding completion or skip for the signed-in writer",
        requestBody: { required: true, content: { "application/json": { schema: toSchema(completeOnboardingInput) } } },
        responses: {
          "200": json(onboardingStateResponse, "Canonical onboarding state after idempotent recording."),
          "400": json(validationBody, "Invalid onboarding status."),
          "415": json(errorBody, "Unsupported content type."),
          "429": limited,
          ...errors
        }
      }
    },
    "/api/account/delete-link": {
      post: { summary: "Request an account deletion link", responses: { "204": empty, "404": missing, "429": limited, "503": json(errorBody, "Email unavailable."), ...errors } }
    },
    "/api/feedback": {
      post: {
        summary: "Submit authenticated feedback or volunteer for writer research",
        requestBody: { required: true, content: { "application/json": { schema: toSchema(feedbackInput) } } },
        responses: {
          "204": empty,
          "400": json(errorBody, "Invalid feedback payload."),
          "404": missing,
          "415": json(errorBody, "Unsupported content type."),
          "429": limited,
          "503": json(errorBody, "Feedback or email delivery unavailable."),
          ...errors
        }
      }
    },
    "/api/account/deletion/check": {
      post: {
        summary: "Check an account deletion link", security: [],
        requestBody: { required: true, content: { "application/json": { schema: toSchema(deletionTokenInput) } } },
        responses: { "200": json(z.object({ email: z.string(), pieces: z.number(), pictures: z.number() }), "Account details."), "400": json(errorBody, "Invalid JSON."), "404": missing, "415": json(errorBody, "Unsupported content type."), ...errors }
      }
    },
    "/api/account/deletion": {
      post: {
        summary: "Delete an account with its link", security: [],
        requestBody: { required: true, content: { "application/json": { schema: toSchema(deletionTokenInput) } } },
        responses: { "204": empty, "400": json(errorBody, "Invalid JSON."), "404": missing, "415": json(errorBody, "Unsupported content type."), ...errors }
      }
    },
    "/api/noticed": {
      get: { summary: "A note about your writing", responses: { "200": json(noticedBody, "A note or none."), "429": limited, ...errors } }
    },
    "/api/pieces/{id}/related": {
      get: { summary: "Find related writing", parameters: [idParam], responses: { "200": json(relatedBody, "Echoes."), "404": missing, "429": limited, ...errors } }
    },
    "/api/pieces/{id}/related/{otherId}/dismissed": {
      put: { summary: "Hide a related piece", parameters: [idParam, otherIdParam], responses: { "204": empty, "404": missing, ...errors } },
      delete: { summary: "Restore a related piece", parameters: [idParam, otherIdParam], responses: { "204": empty, "404": missing, ...errors } }
    },
    "/api/pieces": {
      get: {
        summary: "List your pieces, newest first",
        description: "Leaves out `content`. Pass `nextCursor` back as `cursor` for the next page; it is null on the last page.",
        parameters: Object.entries((toSchema(listPiecesQuery).properties ?? {}) as Record<string, unknown>).map(([name, schema]) => ({
          name,
          in: "query",
          required: false,
          schema
        })),
        responses: { "200": json(listBody, "One page."), "400": json(z.union([errorBody, validationBody]), "Bad limit or cursor."), ...errors }
      }
    },
    "/api/library": {
      get: {
        summary: "Your whole library in one light list",
        description: "Every piece, newest written first, with its first two lines instead of the words. No paging (up to 5000).",
        responses: { "200": json(libraryBody, "All your pieces."), ...errors }
      }
    },
    "/api/search": {
      get: {
        summary: "Search your writing by its words",
        description:
          "Finds your pieces holding every word, or part of a word, in `q`: Hindi and English, and Hinglish typing finds Hindi writing. " +
          "Up to 20, best first. Each result has its first line and, when the words are on another line, that line; " +
          "`marks` are [start, end) offsets of the found words. `close` holds up to 5 more pieces about the same thing " +
          "without those words (by meaning, never also in `items`); it is empty when meaning search is unavailable.",
        parameters: Object.entries((toSchema(searchQuery).properties ?? {}) as Record<string, unknown>).map(([name, schema]) => ({ name, in: "query", required: name === "q", schema })),
        responses: { "200": json(searchBody, "Results, possibly none."), "400": json(validationBody, "No search words."), "429": limited, ...errors }
      }
    },
    "/api/pieces/{id}/sync": {
      post: {
        summary: "Write to a piece (and pick up changes from your other devices)",
        description:
          "The only way to write the words. The piece is created by its first sync, under an id the client makes. " +
          "`update` is Yjs data (base64) with the client's new changes; `stateVector` says what the client already has. " +
          "Title and language are in the Yjs data too (its `meta` map), so they merge like the words. " +
          "The answer holds what the client is missing. Merging is safe to repeat, so a retry changes nothing.",
        parameters: [idParam],
        requestBody: { required: true, content: { "application/json": { schema: toSchema(syncPieceInput), example: { stateVector: "AA==" } } } },
        responses: {
          "200": json(syncPieceOutput, "Merged. `update` holds what the client is missing."),
          "400": json(z.union([validationBody, errorBody]), "The body or the Yjs data is not valid."),
          "415": json(errorBody, "Unsupported content type."),
          "404": json(errorBody, "No such piece for you, and nothing to create it from."),
          ...errors
        }
      }
    },
    "/api/pieces/{id}/versions": {
      get: {
        summary: "List earlier saved versions of one of your pieces",
        parameters: [idParam],
        responses: {
          "200": json(pieceVersionsResponse, "Saved versions, newest first."),
          "404": missing,
          "429": limited,
          ...errors
        }
      },
      post: {
        summary: "Save a safety snapshot of one of your pieces before a partial restore",
        parameters: [idParam],
        responses: {
          "204": { description: "Snapshot saved (or already up to date)." },
          "404": missing,
          "429": limited,
          ...errors
        }
      }
    },
    "/api/pieces/{id}/versions/{versionId}/restore": {
      post: {
        summary: "Restore a saved version of one of your pieces",
        description:
          "Snapshots the live piece first so current words are kept, then applies the saved version's words and title as a forward Yjs update.",
        parameters: [idParam, versionIdParam],
        requestBody: {
          required: false,
          content: { "application/json": { schema: toSchema(restorePieceVersionInput), example: { stateVector: "AA==" } } }
        },
        responses: {
          "200": json(syncPieceOutput, "Restored as a forward Yjs update."),
          "400": json(z.union([validationBody, errorBody]), "The body or state vector is not valid."),
          "404": missing,
          "409": json(errorBody, "Stored piece could not be read."),
          "415": json(errorBody, "Unsupported content type."),
          "429": limited,
          ...errors
        }
      }
    },
    "/api/pieces/{id}": {
      get: {
        summary: "Get one piece",
        parameters: [idParam],
        responses: { "200": json(piece, "The piece, with `content`."), "404": json(errorBody, "No such piece for you."), ...errors }
      },
      delete: {
        summary: "Delete a piece",
        parameters: [idParam],
        responses: { "204": empty, "404": missing, ...errors }
      },
      patch: {
        summary: "Update a piece",
        description: "Send only the fields that change. The words, title and language are not written here (see sync).",
        parameters: [idParam],
        requestBody: { required: true, content: { "application/json": { schema: { ...toSchema(updatePieceInput), minProperties: 1 }, example: { status: "draft" } } } },
        responses: {
          "200": json(piece, "Updated."),
          "400": json(z.union([validationBody, errorBody]), "The body is not valid, or empty."),
          "415": json(errorBody, "Unsupported content type."),
          "404": json(errorBody, "No such piece for you."),
          ...errors
        }
      }
    },
    "/api/pictures": {
      get: {
        summary: "List your pictures, newest first",
        description: "Every picture you stored (covers and pictures in Notes), with the space they take together.",
        responses: { "200": json(pictureListResponse, "Your pictures."), ...errors }
      }
    },
    "/api/pictures/{id}/uses": {
      get: {
        summary: "Which of your pieces use a picture",
        description: "Pieces with it as their cover or in their text, newest first. Another writer's picture id gives an empty list.",
        parameters: [idParam],
        responses: { "200": json(pictureUsesResponse, "The pieces, possibly none."), "404": missing, ...errors }
      }
    },
    "/api/pictures/{id}": {
      delete: {
        summary: "Delete one of your pictures",
        description:
          "Takes it out of every piece that uses it (as a normal change your devices merge) and deletes the file itself, all or nothing: " +
          "when the file can't be deleted, nothing changes and the picture is still there to delete again. Can't be undone.",
        parameters: [idParam],
        responses: { "204": { description: "Deleted." }, "404": json(errorBody, "No such picture for you."), ...errors }
      },
      put: {
        summary: "Store one of your pictures (a cover, or a picture in Notes)",
        description:
          "Send the picture's bytes, JPEG or WebP (checked by the bytes themselves), at most 5 MB. The id is made by the client; " +
          "sending the same id again replaces it, so a retry is safe. Pictures go to your own private folder only. " +
          "All your pictures together take at most 200 MB. `?size=small` stores the small copy (at most 1 MB) of a picture you already stored; " +
          "for any other id it answers 404. At most 30 uploads a minute.",
        parameters: [idParam, { name: "size", in: "query", required: false, schema: { type: "string", enum: ["small"] } }],
        requestBody: { required: true, content: { "image/webp": { schema: { type: "string", format: "binary" } }, "image/jpeg": { schema: { type: "string", format: "binary" } } } },
        responses: {
          "204": { description: "Stored." },
          "404": json(errorBody, "A small copy for a picture you haven't stored."),
          "413": json(errorBody, "Larger than 5 MB (1 MB for a small copy), or your pictures have used all their space (`picture_space_full`)."),
          "415": json(errorBody, "Not a JPEG or WebP picture."),
          "429": json(errorBody, "Too many uploads in a minute."),
          ...errors
        }
      },
      get: {
        summary: "Get one of your pictures",
        description: "The picture's bytes. Only ever from your own folder: someone else's picture id answers 404.",
        parameters: [idParam, { name: "size", in: "query", required: false, schema: { type: "string", enum: ["small"] } }],
        responses: {
          "200": { description: "The picture.", content: { "image/webp": { schema: { type: "string", format: "binary" } }, "image/jpeg": { schema: { type: "string", format: "binary" } } } },
          "404": json(errorBody, "No such picture for you."),
          ...errors
        }
      }
    }
};

export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "Ink API",
    version: "0.1.0",
    description:
      "Writer routes need a Supabase access token: click Authorize and paste it. " +
      "Account deletion links use their own token. Pieces are limited to the signed-in writer: someone else's piece answers 404."
  },
  components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } } },
  security: [{ bearer: [] }],
  paths: {
    ...existingPaths,
    "/api/files": {
      get: {
        summary: "List your pictures and PDFs",
        responses: { "200": json(fileLibraryResponse, "Your files, grouped by type."), "429": limited, ...errors }
      }
    },
    "/api/files/pictures": existingPaths["/api/pictures"],
    "/api/files/pictures/{id}": existingPaths["/api/pictures/{id}"],
    "/api/files/pictures/{id}/uses": existingPaths["/api/pictures/{id}/uses"],
    "/api/files/pdfs": existingPaths["/api/documents"],
    "/api/files/pdfs/{id}": existingPaths["/api/documents/{id}"],
    "/api/files/pdfs/{id}/uses": {
      get: {
        summary: "List your pieces that use this PDF",
        parameters: [idParam],
        responses: { "200": json(pictureUsesResponse, "The writer's pieces, possibly none."), "404": missing, "429": limited, ...errors }
      }
    }
  }
};

/** Interactive API docs at /docs. Development only. */
export async function registerDocs(app: FastifyInstance) {
  await app.register(swagger, { mode: "static", specification: { document: openApiDocument as never } });
  await app.register(swaggerUi, { routePrefix: "/docs" });
}
