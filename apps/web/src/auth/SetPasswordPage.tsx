import { useEffect, useRef, useState, type FormEvent } from "react";
import { openPasswordLink, setPassword } from "../lib/account";
import type { PasswordProblem } from "../lib/password";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { readPasswordLink } from "../lib/passwordLink";
import { supabase } from "../lib/supabase";
import { Heading, InkHeader, Label, MainButton, Message, TextField } from "./parts";

type Step = "intro" | "form" | "done" | "expired";

const TEXT: Record<PasswordProblem, string> = {
  "link-expired": "This link has expired or was already used.",
  same: "That’s already your password. Choose a new one.",
  "rate-limited": "Too many tries for now. Wait a minute, then try again.",
  offline: "You seem to be offline. Check your connection and try again.",
  unknown: "Something went wrong on our side. Your writing is safe. Try again in a moment."
};

// Where the link in the password email lands, on any device. The link is only used when the writer presses
// Continue, so a mail scanner that opens it cannot use it up. It works for 10 minutes and once.
export function SetPasswordPage() {
  useDocumentTitle("Set password");
  // Read once, then taken out of the address bar.
  const [tokenHash] = useState(() => readPasswordLink(window.location.search));
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const [step, setStep] = useState<Step>(tokenHash ? "intro" : "expired");
  const [password, setPasswordValue] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const long = password.length >= 8;

  useEffect(() => {
    if (step === "form") field.current?.focus();
    if (step === "done" || step === "expired") heading.current?.focus();
    if (step !== "expired") return;
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (live) setSignedIn(Boolean(data.session));
    }, () => {});
    return () => { live = false; };
  }, [step]);

  async function proceed() {
    if (busy || !tokenHash) return;
    setBusy(true);
    const result = await openPasswordLink(tokenHash);
    setBusy(false);
    if (result.ok) return setStep("form");
    if (result.problem === "link-expired") return setStep("expired");
    setMessage(TEXT[result.problem]);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!long) {
      setFieldError("Make it at least 8 characters.");
      field.current?.focus();
      return;
    }
    setMessage(null);
    setFieldError(null);
    setBusy(true);
    const result = await setPassword(password);
    setBusy(false);
    if (!result.ok) {
      if (result.problem === "link-expired") return setStep("expired");
      if (result.problem === "same") {
        setFieldError(TEXT.same);
        field.current?.focus();
        return;
      }
      return setMessage(TEXT[result.problem]);
    }
    setPasswordValue("");
    setStep("done");
  }

  return (
    <div className="auth flex min-h-dvh flex-col items-center bg-auth-cream px-5 pt-8 pb-16 text-auth-ink">
      <main className="w-full max-w-[420px]">
        <InkHeader />
        <div aria-hidden="true" className="mb-6 mt-8 h-px w-full bg-auth-line">
          <div className="h-0.5 w-9 bg-auth-accent" />
        </div>
        {step === "intro" && (
          <>
            <Heading>Choose your new password</Heading>
            <p className="mt-2.5 mb-0 text-auth-muted">You asked to add or change the password on your Ink account.</p>
            <MainButton type="button" className="mt-6" busy={busy} onClick={() => void proceed()}>
              Continue
            </MainButton>
            {message && <Message>{message}</Message>}
          </>
        )}
        {step === "form" && (
          <form onSubmit={save} noValidate className="m-0">
            <Heading>Choose your new password</Heading>
            <Label htmlFor="set-password" className="mt-6">
              New password
            </Label>
            <p id="set-password-rule" className="mt-0 mb-2 text-[13px] leading-[18px] text-auth-muted">
              At least 8 characters
            </p>
            <div className="relative">
              <TextField
                ref={field}
                id="set-password"
                type={shown ? "text" : "password"}
                autoComplete="new-password"
                value={password}
                invalid={Boolean(fieldError)}
                aria-describedby={fieldError ? "set-password-rule set-password-error" : "set-password-rule"}
                className="pr-16"
                onChange={(e) => {
                  setPasswordValue(e.target.value);
                  setMessage(null);
                  setFieldError(null);
                }}
              />
              <button
                type="button"
                aria-pressed={shown}
                aria-controls="set-password"
                onClick={() => setShown(!shown)}
                className="touch-44 absolute top-1.5 right-1.5 h-9 cursor-pointer rounded-md border-0 bg-transparent px-2.5 text-[13px] text-auth-ink"
              >
                {shown ? "Hide" : "Show"}
              </button>
            </div>
            <div id="set-password-error" aria-live="polite">
              {fieldError && <Message>{fieldError}</Message>}
            </div>
            {message && <div role="alert"><Message>{message}</Message></div>}
            <MainButton type="submit" className="mt-4" busy={busy}>
              Save password
            </MainButton>
          </form>
        )}
        {step === "done" && (
          <>
            <Heading ref={heading} tabIndex={-1}>Your password is saved</Heading>
            <p className="mt-3 mb-0 max-w-[34ch] text-[15px] leading-6 text-auth-muted">You’re signed out on your other devices.</p>
            <a href="/" className="mt-7 inline-flex min-h-11 items-center justify-center rounded-auth-control bg-auth-ink px-6 text-[15px] font-medium text-white no-underline hover:bg-black">
              Open Ink
            </a>
          </>
        )}
        {step === "expired" && (
          <>
            <Heading ref={heading} tabIndex={-1}>This link can’t be used</Heading>
            <p className="mt-2.5 mb-0 text-auth-muted">
              A link works for 10 minutes and only once. Ask for a new one in Profile, or sign in with a code.
            </p>
            <MainButton type="button" className="mt-6" onClick={() => window.location.assign(signedIn ? "/profile" : "/")}>
              {signedIn ? "Go to Profile" : "Sign in with a code"}
            </MainButton>
          </>
        )}
      </main>
    </div>
  );
}
