import { readFileSync } from "node:fs";

const PEM_MARKER = "-----BEGIN CERTIFICATE-----";

// The database CA certificate as PEM text. The value is PEM (newlines may be written as "\n"), or the same PEM in base64.
export function parseCaCertificate(value: string): string {
  const trimmed = value.trim().replace(/\\n/g, "\n");
  if (trimmed.includes(PEM_MARKER)) return trimmed;
  const decoded = Buffer.from(trimmed, "base64").toString("utf8");
  if (decoded.includes(PEM_MARKER)) return decoded.trim();
  throw new Error("DATABASE_SSL_CA_PEM is not a PEM certificate or its base64 form.");
}

export function loadCaCertificate(env: { DATABASE_SSL_CA_PEM?: string | undefined; DATABASE_SSL_CA?: string | undefined }): string | undefined {
  if (env.DATABASE_SSL_CA_PEM) return parseCaCertificate(env.DATABASE_SSL_CA_PEM);
  if (env.DATABASE_SSL_CA) return readFileSync(env.DATABASE_SSL_CA, "utf8");
  return undefined;
}
