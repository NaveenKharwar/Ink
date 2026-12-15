import { databaseConfig } from "./db.js";
import { loadEnv } from "./env.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCaCertificate, parseCaCertificate } from "./ca.js";

const pem = "-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----";

test("a PEM value is used as it is, with escaped newlines restored", () => {
  assert.equal(parseCaCertificate(pem), pem);
  assert.equal(parseCaCertificate(pem.replace(/\n/g, "\\n")), pem);
});

test("a base64 value is decoded to the PEM", () => {
  assert.equal(parseCaCertificate(Buffer.from(pem).toString("base64")), pem);
});

test("a value that is neither is refused", () => {
  assert.throws(() => parseCaCertificate("not a certificate"), /DATABASE_SSL_CA_PEM/);
});

test("the value wins over the file path, and neither set gives nothing", () => {
  assert.equal(loadCaCertificate({ DATABASE_SSL_CA_PEM: pem, DATABASE_SSL_CA: "/does/not/exist" }), pem);
  assert.equal(loadCaCertificate({}), undefined);
});

test("only local development without a CA permits plaintext Postgres", () => {
  const local = loadEnv({ NODE_ENV: "development", DATABASE_URL: "postgres://127.0.0.1/db?sslmode=disable",
    SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "test" });
  assert.equal(databaseConfig(local).ssl, false);
  assert.equal(databaseConfig({ ...local, DATABASE_URL: "postgres://[::1]/db" }).ssl, false);
  const remote = { ...local, DATABASE_URL: "postgres://db.example.org/db" };
  assert.throws(() => databaseConfig(remote), /DATABASE_SSL_CA/);
  assert.throws(() => databaseConfig({ ...local, NODE_ENV: "production" }));
  const secure = { ...remote, DATABASE_SSL_CA_PEM: pem };
  assert.deepEqual(databaseConfig(secure).ssl, { ca: pem, rejectUnauthorized: true });
  for (const override of ["sslmode=disable", "ssl=false", "sslmode=no-verify", "%73slrootcert=x", "host=localhost", "sslmode=require&sslmode=disable"]) {
    for (const NODE_ENV of ["development", "production"] as const) {
      assert.throws(() => databaseConfig({ ...secure, NODE_ENV, DATABASE_URL: remote.DATABASE_URL + "?" + override }));
    }
  }
  assert.throws(() => databaseConfig({ ...local, DATABASE_URL: local.DATABASE_URL + "&host=db.example.org" }));
});
