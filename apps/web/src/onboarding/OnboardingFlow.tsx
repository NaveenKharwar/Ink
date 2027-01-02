import type { OnboardingCompletionStatus } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import { clearOAuthReturnPath } from "../auth/helpers";
import { PEN_NAME_MAX, savePenName, type Account } from "../lib/account";
import { account as accountApi, pieces as piecesApi } from "../lib/api";
import { addPicture, cachedPicturePreview } from "../lib/pictures";
import { ALL_WRITING } from "../lib/route";
import { applyScheme, readScheme, saveScheme, type Scheme } from "../lib/theme";
import { useMediaQuery } from "../lib/useMediaQuery";
import { OnboardingNotebook, type StarterImportState } from "./OnboardingNotebook";
import {
  clearOnboardingDraft,
  effectiveScheme,
  readOnboardingDraft,
  writeOnboardingDraft,
  type OnboardingStep
} from "./onboardingState";
import { createStarterIds, importStarterContent } from "./starterContent";

type Props = {
  userId: string;
  account: Account;
  onFinished: (invite: boolean) => void;
};

export function OnboardingFlow({ userId, account, onFinished }: Props) {
  const [draft, setDraft] = useState(() => readOnboardingDraft(userId, account.penName ?? ""));
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  // Onboarding follows the device appearance unless the writer explicitly picks a colour on Step 2.
  const onboardingChoice = draft.scheme ?? "system";
  const activeScheme = effectiveScheme(onboardingChoice, prefersDark);

  useEffect(() => {
    applyScheme(onboardingChoice);
    return () => {
      applyScheme(readScheme());
    };
  }, [onboardingChoice]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importState, setImportState] = useState<StarterImportState | null>(null);

  const submittingRef = useRef(false);
  const savedPenNameRef = useRef((account.penName ?? "").trim());
  const mountedRef = useRef(true);
  const starterIdsRef = useRef(createStarterIds());
  const pendingInviteRef = useRef<boolean | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    writeOnboardingDraft(userId, draft);
  }, [userId, draft]);

  useEffect(() => {
    const current = window.history.state;
    const previous = current?.inkOnboardingUser === userId && current?.inkOnboardingStep === draft.step && current?.inkOnboardingPrevious === true;
    const depth = previous && Number.isInteger(current?.inkOnboardingDepth) ? current.inkOnboardingDepth : 0;
    window.history.replaceState({ ...current, inkOnboardingUser: userId, inkOnboardingStep: draft.step, inkOnboardingPrevious: previous, inkOnboardingDepth: depth }, "");
    function restoreStep(event: PopStateEvent) {
      const step = event.state?.inkOnboardingStep;
      if (!submittingRef.current && event.state?.inkOnboardingUser === userId && (step === 0 || step === 1 || step === 2)) {
        setError(null);
        setDraft((previous) => ({ ...previous, step }));
      }
    }
    window.addEventListener("popstate", restoreStep);
    return () => window.removeEventListener("popstate", restoreStep);
    // The initial entry belongs to this onboarding session; later entries are added on navigation.
  }, [userId]);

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
    if (nextStep === draft.step - 1 && window.history.state?.inkOnboardingUser === userId && window.history.state?.inkOnboardingPrevious === true) {
      window.history.back();
      return;
    }
    const depth = window.history.state?.inkOnboardingUser === userId ? window.history.state.inkOnboardingDepth : 0;
    window.history.pushState({ ...window.history.state, inkOnboardingUser: userId, inkOnboardingStep: nextStep, inkOnboardingPrevious: nextStep > draft.step, inkOnboardingDepth: (depth || 0) + 1 }, "");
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
    saveScheme(next);
    setDraft((prev) => ({ ...prev, scheme: next }));
  }

  function handleIncludeStarterChange(include: boolean) {
    setError(null);
    setDraft((prev) => ({ ...prev, includeStarter: include }));
  }

  async function finishAndNavigate(targetPath: string, invite: boolean) {
    const depth = window.history.state?.inkOnboardingUser === userId ? window.history.state.inkOnboardingDepth : 0;
    if (Number.isInteger(depth) && depth > 0) {
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(done, 1000);
        function done() {
          window.clearTimeout(timeout);
          window.removeEventListener("popstate", done);
          resolve();
        }
        window.addEventListener("popstate", done, { once: true });
        window.history.go(-depth);
      });
    }
    if (!mountedRef.current) return;
    clearOnboardingDraft(userId);
    clearOAuthReturnPath();
    window.history.replaceState(null, "", targetPath);
    onFinished(invite);
  }

  async function finalizeWithStarter() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    setImportState({ phase: "importing", percent: 5, label: "Preparing your notebook…", error: null });

    try {
      await persistPenNameIfChanged(draft.penName);
      if (!mountedRef.current) return;
      await importStarterContent(
        starterIdsRef.current,
        (progress) => {
          if (!mountedRef.current) return;
          setImportState({ phase: "importing", percent: progress.percent, label: progress.label, error: null });
        },
        {
          scheme: activeScheme,
          uploadPicture: addPicture,
          getPreview: cachedPicturePreview,
          syncPiece: piecesApi.sync
        }
      );
      if (!mountedRef.current) return;
      const result = await accountApi.completeOnboarding(userId, "completed");
      if (!mountedRef.current) return;
      pendingInviteRef.current = result.status !== "legacy";
      submittingRef.current = false;
      setSubmitting(false);
      setImportState({
        phase: "done",
        percent: 100,
        label: "Your poem, story, and guide note are ready.",
        error: null
      });
    } catch {
      if (!mountedRef.current) return;
      submittingRef.current = false;
      setSubmitting(false);
      setImportState((prev) => ({
        phase: "error",
        percent: prev?.percent ?? 0,
        label: prev?.label ?? "Preparing your notebook…",
        error: "Ink couldn’t add the starter pieces. Check your connection and try again."
      }));
    }
  }

  async function finalize(status: OnboardingCompletionStatus) {
    if (submittingRef.current) return;
    if (status === "completed" && draft.includeStarter) {
      await finalizeWithStarter();
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    setImportState(null);

    try {
      // Preserve any entered pen name even when skipping onboarding directly.
      await persistPenNameIfChanged(draft.penName);
      if (!mountedRef.current) return;
      const result = await accountApi.completeOnboarding(userId, status);
      if (!mountedRef.current) return;
      await finishAndNavigate("/", result.status !== "legacy");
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
      includeStarter={draft.includeStarter}
      onIncludeStarterChange={handleIncludeStarterChange}
      importState={importState}
      onRetryImport={() => void finalizeWithStarter()}
      onSkipImportAndStart={() => {
        setDraft((prev) => ({ ...prev, includeStarter: false }));
        setImportState(null);
        void finalize("skipped");
      }}
      onStartApp={() => {
        if (pendingInviteRef.current === null) return;
        try {
          window.localStorage.setItem(`ink:panel-open:${userId}`, "1");
        } catch {
          // Storage unavailable; Echoes simply starts closed.
        }
        void finishAndNavigate(ALL_WRITING, pendingInviteRef.current);
      }}
      onComplete={() => void finalize("completed")}
      onSkipToWriting={() => void finalize("skipped")}
      submitting={submitting}
      error={error}
    />
  );
}
