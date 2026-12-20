import assert from "node:assert/strict";
import test from "node:test";
import { matchSlashQuery, slashItemsForStyle } from "./slash";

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
