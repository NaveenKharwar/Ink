import type { CoverStyle } from "@ink/schemas";
import type { User } from "@supabase/supabase-js";
import { coverStyleFromStored } from "./coverStyle";
import { passwordProblemOf, type PasswordProblem } from "./password";
import { SET_PASSWORD } from "./passwordLink";
import type { SeasonChoice } from "./seasons";
import { supabase } from "./supabase";

// The writer's own settings live on their Supabase account (user metadata), so every
// device agrees. Only what the writer chose is kept: never a time zone or a location.
export type Account = {
  email: string;
  penName: string | null;
  seasons: SeasonChoice;
  coverStyle: CoverStyle;
  hasPassword: boolean;
  via: "google" | "code";
};

const CHOICES: SeasonChoice[] = ["auto", "south-asia", "north", "south"];

export function accountOf(user: User): Account {
  const meta = user.user_metadata ?? {};
  const penName = typeof meta.pen_name === "string" && meta.pen_name.trim() ? meta.pen_name.trim() : null;
  const providers: unknown = user.app_metadata?.providers;
  return {
    email: user.email ?? "",
    penName,
    seasons: CHOICES.includes(meta.seasons) ? meta.seasons : "auto",
    coverStyle: coverStyleFromStored(meta.cover_style),
    hasPassword: meta.has_password === true,
    via: Array.isArray(providers) && providers.includes("google") ? "google" : "code"
  };
}

export const PEN_NAME_MAX = 60;

export async function savePenName(name: string): Promise<boolean> {
  const { error } = await supabase.auth.updateUser({ data: { pen_name: name.trim().slice(0, PEN_NAME_MAX) || null } });
  return !error;
}

export async function saveSeasons(choice: SeasonChoice): Promise<boolean> {
  const { error } = await supabase.auth.updateUser({ data: { seasons: choice } });
  return !error;
}

export async function saveCoverStyle(style: CoverStyle): Promise<boolean> {
  const { error } = await supabase.auth.updateUser({ data: { cover_style: style } });
  return !error;
}

type PasswordResult = { ok: true } | { ok: false; problem: PasswordProblem };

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

async function sendDevPasswordLink(email: string): Promise<PasswordResult> {
  try {
    const res = await fetch("/api/dev/auth/password-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    if (res.ok) return { ok: true };
    if (res.status === 429) return { ok: false, problem: "rate-limited" };
    return { ok: false, problem: "unknown" };
  } catch {
    return { ok: false, problem: "offline" };
  }
}

// Adding or changing a password starts with an email: a link that works for 10 minutes and only once, and opens on
// any device. The link opens /set-password (auth/SetPasswordPage), which asks for the new password there.
// In local development against loopback Supabase, the local API prints the real link in the terminal.
export async function sendPasswordLink(email: string): Promise<PasswordResult> {
  if (isLocalDevAuthOrigin()) return sendDevPasswordLink(email);
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}${SET_PASSWORD}` });
  return error ? { ok: false, problem: passwordProblemOf(error) } : { ok: true };
}

// Opening the link signs this device in with a short-lived session that is only good for choosing the password.
export async function openPasswordLink(tokenHash: string): Promise<PasswordResult> {
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
  return error ? { ok: false, problem: passwordProblemOf(error) } : { ok: true };
}

// Supabase keeps only a hash. has_password is our own note so Profile can say "Password added.";
// Supabase itself doesn't tell the app whether an account has a password. Other devices are
// signed out afterwards: if someone else was in, they're out.
export async function setPassword(password: string): Promise<PasswordResult> {
  const { error } = await supabase.auth.updateUser({ password, data: { has_password: true } });
  if (error) return { ok: false, problem: passwordProblemOf(error) };
  await supabase.auth.signOut({ scope: "others" });
  return { ok: true };
}
