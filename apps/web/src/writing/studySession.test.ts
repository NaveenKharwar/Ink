import assert from "node:assert/strict";
import { test } from "node:test";
import { clearStudyInputMode, readStudyInputMode, studyInputModeKey, writeStudyInputMode } from "./studySession";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

test("study touch input mode is persisted per writer and validated", () => {
  const store = memoryStorage();
  assert.equal(readStudyInputMode("writer-1", store), null);

  writeStudyInputMode("writer-1", "pen", store);
  assert.equal(readStudyInputMode("writer-1", store), "pen");
  assert.equal(readStudyInputMode("writer-2", store), null);

  writeStudyInputMode("writer-2", "finger", store);
  assert.equal(readStudyInputMode("writer-2", store), "finger");

  store.setItem(studyInputModeKey("writer-1"), "mouse");
  assert.equal(readStudyInputMode("writer-1", store), null);

  clearStudyInputMode("writer-2", store);
  assert.equal(readStudyInputMode("writer-2", store), null);
});

test("study touch input mode handles unavailable storage safely", () => {
  const broken = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
    removeItem: () => { throw new Error("blocked"); }
  };
  assert.equal(readStudyInputMode("writer-1", broken), null);
  assert.doesNotThrow(() => writeStudyInputMode("writer-1", "pen", broken));
  assert.doesNotThrow(() => clearStudyInputMode("writer-1", broken));
});
