import { fileLibraryResponse } from "@ink/schemas";
import Fastify from "fastify";
import { registerDevAuthRoutes, type DevAuthDeps } from "./account/dev-auth.js";
import { registerAccountDeletionRoutes, registerAccountRoutes, type AccountDeps } from "./account/routes.js";
import { registerMetricsRoute, type Diagnostics } from "./diagnostics.js";
import { noEmbeddingQueue, type EmbeddingQueue } from "./embeddings/queue.js";
import type { ErrorReporter } from "./error-sink.js";
import type { ExportRepo } from "./export/repo.js";
import { registerExportRoutes } from "./export/routes.js";
import { registerFeedbackRoutes, type FeedbackDeps } from "./feedback/routes.js";
import { registerPalmExperiment, type PalmExperimentRepo } from "./palmCounts/routes.js";
import { requireUser, type VerifyToken } from "./auth.js";
import { registerDocumentRoutes } from "./documents/routes.js";
import type { DocumentsRepo } from "./documents/repo.js";
import { registerDocs } from "./docs.js";
import { registerErrorHandling } from "./errors.js";
import { loggerOptions, resolveRequestId, type LogStream } from "./logging.js";
import { memoryRateLimits, tooMany, type RateLimits } from "./rate-limit.js";
import type { PiecesRepo } from "./pieces/repo.js";
import { registerPieceRoutes } from "./pieces/routes.js";
import { listPictures, registerPictureRoutes } from "./pictures/routes.js";
import type { PicturesRepo } from "./pictures/repo.js";
import type { PictureStore } from "./pictures/store.js";
import type { RelatedRepo } from "./related/repo.js";
import { registerRelatedRoutes } from "./related/routes.js";
import { registerHealthRoutes } from "./routes/health.js";
import type { Meaning } from "./search/meaning.js";
import type { DeletionProtection } from "./visitor-limit.js";
import type { MemoryEngine } from "./memory/runtime.js";

export type AppDeps = {
  repo: PiecesRepo;
  related: RelatedRepo;
  pictures: { store: PictureStore; repo: PicturesRepo };
  verify: VerifyToken;
  /** Per-writer request limits. Without them, each app keeps its own counts in memory. */
  limits?: RateLimits;
  embeddings?: EmbeddingQueue;
  /** Search by meaning. Without it, search answers with words only. */
  meaning?: Meaning;
  memory?: MemoryEngine;
  /** True logs to standard output; a stream collects the lines instead (for tests). */
  logger?: boolean | LogStream;
  docs?: boolean;
  /** Deleting the account by an emailed link. Without it those routes don't exist. */
  account?: AccountDeps;
  /** Opt-in verified proxy identity and a shared allowance for deletion-token routes. */
  deletionProtection?: DeletionProtection;
  /** "Download all my writing". Without it that route doesn't exist. */
  exports?: ExportRepo;
  /** Authenticated in-app feedback and voluntary research contact requests. */
  feedback?: FeedbackDeps;
  /** Development-only OTP and password link terminal delivery. Never wired in production. */
  devAuth?: DevAuthDeps;
  documents?: DocumentsRepo;
  palmExperiment?: PalmExperimentRepo;
  /** Privacy-scrubbed rolling request/error/memory metrics. */
  diagnostics?: Diagnostics;
  /** Operator secret gating GET /api/internal/metrics. Unset keeps the route unmounted. */
  metricsSecret?: string;
  /** Optional privacy-scrubbed outbound error reporter for 5xx server failures. */
  errorReporter?: ErrorReporter;
  /** Receives registered routes when checking the API contract. */
  onRoute?: (method: string | string[], url: string) => void;
};

export async function buildApp({ repo, related, pictures, verify, limits = memoryRateLimits(), embeddings = noEmbeddingQueue, meaning, memory, logger = false, docs = false, account, deletionProtection, exports, feedback, devAuth, documents, palmExperiment, diagnostics, metricsSecret, errorReporter, onRoute }: AppDeps) {
  // Every request carries a safe trace ID (propagated or generated) across API and embedder logs.
  const app = Fastify({ logger: loggerOptions(logger), genReqId: (req) => resolveRequestId(req.headers["x-request-id"]) });
  if (onRoute) app.addHook("onRoute", (route) => onRoute(route.method, route.url));
  app.addHook("onSend", async (request, reply) => void reply.header("x-request-id", request.id));
  if (diagnostics) {
    app.addHook("onResponse", async (request, reply) => {
      diagnostics.recordRequest(request.method, request.routeOptions.url ?? "unmatched", reply.statusCode, reply.elapsedTime);
    });
  }
  app.decorateRequest("userId", "");
  registerErrorHandling(app, diagnostics, errorReporter);

  if (docs) await registerDocs(app);
  registerHealthRoutes(app);
  if (diagnostics && metricsSecret) registerMetricsRoute(app, metricsSecret, diagnostics);
  // The page the delete link opens works without signing in: the link itself is the proof.
  if (account) registerAccountDeletionRoutes(app, account, deletionProtection);
  if (devAuth) registerDevAuthRoutes(app, devAuth);
  if (palmExperiment) registerPalmExperiment(app, palmExperiment);

  await app.register(async (api) => {
    api.addHook("preHandler", requireUser(verify));
    api.addHook("preHandler", async (request, reply) => {
      const bucket = request.method === "POST" && request.routeOptions.url === "/api/pieces/:id/sync" ? "sync" : "requests";
      if (!(await limits.allow(request.userId, bucket))) return tooMany(reply);
    });
    // Asks nothing and answers nothing: it is the app's way to learn, before it shows the writer's
    // pages, that the sign-in is still accepted. No writer's data is read.
    api.get("/api/session", async (_request, reply) => reply.code(204).send());
    registerPieceRoutes(api, repo, embeddings, limits, meaning, memory);
    registerRelatedRoutes(api, related, limits, memory);
    registerPictureRoutes(api, pictures.store, pictures.repo, limits);
    if (account) registerAccountRoutes(api, account, limits);
    if (exports) registerExportRoutes(api, exports, limits);
    if (feedback) registerFeedbackRoutes(api, feedback, limits);
  });

  if (documents) await app.register(async (api) => {
    api.addHook("onRequest", requireUser(verify));
    api.addHook("onRequest", async (request, reply) => {
      if (!(await limits.allow(request.userId, request.method === "PUT" ? "uploads" : "requests"))) return tooMany(reply);
    });
    api.get("/api/files", async (request, reply) => {
      const [ownedPictures, pdfs] = await Promise.all([
        listPictures(pictures.repo, request.userId),
        documents.list(request.userId, true)
      ]);
      return reply.header("Cache-Control", "no-store").send(fileLibraryResponse.parse({ pictures: ownedPictures, pdfs }));
    });
    registerDocumentRoutes(api, documents);
  });

  return app;
}
