import pg from "pg";
import { loadCaCertificate } from "./ca.js";
import type { Env } from "./env.js";

export function databaseConfig(env: Env): pg.PoolConfig {
  const url = new URL(env.DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) throw new Error("Invalid DATABASE_URL");
  const ca = loadCaCertificate(env);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  // The isolated ingress check reaches both local services through Docker's host gateway.
  const gateway = url.hostname === "host.docker.internal" && new URL(env.SUPABASE_URL).hostname === url.hostname;
  const local = env.NODE_ENV === "development" && !ca && (loopback || gateway);

  // pg parses connection parameters after the pool options. Keep host and TLS policy
  // out of that second parse, including duplicated and percent-encoded parameters.
  for (const [key, value] of url.searchParams) {
    if (local && key === "sslmode" && value === "disable") continue;
    if (/^(ssl.*|host|hostaddr|uselibpqcompat|connectionstring)$/i.test(key)) {
      throw new Error("Remove host and SSL overrides from DATABASE_URL");
    }
  }
  url.searchParams.delete("sslmode");
  if (!local && !ca) throw new Error("DATABASE_SSL_CA or DATABASE_SSL_CA_PEM is required outside local development.");
  return { connectionString: url.href, ssl: ca ? { ca, rejectUnauthorized: true } : false, max: 5 };
}

export function createPool(env: Env, warn: (message: string) => void): pg.Pool {
  const config = databaseConfig(env);
  if (!config.ssl) warn("Local development database connection uses no TLS.");
  return new pg.Pool(config);
}
