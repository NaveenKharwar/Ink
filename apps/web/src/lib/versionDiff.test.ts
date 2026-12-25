import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditorDoc } from "@ink/schemas";
import {
  buildFullPaperDiff,
  diffStudyBlocks,
  diffVersionBlocks,
  diffWords,
  findLiveBlockTarget,
  formatVersionTime,
  summarizeVersionDiff
} from "./versionDiff";

const doc = (...paragraphs: string[]): EditorDoc => ({
  type: "doc",
  content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] }))
});

test("diffWords highlights removed and added runs cleanly across Latin and Devanagari text", () => {
  assert.deepEqual(diffWords("The light moves slowly.", "The afternoon light moves quickly."), [
    { kind: "eq", text: "The " },
    { kind: "add", text: "afternoon " },
    { kind: "eq", text: "light moves " },
    { kind: "del", text: "slowly." },
    { kind: "add", text: "quickly." }
  ]);

  const hindi = diffWords("खिड़की के पास चाय रखी है", "खिड़की के पास ठंडी चाय रखी है");
  assert.deepEqual(hindi, [
    { kind: "eq", text: "खिड़की के पास " },
    { kind: "add", text: "ठंडी " },
    { kind: "eq", text: "चाय रखी है" }
  ]);
});

test("diffVersionBlocks aligns unchanged stanzas when a new stanza is inserted at the top", () => {
  const older = { title: "Quiet", content: doc("First stanza", "Second stanza") };
  const newer = { title: "A quiet afternoon", content: doc("Opening line", "First stanza", "Second stanza edited") };

  const diff = diffVersionBlocks(older, newer);
  assert.ok(diff.titleChange);
  assert.equal(diff.titleChange.oldTitle, "Quiet");
  assert.equal(diff.titleChange.newTitle, "A quiet afternoon");

  // Only Opening line (added) and Second stanza (edited) appear; First stanza is untouched.
  assert.equal(diff.blocks.length, 2);
  assert.equal(diff.blocks[0]!.oldText, "");
  assert.equal(diff.blocks[0]!.newText, "Opening line");
  assert.equal(diff.blocks[1]!.oldText, "Second stanza");
  assert.equal(diff.blocks[1]!.newText, "Second stanza edited");
});

test("findLiveBlockTarget replaces a still-matching paragraph or inserts at original index when deleted", () => {
  const live = doc("Stanza one", "Edited stanza two", "Stanza three");
  assert.deepEqual(
    findLiveBlockTarget(live, { oldText: "Original stanza two", newText: "Edited stanza two", olderIndex: 1 }),
    { index: 1, mode: "replace" }
  );
  assert.deepEqual(
    findLiveBlockTarget(live, { oldText: "Deleted stanza", newText: "", olderIndex: 1 }),
    { index: 1, mode: "insert" }
  );
});

test("formatVersionTime produces calm relative and date labels without em dashes", () => {
  const now = new Date("2026-12-25T14:30:00");
  const justNow = formatVersionTime(new Date("2026-12-25T14:29:40").toISOString(), now);
  assert.equal(justNow.primary, "Just now");
  assert.ok(!justNow.detail.includes("—"));

  const mins = formatVersionTime(new Date("2026-12-25T14:12:00").toISOString(), now);
  assert.equal(mins.primary, "18 mins ago");

  const yesterday = formatVersionTime(new Date("2026-12-24T21:45:00").toISOString(), now);
  assert.ok(yesterday.primary.startsWith("Yesterday,"));
});

test("diffVersionBlocks stays bounded on very large documents", () => {
  const olderLines = Array.from({ length: 600 }, (_, i) => `Paragraph ${i}`);
  const newerLines = olderLines.map((line, i) => (i === 50 || i === 550 ? `${line} updated` : line));
  const diff = diffVersionBlocks({ title: null, content: doc(...olderLines) }, { title: null, content: doc(...newerLines) });
  assert.equal(diff.blocks.length, 2);
  assert.equal(diff.blocks[0]!.oldText, "Paragraph 50");
  assert.equal(diff.blocks[1]!.oldText, "Paragraph 550");
});

