import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { tourFor } from "../onboarding/tourState";
import { clearOnboardingDraft } from "../onboarding/onboardingState";
import { clearOAuthReturnPath } from "./helpers";
import { supabase } from "../lib/supabase";
import { clearPdfThumbnails } from "../lib/pdfThumbnailStorage";

// undefined while the stored session (or a Google redirect) is still being read.
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    let writer: string | undefined;
    let received = false;
    const receive = (next: Session | null) => {
      if (!live) return;
      if (writer && writer !== next?.user.id) {
        void clearPdfThumbnails(writer).catch(() => undefined);
        tourFor(writer).save(null);
        clearOnboardingDraft(writer);
        clearOAuthReturnPath();
        window.history.replaceState(null, "", "/");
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
