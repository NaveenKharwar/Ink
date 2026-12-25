import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/** Where log lines go when not to standard output (tests read them back). */
export type LogStream = { write(line: string): void; close?(): void };

export const DEFAULT_LOG_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_LOG_MAX_FILES = 5;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi;
const URL_USERINFO_PATTERN = /:\/\/[^@\s/]+@/g;
const QUERY_PATTERN = /\?[^\s"'<>]+/g;

/** Accepts a safe incoming trace ID header or generates a fresh UUID. */
export function resolveRequestId(header: string | string[] | undefined): string {
  const candidate = Array.isArray(header) ? header[0] : header;
  if (typeof candidate === "string" && REQUEST_ID_PATTERN.test(candidate)) return candidate;
  return randomUUID();
}

/** Strips emails, bearer/JWT tokens, URL credentials, and query strings from freeform log or error strings. */
export function scrubText(value: string): string {
  return value
    .replace(BEARER_PATTERN, "Bearer [redacted]")
    .replace(JWT_PATTERN, "[redacted-jwt]")
    .replace(URL_USERINFO_PATTERN, "://[redacted]@")
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(QUERY_PATTERN, "?[redacted]");
}

/**
 * What the log keeps of each request: the method and the path. Never the query string, because
 * a search carries the writer's own words there (`/api/search?q=…`).
 */
export const requestLog = (req: { method?: string; url?: string }) => ({
  method: req.method,
  url: req.url?.split("?")[0]
});

export type FileLogOptions = {
  maxBytes?: number;
  maxFiles?: number;
  echo?: (line: string) => void;
};

/**
 * Lines go to the terminal and are appended to a plain `.log` file with size-capped rotation
 * (`api.log` -> `api.log.1` .. `api.log.<maxFiles>`), so production logs never exhaust disk.
 */
export function fileLogStream(
  path: string,
  echoOrOptions: ((line: string) => void) | FileLogOptions = (line) => void process.stdout.write(line)
): LogStream {
  const opts: FileLogOptions = typeof echoOrOptions === "function" ? { echo: echoOrOptions } : echoOrOptions;
  const echo = opts.echo ?? ((line: string) => void process.stdout.write(line));
  const maxBytes = opts.maxBytes ?? DEFAULT_LOG_MAX_BYTES;
  const maxFiles = Math.max(1, opts.maxFiles ?? DEFAULT_LOG_MAX_FILES);

  mkdirSync(dirname(path), { recursive: true });
  let fd = openSync(path, "a", 0o600);
  let size = existsSync(path) ? statSync(path).size : 0;

  function rotate() {
    closeSync(fd);
    for (let i = maxFiles; i >= 1; i--) {
      const target = `${path}.${i}`;
      if (i === maxFiles && existsSync(target)) unlinkSync(target);
      const source = i === 1 ? path : `${path}.${i - 1}`;
      if (existsSync(source)) renameSync(source, target);
    }
    fd = openSync(path, "a", 0o600);
    size = 0;
  }

  return {
    write(line) {
      echo(line);
      const bytes = Buffer.byteLength(line, "utf8");
      if (maxBytes > 0 && size > 0 && size + bytes > maxBytes) rotate();
      writeSync(fd, line);
      size += bytes;
    },
    close() {
      try {
        closeSync(fd);
      } catch {
        // Already closed.
      }
    }
  };
}

const REDACT_PATHS = [
  "req.headers",
  "res.headers",
  "*.authorization",
  "*.cookie",
  "*.password",
  "*.secret",
  "*.x-metrics-secret",
  "*.token",
  "*.email",
  "*.userId",
  "*.user_id",
  "*.text",
  "*.content",
  "*.title",
  "*.ydoc",
  "*.update"
];

export function loggerOptions(logger: boolean | LogStream) {
  if (!logger) return false;
  return {
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    serializers: { req: requestLog },
    // A readable time (2026-10-07T15:02:11.123Z) instead of a bare number, so the file reads like a log.
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    ...(logger === true ? {} : { stream: logger })
  };
}
