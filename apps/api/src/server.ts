import { canEnableDevAuth, isLoopbackUrl, supabaseDevAuthProvider } from "./account/dev-auth.js";
import { mailpitMailer, resendMailer, noMailer, terminalMailer } from "./account/mail.js";
import { pgAccountRepo, supabaseAccountAuth } from "./account/repo.js";
import { buildApp } from "./app.js";
import { pgExportRepo } from "./export/repo.js";
import { pgPalmExperimentRepo } from "./palmCounts/routes.js";
import { pgSessionCheck, supabaseTokenVerifier, withLiveSession } from "./auth.js";
import { pgDocumentsRepo } from "./documents/repo.js";
import { supabaseDocumentStore } from "./documents/store.js";
import { createPool } from "./db.js";
import { createDiagnostics } from "./diagnostics.js";
import { fetchEmbedderMetrics, httpEmbeddingProvider } from "./embeddings/http.js";
import { httpErrorReporter, noErrorReporter } from "./error-sink.js";
import { pgEmbeddingsRepo } from "./embeddings/repo.js";
import { noEmbeddingQueue, startEmbeddingQueue } from "./embeddings/queue.js";
import { loadEnv, palmCountsEnabled, resolveOnboardingRolloutAt } from "./env.js";
import { fileLogStream, scrubText } from "./logging.js";
import { pgPiecesRepo } from "./pieces/repo.js";
import { pgPicturesRepo } from "./pictures/repo.js";
import { pgRateLimits } from "./rate-limit.js";
import { pgRelatedRepo } from "./related/repo.js";
import { pgMeaningRepo } from "./search/meaning.js";
import { supabasePictureStore } from "./pictures/store.js";
import { backlogAlert, pictureBacklog } from "./pictures/backlog.js";
import { memoryVisitorLimits } from "./visitor-limit.js";
import { readMemorySettings } from "./memory/settings.js";
import { createMemoryEngine } from "./memory/runtime.js";
import { pgVersionedEmbeddings } from "./embeddings/versioned.js";
import { preparedMemory } from "./embeddings/versioned-memory.js";
import { taskEmbeddingProvider } from "./embeddings/task-provider.js";
import { privateHostEntries } from "./env.js";

const env = loadEnv();
const onboardingRolloutAt = resolveOnboardingRolloutAt(env);
const logFile = env.LOG_FILE ?? (env.NODE_ENV === "development" ? "logs/api.log" : undefined);
const warnings: string[] = [];
const pool = createPool(env, (message) => warnings.push(message));
const memorySettings = env.MEMORY_MODE === "gemma" ? await readMemorySettings(env.GEMMA_SETTINGS_FILE!) : null;
const targetIndex = memorySettings ? pgVersionedEmbeddings(pool, memorySettings.configuration) : null;
if (targetIndex) await targetIndex.register();
const memory = memorySettings && targetIndex ? createMemoryEngine(
  memorySettings,
  taskEmbeddingProvider(env.EMBEDDER_URL!, memorySettings.configuration, env.EMBEDDER_SECRET!, memorySettings.requestTimeoutMs, privateHostEntries(env.EMBEDDER_PRIVATE_HOSTS)),
  targetIndex, preparedMemory(pool, memorySettings.configuration), pgPiecesRepo(pool), pgRelatedRepo(pool)
) : undefined;

// Meaning vectors are made in the background. Without an embedder nothing is queued and Related uses shared words.
const embeddings = env.EMBEDDER_URL && env.MEMORY_MODE !== "words"
  ? await startEmbeddingQueue(pool, pgEmbeddingsRepo(pool), memory ?? httpEmbeddingProvider(env.EMBEDDER_URL, undefined, undefined, env.EMBEDDER_SECRET), { warn: (m) => warnings.push(m) }, env.EMBED_QUIET_SECONDS)
  : noEmbeddingQueue;

// Search by meaning embeds the typed words as the writer waits, so it runs ahead of the background queue and gives up quickly.
const meaning = env.EMBEDDER_URL && env.MEMORY_MODE === "bge" ? { repo: pgMeaningRepo(pool), embedder: httpEmbeddingProvider(env.EMBEDDER_URL, undefined, 5_000, env.EMBEDDER_SECRET, "high") } : undefined;

const development = env.NODE_ENV === "development";
const appUrl = env.APP_URL ?? (development ? "http://localhost:5173" : null);
const localDevAuthEnabled = canEnableDevAuth({
  nodeEnv: env.NODE_ENV,
  supabaseUrl: env.SUPABASE_URL,
  databaseUrl: env.DATABASE_URL,
  appUrl
});
const localDevMail = development && isLoopbackUrl(env.SUPABASE_URL);
const pictureStore = supabasePictureStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
const pictureRepo = pgPicturesRepo(pool);
// Fully local development shares Supabase's Mailpit inbox. Loopback Supabase never hits Resend in development.
// Hosted Supabase or non-development environments require RESEND_API_KEY (or fail closed to noMailer).
const mailer = localDevAuthEnabled ? mailpitMailer()
  : localDevMail ? terminalMailer()
  : env.RESEND_API_KEY ? resendMailer(env.RESEND_API_KEY)
  : development ? terminalMailer() : noMailer;

