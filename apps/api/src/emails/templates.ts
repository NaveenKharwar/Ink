import { button, letter, letterCode, letterNote, letterSignature, letterText, letterTitle } from "./layout.js";

// The emails Supabase sends (sign-up, sign-in code, set password), written from the shared layout.
// `pnpm --filter @ink/api emails:write` writes them to docs/email-templates/, to paste into
// Supabase (Authentication → Emails → Templates); a test fails when the files and this drift apart.
// `{{ .Token }}` and the like are Supabase's own placeholders, filled in when it sends. The layout adds
// the sign-off to every email.

export type SupabaseTemplate = { file: string; name: string; subject: string; html: string };

export const SUPABASE_TEMPLATES: SupabaseTemplate[] = [
  {
    file: "confirm-signup.html",
    name: "Confirm sign up",
    subject: "Welcome to Ink, here is your code",
    html: letter([
      letterTitle("Welcome to Ink"),
      letterText("Enter this code to finish signing up."),
      letterCode("{{ .Token }}"),
      letterNote("The code works for 10 minutes and only once.", "0 32px 26px"),
      `<tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:17px;line-height:28px;color:#343631;padding:0 32px 20px;">Hi, I’m Naveen. I made Ink as a quiet place for your words. I’m glad you’re here.</td></tr>`,
      letterSignature("0 32px 24px"),
      letterNote("If you didn’t request this code, you can ignore this email.", "0 32px 32px")
    ])
  },
  {
    file: "sign-in-code.html",
    name: "Magic link or OTP",
    subject: "Your Ink sign-in code",
    html: letter([
      letterTitle("Sign in to Ink"),
      letterText("Someone asked to sign in to your Ink account. Enter this code to continue:"),
      letterCode("{{ .Token }}"),
      letterNote("This code works for 10 minutes and only once."),
      letterNote("If this wasn't you, you can ignore this email. Nothing will change.", "0 32px 24px"),
      letterSignature()
    ])
  },
  {
    file: "reset-password.html",
    name: "Reset password",
    subject: "Set your Ink password",
    html: letter([
      letterTitle("Choose your password"),
      letterText("You asked to add or change the password on your Ink account. Open the link below, on any device, to choose it.", "0 32px 20px"),
      button("{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery", "Choose my password"),
      letterNote("This link works for 10 minutes and only once."),
      letterNote("If this wasn't you, ignore this email. Your account stays as it is.", "0 32px 24px"),
      letterSignature()
    ])
  }
];
