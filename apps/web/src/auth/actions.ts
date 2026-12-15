import type { AuthError } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { looksLikeEmail, problemOfError, saveOAuthReturnPath, type AuthProblem } from "./helpers";

export { looksLikeEmail, type AuthProblem };

export type Result = { ok: true } | { ok: false; problem: AuthProblem };

function toResult(error: AuthError | null): Result {
  return error ? { ok: false, problem: problemOfError(error) } : { ok: true };
}

async function runAuth(call: () => Promise<{ error: AuthError | null }>): Promise<Result> {
  try {
    const { error } = await call();
    return toResult(error);
  } catch {
    return { ok: false, problem: "offline" };
  }
}

export async function continueWithGoogle(): Promise<Result> {
  saveOAuthReturnPath(window.location);
  return runAuth(() =>
    supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin }
    })
  );
}

function isLocalDevAuthOrigin(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  const pageHost = window.location.hostname.toLowerCase();
  if (pageHost !== "127.0.0.1" && pageHost !== "localhost" && pageHost !== "::1" && pageHost !== "[::1]") return false;
  try {
    const rawUrl = window.__INK_CONFIG__?.supabaseUrl || __SUPABASE_URL__;
    const sbHost = new URL(rawUrl).hostname.toLowerCase();
    return sbHost === "127.0.0.1" || sbHost === "localhost" || sbHost === "::1" || sbHost === "[::1]";
  } catch {
    return false;
  }
}

async function sendDevOtp(email: string): Promise<Result> {
  try {
    const res = await fetch("/api/dev/auth/otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    if (res.ok) return { ok: true };
    if (res.status === 429) return { ok: false, problem: "rate-limited" };
    if (res.status === 400) return { ok: false, problem: "invalid-email" };
    return { ok: false, problem: "unknown" };
  } catch {
    return { ok: false, problem: "offline" };
  }
}

// One flow for new and returning writers: Supabase creates the account on the first code.
// In local development against loopback Supabase, the local API prints the real 6-digit code in the terminal.
export async function sendCode(email: string): Promise<Result> {
  if (isLocalDevAuthOrigin()) return sendDevOtp(email);
  return runAuth(() => supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } }));
}

export async function checkCode(email: string, token: string): Promise<Result> {
  return runAuth(() => supabase.auth.verifyOtp({ email, token, type: "email" }));
}

export async function signInWithPassword(email: string, password: string): Promise<Result> {
  return runAuth(() => supabase.auth.signInWithPassword({ email, password }));
}
