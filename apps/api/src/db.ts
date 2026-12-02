import pg from "pg";
import { loadCaCertificate } from "./ca.js";
import type { Env } from "./env.js";

export function createPool(env: Env, warn: (message: string) => void): pg.Pool {
  let ssl: pg.PoolConfig["ssl"];
  const ca = loadCaCertificate(env);
  if (ca) {
    ssl = { ca };
  } else if (env.NODE_ENV !== "development") {
    throw new Error("DATABASE_SSL_CA (a file path) or DATABASE_SSL_CA_PEM (the certificate) is required outside development (set NODE_ENV=development to skip it locally).");
  } else {
    ssl = { rejectUnauthorized: false };
    warn("No database certificate is set: it is not verified. Development only.");
  }
  return new pg.Pool({ connectionString: env.DATABASE_URL, ssl, max: 5 });
}
