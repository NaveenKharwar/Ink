import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileLogStream, loggerOptions, requestLog, resolveRequestId, scrubText } from "./logging.js";

test("fileLogStream rotates log files once maxBytes is reached and bounds retained backups", () => {
  const dir = mkdtempSync(join(tmpdir(), "ink-log-rot-"));
  const logPath = join(dir, "api.log");
  const echoed: string[] = [];
  try {
    const stream = fileLogStream(logPath, { maxBytes: 40, maxFiles: 2, echo: (line) => echoed.push(line) });
    stream.write("line-1-01234567890123456789\n"); // 28 bytes -> active
    stream.write("line-2-01234567890123456789\n"); // rotates line-1 -> .1
    stream.write("line-3-01234567890123456789\n"); // rotates line-2 -> .1, line-1 -> .2
    stream.write("line-4-01234567890123456789\n"); // rotates line-3 -> .1, line-2 -> .2, drops line-1
    stream.close?.();

    assert.equal(echoed.length, 4);
    assert.equal(readFileSync(logPath, "utf8"), "line-4-01234567890123456789\n");
    assert.equal(readFileSync(`${logPath}.1`, "utf8"), "line-3-01234567890123456789\n");
    assert.equal(readFileSync(`${logPath}.2`, "utf8"), "line-2-01234567890123456789\n");
    assert.equal(existsSync(`${logPath}.3`), false);
    assert.equal(statSync(logPath).mode & 0o077, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveRequestId accepts safe incoming trace IDs and replaces invalid values", () => {
  assert.equal(resolveRequestId("trace_1234-abcd"), "trace_1234-abcd");
  const bad = resolveRequestId("bad id\nwith-injection");
  assert.match(bad, /^[0-9a-f-]{36}$/);
  assert.match(resolveRequestId(undefined), /^[0-9a-f-]{36}$/);
  assert.match(resolveRequestId("short"), /^[0-9a-f-]{36}$/);
});

test("scrubText and requestLog remove credentials, emails, and query strings", () => {
  const scrubbed = scrubText("Failed for writer@example.com with Bearer secretToken12345 on postgres://admin:pass123@db.local/ink /api/search?q=rain");
  assert.ok(!scrubbed.includes("writer@example.com"));
  assert.ok(!scrubbed.includes("secretToken12345"));
  assert.ok(!scrubbed.includes("pass123"));
  assert.ok(!scrubbed.includes("rain"));
  assert.deepEqual(requestLog({ method: "GET", url: "/api/search?q=monsoon" }), { method: "GET", url: "/api/search" });
  const opts = loggerOptions(true);
  assert.ok(opts && typeof opts === "object" && "redact" in opts);
});