const documents = pgDocumentsRepo(pool, supabaseDocumentStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY));
const accountRepo = pgAccountRepo(pool);

const palmExperimentRepo = pgPalmExperimentRepo(pool);
const palmExperiment = palmCountsEnabled(env.PALM_EXPERIMENT_COUNTS_ENABLED, localDevAuthEnabled) ? palmExperimentRepo : undefined;
const logStream = logFile
  ? fileLogStream(logFile, { maxBytes: env.LOG_MAX_BYTES, maxFiles: env.LOG_MAX_FILES })
  : undefined;
const diagnostics = createDiagnostics({
  queuePending: () => embeddings.pendingCount?.() ?? Promise.resolve(null),
  embedderMetrics: env.EMBEDDER_URL ? () => fetchEmbedderMetrics(env.EMBEDDER_URL!, env.EMBEDDER_SECRET) : undefined
});
let reportSinkError = (message: string) => {
  warnings.push(message);
};
const errorReporter = env.ERROR_REPORT_DSN
  ? httpErrorReporter(env.ERROR_REPORT_DSN, {
      environment: env.NODE_ENV,
      allowInsecureHttp: env.NODE_ENV !== "production",
      onError: (message) => reportSinkError(message)
    })
  : noErrorReporter;
const app = await buildApp({
  palmExperiment,
  documents,
  repo: pgPiecesRepo(pool),
  related: pgRelatedRepo(pool, env.MEMORY_MODE === "bge"),
  pictures: { store: pictureStore, repo: pictureRepo },
  limits: pgRateLimits(pool),
  deletionProtection: env.DELETION_PROXY_IP && env.DELETION_IP_MAX_CLIENTS
    ? { proxyIp: env.DELETION_PROXY_IP, limits: memoryVisitorLimits(env.DELETION_IP_MAX_CLIENTS) }
    : undefined,
  verify: withLiveSession(supabaseTokenVerifier(env.SUPABASE_URL), pgSessionCheck(pool)),
  embeddings,
  meaning,
  memory,
  logger: logStream ?? true,
  diagnostics,
  metricsSecret: env.METRICS_SECRET,
  errorReporter,
  docs: development,
  account: {
    repo: accountRepo,
    auth: supabaseAccountAuth(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
    pictures: pictureStore,
    pictureRepo,
    mailer,
    appUrl,
    onboardingRolloutAt
  },
  exports: pgExportRepo(pool),
  feedback: {
    mailer,
    emailOf: (userId) => accountRepo.emailOf(userId),
    enabled: env.FEEDBACK_ENABLED !== "false"
  },
  devAuth: localDevAuthEnabled && appUrl
    ? { provider: supabaseDevAuthProvider(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY), mailer, appUrl }
    : undefined
});
for (const message of warnings) app.log.warn(message);
reportSinkError = (message) => app.log.warn({ message: scrubText(message) }, "Error reporter failed");
if (!localDevMail && env.OPERATOR_ALERT_EMAIL && !env.RESEND_API_KEY) app.log.warn("Picture backlog alerts require RESEND_API_KEY");

const alertBacklog = !localDevMail && env.OPERATOR_ALERT_EMAIL && env.RESEND_API_KEY ? backlogAlert(mailer, env.OPERATOR_ALERT_EMAIL) : null;
let sweeping = false;
const pictureSweep = setInterval(() => {
  if (sweeping) return;
  sweeping = true;
  void (async () => {
    try {
      await pictureRepo.cleanup(pictureStore);
    } catch (err) {
      app.log.error({ err }, "Picture cleanup failed");
    }
    if (alertBacklog) {
      try {
        await alertBacklog(await pictureBacklog(pool));
      } catch (err) {
        app.log.error({ err }, "Picture backlog check failed");
      }
    }
  })().finally(() => { sweeping = false; });
}, 5 * 60_000);
pictureSweep.unref();

const palmSweep = setInterval(() => { void palmExperimentRepo.cleanup().catch(() => app.log.error("Palm experiment cleanup failed")); }, 60 * 60_000);
palmSweep.unref();
void palmExperimentRepo.cleanup().catch(() => app.log.error("Palm experiment cleanup failed"));

let documentCleanup: Promise<void> | undefined;
const sweepDocuments = () => {
  documentCleanup ??= documents.cleanup()
    .then((failures) => { if (failures) app.log.warn({ failures }, "PDF cleanup will retry"); })
    .catch(() => app.log.error("PDF cleanup failed"))
    .finally(() => { documentCleanup = undefined; });
};
const documentSweep = setInterval(sweepDocuments, 60_000);
documentSweep.unref();
sweepDocuments();

const metricsInterval = env.LOG_METRICS_INTERVAL_SECONDS
  ? setInterval(() => {
      void diagnostics.snapshot().then(
        (metrics) => app.log.info({ metrics }, "Operational metrics summary"),
        () => {}
      );
    }, env.LOG_METRICS_INTERVAL_SECONDS * 1000)
  : null;
metricsInterval?.unref();

app.addHook("onClose", async () => {
  clearInterval(pictureSweep);
  clearInterval(palmSweep);
  clearInterval(documentSweep);
  if (metricsInterval) clearInterval(metricsInterval);
  await documentCleanup;
  await embeddings.stop();
  await pool.end();
  logStream?.close?.();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

app.listen({ port: env.PORT, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
