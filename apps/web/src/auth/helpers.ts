import { DELETE_ACCOUNT } from "../lib/deleteLink";
import { SET_PASSWORD } from "../lib/passwordLink";
import { parseRoute } from "../lib/route";

// What went wrong, in terms the sign-in screens can speak about.
export type AuthProblem = "wrong" | "invalid-email" | "rate-limited" | "offline" | "unknown";

type AuthErrorLike = {
  status?: number;
  code?: string;
  name?: string;
  message?: string;
};

export const OAUTH_RETURN_KEY = "ink:auth-return";

const RESERVED_RETURN_PATHS = new Set(["/", "/index.html", "/privacy", SET_PASSWORD, DELETE_ACCOUNT]);

export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

/** Strips non-digits before applying the 6-digit limit so pasted formatted codes ("123 456", "123-456") stay intact. */
export function sanitizeOtpInput(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

/**
 * Computes the next 6-digit OTP value from an input event.
 * When `replaceOnNextDigit` is true (right after a wrong 6-digit code), typing a new digit
 * starts a fresh code instead of getting clipped behind the old 6 digits, while Backspace still edits.
 */
export function nextOtpValue(current: string, rawInput: string, replaceOnNextDigit: boolean): string {
  if (replaceOnNextDigit && current.length === 6 && rawInput.length > current.length) {
    if (rawInput.startsWith(current)) {
      return sanitizeOtpInput(rawInput.slice(current.length));
    }
    if (rawInput.endsWith(current)) {
      return sanitizeOtpInput(rawInput.slice(0, rawInput.length - current.length));
    }
  }
  return sanitizeOtpInput(rawInput);
}

/** Whole seconds remaining until an absolute resend deadline. */
export function remainingResendSeconds(untilMs: number | undefined, nowMs = Date.now()): number {
  if (!untilMs || untilMs <= nowMs) return 0;
  return Math.ceil((untilMs - nowMs) / 1000);
}

export function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

export function problemOfError(error: AuthErrorLike): AuthProblem {
  if (
    error.status === 429 ||
    error.code === "over_email_send_rate_limit" ||
    error.code === "over_request_rate_limit"
  ) {
    return "rate-limited";
  }
  if (!error.status || error.name === "AuthRetryableFetchError") return "offline";
  const msg = (error.message ?? "").toLowerCase();
  if (
    error.code === "validation_failed" ||
    error.code === "email_address_invalid" ||
    msg.includes("unable to validate email") ||
    msg.includes("invalid email")
  ) {
    return "invalid-email";
  }
  if (error.status >= 400 && error.status < 500) return "wrong";
  return "unknown";
}

/** Validates an internal same-origin return path so OAuth redirects cannot bounce to external URLs or auth pages. */
export function isSafeReturnPath(path: string): boolean {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return false;
  if (/[\r\n\0]/.test(path)) return false;
  let parsed: URL;
  try {
    parsed = new URL(path, "https://ink.local");
  } catch {
    return false;
  }
  if (parsed.origin !== "https://ink.local") return false;
  if (parsed.hash) return false;
  const pathname = parsed.pathname;
  if (RESERVED_RETURN_PATHS.has(pathname)) return false;
  const route = parseRoute(pathname);
  return route.kind !== "unknown" && route.kind !== "missing" && route.kind !== "new";
}

export function saveOAuthReturnPath(
  location: { pathname: string; search: string },
  storage: Pick<Storage, "setItem" | "removeItem"> | null = safeSessionStorage()
): void {
  if (!storage) return;
  const candidate = `${location.pathname}${location.search}`;
  try {
    if (isSafeReturnPath(candidate)) storage.setItem(OAUTH_RETURN_KEY, candidate);
    else storage.removeItem(OAUTH_RETURN_KEY);
  } catch {
    // Storage unavailable; OAuth still lands on `/`.
  }
}

export function consumeOAuthReturnPath(
  storage: Pick<Storage, "getItem" | "removeItem"> | null = safeSessionStorage()
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(OAUTH_RETURN_KEY);
    storage.removeItem(OAUTH_RETURN_KEY);
    return raw && isSafeReturnPath(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function clearOAuthReturnPath(
  storage: Pick<Storage, "removeItem"> | null = safeSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(OAUTH_RETURN_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

/** Reads OAuth callback error parameters from query or hash and turns them into plain sign-in copy. */
export function parseOAuthError(search: string, hash: string): string | null {
  const fromSearch = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const fromHash = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const code = fromSearch.get("error") ?? fromHash.get("error") ?? fromSearch.get("error_code") ?? fromHash.get("error_code");
  const description = fromSearch.get("error_description") ?? fromHash.get("error_description");
  if (!code && !description) return null;
  if (code === "access_denied") {
    return "Google sign-in was cancelled. Try again, or use your email.";
  }
  return "Ink couldn’t finish Google sign-in. Try again, or use your email.";
}

export function consumeOAuthErrorFromWindow(): string | null {
  if (typeof window === "undefined") return null;
  const message = parseOAuthError(window.location.search, window.location.hash);
  if (!message) return null;
  try {
    window.history.replaceState(null, "", window.location.pathname || "/");
  } catch {
    // Ignore history restrictions.
  }
  return message;
}

/**
 * Synchronously checks whether the browser may already have a stored Supabase session or an
 * in-flight OAuth/email callback, so signed-out visitors render SignIn without waiting on GoTrue.
 */
export function mayHaveStoredSession(
  location: { search: string; hash: string } = typeof window !== "undefined" ? window.location : { search: "", hash: "" },
  storage?: Pick<Storage, "length" | "key" | "getItem"> | null
): boolean {
  const search = new URLSearchParams(location.search.startsWith("?") ? location.search.slice(1) : location.search);
  const hash = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : location.hash);
  if (
    search.has("code") ||
    search.has("token_hash") ||
    hash.has("access_token") ||
    hash.has("refresh_token") ||
    hash.has("code")
  ) {
    return true;
  }
  let store = storage;
  if (store === undefined) {
    try {
      store = typeof window !== "undefined" ? window.localStorage : null;
    } catch {
      return true;
    }
  }
  if (!store) return true;
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token") && store.getItem(key)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
