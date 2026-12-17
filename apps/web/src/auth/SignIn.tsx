import { useEffect, useRef, useState } from "react";
import { AUTH_RESEND_SECONDS } from "../lib/authTiming";
import { newId } from "../lib/newId";
import { PRIVACY_URL } from "../lib/site";
import { systemScheme, useScheme, type Scheme } from "../lib/theme";
import { useArtworkPause } from "../lib/useArtworkPause";
import { useMediaQuery } from "../lib/useMediaQuery";
import { usePageHidden } from "../lib/usePageHidden";
import { NotebookEntryHeader } from "../onboarding/NotebookEntryHeader";
import { sendCode, type AuthProblem } from "./actions";
import { CodeStep } from "./CodeStep";
import { EmailStep } from "./EmailStep";
import { HalftoneSkyCoverPlate } from "./HalftoneSkyCoverPlate";
import { consumeOAuthErrorFromWindow, normalizeEmailKey, remainingResendSeconds } from "./helpers";
import { PasswordStep } from "./PasswordStep";

type Step = "email" | "code" | "password";

const isField = (el: EventTarget | null) => el instanceof HTMLInputElement;

// Direction 1 (The Front Cover) + Variation B (Halftone Consistency):
// Matches the notebook spread of onboarding so sign-in and notebook opening feel like one continuous book.
export function SignIn() {
  const hidden = usePageHidden();
  const [schemeChoice] = useScheme();
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const activeScheme: Scheme = schemeChoice === "system" ? systemScheme(prefersDark) : schemeChoice;

  const [step, setStep] = useState<Step>("email");
  const historySession = useRef(newId());
  const [email, setEmail] = useState("");
  const [typing, setTyping] = useState(false);
  const [userPaused, toggleArtworkPause] = useArtworkPause();
  const [focusEmailOnReturn, setFocusEmailOnReturn] = useState(false);
  const [oauthError, setOAuthError] = useState<string | null>(() => consumeOAuthErrorFromWindow());

  // Absolute resend deadlines per email so navigating between code, password, and email preserves active cooldowns.
  const [resendUntilByEmail, setResendUntilByEmail] = useState<Record<string, number>>({});

  useEffect(() => {
    window.history.replaceState({ ...window.history.state, inkSignInSession: historySession.current, inkSignInStep: "email", inkSignInDepth: 0 }, "");
    function restoreStep(event: PopStateEvent) {
      const next = event.state?.inkSignInSession === historySession.current ? event.state?.inkSignInStep : "email";
      if (next === "email" || next === "code" || next === "password") {
        if (event.state?.inkSignInSession !== historySession.current) {
          window.history.replaceState({ ...event.state, inkSignInSession: historySession.current, inkSignInStep: "email", inkSignInDepth: 0 }, "");
        }
        setFocusEmailOnReturn(next === "email");
        setStep(next);
      }
    }
    window.addEventListener("popstate", restoreStep);
    return () => window.removeEventListener("popstate", restoreStep);
  }, []);

  function goToStep(next: Step) {
    if (next === step) return;
    const depth = window.history.state?.inkSignInSession === historySession.current ? window.history.state.inkSignInDepth : 0;
    window.history.pushState({ ...window.history.state, inkSignInSession: historySession.current, inkSignInStep: next, inkSignInDepth: depth + 1 }, "");
    setStep(next);
  }

  const normalizedEmail = normalizeEmailKey(email);
  const activeDeadline = normalizedEmail ? resendUntilByEmail[normalizedEmail] : undefined;

  function markCodeSent(sentEmail: string, resume = false) {
    const key = normalizeEmailKey(sentEmail);
    const deadline = Date.now() + AUTH_RESEND_SECONDS * 1000;
    if (!resume) setResendUntilByEmail((prev) => ({ ...prev, [key]: deadline }));
    goToStep("code");
  }

  function returnToEmail() {
    setFocusEmailOnReturn(true);
    const state = window.history.state;
    if (state?.inkSignInSession === historySession.current && state.inkSignInDepth > 0) window.history.go(-state.inkSignInDepth);
    else goToStep("email");
  }

  async function sendCodeFromPassword(targetEmail: string): Promise<AuthProblem | null> {
    const trimmed = targetEmail.trim();
    const result = await sendCode(trimmed);
    if (!result.ok) return result.problem;
    setEmail(trimmed);
    markCodeSent(trimmed);
    return null;
  }

  return (
    <div
      data-scheme={activeScheme}
      className="ink-doorway ink-notebook ink-stage-enter relative flex min-h-dvh flex-col bg-surface text-ink wide:justify-center wide:bg-ground"
      onFocus={(e) => {
        if (isField(e.target)) setTyping(true);
      }}
      onBlur={(e) => {
        if (isField(e.target)) setTyping(false);
      }}
    >
      <NotebookEntryHeader
        scheme={activeScheme}
        action={
          <a
            href={PRIVACY_URL}
            target="_blank"
            rel="noreferrer"
            className="touch-44 rounded-md px-2 py-1.5 text-[13.5px] leading-5 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink"
          >
            Privacy
          </a>
        }
      >
        <span className="text-[12.5px] text-ink-muted">Sign in</span>
      </NotebookEntryHeader>

      {/* Front Cover spread */}
      <main
        aria-label="Sign in to Ink"
        className="relative z-10 mx-auto flex w-full max-w-[680px] grow flex-col px-0 pb-[clamp(0px,calc((100vw-680px)*1),32px)] wide:max-w-[1040px] wide:grow-0 wide:px-8 wide:pb-6"
      >
        <section className="ink-notebook-spread mx-auto flex w-full grow flex-col overflow-hidden rounded-[clamp(0px,calc((100vw-680px)*1),14px)] border-x-0 border-y border-line wide:grid wide:min-h-[580px] wide:grow-0 wide:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] wide:rounded-[14px] wide:border wide:shadow-[0_18px_48px_rgba(24,22,18,0.06)]">
          {/* Left form leaf */}
          <div className={`mx-auto flex w-full max-w-[540px] grow shrink-0 flex-col justify-between px-6 ${step === "email" ? "pt-6 pb-4" : "py-3"} wide:mx-0 wide:max-w-none wide:px-11 wide:py-10`}>
            <div className="my-auto w-full">
              {step === "email" && (
                <EmailStep
                  email={email}
                  onEmailChange={setEmail}
                  onCodeSent={markCodeSent}
                  activeDeadline={activeDeadline}
                  onUsePassword={() => goToStep("password")}
                  oauthError={oauthError}
                  onClearOAuthError={() => setOAuthError(null)}
                  focusInputOnMount={focusEmailOnReturn}
                />
              )}
              {step === "code" && (
                <CodeStep
                  email={email.trim()}
                  resendUntilMs={activeDeadline}
                  onResent={() => markCodeSent(email.trim())}
                  onUsePassword={() => goToStep("password")}
                  onChangeEmail={returnToEmail}
                />
              )}
              {step === "password" && (
                <PasswordStep
                  email={email}
                  onEmailChange={setEmail}
                  hasActiveCode={remainingResendSeconds(activeDeadline) > 0}
                  onUseCode={sendCodeFromPassword}
                  onReturnToActiveCode={() => goToStep("code")}
                  onBack={returnToEmail}
                />
              )}
            </div>
          </div>

          {/* Right artwork leaf */}
          <aside className="relative h-[var(--notebook-art-height)] flex-none overflow-hidden wide:h-auto wide:border-l wide:border-line">
            <div className="absolute inset-0">
              <HalftoneSkyCoverPlate paused={typing || hidden || userPaused} />

              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[max(44%,134px)] wide:h-[44%]"
                style={{
                  background:
                    "linear-gradient(to top, rgba(15,18,34,0.82) 0%, rgba(15,18,34,0.44) 48%, rgba(15,18,34,0) 100%)"
                }}
              />
              <p className="pointer-events-none absolute right-6 bottom-6 left-6 m-0 text-right font-display text-[16px] leading-[24px] text-balance text-white [text-shadow:0_1px_12px_rgba(14,18,34,0.65)]">
                Machines can fold the laundry. The poems are yours.
              </p>

              <button
                type="button"
                onClick={toggleArtworkPause}
                aria-pressed={userPaused}
                aria-label={userPaused ? "Resume artwork animation" : "Pause artwork animation"}
                title={userPaused ? "Resume artwork animation" : "Pause artwork animation"}
                className="touch-44 absolute top-3 right-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-[rgba(15,18,34,0.48)] text-white/95 backdrop-blur-xs transition-colors duration-150 hover:bg-[rgba(15,18,34,0.72)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {userPaused ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.5v13l11-6.5-11-6.5z" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                )}
              </button>

              <div aria-hidden="true" className="ink-returning-spine pointer-events-none absolute inset-0" />
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}
