import assert from "node:assert/strict";
import { test } from "node:test";
import { clearOverlayState, isOverlayHistoryEntry, overlayHistoryState } from "./location";

test("overlay history markers match exact overlay kind and optional id", () => {
  const studyState = overlayHistoryState("study", "3F0C7A52-8B1E-4D2A-9C3E-5A6B7C8D9E01");
  assert.deepEqual(studyState, {
    inkOverlay: "study",
    inkOverlayId: "3f0c7a52-8b1e-4d2a-9c3e-5a6b7c8d9e01"
  });
  assert.equal(isOverlayHistoryEntry(studyState, "study", "3f0c7a52-8b1e-4d2a-9c3e-5a6b7c8d9e01"), true);
  assert.equal(isOverlayHistoryEntry(studyState, "study", "other"), false);
  assert.equal(isOverlayHistoryEntry(studyState, "history"), false);
  assert.equal(isOverlayHistoryEntry(null, "study"), false);
  assert.equal(isOverlayHistoryEntry({}, "search"), false);
  assert.equal(isOverlayHistoryEntry(overlayHistoryState("search"), "search"), true);
});

test("clearOverlayState drops only the matching overlay marker", () => {
  const study = overlayHistoryState("study", "abc");
  assert.equal(clearOverlayState(study, "history"), study);
  assert.equal(clearOverlayState(study, "study"), null);
  assert.deepEqual(clearOverlayState({ ...study, custom: 1 }, "study"), { custom: 1 });
  assert.equal(clearOverlayState(null), null);
});
