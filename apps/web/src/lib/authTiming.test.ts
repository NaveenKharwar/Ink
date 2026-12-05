import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTH_RESEND_SECONDS, formatAuthWait } from "./authTiming.ts";

test("code and password-link resends wait a minute with a minutes-and-seconds display", () => {
  assert.equal(AUTH_RESEND_SECONDS, 60);
  assert.equal(formatAuthWait(AUTH_RESEND_SECONDS), "1:00");
  assert.equal(formatAuthWait(59), "0:59");
  assert.equal(formatAuthWait(1), "0:01");
  assert.equal(formatAuthWait(0), "0:00");
});
