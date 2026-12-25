import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearAllOnboardingDrafts,
  clearOnboardingDraft,
  effectiveScheme,
  onboardingStorageKey,
  readOnboardingDraft,
  writeOnboardingDraft
} from "./onboardingState";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    }
  };
}

test("effectiveScheme follows device preference when untouched and honours explicit selections", () => {
  assert.equal(effectiveScheme("system", false), "paper");
  assert.equal(effectiveScheme("system", true), "night");
  assert.equal(effectiveScheme("paper", true), "paper");
  assert.equal(effectiveScheme("night", false), "night");
  assert.equal(effectiveScheme("saffron", false), "saffron");
  assert.equal(effectiveScheme("saffron", true), "saffron");
});

test("onboarding drafts persist per writer, restore after refresh, and isolate accounts", () => {
  const storage = memoryStorage();
  writeOnboardingDraft("writer-a", { step: 1, penName: "Mira", includeStarter: false, scheme: "saffron" }, storage);
  writeOnboardingDraft("writer-b", { step: 2, penName: "Kabir", includeStarter: true, scheme: null }, storage);

  assert.deepEqual(readOnboardingDraft("writer-a", "", storage), { step: 1, penName: "Mira", includeStarter: false, scheme: "saffron" });
  assert.deepEqual(readOnboardingDraft("writer-b", "", storage), { step: 2, penName: "Kabir", includeStarter: true, scheme: null });
  assert.deepEqual(readOnboardingDraft("writer-c", "Meera", storage), { step: 0, penName: "Meera", includeStarter: true, scheme: null });
});

test("corrupt or out-of-range stored drafts fall back safely", () => {
  const storage = memoryStorage();
  storage.setItem(onboardingStorageKey("writer-a"), "{bad json");
  assert.deepEqual(readOnboardingDraft("writer-a", "Mira", storage), { step: 0, penName: "Mira", includeStarter: true, scheme: null });

  storage.setItem(onboardingStorageKey("writer-a"), JSON.stringify({ step: 99, penName: "A".repeat(90), scheme: "invalid" }));
  const restored = readOnboardingDraft("writer-a", "", storage);
  assert.equal(restored.step, 0);
  assert.equal(restored.penName.length, 60);
  assert.equal(restored.includeStarter, true);
  assert.equal(restored.scheme, null);
});

test("clearOnboardingDraft and clearAllOnboardingDrafts remove only onboarding keys", () => {
  const storage = memoryStorage();
  storage.setItem("other-key", "keep");
  writeOnboardingDraft("writer-a", { step: 1, penName: "Mira", includeStarter: true, scheme: null }, storage);
  writeOnboardingDraft("writer-b", { step: 2, penName: "Kabir", includeStarter: false, scheme: "paper" }, storage);

  clearOnboardingDraft("writer-a", storage);
  assert.equal(storage.getItem(onboardingStorageKey("writer-a")), null);
  assert.ok(storage.getItem(onboardingStorageKey("writer-b")));

  clearAllOnboardingDrafts(storage);
  assert.equal(storage.getItem(onboardingStorageKey("writer-b")), null);
  assert.equal(storage.getItem("other-key"), "keep");
});
