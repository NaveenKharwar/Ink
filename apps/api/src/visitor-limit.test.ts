import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryVisitorLimits } from "./visitor-limit.js";
import { loadEnv } from "./env.js";

test("visitor allowance is separate per address and recovers at the window boundary", () => {
  let time = 0;
  const limits = memoryVisitorLimits(2, () => time);
  for (let i = 0; i < 30; i++) assert.equal(limits.allow("203.0.113.7"), true);
  assert.equal(limits.allow("203.0.113.7"), false);
  assert.equal(limits.allow("2001:db8::1"), true);
  time = 59_999;
  assert.equal(limits.allow("203.0.113.7"), false);
  time = 60_000;
  assert.equal(limits.allow("203.0.113.7"), true);
});

test("full memory capacity denies untracked visitors without resetting a live allowance", () => {
  let time = 0;
  const limits = memoryVisitorLimits(1, () => time);
  for (let i = 0; i < 30; i++) assert.equal(limits.allow("203.0.113.7"), true);
  assert.equal(limits.allow("203.0.113.8"), false);
  assert.equal(limits.allow("203.0.113.7"), false);
  time = 60_000;
  assert.equal(limits.allow("203.0.113.8"), true);
  assert.throws(() => memoryVisitorLimits(0), /positive integer/);
});

test("proxy protection is opt-in and incomplete configuration fails startup validation", () => {
  const base = {
    NODE_ENV: "test", DATABASE_URL: "postgres://localhost/disposable",
    SUPABASE_URL: "http://localhost:54321", SUPABASE_SERVICE_ROLE_KEY: "synthetic"
  };
  assert.equal(loadEnv(base).DELETION_PROXY_IP, undefined);
  assert.throws(() => loadEnv({ ...base, DELETION_PROXY_IP: "127.0.0.1" }), /must be set together/);
  assert.throws(() => loadEnv({ ...base, DELETION_IP_MAX_CLIENTS: "10" }), /must be set together/);
  assert.throws(() => loadEnv({ ...base, DELETION_PROXY_IP: "0.0.0.0/0", DELETION_IP_MAX_CLIENTS: "10" }), /plain IP/);
  assert.throws(() => loadEnv({ ...base, DELETION_PROXY_IP: "127.0.0.1", DELETION_IP_MAX_CLIENTS: "0" }));
  assert.equal(loadEnv({ ...base, DELETION_PROXY_IP: "::ffff:127.0.0.1", DELETION_IP_MAX_CLIENTS: "10" }).DELETION_IP_MAX_CLIENTS, 10);
});
