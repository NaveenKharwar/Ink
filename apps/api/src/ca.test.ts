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
