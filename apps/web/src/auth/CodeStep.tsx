import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatAuthWait } from "../lib/authTiming";
import { Loader } from "../ui/Loader";
import { checkCode, sendCode } from "./actions";
import { nextOtpValue, remainingResendSeconds } from "./helpers";
import { BackArrow, DoorMessage } from "./parts";
import { problemText } from "./problems";

type CodeNote = { kind: "error" | "info"; text: string } | null;

type Props = {
  email: string;
  resendUntilMs: number | undefined;
  onResent: () => void;
  onUsePassword: () => void;
  onChangeEmail: () => void;
};

export function CodeStep({ email, resendUntilMs, onResent, onUsePassword, onChangeEmail }: Props) {
  const [code, setCode] = useState("");
  const [codeFocused, setCodeFocused] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [codeNote, setCodeNote] = useState<CodeNote>(null);
  const [secondsLeft, setSecondsLeft] = useState(() => remainingResendSeconds(resendUntilMs));

  const codeInputRef = useRef<HTMLInputElement>(null);
  const verifyingRef = useRef(false);
  const lastAutoSubmittedRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    codeInputRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Recompute countdown from the absolute deadline so switching apps on mobile stays accurate.
  useEffect(() => {
    const sync = () => setSecondsLeft(remainingResendSeconds(resendUntilMs));
    sync();
    if (!resendUntilMs || resendUntilMs <= Date.now()) return;
    const interval = setInterval(sync, 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", sync);
    };
  }, [resendUntilMs]);

  const verifyCode = useCallback(
    async (digits: string) => {
      if (verifyingRef.current || resending) return;
      if (digits.length < 6) {
        setCodeNote({ kind: "error", text: "Enter all 6 digits from the email." });
        codeInputRef.current?.focus();
        return;
      }
      verifyingRef.current = true;
      lastAutoSubmittedRef.current = digits;
      setCodeBusy(true);
      setCodeNote(null);

      const result = await checkCode(email, digits);
      if (!mountedRef.current) return;

      verifyingRef.current = false;
      setCodeBusy(false);

      if (!result.ok) {
        setCodeNote({
          kind: "error",
          text:
            result.problem === "wrong"
              ? "That code doesn’t match. Check the newest email from Ink, or send a new code."
              : problemText(result.problem, false)
        });
        requestAnimationFrame(() => {
          codeInputRef.current?.focus();
        });
      }
    },
    [email, resending]
  );

  function handleCodeChange(rawValue: string) {
    const replaceAfterWrong = codeNote?.kind === "error" && code.length === 6;
    const digits = nextOtpValue(code, rawValue, replaceAfterWrong);
    setCode(digits);
    setCodeNote(null);
    if (digits.length < 6) {
      lastAutoSubmittedRef.current = null;
      return;
    }
    if (!verifyingRef.current && !resending && lastAutoSubmittedRef.current !== digits) {
      void verifyCode(digits);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void verifyCode(code);
  }

  async function handleResend() {
    if (resending || codeBusy || secondsLeft > 0) return;
    setResending(true);
    setCodeNote(null);
    const result = await sendCode(email);
    if (!mountedRef.current) return;
    setResending(false);
    if (result.ok) {
      setCode("");
      lastAutoSubmittedRef.current = null;
      onResent();
      setCodeNote({ kind: "info", text: "New code sent. Only the newest code works." });
      codeInputRef.current?.focus();
    } else {
      setCodeNote({
        kind: "error",
        text: problemText(result.problem === "wrong" ? "unknown" : result.problem, true)
      });
    }
  }

  const activeCell = Math.min(code.length, 5);
  const codeHasError = codeNote?.kind === "error";

  return (
    <div className="ink-step-enter">
      <button
        type="button"
        onClick={onChangeEmail}
        disabled={codeBusy || resending}
        className="touch-44 -ml-2 mb-3 inline-flex wide:mb-5 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-[13.5px] text-[var(--door-muted)] transition-colors duration-150 hover:text-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <BackArrow />
        <span>Back</span>
      </button>

      <form onSubmit={handleSubmit} noValidate className="m-0">
        <h1 className="m-0 font-display text-[28px] leading-[1.18] font-normal tracking-[-0.02em] text-ink wide:text-[38px] wide:leading-[1.16]">
          Check your email
        </h1>
        <p className="mt-2.5 mb-0 text-[14.5px] leading-[22px] text-[var(--door-muted)]">
          We sent a 6-digit code to{" "}
          <span className="font-medium text-[var(--door-ink)] [overflow-wrap:anywhere]">{email}</span>.{" "}
          <button
            type="button"
            onClick={onChangeEmail}
            disabled={codeBusy || resending}
            className="touch-44 cursor-pointer rounded-sm border-0 bg-transparent px-1 py-1 text-[14px] text-[var(--door-ink)] underline decoration-[var(--door-control-border)] underline-offset-3 hover:decoration-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            Change
          </button>
        </p>

        <label
          htmlFor="auth-code"
          className="mt-7 mb-2 block text-[13.5px] font-medium text-[var(--door-ink)]"
        >
          6-digit code
        </label>

        {/* Single real numeric input rendered as six archival cells in a 3 + 3 rhythm.
            No maxLength attribute so formatted pastes ("123 456", "123-456") are sanitized before slicing to 6 digits. */}
        <div className="relative h-14">
          <div
            aria-hidden="true"
            className="grid h-14 grid-cols-[repeat(3,minmax(0,1fr))_8px_repeat(3,minmax(0,1fr))] items-center gap-2"
          >
            {[0, 1, 2, -1, 3, 4, 5].map((slot, idx) =>
              slot === -1 ? (
                <span key={`gap-${idx}`} className="mx-auto block h-px w-2 bg-[var(--door-line-strong)]" />
              ) : (
                <div
                  key={slot}
                  className={`box-border flex h-14 items-center justify-center rounded-md bg-[var(--door-field)] text-[22px] font-medium tabular-nums transition-[border-color,box-shadow] duration-150 ${
                    codeHasError
                      ? "border-[1.5px] border-[var(--door-ink)]"
                      : codeFocused && slot === activeCell
                        ? "border-2 border-[var(--door-accent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_16%,transparent)]"
                        : code[slot]
                          ? "border border-[var(--door-ink)]"
                          : "border border-[var(--door-control-border)]"
                  }`}
                >
                  {code[slot] ? (
                    <span key={`${slot}-${code[slot]}`} className="ink-otp-digit">
                      {code[slot]}
                    </span>
                  ) : codeFocused && slot === activeCell ? (
                    <span className="ink-otp-caret" />
                  ) : null}
                </div>
              )
            )}
          </div>
          <input
            ref={codeInputRef}
            id="auth-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            readOnly={codeBusy || resending}
            aria-disabled={codeBusy || resending || undefined}
            aria-invalid={codeHasError || undefined}
            aria-describedby="auth-code-msg"
            onChange={(e) => {
              if (!codeBusy) handleCodeChange(e.target.value);
            }}
            onFocus={() => setCodeFocused(true)}
            onBlur={() => setCodeFocused(false)}
            className="absolute inset-0 h-full w-full cursor-text border-0 p-0 text-[16px] opacity-0"
          />
        </div>

        <div id="auth-code-msg" aria-live="polite">
          {codeNote && (
            <DoorMessage icon={codeNote.kind === "error"} muted={codeNote.kind === "info"}>
              {codeNote.text}
            </DoorMessage>
          )}
        </div>

        <button
          type="submit"
          disabled={codeBusy || resending}
          aria-busy={codeBusy || undefined}
          className="ink-door-primary mt-5 flex h-11 w-full cursor-pointer items-center justify-center rounded-md px-4 text-[14.5px] font-medium disabled:cursor-not-allowed disabled:opacity-85"
        >
          {codeBusy ? (
            <>
              <span className="sr-only">Verify and continue</span>
              <Loader size={18} label="Verifying code" tone="current" className="text-current" />
            </>
          ) : (
            "Verify and continue"
          )}
        </button>

        <div className="mt-4 border-t border-[var(--door-line)] pt-3 wide:mt-6 wide:pt-4 text-[13px] leading-[19px]">
          {secondsLeft > 0 ? (
            <p className="m-0 text-[var(--door-muted)] tabular-nums">
              New code available in {formatAuthWait(secondsLeft)}.
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--door-muted)]">Didn’t receive it? Check spam too.</span>
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={resending || codeBusy}
                aria-busy={resending || undefined}
                className="touch-44 cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[13px] font-medium text-[var(--door-ink)] underline decoration-[var(--door-control-border)] underline-offset-4 hover:decoration-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {resending ? "Sending a new code…" : "Send a new code"}
              </button>
            </div>
          )}

          <div className="mt-3">
            <button
              type="button"
              onClick={onUsePassword}
              disabled={codeBusy || resending}
              className="touch-44 -ml-1 cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[13px] text-[var(--door-ink)] underline decoration-[var(--door-line-strong)] underline-offset-4 hover:decoration-[var(--door-ink)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Sign in with password instead
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
