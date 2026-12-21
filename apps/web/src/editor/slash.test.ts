import assert from "node:assert/strict";
import test from "node:test";
import { matchSlashQuery, slashItemsForStyle } from "./slash";
import { slashMenuPosition } from "./slashPosition";

test("slash menu stays inside the writing area above a phone keyboard", () => {
  const placement = slashMenuPosition(
    { top: 390, bottom: 412, left: 126, right: 127 },
    { top: 140, bottom: 452, left: 0, right: 390 },
    { top: 0, left: 0, width: 390, height: 460 },
    10,
  );
  assert.ok(placement);
  assert.ok(placement.top >= 152);
  assert.ok(placement.top + placement.maxH + 14 <= 390);
  assert.ok(placement.left >= 12);
});

test("slash menu fits a narrow visible viewport", () => {
  const placement = slashMenuPosition(
    { top: 185, bottom: 205, left: 230, right: 231 },
    { top: 100, bottom: 420, left: 0, right: 260 },
    { top: 0, left: 0, width: 260, height: 500 },
    3,
  );
  assert.ok(placement);
  assert.equal(placement.width, 236);
  assert.ok(placement.left + placement.width <= 248);
  assert.ok(placement.top >= 112);
});

test("matchSlashQuery triggers at start of line or after space", () => {
  assert.deepEqual(matchSlashQuery("/"), { offset: 0, query: "" });
  assert.deepEqual(matchSlashQuery("/h2"), { offset: 0, query: "h2" });
  assert.deepEqual(matchSlashQuery("hello /quo"), { offset: 6, query: "quo" });
  assert.equal(matchSlashQuery("https://withink.app"), null);
  assert.equal(matchSlashQuery("/two words"), null);
  assert.equal(matchSlashQuery("word/slash"), null);
});

test("study preview adds PDF and rough sheet only to Notes", () => {
  assert.deepEqual(slashItemsForStyle("notes", "pdf", true).map((item) => item.id), ["pdf"]);
  assert.deepEqual(slashItemsForStyle("notes", "rough", true).map((item) => item.id), ["rough-sheet"]);
  assert.equal(slashItemsForStyle("notes", "pdf").length, 0);
  assert.equal(slashItemsForStyle("story", "pdf", true).length, 0);
  assert.equal(slashItemsForStyle("poem", "rough", true).length, 0);
});

test("slashItemsForStyle scopes items to notes and story, and stays off for poem", () => {
  assert.equal(slashItemsForStyle("poem", "").length, 0);
  assert.deepEqual(
    slashItemsForStyle("story", "").map((i) => i.id),
    ["h1", "quote", "scene"]
  );
  assert.deepEqual(
    slashItemsForStyle("notes", "").map((i) => i.id),
    ["h1", "h2", "h3", "bullets", "numbers", "quote", "scene", "picture"]
  );
  assert.deepEqual(
    slashItemsForStyle("notes", "h2").map((i) => i.id),
    ["h2"]
  );
  assert.deepEqual(
    slashItemsForStyle("notes", "img").length,
    0
  );
  assert.deepEqual(
    slashItemsForStyle("notes", "image").map((i) => i.id),
    ["picture"]
  );
});
