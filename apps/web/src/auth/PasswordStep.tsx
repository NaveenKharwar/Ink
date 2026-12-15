import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader } from "../ui/Loader";
import { looksLikeEmail, signInWithPassword, type AuthProblem } from "./actions";
import { BackArrow, DoorMessage } from "./parts";
import { problemText } from "./problems";

type Props = {
  email: string;
  onEmailChange: (email: string) => void;
  hasActiveCode: boolean;
  onUseCode: (email: string) => Promise<AuthProblem | null>;
  onReturnToActiveCode: () => void;
  onBack: () => void;
};

export function PasswordStep({
  email,
  onEmailChange,
  hasActiveCode,
  onUseCode,
  onReturnToActiveCode,
  onBack
}: Props) {
  const [editingEmail, setEditingEmail] = useState(() => !looksLikeEmail(email));
  const [password, setPassword] = useState("");
  const [passwordShown, setPasswordShown] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [switchingToCode, setSwitchingToCode] = useState(false);
  const [passwordNote, setPasswordNote] = useState<string | null>(null);

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingEmail || !looksLikeEmail(email)) {
      emailRef.current?.focus();
    } else {
      passwordRef.current?.focus();
    }
  }, [editingEmail]);

  const busy = passwordBusy || switchingToCode;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmedEmail = email.trim();
    if (!looksLikeEmail(trimmedEmail)) {
      setEditingEmail(true);
      setPasswordNote(
        trimmedEmail
          ? "That doesn’t look like an email address. Check it and try again."
          : "Enter your email address to sign in with a password."
      );
      emailRef.current?.focus();
      return;
    }
    if (!password) {
      setPasswordNote("Enter your password to sign in.");
      passwordRef.current?.focus();
      return;
    }
    setPasswordBusy(true);
    setPasswordNote(null);
    const result = await signInWithPassword(trimmedEmail, password);
    setPasswordBusy(false);
    if (!result.ok) {
      if (result.problem === "wrong") {
        setPasswordNote("That password doesn’t match. Try again, or use a 6-digit code instead.");
      } else {
        setPasswordNote(problemText(result.problem, false));
      }
      passwordRef.current?.focus();
    }
  }

  async function handleSwitchToCode() {
    if (busy) return;
    const trimmedEmail = email.trim();
    if (!looksLikeEmail(trimmedEmail)) {
      setEditingEmail(true);
      setPasswordNote("Enter your email address first so Ink knows where to send the code.");
      emailRef.current?.focus();
      return;
    }
    if (hasActiveCode) {
      onReturnToActiveCode();
      return;
    }
    setSwitchingToCode(true);
    setPasswordNote(null);
    const problem = await onUseCode(trimmedEmail);
    setSwitchingToCode(false);
    if (problem) {
      setPasswordNote(problemText(problem === "wrong" ? "unknown" : problem, true));
    }
  }

  return (
    <div className="ink-step-enter">
      <button
        type="button"
        onClick={onBack}
        disabled={busy}
        className="touch-44 -ml-2 mb-3 inline-flex wide:mb-5 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-[13.5px] text-[var(--door-muted)] transition-colors duration-150 hover:text-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <BackArrow />
        <span>Back</span>
      </button>

      <form onSubmit={handleSubmit} noValidate className="m-0">
        <h1 className="m-0 font-display text-[28px] leading-[1.18] font-normal tracking-[-0.02em] text-ink wide:text-[38px] wide:leading-[1.16]">
          Sign in with password
        </h1>
        <p className="mt-2.5 mb-0 text-[14px] leading-[21px] text-[var(--door-muted)]">
          Works if you added a password in Profile. Otherwise, use a 6&#8209;digit code.
        </p>

        {editingEmail ? (
          <div className="mt-4 wide:mt-6">
            <label
              htmlFor="auth-password-email"
              className="mb-1.5 block text-[13.5px] font-medium text-[var(--door-ink)]"
            >
              Email
            </label>
            <input
              ref={emailRef}
              id="auth-password-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => {
                onEmailChange(e.target.value);
                setPasswordNote(null);
              }}
              className="ink-door-input box-border h-11 w-full rounded-md px-3.5 text-[16px]"
            />
          </div>
        ) : (
          <div className="mt-4 wide:mt-6 flex items-center justify-between gap-3 rounded-[10px] border border-[var(--door-line)] bg-[var(--door-paper-soft)]/70 px-3.5 py-2.5 text-[14px]">
            <span className="min-w-0 truncate font-medium text-[var(--door-ink)]">{email}</span>
            <button
              type="button"
              onClick={() => setEditingEmail(true)}
              disabled={busy}
              className="touch-44 shrink-0 cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-1 text-[13px] text-[var(--door-muted)] underline decoration-[var(--door-line-strong)] underline-offset-3 hover:text-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Change
            </button>
          </div>
        )}

        <div className="mt-3 wide:mt-4">
          <label
            htmlFor="auth-password"
            className="mb-1.5 block text-[13.5px] font-medium text-[var(--door-ink)]"
          >
            Password
          </label>
          <div className="relative">
            <input
              ref={passwordRef}
              id="auth-password"
              type={passwordShown ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              aria-invalid={Boolean(passwordNote) || undefined}
              aria-describedby={passwordNote ? "auth-password-msg" : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                setPasswordNote(null);
              }}
              className="ink-door-input box-border h-11 w-full rounded-md pr-16 pl-3.5 text-[16px]"
            />
            <button
              type="button"
              aria-pressed={passwordShown}
              onClick={() => setPasswordShown((s) => !s)}
              className="touch-44 absolute top-1.5 right-1.5 h-9 cursor-pointer rounded-md border-0 bg-transparent px-2.5 text-[13px] font-medium text-[var(--door-muted)] transition-colors duration-150 hover:text-[var(--door-ink)]"
            >
              {passwordShown ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        <div id="auth-password-msg" aria-live="polite">
          {passwordNote && <DoorMessage>{passwordNote}</DoorMessage>}
        </div>

        <button
          type="submit"
          disabled={busy}
          aria-busy={passwordBusy || undefined}
          className="ink-door-primary mt-4 wide:mt-5 flex h-11 w-full cursor-pointer items-center justify-center rounded-md px-4 text-[14.5px] font-medium disabled:cursor-not-allowed disabled:opacity-85"
        >
          {passwordBusy ? (
            <>
              <span className="sr-only">Sign in</span>
              <Loader size={18} label="Signing in" tone="current" className="text-current" />
            </>
          ) : (
            "Sign in"
          )}
        </button>

        <div className="mt-4 border-t border-[var(--door-line)] pt-3 wide:mt-6 wide:pt-4 text-[13px] leading-[19px]">
          <button
            type="button"
            onClick={() => void handleSwitchToCode()}
            disabled={busy}
            aria-busy={switchingToCode || undefined}
            className="touch-44 -ml-1 cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[13.5px] font-medium text-[var(--door-ink)] underline decoration-[var(--door-control-border)] underline-offset-4 hover:decoration-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {switchingToCode
              ? "Sending a 6-digit code…"
              : hasActiveCode
                ? "Enter your 6-digit code"
                : "Send a 6-digit code instead"}
          </button>
        </div>
      </form>
    </div>
  );
}
