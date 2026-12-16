import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Mailer } from "./mail.js";
import { SUPABASE_TEMPLATES } from "../emails/templates.js";
import { escape } from "../emails/layout.js";

const devEmailBody = z.object({
  email: z.string().trim().email().max(320)
}).strict();

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const WINDOW_MS = 5 * 60_000;
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 20;

export type DevAuthErrorCode = "invalid-email" | "rate-limited" | "unknown";

export class DevAuthError extends Error {
  readonly code: DevAuthErrorCode;
  readonly status: number;

  constructor(code: DevAuthErrorCode, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface DevAuthLinkProvider {
  generateOtp(email: string): Promise<string>;
  generatePasswordTokenHash(email: string): Promise<string>;
}

export type DevAuthDeps = {
  provider: DevAuthLinkProvider;
  mailer: Mailer;
  appUrl: string;
  /** Optional clock override for deterministic rate-limit tests. */
  now?: () => number;
};

/** Fail-closed loopback check for URLs (SUPABASE_URL, DATABASE_URL, APP_URL). */
export function isLoopbackUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Fail-closed check for direct loopback client sockets (never trusts X-Forwarded-For). */
export function isLoopbackClientIp(ip: string | null | undefined): boolean {
  if (!ip) return false;
  return LOOPBACK_IPS.has(ip.trim().toLowerCase());
}

/**
 * Fail-closed activation gate for development-only auth endpoints.
 * Requires NODE_ENV=development AND loopback Supabase, Postgres, and APP_URL so hosted
 * Supabase, staging containers, or production domains can never activate these routes.
 */
export function canEnableDevAuth(config: {
  nodeEnv: string;
  supabaseUrl: string;
  databaseUrl: string;
  appUrl: string | null | undefined;
}): boolean {
  if (config.nodeEnv !== "development") return false;
  if (!isLoopbackUrl(config.supabaseUrl)) return false;
  if (!isLoopbackUrl(config.databaseUrl)) return false;
  for (const key of new URL(config.databaseUrl).searchParams.keys()) {
    if (/^(host|hostaddr|connectionstring)$/i.test(key)) return false;
  }
  if (!isLoopbackUrl(config.appUrl)) return false;
  return true;
}

type GenerateLinkResponse = {
  email_otp?: string;
  hashed_token?: string;
  properties?: {
    email_otp?: string;
    hashed_token?: string;
  };
  error_code?: string;
  msg?: string;
  message?: string;
};

async function callGenerateLink(
  supabaseUrl: string,
  serviceKey: string,
  body: Record<string, unknown>
): Promise<GenerateLinkResponse> {
  if (!isLoopbackUrl(supabaseUrl)) {
    throw new DevAuthError("unknown", 403, "Refused non-loopback Supabase URL for dev auth");
  }
  const res = await fetch(new URL("/auth/v1/admin/generate_link", supabaseUrl), {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const data = (await res.json().catch(() => ({}))) as GenerateLinkResponse;
  if (!res.ok) {
    if (res.status === 429) {
      throw new DevAuthError("rate-limited", 429, "Too many requests");
    }
    if (res.status >= 400 && res.status < 500) {
      throw new DevAuthError("invalid-email", 400, data.msg ?? data.message ?? "Could not generate link");
    }
    throw new DevAuthError("unknown", 502, `Auth service answered ${res.status}`);
  }
  return data;
}

/**
 * Generates real Supabase sign-in OTPs and password recovery tokens via a local loopback
 * Supabase admin API without triggering SMTP or Resend delivery. Refuses non-loopback URLs.
 */
export function supabaseDevAuthProvider(supabaseUrl: string, serviceKey: string): DevAuthLinkProvider {
  if (!isLoopbackUrl(supabaseUrl)) {
    throw new Error("supabaseDevAuthProvider accepts loopback SUPABASE_URL only");
  }
  return {
    async generateOtp(email) {
      const data = await callGenerateLink(supabaseUrl, serviceKey, { type: "magiclink", email });
      const otp = data.email_otp ?? data.properties?.email_otp;
      if (!otp || !/^\d{6}$/.test(otp)) {
        throw new DevAuthError("unknown", 502, "Auth service did not return a 6-digit code");
      }
      return otp;
    },
    async generatePasswordTokenHash(email) {
      const data = await callGenerateLink(supabaseUrl, serviceKey, { type: "recovery", email });
      const tokenHash = data.hashed_token ?? data.properties?.hashed_token;
      if (!tokenHash) {
        throw new DevAuthError("unknown", 502, "Auth service did not return a recovery token");
      }
      return tokenHash;
    }
  };
}

function createWindowLimiter(maxHits: number, now: () => number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = now();
    const cutoff = t - WINDOW_MS;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxHits) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    // Keep memory bounded if many distinct keys hit dev endpoints.
    if (hits.size > 500) {
      for (const [k, list] of hits) {
        if (!list.some((ts) => ts > cutoff)) hits.delete(k);
      }
    }
    return true;
  };
}

/**
 * Development-only routes deliver real 6-digit OTPs and password links to local Mailpit.
 * Protected by:
 * - fail-closed startup gate (`canEnableDevAuth`: NODE_ENV=development + loopback Supabase/DB/APP_URL)
 * - direct loopback socket check (rejects LAN / external clients with 403)
 * - in-memory per-IP and per-email rate limits
 * - zero token leakage in HTTP responses (`204 No Content`) or structured logs
 */
export function registerDevAuthRoutes(app: FastifyInstance, deps: DevAuthDeps) {
  const now = deps.now ?? (() => Date.now());
  const allowIp = createWindowLimiter(MAX_PER_IP, now);
  const allowEmail = createWindowLimiter(MAX_PER_EMAIL, now);

  const checkAccess = (rawIp: string | undefined, email: string): { ok: true } | { ok: false; status: 403 | 429; error: string; message: string } => {
    if (!isLoopbackClientIp(rawIp)) {
      return { ok: false, status: 403, error: "forbidden", message: "Development auth endpoints accept loopback requests only." };
    }
    if (!allowIp(rawIp ?? "loopback") || !allowEmail(email.toLowerCase())) {
      return { ok: false, status: 429, error: "rate-limited", message: "Too many requests. Wait a few minutes." };
    }
    return { ok: true };
  };

  app.post("/api/dev/auth/otp", { schema: { hide: true } }, async (request, reply) => {
    const remoteIp = request.socket.remoteAddress ?? request.ip;
    if (!isLoopbackClientIp(remoteIp)) {
      return reply.code(403).send({ error: "forbidden", message: "Development auth endpoints accept loopback requests only." });
    }
    const parsed = devEmailBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_email", message: "Invalid email address." });
    }
    const gate = checkAccess(remoteIp, parsed.data.email);
    if (!gate.ok) {
      return reply.code(gate.status).send({ error: gate.error, message: gate.message });
    }
    try {
      const otp = await deps.provider.generateOtp(parsed.data.email);
      await deps.mailer.send({
        to: parsed.data.email,
        subject: "Your Ink sign-in code (dev)",
        text: `Sign-in code: ${otp}\n\nThis code works for 10 minutes and only once.`,
        html: SUPABASE_TEMPLATES[1]!.html.replaceAll("{{ .Token }}", escape(otp))
      });
      return reply.code(204).send();
    } catch (err) {
      if (err instanceof DevAuthError) {
        return reply.code(err.status).send({ error: err.code, message: err.message });
      }
      request.log.error({ err: { message: (err as Error).message } }, "Dev OTP generation failed");
      return reply.code(502).send({ error: "unknown", message: "Could not generate sign-in code." });
    }
  });

  app.post("/api/dev/auth/password-link", { schema: { hide: true } }, async (request, reply) => {
    const remoteIp = request.socket.remoteAddress ?? request.ip;
    if (!isLoopbackClientIp(remoteIp)) {
      return reply.code(403).send({ error: "forbidden", message: "Development auth endpoints accept loopback requests only." });
    }
    const parsed = devEmailBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_email", message: "Invalid email address." });
    }
    const gate = checkAccess(remoteIp, parsed.data.email);
    if (!gate.ok) {
      return reply.code(gate.status).send({ error: gate.error, message: gate.message });
    }
    try {
      const tokenHash = await deps.provider.generatePasswordTokenHash(parsed.data.email);
      const link = `${deps.appUrl.replace(/\/+$/, "")}/set-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`;
      await deps.mailer.send({
        to: parsed.data.email,
        subject: "Set your Ink password (dev)",
        text: `Open this link to set your password:\n${link}\n\nThis link works for 10 minutes and only once.`,
        html: SUPABASE_TEMPLATES[2]!.html
          .replaceAll("{{ .RedirectTo }}", escape(`${deps.appUrl.replace(/\/+$/, "")}/set-password`))
          .replaceAll("{{ .TokenHash }}", escape(encodeURIComponent(tokenHash)))
      });
      return reply.code(204).send();
    } catch (err) {
      if (err instanceof DevAuthError) {
        return reply.code(err.status).send({ error: err.code, message: err.message });
      }
      request.log.error({ err: { message: (err as Error).message } }, "Dev password link generation failed");
      return reply.code(502).send({ error: "unknown", message: "Could not generate password link." });
    }
  });
}
