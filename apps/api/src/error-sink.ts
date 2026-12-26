import { randomUUID } from "node:crypto";
import { scrubText } from "./logging.js";

const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

export type ErrorReportInput = {
  requestId?: string;
  method?: string;
  route?: string;
  statusCode?: number;
  errorCode?: string;
  errorName?: string;
  message: string;
  stack?: string;
  release?: string;
  environment?: string;
  timestamp?: string;
};

export type ScrubbedErrorEvent = {
  eventId: string;
  timestamp: string;
  requestId: string | null;
  method: string | null;
  route: string | null;
  statusCode: number | null;
  errorCode: string | null;
  errorName: string;
  message: string;
  stack: string | null;
  release: string | null;
  environment: string | null;
};

export interface ErrorReporter {
  capture(input: ErrorReportInput): Promise<void>;
}

export const noErrorReporter: ErrorReporter = {
  async capture() {}
};

function scrubErrorValue(value: string): string {
  return scrubText(value).replace(UUID_PATTERN, "[redacted-id]").slice(0, 1000);
}

/**
 * Strictly allowlists safe operational metadata and scrubs emails, bearer/JWT tokens,
 * query strings, and UUIDs so writer data or identities can never leave the server.
 */
export function scrubErrorEvent(input: ErrorReportInput): ScrubbedErrorEvent {
  return {
    eventId: randomUUID().replaceAll("-", ""),
    timestamp: input.timestamp ?? new Date().toISOString(),
    requestId: input.requestId ?? null,
    method: input.method ? input.method.toUpperCase() : null,
    route: input.route ? scrubErrorValue(input.route.split("?")[0] ?? "") : null,
    statusCode: typeof input.statusCode === "number" ? input.statusCode : null,
    errorCode: input.errorCode ?? null,
    errorName: (input.errorName || "Error").slice(0, 100),
    message: scrubErrorValue(input.message || "Unexpected error"),
    stack: input.stack ? scrubErrorValue(input.stack) : null,
    release: input.release ?? null,
    environment: input.environment ?? null
  };
}

type ParsedDsn = { endpoint: string; authHeader: string };

const SAFE_DSN_KEY = /^[A-Za-z0-9._-]+$/;

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "localhost" || clean === "127.0.0.1" || clean === "::1";
}

/** Parses a self-hosted GlitchTip or Sentry DSN (`https://<key>@<host>/<projectId>`). */
export function parseErrorDsn(dsn: string, options: { allowInsecureHttp?: boolean } = {}): ParsedDsn {
  const url = new URL(dsn);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("ERROR_REPORT_DSN must use http or https");
  }
  if (url.protocol === "http:" && !options.allowInsecureHttp && !isLoopbackHost(url.hostname)) {
    throw new Error("ERROR_REPORT_DSN must use https outside local development");
  }
  const publicKey = url.username;
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if (!publicKey || !SAFE_DSN_KEY.test(publicKey) || !projectId || !/^\d+$/.test(projectId)) {
    throw new Error("ERROR_REPORT_DSN must include a valid key and numeric project id");
  }
  const prefix = segments.length ? `/${segments.join("/")}` : "";
  const endpoint = `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`;
  const authHeader = `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=ink-api/1.0`;
  return { endpoint, authHeader };
}

/**
 * Sends strictly scrubbed error envelopes to a self-hosted GlitchTip/Sentry-compatible endpoint.
 * Never throws: error reporting failures must never disrupt writer requests.
 */
export function httpErrorReporter(
  dsn: string,
  options: {
    release?: string;
    environment?: string;
    allowInsecureHttp?: boolean;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    onError?: (message: string) => void;
  } = {}
): ErrorReporter {
  const parsed = parseErrorDsn(dsn, { allowInsecureHttp: options.allowInsecureHttp });
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3_000;

  return {
    async capture(input) {
      const event = scrubErrorEvent({
        ...input,
        release: input.release ?? options.release,
        environment: input.environment ?? options.environment
      });
      const payload = {
        event_id: event.eventId,
        timestamp: event.timestamp,
        level: "error",
        platform: "node",
        release: event.release ?? undefined,
        environment: event.environment ?? undefined,
        transaction: event.method && event.route ? `${event.method} ${event.route}` : undefined,
        tags: {
          request_id: event.requestId ?? "none",
          error_code: event.errorCode ?? "none",
          status_code: event.statusCode !== null ? String(event.statusCode) : "none"
        },
        exception: {
          values: [{ type: event.errorName, value: event.message }]
        },
        extra: event.stack ? { stack: event.stack } : undefined
      };
      const envelope = [
        JSON.stringify({ event_id: event.eventId, sent_at: new Date().toISOString() }),
        JSON.stringify({ type: "event" }),
        JSON.stringify(payload)
      ].join("\n");

      try {
        const res = await fetchImpl(parsed.endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-sentry-envelope",
            "X-Sentry-Auth": parsed.authHeader
          },
          body: envelope,
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (!res.ok) options.onError?.(`Error reporter answered ${res.status}`);
      } catch (err) {
        options.onError?.(`Error reporter unreachable: ${(err as Error).message}`);
      }
    }
  };
}
