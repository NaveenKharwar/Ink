import assert from "node:assert/strict";
import { test } from "node:test";
import { clampPdfZoom, PDF_ZOOM_MAX, PDF_ZOOM_MIN, pinchZoomGeometry } from "./pdfZoom";

test("clampPdfZoom enforces bounds and rounds to two decimals", () => {
  assert.equal(clampPdfZoom(0.4), PDF_ZOOM_MIN);
  assert.equal(clampPdfZoom(4), PDF_ZOOM_MAX);
  assert.equal(clampPdfZoom(1.337), 1.34);
  assert.equal(clampPdfZoom(Number.NaN), PDF_ZOOM_MIN);
});

test("pinchZoomGeometry anchors zoom in place and bounds scroll and preview translation", () => {
  const zoomedIn = pinchZoomGeometry({
    startScrollLeft: 0,
    startScrollTop: 0,
    startWidth: 360,
    startHeight: 500,
    viewportWidth: 360,
    viewportHeight: 600,
    anchorX: 180,
    anchorY: 250,
    startZoom: 1,
    nextZoom: 2,
  });
  assert.deepEqual(zoomedIn, { scale: 2, tx: -180, ty: -250, scrollLeft: 180, scrollTop: 250 });

  const zoomedOut = pinchZoomGeometry({
    startScrollLeft: 180,
    startScrollTop: 250,
    startWidth: 720,
    startHeight: 1000,
    viewportWidth: 360,
    viewportHeight: 600,
    anchorX: 360,
    anchorY: 500,
    startZoom: 2,
    nextZoom: 1,
  });
  assert.deepEqual(zoomedOut, { scale: 0.5, tx: 180, ty: 250, scrollLeft: 0, scrollTop: 0 });
});

test("pinchZoomGeometry prevents drifting past the right or bottom edge", () => {
  const edge = pinchZoomGeometry({
    startScrollLeft: 0,
    startScrollTop: 0,
    startWidth: 360,
    startHeight: 500,
    viewportWidth: 360,
    viewportHeight: 600,
    anchorX: 360,
    anchorY: 500,
    startZoom: 1,
    nextZoom: 1.5,
  });
  assert.deepEqual(edge, { scale: 1.5, tx: -180, ty: -150, scrollLeft: 180, scrollTop: 150 });
});