test("buildFullPaperDiff preserves unchanged context alongside added, modified and removed blocks", () => {
  const older = { title: "Morning", content: doc("First paragraph", "Second paragraph old", "Removed paragraph") };
  const newer = { title: "Evening", content: doc("Added intro", "First paragraph", "Second paragraph new") };

  const full = buildFullPaperDiff(older, newer);
  assert.equal(full.title.status, "changed");
  assert.equal(full.changeCount, 4);
  assert.deepEqual(
    full.blocks.map((b) => b.status),
    ["added", "same", "modified", "removed"]
  );
  assert.equal(full.blocks[1]!.status === "same" ? full.blocks[1]!.text : "", "First paragraph");

  const identical = buildFullPaperDiff(newer, newer);
  assert.equal(identical.changeCount, 0);
  assert.equal(identical.title.status, "same");
  assert.equal(identical.blocks.every((b) => b.status === "same"), true);
});

test("diffStudyBlocks detects added, removed, moved, and unchanged PDFs and Rough sheets", () => {
  const older = [
    { id: "pdf-1", kind: "pdf" as const, name: "Harbour.pdf", documentId: "doc-1", order: 0 },
    { id: "sheet-1", kind: "sheet" as const, name: "Rough sheet", order: 1 },
    { id: "pdf-2", kind: "pdf" as const, name: "Same.pdf", documentId: "doc-2", order: 2 }
  ];
  const newer = [
    { id: "sheet-1", kind: "sheet" as const, name: "Rough sheet", order: 0 },
    { id: "pdf-2", kind: "pdf" as const, name: "Same.pdf", documentId: "doc-2", order: 2 },
    { id: "sheet-2", kind: "sheet" as const, name: "Diagram", order: 3 }
  ];
  const diff = diffStudyBlocks(older, newer);
  assert.deepEqual(
    diff.map((d) => [d.id, d.status]),
    [
      ["pdf-1", "removed"],
      ["sheet-1", "moved"],
      ["pdf-2", "same"],
      ["sheet-2", "added"]
    ]
  );

  // Removing and re-attaching the same PDF documentId with a new attachment id matches instead of duplicating.
  const reattached = diffStudyBlocks(
    [{ id: "pdf-old", kind: "pdf", name: "Notes.pdf", documentId: "doc-same", order: 0 }],
    [{ id: "pdf-new", kind: "pdf", name: "Notes.pdf", documentId: "doc-same", order: 0 }]
  );
  assert.deepEqual(
    reattached.map((d) => d.status),
    ["same"]
  );

  // Re-created Rough sheet at the same name and blockIndex matches instead of duplicating.
  const reattachedSheet = diffStudyBlocks(
    [{ id: "sheet-old", kind: "sheet", name: "Rough sheet", blockIndex: 4, order: 0 }],
    [{ id: "sheet-new", kind: "sheet", name: "Rough sheet", blockIndex: 4, order: 0 }]
  );
  assert.deepEqual(
    reattachedSheet.map((d) => d.status),
    ["same"]
  );
});

test("buildFullPaperDiff detects inline picture additions, swaps, and removals", () => {
  const withPicA: EditorDoc = {
    type: "doc",
    content: [{ type: "picture", attrs: { id: "pic-a", alt: "Harbour" } }]
  };
  const withPicB: EditorDoc = {
    type: "doc",
    content: [{ type: "picture", attrs: { id: "pic-b", alt: "Bridge" } }]
  };
  const diff = buildFullPaperDiff({ title: null, content: withPicA }, { title: null, content: withPicB });
  assert.equal(diff.changeCount, 1);
  assert.equal(diff.blocks[0]!.status, "modified");
});

