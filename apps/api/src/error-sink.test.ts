import assert from "node:assert/strict";
import { test } from "node:test";
import { httpErrorReporter, parseErrorDsn, scrubErrorEvent } from "./error-sink.js";

test("scrubErrorEvent strips emails, tokens, UUIDs, and query strings while keeping route and requestId", () => {
  const event = scrubErrorEvent({
    requestId: "req-12345678",
    method: "get",
    route: "/api/search?q=secret+poem",
    statusCode: 500,
    errorCode: "PG_FAIL",
    errorName: "DatabaseError",
    message: "Query failed for writer@example.com user 11111111-1111-4111-8111-111111111111 Bearer tok_1234567890",
    stack: "Error at /api/pieces?q=my+words for 22222222-2222-4222-8222-222222222222"
  });

  assert.equal(event.requestId, "req-12345678");
  assert.equal(event.method, "GET");
  assert.equal(event.route, "/api/search");
  assert.equal(event.statusCode, 500);
  assert.ok(!event.message.includes("writer@example.com"));
  assert.ok(!event.message.includes("11111111-1111-4111-8111-111111111111"));
  assert.ok(!event.message.includes("tok_1234567890"));
  assert.ok(!event.stack?.includes("my+words"));
  assert.ok(!event.stack?.includes("22222222-2222-4222-8222-222222222222"));
});

test("parseErrorDsn validates GlitchTip/Sentry DSNs and httpErrorReporter sends scrubbed envelopes without throwing", async () => {
  assert.throws(() => parseErrorDsn("https://example.com/not-a-dsn"));
  const parsed = parseErrorDsn("https://abc123@errors.example.com/42");
  assert.equal(parsed.endpoint, "https://errors.example.com/api/42/envelope/");
  assert.match(parsed.authHeader, /sentry_key=abc123/);

  let capturedUrl = "";
  let capturedBody = "";
  let capturedAuth = "";
  const reporter = httpErrorReporter("https://abc123@errors.example.com/42", {
    release: "0.12.0",
    environment: "production",
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedBody = String(init?.body ?? "");
      capturedAuth = String((init?.headers as Record<string, string>)["X-Sentry-Auth"] ?? "");
      return new Response(null, { status: 200 });
    }
  });

  await reporter.capture({
    requestId: "trace-99999999",
    method: "POST",
    route: "/api/pieces/:id/sync",
    statusCode: 500,
    errorCode: "ERR_DB",
    message: "Failed for alice@example.com"
  });

  assert.equal(capturedUrl, "https://errors.example.com/api/42/envelope/");
  assert.match(capturedAuth, /sentry_key=abc123/);
  assert.ok(capturedBody.includes("trace-99999999"));
  assert.ok(capturedBody.includes("/api/pieces/:id/sync"));
  assert.ok(!capturedBody.includes("alice@example.com"));

  // Failures in the reporter never throw.
  let warned = "";
  const failing = httpErrorReporter("https://abc123@errors.example.com/42", {
    fetchImpl: async () => {
      throw new Error("network down");
    },
    onError: (msg) => {
      warned = msg;
    }
  });
  await failing.capture({ message: "boom" });
  assert.match(warned, /network down/);
});

test("error-sink scrubs UUIDs in routes and rejects non-loopback http DSNs or unsafe keys", () => {
  const scrubbed = scrubErrorEvent({
    route: "/api/pieces/11111111-1111-4111-8111-111111111111/sync?foo=bar",
    message: "postgres://ink:supersecret@db.internal:5432/postgres"
  });
  assert.equal(scrubbed.route, "/api/pieces/[redacted-id]/sync");
  assert.ok(!scrubbed.message.includes("supersecret"));

  assert.throws(() => parseErrorDsn("http://abc123@errors.example.com/42"));
  assert.doesNotThrow(() => parseErrorDsn("http://abc123@127.0.0.1:8000/42"));
  assert.doesNotThrow(() => parseErrorDsn("http://abc123@errors.internal/42", { allowInsecureHttp: true }));
  assert.throws(() => parseErrorDsn("https://bad%0d%0akey@errors.example.com/42"));
});
