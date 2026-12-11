/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { COVER_ASPECT, coverLayout, tidyCrop } from "./coverLayout.ts";

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`);

for (const [shape, photo] of Object.entries({
  landscape: { width: 2400, height: 1600 },
  portrait: { width: 900, height: 2400 },
  square: { width: 1200, height: 1200 },
  panorama: { width: 2400, height: 200 }
})) {
  test(`preserves every edge of a ${shape} crop from phone to desktop`, () => {
    for (const zoom of [1, 1.75, 3]) {
      const width = Math.min(100, (100 * COVER_ASPECT * photo.height) / photo.width) / zoom;
      const height = (width * photo.width) / (COVER_ASPECT * photo.height);
      const crop = { x: (100 - width) * 0.8, y: 0, width, height };
      const at = coverLayout(photo, crop);

      for (const frameWidth of [390, 768, 820, 996]) {
        const frameHeight = frameWidth / at.aspectRatio;
        const imageWidth = (frameWidth * parseFloat(at.width)) / 100;
        const imageHeight = (frameHeight * parseFloat(at.height)) / 100;
        const left = (frameWidth * parseFloat(at.left)) / 100;
        const top = (frameHeight * parseFloat(at.top)) / 100;

        near(imageWidth / imageHeight, photo.width / photo.height);
        near((-left / imageWidth) * 100, crop.x);
        near((-top / imageHeight) * 100, crop.y);
        near((frameWidth / imageWidth) * 100, crop.width);
        near((frameHeight / imageHeight) * 100, crop.height);
      }
    }
  });
}

test("a saved 820:220 crop retains its original shape", () => {
  const photo = { width: 2400, height: 1600 };
  const crop = { x: 30, y: 50, width: 50, height: (1200 / (820 / 220) / 1600) * 100 };
  near(coverLayout(photo, crop).aspectRatio, 820 / 220);
});

test("clamps historical rounding at the picture edge without rounding edits further", () => {
  const crop = { x: 70.001, y: 85, width: 30, height: 14.123456 };
  assert.deepEqual(tidyCrop(crop), { ...crop, x: 70 });
});
