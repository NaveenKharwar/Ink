import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditorDoc, VersionStudyBlock } from "@ink/schemas";
import * as Y from "yjs";
import {
  approximateChangeSize,
  extractDocPictureIds,
  extractStudyBlocks,
  MAX_PRE_RESTORE,
  selectVersionsToPrune,
  shouldSnapshotOnSync,
  versionContentHash,
  VERSION_CAP
} from "./versions.js";

const doc = (text: string): EditorDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }]
});

test("versionContentHash is stable across JSON key order and changes on content or title edits", () => {
  const a: EditorDoc = { type: "doc", content: [{ type: "heading", attrs: { level: 1, id: "a" }, content: [{ type: "text", text: "Hi" }] }] };
  const b: EditorDoc = { content: [{ content: [{ text: "Hi", type: "text" }], attrs: { id: "a", level: 1 }, type: "heading" }], type: "doc" };
  assert.equal(versionContentHash("Title", a), versionContentHash("Title", b));
  assert.notEqual(versionContentHash("Title", a), versionContentHash("Other", a));
  assert.notEqual(versionContentHash("Title", a), versionContentHash("Title", doc("Different")));
});

test("shouldSnapshotOnSync captures quiet session gaps, large deletes and checkpoints, while skipping no-ops", () => {
  const now = new Date("2026-12-25T12:00:00.000Z");

  // Quiet gap (>= 5 minutes)
  const gap = shouldSnapshotOnSync({
    previous: { title: "Rain", text: "Old words", content: doc("Old words"), updatedAt: new Date(now.getTime() - 6 * 60_000) },
    next: { title: "Rain", text: "New words", content: doc("New words") },
    latest: null,
    now
  });
  assert.equal(gap?.reason, "session");

  // Unchanged content/title skips snapshot even after a long gap
  const noop = shouldSnapshotOnSync({
    previous: { title: "Rain", text: "Same", content: doc("Same"), updatedAt: new Date(now.getTime() - 60 * 60_000) },
    next: { title: "Rain", text: "Same", content: doc("Same") },
    latest: null,
    now
  });
  assert.equal(noop, null);

  // Duplicate hash skips snapshot
  const dup = shouldSnapshotOnSync({
    previous: { title: "Rain", text: "Old words", content: doc("Old words"), updatedAt: new Date(now.getTime() - 10 * 60_000) },
    next: { title: "Rain", text: "New words", content: doc("New words") },
    latest: { contentHash: versionContentHash("Rain", doc("Old words")), text: "Old words", createdAt: new Date(now.getTime() - 10 * 60_000) },
    now
  });
  assert.equal(dup, null);

  // Large cut (>= 30% on >= 100 chars) triggers even inside 5 minutes
  const longText = "a".repeat(120);
  const cut = shouldSnapshotOnSync({
    previous: { title: null, text: longText, content: doc(longText), updatedAt: new Date(now.getTime() - 30_000) },
    next: { title: null, text: "a".repeat(40), content: doc("a".repeat(40)) },
    latest: null,
    now
  });
  assert.equal(cut?.reason, "large_delete");

  // Periodic checkpoint during continuous writing (5 min since last snapshot + meaningful change)
  const base = "A cup cools beside the window while afternoon light moves.";
  const rewritten = "A cup cools beside the window while evening rain taps softly on the glass.";
  const checkpoint = shouldSnapshotOnSync({
    previous: { title: null, text: rewritten, content: doc(rewritten), updatedAt: new Date(now.getTime() - 20_000) },
    next: { title: null, text: rewritten + " More.", content: doc(rewritten + " More.") },
    latest: { contentHash: versionContentHash(null, doc(base)), text: base, createdAt: new Date(now.getTime() - 6 * 60_000) },
    now
  });
  assert.equal(checkpoint?.reason, "checkpoint");

  // Tiny edit within 5 minutes does not snapshot
  const tiny = shouldSnapshotOnSync({
    previous: { title: null, text: base, content: doc(base), updatedAt: new Date(now.getTime() - 10_000) },
    next: { title: null, text: base + "!", content: doc(base + "!") },
    latest: { contentHash: versionContentHash(null, doc("Earlier")), text: "Earlier", createdAt: new Date(now.getTime() - 60_000) },
    now
  });
  assert.equal(tiny, null);

  // Brand-new piece typed continuously in its first sitting (< 5 minutes old) does not snapshot mid-typing
  const firstSitting = shouldSnapshotOnSync({
    previous: {
      title: "Morning",
      text: "First paragraph of a brand new draft.",
      content: doc("First paragraph of a brand new draft."),
      createdAt: new Date(now.getTime() - 30_000),
      updatedAt: new Date(now.getTime() - 5_000)
    },
    next: {
      title: "Morning",
      text: "First paragraph of a brand new draft.\n\nSecond paragraph added seconds later.",
      content: doc("First paragraph of a brand new draft.\n\nSecond paragraph added seconds later.")
    },
    latest: null,
    now
  });
  assert.equal(firstSitting, null);

  // Continuous writing on a brand-new piece DOES checkpoint once it passes 5 minutes since creation
  const afterFiveMin = shouldSnapshotOnSync({
    previous: {
      title: "Morning",
      text: base,
      content: doc(base),
      createdAt: new Date(now.getTime() - 6 * 60_000),
      updatedAt: new Date(now.getTime() - 15_000)
    },
    next: {
      title: "Morning",
      text: rewritten,
      content: doc(rewritten)
    },
    latest: null,
    now
  });
  assert.equal(afterFiveMin?.reason, "checkpoint");
});

