import type { OnboardingCompletionStatus } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import { clearOAuthReturnPath } from "../auth/helpers";
import { PEN_NAME_MAX, savePenName, type Account } from "../lib/account";
import { account as accountApi } from "../lib/api";
import { useScheme, type Scheme } from "../lib/theme";
import { useMediaQuery } from "../lib/useMediaQuery";
import { OnboardingNotebook } from "./OnboardingNotebook";
import {
  clearOnboardingDraft,
  effectiveScheme,
  readOnboardingDraft,
  writeOnboardingDraft,
  type OnboardingStep
} from "./onboardingState";

type Props = {
  userId: string;
  account: Account;
  onFinished: (invite: boolean) => void;
};

export function OnboardingFlow({ userId, account, onFinished }: Props) {
  const [schemeChoice, setSchemeChoice] = useScheme();
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const activeScheme = effectiveScheme(schemeChoice, prefersDark);

  const [draft, setDraft] = useState(() => readOnboardingDraft(userId, account.penName ?? ""));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const savedPenNameRef = useRef((account.penName ?? "").trim());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    writeOnboardingDraft(userId, draft);
  }, [userId, draft]);

  async function persistPenNameIfChanged(rawName: string): Promise<void> {
    const trimmed = rawName.trim().slice(0, PEN_NAME_MAX);
    if (trimmed === savedPenNameRef.current) return;
    const ok = await savePenName(trimmed);
    if (!ok) throw new Error("Could not save the pen name");
    savedPenNameRef.current = trimmed;
  }

  function handleStepChange(nextStep: OnboardingStep) {
    if (submittingRef.current) return;
    setError(null);
    setDraft((prev) => ({ ...prev, step: nextStep }));
  }

  function handlePenNameChange(value: string) {
    setError(null);
    setDraft((prev) => ({ ...prev, penName: value.slice(0, PEN_NAME_MAX) }));
  }

  // Only explicitly choosing a colour on Step 2 writes `ink-scheme`.
  // Leaving Step 2 untouched or skipping keeps `"system"` (Follow my device).
  function handleSchemeChange(next: Scheme) {
    setError(null);
    setSchemeChoice(next);
  }

  async function finalize(status: OnboardingCompletionStatus) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      // Preserve any entered pen name even when skipping onboarding directly.
      await persistPenNameIfChanged(draft.penName);
      if (!mountedRef.current) return;
      const result = await accountApi.completeOnboarding(userId, status);
      if (!mountedRef.current) return;
      clearOnboardingDraft(userId);
      clearOAuthReturnPath();
      // New writers always land on a blank first writing page at `/`.
      window.history.replaceState(null, "", "/");
      onFinished(result.status !== "legacy");
    } catch {
      if (!mountedRef.current) return;
      submittingRef.current = false;
      setSubmitting(false);
      setError("Ink couldn’t finish opening your notebook. Check your connection and try again.");
    }
  }

  return (
    <OnboardingNotebook
      step={draft.step}
      onStepChange={handleStepChange}
      penName={draft.penName}
      onPenNameChange={handlePenNameChange}
      scheme={activeScheme}
      onSchemeChange={handleSchemeChange}
      onComplete={() => void finalize("completed")}
      onSkipToWriting={() => void finalize("skipped")}
      submitting={submitting}
      error={error}
    />
  );
}
