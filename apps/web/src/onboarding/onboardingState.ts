import { SCHEMES, systemScheme, type Scheme, type SchemeChoice } from "../lib/theme";

export type OnboardingStep = 0 | 1 | 2;

type OnboardingDraft = {
  step: OnboardingStep;
  penName: string;
  includeStarter: boolean;
  scheme: Scheme | null;
};

const KEY_PREFIX = "ink:onboarding:";
const PEN_NAME_LIMIT = 60;

function isScheme(value: unknown): value is Scheme {
  return SCHEMES.some((s) => s.value === value);
}

export function onboardingStorageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export function effectiveScheme(choice: SchemeChoice, prefersDark: boolean): Scheme {
  return choice === "system" ? systemScheme(prefersDark) : choice;
}

export function readOnboardingDraft(
  userId: string,
  fallbackPenName: string,
  storage: Pick<Storage, "getItem"> | null = safeSessionStorage()
): OnboardingDraft {
  const fallback: OnboardingDraft = { step: 0, penName: fallbackPenName.slice(0, PEN_NAME_LIMIT), includeStarter: true, scheme: null };
  if (!storage || !userId) return fallback;
  try {
    const raw = storage.getItem(onboardingStorageKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { step?: unknown; penName?: unknown; includeStarter?: unknown; scheme?: unknown };
    const step: OnboardingStep = parsed.step === 1 || parsed.step === 2 ? parsed.step : 0;
    const penName = typeof parsed.penName === "string" ? parsed.penName.slice(0, PEN_NAME_LIMIT) : fallback.penName;
    const includeStarter = typeof parsed.includeStarter === "boolean" ? parsed.includeStarter : true;
    const scheme = isScheme(parsed.scheme) ? parsed.scheme : null;
    return { step, penName, includeStarter, scheme };
  } catch {
    return fallback;
  }
}

export function writeOnboardingDraft(
  userId: string,
  draft: OnboardingDraft,
  storage: Pick<Storage, "setItem"> | null = safeSessionStorage()
): void {
  if (!storage || !userId) return;
  try {
    storage.setItem(
      onboardingStorageKey(userId),
      JSON.stringify({
        step: draft.step,
        penName: draft.penName.slice(0, PEN_NAME_LIMIT),
        includeStarter: draft.includeStarter,
        scheme: draft.scheme
      })
    );
  } catch {
    // Storage unavailable; onboarding still works in memory.
  }
}

export function clearOnboardingDraft(
  userId: string,
  storage: Pick<Storage, "removeItem"> | null = safeSessionStorage()
): void {
  if (!storage || !userId) return;
  try {
    storage.removeItem(onboardingStorageKey(userId));
  } catch {
    // Ignore unavailable storage.
  }
}

export function clearAllOnboardingDrafts(
  storage: Pick<Storage, "length" | "key" | "removeItem"> | null = safeSessionStorage()
): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(KEY_PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    // Ignore unavailable storage.
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