test("summarizeVersionDiff describes writing, picture, PDF, and rough sheet changes plainly", () => {
  assert.equal(
    summarizeVersionDiff(
      { title: "Old", content: doc("Hello"), studyBlocks: [{ id: "p1", kind: "pdf", name: "a.pdf", documentId: "d1", blockIndex: 0 }] },
      { title: "Old", content: doc("Hello"), studyBlocks: [{ id: "p1", kind: "pdf", name: "a.pdf", documentId: "d1", blockIndex: 2 }] }
    ),
    "Moved PDF"
  );
  assert.equal(
    summarizeVersionDiff(
      { title: "Draft", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "One" }] }, { type: "picture", attrs: { id: "pic-1" } }] } },
      { title: "Draft", content: doc("One updated") }
    ),
    "Edited writing, removed picture"
  );
  assert.equal(
    summarizeVersionDiff({ title: "Same", content: doc("Same") }, { title: "Same", content: doc("Same") }),
    null
  );
});

test("buildFullPaperDiff pairs a moved inline picture as a single moved block", () => {
  const older: EditorDoc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "One" }] },
      { type: "paragraph", content: [{ type: "text", text: "Two" }] },
      { type: "picture", attrs: { id: "pic-1", alt: "Water" } }
    ]
  };
  const newer: EditorDoc = {
    type: "doc",
    content: [
      { type: "picture", attrs: { id: "pic-1", alt: "Water" } },
      { type: "paragraph", content: [{ type: "text", text: "One" }] },
      { type: "paragraph", content: [{ type: "text", text: "Two" }] }
    ]
  };
  const diff = buildFullPaperDiff({ title: null, content: older }, { title: null, content: newer });
  assert.equal(diff.changeCount, 1);
  assert.deepEqual(
    diff.blocks.map((b) => [b.nodeType, b.status]),
    [
      ["picture", "moved"],
      ["paragraph", "same"],
      ["paragraph", "same"]
    ]
  );
  assert.equal(summarizeVersionDiff({ title: null, content: older }, { title: null, content: newer }), "Moved picture");
});

test("diffStudyBlocks ignores raw index shifts when unrelated paragraphs or siblings are deleted", () => {
  const olderDoc = doc("First", "Second", "Deleted third", "Fourth");
  const newerDoc = doc("First", "Second", "Fourth");
  // Raw blockIndex shifted from 4 -> 3 because "Deleted third" above was removed,
  // but the unchanged anchor block before the sheet is still "Fourth".
  const diff = diffStudyBlocks(
    [{ id: "sheet-1", kind: "sheet", name: "Rough sheet", blockIndex: 4, order: 0 }],
    [{ id: "sheet-1", kind: "sheet", name: "Rough sheet", blockIndex: 3, order: 0 }],
    { olderDoc, newerDoc }
  );
  assert.deepEqual(
    diff.map((d) => [d.id, d.status]),
    [["sheet-1", "same"]]
  );
  assert.equal(
    summarizeVersionDiff(
      { title: null, content: olderDoc, studyBlocks: [{ id: "sheet-1", kind: "sheet", name: "Rough sheet", blockIndex: 4, order: 0 }] },
      { title: null, content: newerDoc, studyBlocks: [{ id: "sheet-1", kind: "sheet", name: "Rough sheet", blockIndex: 3, order: 0 }] }
    ),
    "Removed writing"
  );

  // Deleting a sibling PDF before an untouched Rough sheet does not flag the Rough sheet as moved.
  const siblingDiff = diffStudyBlocks(
    [
      { id: "pdf-1", kind: "pdf", name: "a.pdf", documentId: "d1", blockIndex: 2, order: 0 },
      { id: "sheet-1", kind: "sheet", name: "Rough sheet", blockIndex: 3, order: 1 }
    ],
    [{ id: "sheet-1", kind: "sheet", name: "Rough sheet", blockIndex: 3, order: 0 }],
    { olderDoc: newerDoc, newerDoc }
  );
  assert.deepEqual(
    siblingDiff.map((d) => [d.id, d.status]),
    [
      ["pdf-1", "removed"],
      ["sheet-1", "same"]
    ]
  );
});
