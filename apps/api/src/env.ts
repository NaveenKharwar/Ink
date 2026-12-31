import { z } from "zod";
import { canonicalClientIp } from "./client-ip.js";
import { parseErrorDsn } from "./error-sink.js";

const envSchema = z.object({
  // Unset means production: certificate checks and no API docs. `pnpm dev` sets development.
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  // The database's CA certificate (PEM), as a file path or as the certificate itself (PEM text or base64). One of the two is required in production.
  DATABASE_SSL_CA: z.string().min(1).optional(),
  DATABASE_SSL_CA_PEM: z.string().min(1).optional(),
  SUPABASE_URL: z.string().url(),
  // Lets the API (and only the API) read and write the private pictures bucket. Never sent to browsers.
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  // Where the embedder service listens (apps/embedder). Without it nothing is embedded and Related uses shared words.
  // Only this machine, a Tailscale address (100.64.0.0/10) or a private network name listed in EMBEDDER_PRIVATE_HOSTS: the writing must never go to a public host.
  EMBEDDER_URL: z.string().url().optional(),
  // Comma-separated private network names the embedder may live under, e.g. ".railway.internal" or "embedder.flycast". Each needs two or more parts.
  EMBEDDER_PRIVATE_HOSTS: z.string().optional(),
  // Shared with the embedder (sent as X-Embedder-Secret). Required by the embedder when it is not on localhost.
  EMBEDDER_SECRET: z.string().min(16).optional(),
  MEMORY_MODE: z.enum(["bge", "gemma", "words"]).default("bge"),
  GEMMA_SETTINGS_FILE: z.string().min(1).optional(),
  // Seconds a piece must be quiet before it is embedded (default 30). Only the CI checks shorten it.
  EMBED_QUIET_SECONDS: z.coerce.number().int().positive().optional(),
  // A file the API appends its log lines to (ids, scores and errors, never writing). Development defaults to logs/api.log; elsewhere unset means terminal only.
  LOG_FILE: z.string().min(1).optional(),
  LOG_MAX_BYTES: z.coerce.number().int().positive().optional(),
  LOG_MAX_FILES: z.coerce.number().int().positive().max(100).optional(),
  LOG_METRICS_INTERVAL_SECONDS: z.coerce.number().int().positive().optional(),
  // Optional operator-only secret gating GET /api/internal/metrics (16+ characters). Unset leaves the route unmounted.
  METRICS_SECRET: z.string().min(16).optional(),
  // Optional self-hosted GlitchTip/Sentry DSN for privacy-scrubbed 5xx error envelopes. Unset disables outbound reporting.
  ERROR_REPORT_DSN: z.string().url().optional(),
  // Where the web app lives ("https://app.example"), for the link in the delete-account email. Development defaults to http://localhost:5173.
  APP_URL: z.string().url().optional(),
  // Sends the delete-account and feedback emails (Resend, the same sender as the sign-in emails). Development without it prints them in the terminal.
  RESEND_API_KEY: z.string().min(1).optional(),
  // Safe kill switch to disable feedback email delivery without affecting auth or account deletion.
  FEEDBACK_ENABLED: z.enum(["true", "false"]).optional(),
  PALM_EXPERIMENT_COUNTS_ENABLED: z.enum(["true", "false"]).optional(),
  OPERATOR_ALERT_EMAIL: z.string().email().optional(),
  // Both values opt into deletion-token protection behind a verified immediate proxy.
  DELETION_PROXY_IP: z.string().refine((value) => canonicalClientIp(value) !== null, "must be one plain IP address").optional(),
  DELETION_IP_MAX_CLIENTS: z.coerce.number().int().positive().max(100_000).optional(),
  // Optional UTC ISO-8601 rollout boundary: accounts created before this instant without an onboarding row
  // are treated as legacy writers (covers the window between applying migration 0016 and deploying the new web app).
  ONBOARDING_ROLLOUT_AT: z.string().datetime({ offset: true }).optional()
});

export function privateHostEntries(list: string | undefined): string[] {
  return (list ?? "").split(",").map((entry) => entry.trim().toLowerCase().replace(/^\./, "")).filter(Boolean);
}

export function isPrivateEmbedder(url: string, privateHosts: string[] = []): boolean {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  if (privateHosts.some((entry) => entry.includes(".") && (host === entry || host.endsWith(`.${entry}`)))) return true;
  const parts = host.split(".").map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}

export type Env = z.infer<typeof envSchema>;

export function palmCountsEnabled(setting: Env["PALM_EXPERIMENT_COUNTS_ENABLED"], localDevAuthEnabled: boolean) {
  return setting === "true" || (setting !== "false" && localDevAuthEnabled);
}

/**
 * Resolves the fixed onboarding rollout cutoff. Required in production so deployments
 * never accidentally enable onboarding for gap-window accounts; stays stable across restarts.
 */
export function resolveOnboardingRolloutAt(env: Pick<Env, "NODE_ENV" | "ONBOARDING_ROLLOUT_AT">): Date | null {
  if (env.ONBOARDING_ROLLOUT_AT) return new Date(env.ONBOARDING_ROLLOUT_AT);
  if (env.NODE_ENV === "production") {
    throw new Error(
      "Invalid environment. ONBOARDING_ROLLOUT_AT is required in production (set to the fixed UTC ISO-8601 onboarding rollout timestamp)."
    );
  }
  return null;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid environment. ${problems.join("; ")}`);
  }
  const { EMBEDDER_URL, EMBEDDER_PRIVATE_HOSTS } = result.data;
  if (result.data.MEMORY_MODE === "gemma" && (!result.data.GEMMA_SETTINGS_FILE || !EMBEDDER_URL || !result.data.EMBEDDER_SECRET
    || (result.data.EMBED_QUIET_SECONDS !== undefined && result.data.EMBED_QUIET_SECONDS !== 30))) {
    throw new Error("Gemma requires reviewed settings, private inference authentication and a 30-second quiet window.");
  }
  if (Boolean(result.data.DELETION_PROXY_IP) !== Boolean(result.data.DELETION_IP_MAX_CLIENTS)) {
    throw new Error("Invalid environment. DELETION_PROXY_IP and DELETION_IP_MAX_CLIENTS must be set together");
  }
  const privateHosts = privateHostEntries(EMBEDDER_PRIVATE_HOSTS);
  const tooBroad = privateHosts.filter((entry) => !entry.includes("."));
  if (tooBroad.length > 0) throw new Error(`Invalid environment. EMBEDDER_PRIVATE_HOSTS: ${tooBroad.join(", ")} needs two or more parts (like .railway.internal)`);
  if (EMBEDDER_URL && !isPrivateEmbedder(EMBEDDER_URL, privateHosts)) {
    throw new Error("Invalid environment. EMBEDDER_URL: must be localhost, a Tailscale (100.64.0.0/10) address or a name under EMBEDDER_PRIVATE_HOSTS");
  }
  if (result.data.ERROR_REPORT_DSN) {
    try {
      parseErrorDsn(result.data.ERROR_REPORT_DSN, { allowInsecureHttp: result.data.NODE_ENV !== "production" });
    } catch (err) {
      throw new Error(`Invalid environment. ${(err as Error).message}`);
    }
  }
  return result.data;
}
