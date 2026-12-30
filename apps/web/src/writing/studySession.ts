export type StudyInputMode = "finger" | "pen";

const INPUT_MODE_PREFIX = "ink:study-input-mode:";

function defaultSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function studyInputModeKey(userId: string): string {
  return `${INPUT_MODE_PREFIX}${userId}`;
}

export function readStudyInputMode(
  userId: string,
  storage: Pick<Storage, "getItem"> | null = defaultSessionStorage()
): StudyInputMode | null {
  if (!storage || !userId) return null;
  try {
    const value = storage.getItem(studyInputModeKey(userId));
    return value === "finger" || value === "pen" ? value : null;
  } catch {
    return null;
  }
}

export function writeStudyInputMode(
  userId: string,
  mode: StudyInputMode,
  storage: Pick<Storage, "setItem"> | null = defaultSessionStorage()
): void {
  if (!storage || !userId) return;
  if (mode !== "finger" && mode !== "pen") return;
  try {
    storage.setItem(studyInputModeKey(userId), mode);
  } catch {
    // Ignore unavailable or full storage.
  }
}

export function clearStudyInputMode(
  userId: string,
  storage: Pick<Storage, "removeItem"> | null = defaultSessionStorage()
): void {
  if (!storage || !userId) return;
  try {
    storage.removeItem(studyInputModeKey(userId));
  } catch {
    // Ignore unavailable storage.
  }
}
