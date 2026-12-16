import { useState } from "react";

const PAUSE_KEY = "ink:artwork-paused";

// A tab keeps the writer's choice through a sign-in redirect and the notebook.
export function useArtworkPause(): readonly [boolean, () => void] {
  const [paused, setPaused] = useState(() => {
    try {
      return sessionStorage.getItem(PAUSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  return [paused, () => {
    const next = !paused;
    setPaused(next);
    try {
      if (next) sessionStorage.setItem(PAUSE_KEY, "1");
      else sessionStorage.removeItem(PAUSE_KEY);
    } catch {
      // The control still works for this screen when storage is unavailable.
    }
  }];
}
