import assert from "node:assert/strict";
import { test } from "node:test";
import { BASE_CORNERS, isJoined, ORBIT_PERIOD_MS, project3D } from "./connectionsMark";

const gap = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]);

test("rest corners sit well apart inside the 24-point mark with varied dot weights", () => {
  const [a, b, c] = BASE_CORNERS;
  assert.ok(gap(a.p, b.p) > 12 && gap(b.p, c.p) > 12, "the corners have room between them");
  assert.ok(a.r > b.r && b.r > c.r, "the three ink drops have subtle weight variation");
  for (const corner of BASE_CORNERS) {
    assert.ok(
      corner.p[0] - corner.r >= 0.5 &&
        corner.p[0] + corner.r <= 23.5 &&
        corner.p[1] - corner.r >= 0.5 &&
        corner.p[1] + corner.r <= 23.5,
      JSON.stringify(corner)
    );
  }
});

test("project3D ramps in smoothly from base corners and stays inside the 24-point mark", () => {
  const atZero = project3D(0);
  atZero.forEach((corner, i) => {
    assert.deepEqual(corner.p, BASE_CORNERS[i]!.p);
    assert.equal(corner.r, BASE_CORNERS[i]!.r);
  });

  let maxMove = 0;
  let minR = Infinity;
  let maxR = 0;
  for (let ms = 240; ms <= ORBIT_PERIOD_MS * 2; ms += 50) {
    const corners = project3D(ms);
    corners.forEach((corner, i) => {
      assert.ok(
        corner.p[0] - corner.r >= 0 &&
          corner.p[0] + corner.r <= 24 &&
          corner.p[1] - corner.r >= 0 &&
          corner.p[1] + corner.r <= 24
      );
      assert.ok(corner.o >= 0.7 && corner.o <= 1);
      maxMove = Math.max(maxMove, gap(corner.p, BASE_CORNERS[i]!.p));
      minR = Math.min(minR, corner.r);
      maxR = Math.max(maxR, corner.r);
    });
  }
  assert.ok(maxMove > 0.5, "corners visibly orbit in 3D");
  assert.ok(maxR - minR > 0.4, "3D depth modulates dot radius");
});

test("only press and active count as joined", () => {
  assert.deepEqual((["rest", "hover", "press", "active"] as const).map(isJoined), [false, false, true, true]);
});
