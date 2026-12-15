# Sign-in and password emails: setup and checks

The sign-in code, the sign-up welcome and the password link are Supabase emails. Their settings live in the Supabase dashboard, not in the code, so this list is repeated for each place Ink runs (a laptop, a phone on the same network, production). A wrong setting only shows when someone tries the flow.

## How it works

- New and returning writers use an emailed six-digit code or Google. A writer with a password can enter it directly.
- Adding or changing a password: Profile sends an email with a link. The link works for 10 minutes and only once, and opens on any device. It opens `/set-password`, which asks for the new password after a click on Continue (a mail scanner that opens the link cannot use it up). Other devices are signed out once the password is saved.
- A writer who forgot a password signs in with a code.

## Supabase settings

1. **Authentication → URL Configuration → Redirect URLs.** The hosted Site URL is `https://app.withink.app`. Allow that origin and `https://app.withink.app/set-password`. The separate development project allows `http://localhost:5173`, `http://localhost:5173/set-password`, `http://<this machine's address>:5173/set-password` for a phone. An unlisted address falls back to the site URL.
2. **Authentication → Sign In / Providers → Google.** Enable Google in the Supabase dashboard using a production OAuth 2.0 Web Client whose authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`. Keep local development OAuth credentials in a separate client pointing to `http://127.0.0.1:54321/auth/v1/callback`.
3. **Authentication → Sign In / Providers → Email.** Confirm email is on. Codes have six digits and the minimum interval between sends is 60 seconds. Email OTP expiry is `600` seconds (10 minutes). It applies to sign-in codes and password links alike; each works once. Minimum password length is `8`.
4. **Authentication → Sign In / Providers → Email.** Secure password change is on.
5. **Authentication → Emails → SMTP Settings.** Custom SMTP through the email service, sender `hello@<Ink's domain>`, sender name `Ink`.
6. **Authentication → Emails → Templates.** Each template below is pasted whole, with its subject:

| Template | Subject | File |
| --- | --- | --- |
| Confirm sign up | Welcome to Ink, here is your code | `email-templates/confirm-signup.html` |
| Magic link or OTP | Your Ink sign-in code | `email-templates/sign-in-code.html` |
| Reset password | Set your Ink password | `email-templates/reset-password.html` |

The Reauthentication template is not used.

The files are written from one shared email layout, `apps/api/src/emails/` (the same layout the API's own emails use). To change an email, edit `templates.ts` or `layout.ts`, run `pnpm --filter @ink/api emails:write`, and paste each file it reports as changed into Supabase. A test fails when a file and the layout differ.

## Checks, in order

1. **Link goes to the right page.** In Profile press Add a password (or Change password). The email arrives with the subject "Set your Ink password", and the button opens `/set-password` on the same origin, showing "Choose your new password".
2. **Set the password.** Press Continue, choose a password of 8 or more characters, save. The page says "Your password is saved".
3. **Used link.** Open the same link again and press Continue. The page says "This link can't be used".
4. **Another device.** Press Change password again and open the new link on a phone or another browser. The password saves there without signing in first.
5. **Other devices are signed out.** The browser that asked for the link shows the sign-in page within a minute or on its next click. Signing in with the new password works.
6. **Sign-in emails.** A new address gets "Welcome to Ink, here is your code"; an existing account gets "Your Ink sign-in code". Each code works once.
7. **Expired link.** A link past 10 minutes shows "This link can't be used".

## Resend timing

The code screen and Profile use `AUTH_RESEND_SECONDS` (`60`) from `apps/web/src/lib/authTiming.ts`. Both display a minutes-and-seconds countdown and withhold their resend control during it. The provider's minimum per-user email interval is 60 seconds for this configuration. Supabase enforces its own limits on requests made directly to Auth. The project-wide email sending budget is separate from this per-user interval.
