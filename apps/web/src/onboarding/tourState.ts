export const stops = ["styles", "library", "search", "echoes", "focus"] as const;
export type Stop = (typeof stops)[number];
type Outcome = "dismissed" | "completed";

export function tourFor(writer: string) {
  const progress = "ink:tour-step:" + writer;
  const outcome = "ink:tour:" + writer;
  return {
    resume(): Stop | null {
      try {
        const saved = sessionStorage.getItem(progress);
        return stops.find((stop) => stop === saved) ?? null;
      } catch {
        return null;
      }
    },
    save(step: Stop | null) {
      try {
        if (step) sessionStorage.setItem(progress, step);
        else sessionStorage.removeItem(progress);
      } catch {
        // The current walkthrough also works with storage disabled.
      }
    },
    invited() {
      try {
        return localStorage.getItem(outcome) === null;
      } catch {
        return true;
      }
    },
    finish(result: Outcome) {
      try {
        if (localStorage.getItem(outcome) !== "completed") localStorage.setItem(outcome, result);
      } catch {
        // The invitation still goes away for this visit.
      }
    }
  };
}
