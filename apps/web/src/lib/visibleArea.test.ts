/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleAreaFor } from "./visibleArea.ts";

test("browser bars leave the app anchored, even with the editor focused", () => {
  assert.deepEqual(visibleAreaFor(800, { height: 760, offsetTop: 36 }, true), {
    top: 0,
    height: 0,
    keyboard: 0
  });
});

test("the keyboard places the app in the visible viewport while editing", () => {
  assert.deepEqual(visibleAreaFor(800, { height: 550, offsetTop: 20 }, true), {
    top: 20,
    height: 550,
    keyboard: 230
  });
});

test("a covered viewport without an editing field does not move the app", () => {
  assert.deepEqual(visibleAreaFor(800, { height: 550, offsetTop: 20 }, false), {
    top: 0,
    height: 0,
    keyboard: 0
  });
});
