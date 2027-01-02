import assert from "node:assert/strict";
import { test } from "node:test";
import { PointerStrokes } from "./pointerStrokes.ts";

const sample = (id: number, x: number) => ({ id, point: { x, y: 0 } });

test("finger and pen contacts complete independently, including taps", () => {
  const strokes = new PointerStrokes<string>();
  strokes.down(sample(1, 0), "finger");
  strokes.down(sample(2, 10), "pen");
  strokes.move(sample(1, 5));
  assert.deepEqual(strokes.previews().map(({ id }) => id), [1, 2]);
  assert.deepEqual(strokes.up(2), { value: "pen", points: [{ x: 10, y: 0 }] });
  assert.deepEqual(strokes.up(1), { value: "finger", points: [{ x: 0, y: 0 }, { x: 5, y: 0 }] });
  assert.deepEqual(strokes.previews(), []);
});

test("cancel, lost capture, and reset never commit a mark", () => {
  const strokes = new PointerStrokes<string>();
  strokes.down(sample(1, 0), "first");
  strokes.move(sample(1, 3));
  assert.equal(strokes.up(1, true), null);
  assert.equal(strokes.up(1), null);
  strokes.down(sample(2, 0), "second");
  strokes.reset();
  strokes.move(sample(2, 9));
  assert.equal(strokes.up(2), null);
  assert.deepEqual(strokes.previews(), []);
});

test("all move samples stay in order, with no contact size or time rejection", () => {
  const strokes = new PointerStrokes<string>();
  strokes.down(sample(1, 0), "touch");
  for (const x of [2, 4, 7]) strokes.move(sample(1, x));
  assert.deepEqual(strokes.up(1)?.points.map(({ x }) => x), [0, 2, 4, 7]);
});