test("approximateChangeSize detects in-place rewrites of equal length", () => {
  assert.ok(approximateChangeSize("hello world today", "hello earth today") >= 5);
  assert.equal(approximateChangeSize("same", "same"), 0);
});

test("extractDocPictureIds keeps only valid UUIDs so Postgres uuid[] casts stay safe", () => {
  const validId = "3f2a9c1e-8b7d-4c6a-9e5f-1a2b3c4d5e6f";
  const withPictures: EditorDoc = {
    type: "doc",
    content: [
      { type: "picture", attrs: { id: validId } },
      { type: "picture", attrs: { id: "not-a-uuid" } },
      { type: "picture", attrs: { id: "'; drop table pieces; --" } }
    ]
  };
  assert.deepEqual(extractDocPictureIds(withPictures), [validId]);
});

test("selectVersionsToPrune keeps last 24h, thins 1-30d to 1/day, >30d to 1/week, and caps at 30", () => {
  const now = new Date("2026-12-25T12:00:00.000Z");
  const rows = [
    // Two within last 24h -> keep both
    { id: "h1", reason: "session" as const, createdAt: new Date("2026-12-25T11:00:00.000Z") },
    { id: "h2", reason: "checkpoint" as const, createdAt: new Date("2026-12-25T09:00:00.000Z") },
    // Two on the same day 5 days ago -> keep newest (d1), prune d2; keep pre_restore (d3)
    { id: "d1", reason: "session" as const, createdAt: new Date("2026-12-20T18:00:00.000Z") },
    { id: "d2", reason: "checkpoint" as const, createdAt: new Date("2026-12-20T10:00:00.000Z") },
    { id: "d3", reason: "pre_restore" as const, createdAt: new Date("2026-12-20T08:00:00.000Z") },
    // Two in the same week 40 days ago -> keep newest (w1), prune w2
    { id: "w1", reason: "session" as const, createdAt: new Date("2026-11-15T12:00:00.000Z") },
    { id: "w2", reason: "session" as const, createdAt: new Date("2026-11-12T12:00:00.000Z") }
  ];
  assert.deepEqual(selectVersionsToPrune(rows, now), ["d2", "w2"]);

  // Hard cap at 30
  const many = Array.from({ length: 35 }, (_, i) => ({
    id: `r${i}`,
    reason: "session" as const,
    createdAt: new Date(now.getTime() - i * 10 * 60_000)
  }));
  const pruned = selectVersionsToPrune(many, now);
  assert.equal(pruned.length, 35 - VERSION_CAP);
  assert.deepEqual(pruned, ["r30", "r31", "r32", "r33", "r34"]);
});

test("study block changes affect versionContentHash and snapshot immediately on removal", () => {
  const pdfId = "11111111-1111-4111-8111-111111111111";
  const docId = "22222222-2222-4222-8222-222222222222";
  const ydoc = new Y.Doc();
  ydoc.getMap("studyDocuments").set(pdfId, {
    id: docId,
    name: "Notes.pdf",
    bytes: 1200,
    order: 0
  });
  const blocks = extractStudyBlocks(ydoc);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]!.kind, "pdf");
  assert.equal(blocks[0]!.name, "Notes.pdf");
  ydoc.destroy();

  const content = doc("Study notes");
  assert.notEqual(
    versionContentHash("Piece", content, blocks),
    versionContentHash("Piece", content, [])
  );

  const now = new Date("2026-12-25T12:00:00.000Z");
  const decision = shouldSnapshotOnSync({
    previous: {
      title: "Piece",
      text: "Study notes",
      content,
      studyBlocks: blocks as VersionStudyBlock[],
      updatedAt: new Date(now.getTime() - 10_000)
    },
    next: { title: "Piece", text: "Study notes", content, studyBlocks: [] },
    latest: null,
    now
  });
  assert.equal(decision?.reason, "large_delete");
});

test("selectVersionsToPrune caps pre_restore snapshots so repeated restores cannot evict normal history", () => {
  const now = new Date("2026-12-25T12:00:00.000Z");
  const rows = [
    ...Array.from({ length: MAX_PRE_RESTORE + 4 }, (_, i) => ({
      id: `pr${i}`,
      reason: "pre_restore" as const,
      createdAt: new Date(now.getTime() - i * 60_000)
    })),
    { id: "s1", reason: "session" as const, createdAt: new Date(now.getTime() - 2 * 60 * 60_000) }
  ];
  const pruned = selectVersionsToPrune(rows, now);
  assert.equal(pruned.length, 4);
  assert.deepEqual(pruned, [`pr${MAX_PRE_RESTORE}`, `pr${MAX_PRE_RESTORE + 1}`, `pr${MAX_PRE_RESTORE + 2}`, `pr${MAX_PRE_RESTORE + 3}`]);
});

test("shouldSnapshotOnSync snapshots immediately when an inline picture is removed", () => {
  const now = new Date("2026-12-25T12:00:00.000Z");
  const picId = "3f2a9c1e-8b7d-4c6a-9e5f-1a2b3c4d5e6f";
  const withPic: EditorDoc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Notes" }] },
      { type: "picture", attrs: { id: picId } }
    ]
  };
  const withoutPic = doc("Notes");
  const decision = shouldSnapshotOnSync({
    previous: {
      title: "Piece",
      text: "Notes",
      content: withPic,
      updatedAt: new Date(now.getTime() - 5_000)
    },
    next: { title: "Piece", text: "Notes", content: withoutPic },
    latest: null,
    now
  });
  assert.equal(decision?.reason, "large_delete");
});
