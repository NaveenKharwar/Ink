import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearOAuthReturnPath,
  consumeOAuthReturnPath,
  isSafeReturnPath,
  looksLikeEmail,
  mayHaveStoredSession,
  nextOtpValue,
  normalizeEmailKey,
  OAUTH_RETURN_KEY,
  parseOAuthError,
  problemOfError,
  remainingResendSeconds,
  sanitizeOtpInput,
  saveOAuthReturnPath
} from "./helpers";
import { problemText } from "./problems";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    size: () => map.size
  };
}

test("looksLikeEmail requires a real host and at least a two-letter TLD", () => {
  assert.equal(looksLikeEmail("mira@example.com"), true);
  assert.equal(looksLikeEmail("  mira+poems@sub.example.co.in "), true);
  assert.equal(looksLikeEmail("mira@example.c"), false);
  assert.equal(looksLikeEmail("mira@localhost"), false);
  assert.equal(looksLikeEmail("not-an-email"), false);
  assert.equal(looksLikeEmail(""), false);
});

test("sanitizeOtpInput strips formatting before truncating to 6 digits", () => {
  assert.equal(sanitizeOtpInput("123 456"), "123456");
  assert.equal(sanitizeOtpInput("123-456"), "123456");
  assert.equal(sanitizeOtpInput("Code: 048 921!"), "048921");
  assert.equal(sanitizeOtpInput("123456789"), "123456");
  assert.equal(sanitizeOtpInput("abc"), "");
});

test("nextOtpValue supports normal typing, backspace, formatted paste, and typing after a wrong 6-digit code", () => {
  assert.equal(nextOtpValue("123", "1234", false), "1234");
  assert.equal(nextOtpValue("123456", "12345", true), "12345");
  assert.equal(nextOtpValue("000000", "0000004", true), "4");
  assert.equal(nextOtpValue("000000", "4000000", true), "4");
  assert.equal(nextOtpValue("000000", "123 456", true), "123456");
  assert.equal(nextOtpValue("000000", "0000004", false), "000000");
});

test("remainingResendSeconds derives remaining seconds from an absolute timestamp", () => {
  const now = 1_700_000_000_000;
  assert.equal(remainingResendSeconds(undefined, now), 0);
  assert.equal(remainingResendSeconds(now - 5000, now), 0);
  assert.equal(remainingResendSeconds(now, now), 0);
  assert.equal(remainingResendSeconds(now + 1, now), 1);
  assert.equal(remainingResendSeconds(now + 59_100, now), 60);
  assert.equal(remainingResendSeconds(now + 12_000, now), 12);
});

test("normalizeEmailKey trims and lowercases email addresses", () => {
  assert.equal(normalizeEmailKey("  Mira@Example.COM "), "mira@example.com");
});

test("problemOfError distinguishes rate limit, offline, invalid email, wrong credentials, and server errors", () => {
  assert.equal(problemOfError({ status: 429 }), "rate-limited");
  assert.equal(problemOfError({ status: 400, code: "over_email_send_rate_limit" }), "rate-limited");
  assert.equal(problemOfError({ name: "AuthRetryableFetchError", status: 0 }), "offline");
  assert.equal(problemOfError({ status: 400, code: "email_address_invalid" }), "invalid-email");
  assert.equal(problemOfError({ status: 422, message: "Unable to validate email address" }), "invalid-email");
  assert.equal(problemOfError({ status: 400, code: "invalid_credentials" }), "wrong");
  assert.equal(problemOfError({ status: 503 }), "unknown");
  assert.match(problemText("invalid-email", true), /email address/);
  assert.match(problemText("rate-limited", true), /another email/);
  assert.match(problemText("rate-limited", false), /Too many tries/);
});

