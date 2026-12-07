import assert from "node:assert/strict";
import { test } from "node:test";
import { COVER_STYLES, coverStyleFromStored, DEFAULT_COVER_STYLE } from "./coverStyle";

test("a stored cover style is used when known", () => {
  for (const s of COVER_STYLES) assert.equal(coverStyleFromStored(s.value), s.value);
});

test("unknown or missing cover styles fall back to crisp", () => {
  assert.equal(coverStyleFromStored(null), DEFAULT_COVER_STYLE);
  assert.equal(coverStyleFromStored("feather"), DEFAULT_COVER_STYLE);
  assert.equal(coverStyleFromStored("unknown"), DEFAULT_COVER_STYLE);
});
