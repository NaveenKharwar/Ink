import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { tourFor } from "../onboarding/tourState";
import { clearOnboardingDraft } from "../onboarding/onboardingState";
import { clearWriterBesideStates } from "../lib/reading";
import { replaceLocation } from "../lib/location";
import { clearStudyInputMode } from "../writing/studySession";
import { clearOAuthReturnPath, mayHaveStoredSession } from "./helpers";
import { supabase } from "../lib/supabase";

// undefined while a stored session (or a Google redirect) is still being read.
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(() => (mayHaveStoredSession() ? undefined : null));

  useEffect(() => {
    let live = true;
    let writer: string | undefined;
    let received = false;
    const receive = (next: Session | null) => {
      if (!live) return;
      if (writer && writer !== next?.user.id) {
        const previousWriter = writer;
        void import("../lib/pdfCache").then(({ clearWriterPdfCache }) => clearWriterPdfCache(previousWriter));
        tourFor(previousWriter).save(null);
        clearOnboardingDraft(previousWriter);
        clearWriterBesideStates(previousWriter);
        clearStudyInputMode(previousWriter);
        clearOAuthReturnPath();
        replaceLocation("/", null);
      }
      received = true;
      writer = next?.user.id;
      setSession(next);
    };
    supabase.auth
      .getSession()
      .then(
        ({ data }) => {
          if (!received) receive(data.session);
        },
        () => {
          if (!received) receive(null);
        }
      );
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      receive(next);
    });
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return session;
}
