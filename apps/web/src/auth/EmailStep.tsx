import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader } from "../ui/Loader";
import { continueWithGoogle, looksLikeEmail, sendCode } from "./actions";
import { DoorMessage, GoogleMark } from "./parts";
import { remainingResendSeconds } from "./helpers";
import { problemText } from "./problems";

type Props = {
  email: string;
  onEmailChange: (email: string) => void;
  activeDeadline?: number | undefined;
  onCodeSent: (sentEmail: string, resume?: boolean) => void;
  onUsePassword: () => void;
  oauthError: string | null;
  onClearOAuthError: () => void;
  focusInputOnMount: boolean;
};

export function EmailStep({
  email,
  onEmailChange,
  onCodeSent,
  activeDeadline,
  onUsePassword,
  oauthError,
  onClearOAuthError,
  focusInputOnMount
}: Props) {
  const [emailError, setEmailError] = useState<string | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const emailInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusInputOnMount) emailInputRef.current?.focus();
  }, [focusInputOnMount]);

  const busy = emailBusy || googleBusy;
  const shownGoogleError = googleError ?? oauthError;

  async function handleGoogle() {
    if (busy) return;
    setGoogleError(null);
    setEmailError(null);
    onClearOAuthError();
    setGoogleBusy(true);
    const result = await continueWithGoogle();
    if (!result.ok) {
      setGoogleBusy(false);
      setGoogleError(
        result.problem === "offline"
          ? problemText("offline", false)
          : "Ink couldn’t open Google sign-in. Try again, or use your email."
      );
    }
  }

  async function handleEmailSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmed = email.trim();
    if (!trimmed) {
      setEmailError("Enter your email address to continue.");
      emailInputRef.current?.focus();
      return;
    }
    if (!looksLikeEmail(trimmed)) {
      setEmailError("That doesn’t look like an email address. Check it and try again.");
      emailInputRef.current?.focus();
      return;
    }
    setEmailError(null);
    setGoogleError(null);
    onClearOAuthError();
    if (remainingResendSeconds(activeDeadline) > 0) return onCodeSent(trimmed, true);
    setEmailBusy(true);
    const result = await sendCode(trimmed);
    setEmailBusy(false);
    if (result.ok) {
      onEmailChange(trimmed);
      onCodeSent(trimmed);
    } else if (result.problem === "wrong") {
      setEmailError("Ink couldn’t send a code to that address. Check it and try again.");
    } else {
      setEmailError(problemText(result.problem, true));
    }
  }

  return (
    <div className="ink-step-enter">
      <header>
        <h1 className="m-0 font-display text-[28px] leading-[1.18] font-normal tracking-[-0.02em] text-ink [text-wrap:balance] wide:text-[38px] wide:leading-[1.16]">
          A home for everything you write.
        </h1>
        <p className="mt-2.5 mb-0 text-[15px] leading-[1.58] text-ink-muted [text-wrap:pretty]">
          Sign in or start a private archive.
        </p>
      </header>

      <div className="mt-6 wide:mt-7">
        <button
          type="button"
          onClick={() => void handleGoogle()}
          disabled={busy}
          aria-busy={googleBusy || undefined}
          className="ink-door-google flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-md px-4 text-[14.5px] font-medium disabled:cursor-not-allowed disabled:opacity-80"
        >
          {googleBusy ? (
            <>
              <span className="sr-only">Continue with Google</span>
              <Loader size={18} label="Opening Google sign-in" tone="current" className="text-ink" />
            </>
          ) : (
            <>
              <GoogleMark />
              <span>Continue with Google</span>
            </>
          )}
        </button>

        <div aria-live="polite">
          {shownGoogleError && <DoorMessage>{shownGoogleError}</DoorMessage>}
        </div>

        <div className="my-4 flex items-center gap-3 text-[12.5px] text-ink-muted">
          <span className="h-px grow bg-line" />
          <span>or with email</span>
          <span className="h-px grow bg-line" />
        </div>

        <form onSubmit={handleEmailSubmit} noValidate className="m-0 flex flex-col">
          <label
            htmlFor="auth-email"
            className="mb-1.5 block text-[13.5px] font-medium text-ink"
          >
            Email
          </label>
          <input
            ref={emailInputRef}
            id="auth-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            aria-invalid={Boolean(emailError) || undefined}
            aria-describedby={emailError ? "auth-email-msg" : undefined}
            onChange={(e) => {
              onEmailChange(e.target.value);
              setEmailError(null);
            }}
            className="ink-door-input box-border h-11 w-full rounded-md px-3.5 text-[16px]"
          />
          <div id="auth-email-msg" aria-live="polite">
            {emailError && <DoorMessage>{emailError}</DoorMessage>}
          </div>

          <button
            type="submit"
            disabled={busy}
            aria-busy={emailBusy || undefined}
            className="ink-door-primary mt-3 flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-md px-4 text-[14.5px] font-medium disabled:cursor-not-allowed disabled:opacity-85"
          >
            {emailBusy ? (
              <>
                <span className="sr-only">Continue with email</span>
                <Loader size={18} label="Sending verification code" tone="current" className="text-current" />
              </>
            ) : (
              "Continue with email"
            )}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between gap-2 text-[13px] text-ink-muted">
          <button
            type="button"
            onClick={onUsePassword}
            disabled={busy}
            className="touch-44 cursor-pointer rounded-md border-0 bg-transparent px-0 py-1 text-[13px] font-medium text-ink underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:decoration-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            Sign in with password
          </button>
          <span>Private by default</span>
        </div>
      </div>
    </div>
  );
}
