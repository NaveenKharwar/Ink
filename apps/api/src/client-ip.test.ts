import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalClientIp, proxyClientIp } from "./client-ip.js";

test("normalizes equivalent IPv6 and mapped IPv4 addresses", () => {
  assert.equal(canonicalClientIp("203.0.113.7"), "203.0.113.7");
  assert.equal(canonicalClientIp("2001:0DB8:0:0:0:0:0:1"), "2001:db8::1");
  assert.equal(canonicalClientIp("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(canonicalClientIp("::ffff:cb00:7107"), "203.0.113.7");
});

test("accepts one visitor address only from the configured immediate proxy", () => {
  const trusted = "10.254.220.20";
  assert.equal(proxyClientIp("::ffff:10.254.220.20", trusted, ["X-Ink-Visitor-IP", "2001:0db8::1"]), "2001:db8::1");
  assert.equal(proxyClientIp("10.254.220.21", trusted, ["X-Ink-Visitor-IP", "203.0.113.7", "X-Forwarded-For", trusted]), null);
  assert.equal(proxyClientIp(trusted, "invalid", ["X-Ink-Visitor-IP", "203.0.113.7"]), null);
  assert.equal(proxyClientIp(trusted, trusted, []), null);
  assert.equal(proxyClientIp(trusted, trusted, ["X-Ink-Visitor-IP", "203.0.113.7", "x-ink-visitor-ip", "203.0.113.8"]), null);
  assert.equal(proxyClientIp(trusted, trusted, ["X-Ink-Visitor-IP", "203.0.113.7, 203.0.113.8"]), null);
});

test("rejects missing, ambiguous, scoped and malformed addresses", () => {
  for (const value of ["", " 203.0.113.7", "203.0.113.7 ", "203.0.113.7, 203.0.113.8", "fe80::1%eth0", "[::1]", "127.1", "not-an-ip"]) {
    assert.equal(canonicalClientIp(value), null, value);
  }
});