test("isSafeReturnPath allows only valid internal app routes and rejects open redirects or auth routes", () => {
  assert.equal(isSafeReturnPath("/all"), true);
  assert.equal(isSafeReturnPath("/all?filter=draft&style=poem"), true);
  assert.equal(isSafeReturnPath("/profile"), true);
  assert.equal(isSafeReturnPath("/pictures?id=123e4567-e89b-12d3-a456-426614174000"), true);
  assert.equal(isSafeReturnPath("/p/123e4567-e89b-12d3-a456-426614174000"), true);

  assert.equal(isSafeReturnPath("/"), false);
  assert.equal(isSafeReturnPath("//evil.example/all"), false);
  assert.equal(isSafeReturnPath("/\\evil.example"), false);
  assert.equal(isSafeReturnPath("https://evil.example/all"), false);
  assert.equal(isSafeReturnPath("javascript:alert(1)"), false);
  assert.equal(isSafeReturnPath("/set-password?token_hash=abc"), false);
  assert.equal(isSafeReturnPath("/delete-account?token=abc"), false);
  assert.equal(isSafeReturnPath("/privacy"), false);
  assert.equal(isSafeReturnPath("/p/not-a-uuid"), false);
  assert.equal(isSafeReturnPath("/unknown-route"), false);
  assert.equal(isSafeReturnPath("/all#access_token=secret"), false);
});

test("saveOAuthReturnPath, consumeOAuthReturnPath, and clearOAuthReturnPath validate and clear cleanly", () => {
  const storage = memoryStorage();
  saveOAuthReturnPath({ pathname: "/all", search: "?filter=draft" }, storage);
  assert.equal(storage.getItem(OAUTH_RETURN_KEY), "/all?filter=draft");
  assert.equal(consumeOAuthReturnPath(storage), "/all?filter=draft");
  assert.equal(storage.getItem(OAUTH_RETURN_KEY), null);
  assert.equal(consumeOAuthReturnPath(storage), null);

  // Tampered storage value is rejected and cleared.
  storage.setItem(OAUTH_RETURN_KEY, "//evil.example/phish");
  assert.equal(consumeOAuthReturnPath(storage), null);
  assert.equal(storage.getItem(OAUTH_RETURN_KEY), null);

  // Saving an unsafe or root path clears any stale value.
  saveOAuthReturnPath({ pathname: "/profile", search: "" }, storage);
  saveOAuthReturnPath({ pathname: "/", search: "" }, storage);
  assert.equal(storage.getItem(OAUTH_RETURN_KEY), null);

  saveOAuthReturnPath({ pathname: "/profile", search: "" }, storage);
  clearOAuthReturnPath(storage);
  assert.equal(storage.size(), 0);
});

test("parseOAuthError translates query and hash OAuth errors cleanly", () => {
  assert.equal(parseOAuthError("", ""), null);
  assert.match(parseOAuthError("?error=access_denied", "") ?? "", /cancelled/);
  assert.match(parseOAuthError("", "#error=server_error&error_description=boom") ?? "", /couldn’t finish Google sign-in/);
});

test("mayHaveStoredSession detects stored tokens, OAuth callbacks, and unavailable storage", () => {
  const makeStore = (entries: Record<string, string>) => {
    const keys = Object.keys(entries);
    return {
      get length() {
        return keys.length;
      },
      key(i: number) {
        return keys[i] ?? null;
      },
      getItem(k: string) {
        return entries[k] ?? null;
      }
    };
  };

  assert.equal(mayHaveStoredSession({ search: "", hash: "" }, makeStore({})), false);
  assert.equal(mayHaveStoredSession({ search: "", hash: "" }, makeStore({ "ink-scheme": "paper" })), false);
  assert.equal(mayHaveStoredSession({ search: "", hash: "" }, makeStore({ "sb-local-auth-token": '{"access_token":"x"}' })), true);
  assert.equal(mayHaveStoredSession({ search: "?code=abc", hash: "" }, makeStore({})), true);
  assert.equal(mayHaveStoredSession({ search: "", hash: "#access_token=abc" }, makeStore({})), true);
  assert.equal(mayHaveStoredSession({ search: "", hash: "" }, null), true);
});
