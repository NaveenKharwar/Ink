import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditorDoc } from "@ink/schemas";
import { buildFullPaperDiff, diffVersionBlocks, diffWords, findLiveBlockTarget, formatVersionTime } from "./versionDiff";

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
