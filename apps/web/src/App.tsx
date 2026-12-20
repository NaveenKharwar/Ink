import { useEffect, useState } from "react";
import { DeleteAccountPage } from "./auth/DeleteAccountPage";
import { clearOAuthReturnPath, consumeOAuthReturnPath } from "./auth/helpers";
import { SetPasswordPage } from "./auth/SetPasswordPage";
import { SignIn } from "./auth/SignIn";
import { useSession } from "./auth/useSession";
import { accountOf } from "./lib/account";
import { account, pieces } from "./lib/api";
import { DELETE_ACCOUNT } from "./lib/deleteLink";
import { SET_PASSWORD } from "./lib/passwordLink";
import { PRIVACY_URL } from "./lib/site";
import { supabase } from "./lib/supabase";
import { clearTrouble, currentTrouble, reportTrouble, useTrouble } from "./lib/trouble";
import { useDocumentTitle } from "./lib/useDocumentTitle";
import { OnboardingFlow } from "./onboarding/OnboardingFlow";
import { clearAllOnboardingDrafts } from "./onboarding/onboardingState";
import { BrokenScreen } from "./ui/BrokenScreen";
import { ScreenLoader } from "./ui/Loader";
import { WritingScreen } from "./writing/WritingScreen";

type BootState = {
  key: string;
  needsOnboarding: boolean;
  invite: boolean;
  firstLanding?: boolean;
};

// Signing in lands in onboarding for first-time writers, or the writing space for returning writers.
export function App() {
  const studyPreview = new URLSearchParams(window.location.search).get("studyPreview");
  if (studyPreview === "1") sessionStorage.setItem("ink-study-preview", "1");
  if (studyPreview === "0") sessionStorage.setItem("ink-study-preview", "0");
  // The privacy page is on the website; an old /privacy link goes there.
  if (window.location.pathname === "/privacy") {
    window.location.replace(PRIVACY_URL);
    return null;
  }
  // The link in the password email lands here, on any device.
  if (window.location.pathname === SET_PASSWORD) return <SetPasswordPage />;
  // The link in the delete-account email lands here, on any device, signed in or not.
  if (window.location.pathname === DELETE_ACCOUNT) return <DeleteAccountPage />;
  return <SignedInOrNot />;
}

function SignedInOrNot() {
  const session = useSession();
  const trouble = useTrouble();
  // Trying again starts the writing screen fresh, so everything asks the server again.
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    clearTrouble();
    setAttempt((n) => n + 1);
  };

  // A fresh sign-in or sign-out starts without yesterday's trouble.
  const signedIn = !!session;
  useEffect(() => clearTrouble(), [signedIn]);

  // When the connection comes back, carry on without asking.
  useEffect(() => {
    if (trouble !== "offline") return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [trouble]);

  // Nothing of the writer's is shown until the server confirms the session and onboarding state,
  // so neither the writing screen nor onboarding flashes before the other.
  const checking = session ? `${session.user.id}:${attempt}` : null;
  const [boot, setBoot] = useState<BootState | null>(null);

  useEffect(() => {
    if (!checking) {
      setBoot(null);
      return;
    }
    let live = true;
    Promise.all([pieces.session(), account.onboarding()]).then(
      ([, onboarding]) => {
        if (!live) return;
        const needsOnboarding = !onboarding.completed;
        if (!needsOnboarding) {
          const savedReturn = consumeOAuthReturnPath();
          if (savedReturn && window.location.pathname === "/" && !window.location.search) {
            window.history.replaceState(null, "", savedReturn);
          }
        }
        setBoot({ key: checking, needsOnboarding, invite: onboarding.status !== "legacy" });
      },
      () => {
        if (!live || currentTrouble()) return;
        reportTrouble("broken");
      }
    );
    return () => {
      live = false;
    };
  }, [checking]);

  const ready = !!checking && boot?.key === checking;
  const needsOnboarding = ready && boot.needsOnboarding;
  useDocumentTitle(!session ? "Sign in" : needsOnboarding ? "Welcome" : "Ink");

  if (session === undefined) {
    return <ScreenLoader className="min-h-dvh bg-ground" />;
  }
  if (!session) return <SignIn />;
  // Trouble replaces the writing screen (it does not sit on top of it), so the old page never shows.
  if (trouble) {
    return (
      <BrokenScreen
        trouble={trouble}
        onAction={
          trouble === "signed-out"
            ? () => {
                clearAllOnboardingDrafts();
                clearOAuthReturnPath();
                void supabase.auth.signOut({ scope: "local" });
              }
            : retry
        }
      />
    );
  }
  if (!ready) return <ScreenLoader className="min-h-dvh bg-ground" />;
  if (needsOnboarding) {
    return (
      <OnboardingFlow
        key={session.user.id}
        userId={session.user.id}
        account={accountOf(session.user)}
        onFinished={(invite) =>
          setBoot((prev) => (prev && prev.key === checking ? { ...prev, needsOnboarding: false, invite, firstLanding: invite } : prev))
        }
      />
    );
  }
  return (
    <WritingScreen
      key={`${session.user.id}:${attempt}`}
      userId={session.user.id}
      account={accountOf(session.user)}
      invite={boot.invite}
      firstLanding={boot.firstLanding ?? false}
    />
  );
}
