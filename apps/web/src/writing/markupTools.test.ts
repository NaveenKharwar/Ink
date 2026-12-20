import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compactStrokes,
  describePageMarks,
  eraseSelectedTextHighlights,
  DEFAULT_MARKUP_COLORS,
  DEFAULT_MARKUP_SIZES,
  MARKUP_PALETTES,
  selectionRectsToStrokes,
  straightLinePoints,
  strokeKind,
  strokeOpacity,
  strokeWidthForTool,
  undoLastStrokeGroup,
  verticalSelectionRun,
  type MarkupStroke,
} from "./markupTools.js";

describe("markupTools", () => {
  it("erases only selected portions of text highlights on the same page", () => {
    const highlight: MarkupStroke = { markId: "old", kind: "highlight", color: "#e8bd43", group: "text-1", page: 1, width: 10, points: [{ x: 10, y: 20 }, { x: 90, y: 20 }] };
    const pen: MarkupStroke = { ...highlight, kind: "pen", group: undefined };
    const otherPage: MarkupStroke = { ...highlight, page: 2 };
    const selection: MarkupStroke = { ...highlight, points: [{ x: 30, y: 20 }, { x: 50, y: 20 }] };
    const result = eraseSelectedTextHighlights([highlight, pen, otherPage], [selection]);
    assert.deepEqual(result.slice(0, 2).map((s) => s.points), [[{ x: 10, y: 20 }, { x: 30, y: 20 }], [{ x: 50, y: 20 }, { x: 90, y: 20 }]]);
    assert.equal(result[0]?.markId, undefined);
    assert.equal(result[2], pen);
    assert.equal(result[3], otherPage);
    assert.deepEqual(eraseSelectedTextHighlights([highlight], [{ ...selection, page: 2 }]), [highlight]);
    const vertical: MarkupStroke = { ...highlight, points: [{ x: 20, y: 10 }, { x: 20, y: 90 }] };
    assert.deepEqual(eraseSelectedTextHighlights([vertical], [{ ...vertical, points: [{ x: 20, y: 10 }, { x: 20, y: 90 }] }]), []);
  });
  it("infers kind and opacity for legacy strokes without kind", () => {
    assert.equal(strokeKind({ color: "#e8bd43" }), "highlight");
    assert.equal(strokeOpacity({ color: "#e8bd43" }), 0.48);
    assert.equal(strokeKind({ color: "#433f3a" }), "pen");
    assert.equal(strokeOpacity({ color: "#433f3a" }), 1);
    assert.equal(strokeKind({ color: "#f2a0b8", kind: "highlight" }), "highlight");
    assert.equal(strokeOpacity({ color: "#f2a0b8", kind: "highlight" }), 0.48);
    assert.equal(strokeKind({ color: "#e8bd43", kind: "pen" }), "pen");
    assert.equal(strokeOpacity({ color: "#e8bd43", kind: "pen" }), 1);
  });

  it("uses expected defaults and clamps size indexes", () => {
    assert.equal(strokeWidthForTool("pen", DEFAULT_MARKUP_SIZES.pen), 4);
    assert.equal(strokeWidthForTool("highlight", DEFAULT_MARKUP_SIZES.highlight), 22);
    assert.equal(strokeWidthForTool("pen", -1), 2);
    assert.equal(strokeWidthForTool("pen", 99), 8);
    assert.equal(strokeWidthForTool("highlight", 0), 14);
    assert.equal(strokeWidthForTool("highlight", 2), 36);
    assert.equal(DEFAULT_MARKUP_COLORS.pen, "#433f3a");
    assert.equal(DEFAULT_MARKUP_COLORS.highlight, "#e8bd43");
  });

  it("describes page-local marks and counts a grouped highlight once", () => {
    const pen: MarkupStroke = { width: 3, points: [{ x: 10, y: 20 }], color: "#433f3a" };
    const highlight = { ...pen, color: "#e8bd43", group: "selection" };
    assert.equal(describePageMarks([pen, highlight, highlight, { ...pen, page: 2 }], 1),
      "Page 1 has 1 pen mark, 1 highlight. Undo available.");
    assert.equal(describePageMarks([pen], 2), "Page 2 has no marks. Undo unavailable.");
  });

  it("converts DOM selection rects to SVG overlay strokes and skips tiny rects", () => {
    const bounds = { left: 100, top: 200, width: 500, height: 700 };
    const strokes = selectionRectsToStrokes(
      [
        { left: 150, top: 270, right: 400, bottom: 291, width: 250, height: 21 },
        { left: 150, top: 300, right: 151, bottom: 320, width: 1, height: 20 },
        { left: 150, top: 340, right: 350, bottom: 341, width: 200, height: 1 },
      ],
      bounds,
      { color: "#f2a0b8", group: "text-1", page: 2 },
    );

    assert.deepEqual(strokes, [
      {
        kind: "highlight",
        color: "#f2a0b8",
        group: "text-1",
        page: 2,
        width: 42,
        points: [
          { x: 100, y: 161 },
          { x: 600, y: 161 },
        ],
      },
    ]);
  });

  it("uses the text-run axis at quarter turns", () => {
    assert.equal(verticalSelectionRun(90), true);
    assert.equal(verticalSelectionRun(270), true);
    assert.equal(verticalSelectionRun(180), false);
    assert.equal(verticalSelectionRun(0), false);
    assert.deepEqual(selectionRectsToStrokes([
      { left: 110, right: 130, top: 220, bottom: 320, width: 20, height: 100, vertical: true },
    ], { left: 100, top: 200, width: 500, height: 700 }, {
      color: "#e8bd43", group: "rotation", page: 1,
    })[0], {
      kind: "highlight", color: "#e8bd43", group: "rotation", page: 1, width: 40,
      points: [{ x: 40, y: 40 }, { x: 40, y: 240 }],
    });
  });

  it("returns empty array when bounds have zero dimensions", () => {
    const rect = { left: 0, top: 0, right: 50, bottom: 16, width: 50, height: 16 };
    assert.deepEqual(selectionRectsToStrokes([rect], { left: 0, top: 0, width: 0, height: 100 }, { color: "#e8bd43", group: "g", page: 1 }), []);
    assert.deepEqual(selectionRectsToStrokes([rect], { left: 0, top: 0, width: 100, height: 0 }, { color: "#e8bd43", group: "g", page: 1 }), []);
  });

  it("undoes an entire grouped text highlight while leaving other pages alone", () => {
    const strokes: MarkupStroke[] = [
      { kind: "pen", color: "#433f3a", width: 4, page: 1, points: [{ x: 1, y: 1 }] },
      { kind: "highlight", color: "#f2a0b8", width: 20, page: 1, group: "text-1", points: [{ x: 1, y: 2 }, { x: 10, y: 2 }] },
      { kind: "highlight", color: "#f2a0b8", width: 20, page: 1, group: "text-1", points: [{ x: 1, y: 4 }, { x: 8, y: 4 }] },
      { kind: "highlight", color: "#86c4ec", width: 20, page: 2, group: "text-1", points: [{ x: 1, y: 2 }, { x: 5, y: 2 }] },
    ];

    const afterUndo = undoLastStrokeGroup(strokes, (stroke) => (stroke.page ?? 1) === 1);
    assert.deepEqual(afterUndo, [strokes[0], strokes[3]]);
    assert.deepEqual(undoLastStrokeGroup(afterUndo, (stroke) => (stroke.page ?? 1) === 1), [strokes[3]]);
  });

  it("includes a light colour option for the pen", () => {
    const light = MARKUP_PALETTES.pen.find(([name]) => name === "Light");
    assert.ok(light);
    assert.match(light[1], /^#[0-9a-fA-F]{6}$/);
  });

  it("snaps a stroke to a straight line from first to last point", () => {
    assert.deepEqual(straightLinePoints([{ x: 1, y: 2 }]), [{ x: 1, y: 2 }]);
    assert.deepEqual(
      straightLinePoints([{ x: 10, y: 20 }, { x: 40, y: 15 }, { x: 80, y: 55 }]),
      [{ x: 10, y: 20 }, { x: 80, y: 55 }],
    );
  });

  it("compacts strokes by rounding coordinates and preserving metadata", () => {
    const result = compactStrokes([
      {
        color: "#2f5d9e",
        width: 4.1234,
        page: 2,
        kind: "pen",
        points: [{ x: 10.26, y: 20.74 }, { x: 30.89, y: 40.01 }],
      },
    ]);
    assert.deepEqual(result, [
      {
        color: "#2f5d9e",
        width: 4.1,
        page: 2,
        kind: "pen",
        points: [{ x: 10.3, y: 20.7 }, { x: 30.9, y: 40 }],
      },
    ]);
  });
});

it("compacts long strokes without evicting existing marks or splitting a highlight group", () => {
  const stroke: MarkupStroke = { color: "#433f3a", width: 2, points: [{ x: 5, y: 5 }] };
  const old = Array.from({ length: 1999 }, () => stroke);
  const lines = [{ ...stroke, group: "selection" }, { ...stroke, group: "selection" }];
  const result = compactStrokes([...old, ...lines]);
  assert.equal(result.length, 2001);
  assert.equal(result.filter((mark) => mark.group === "selection").length, 2);
  assert.deepEqual(result[0], stroke);
});

it("rejects a whole multiline highlight at the mark limit without updating the piece", async () => {
  const [{ saveStudyEdit }, { studyEdits }, Y] = await Promise.all([
    import("./saveStudyEdit.js"), import("@ink/schemas"), import("yjs"),
  ]);
  const doc = new Y.Doc();
  try {
    const id = crypto.randomUUID();
    const stroke = { color: "#433f3a", width: 2, points: [{ x: 5, y: 5 }] };
    doc.getMap("studyDocuments").set(id, {
      id, name: "Example.pdf", bytes: 123, strokes: Array.from({ length: 1999 }, () => stroke),
    });
    const before = Y.encodeStateAsUpdate(doc);
    const accepted = saveStudyEdit(doc, (replica) => {
      for (const order of [1, 2]) {
        studyEdits(replica).set(`${id}/mark/${crypto.randomUUID()}`, {
          kind: "mark", order, value: { ...stroke, group: "selection" },
        });
      }
    });
    assert.equal(accepted, false);
    assert.deepEqual(Y.encodeStateAsUpdate(doc), before);
    assert.equal(saveStudyEdit(doc, (replica) => {
      studyEdits(replica).set(`${id}/mark/${crypto.randomUUID()}`, { kind: "mark", order: 1, value: stroke });
    }), true);
    assert.equal(studyEdits(doc).size, 1);
  } finally {
    doc.destroy();
  }
});

it("keeps the dotted lattice registered to scene coordinates through zoom and thumbnail fitting", async () => {
  const { roughGrid, fitPreviewGrid } = await import("./roughSheetGrid.js");
  for (const scale of [0.01, 0.1, 0.25, 1, 3, 30]) {
    const origin = { x: -17.4, y: 92.7, scale };
    const grid = roughGrid(origin);
    assert.ok(grid.step >= 12 - 1e-9);
    const multiple = grid.step / (28 * scale);
    assert.ok(Math.abs(multiple - Math.round(multiple)) < 1e-9);
    assert.equal(grid.majorStep, grid.step * 4);
    for (const [coordinate, phase, tile] of [
      [origin.x, grid.x, grid.step],
      [origin.y, grid.y, grid.step],
      [origin.x, grid.majorX, grid.majorStep],
      [origin.y, grid.majorY, grid.majorStep],
    ]) {
      const tiles = (coordinate! - phase! - tile! / 2) / tile!;
      assert.ok(Math.abs(tiles - Math.round(tiles)) < 1e-9);
    }
  }
  const raster = { x: -20, y: 30, width: 400, height: 200, scale: 0.5 };
  assert.deepEqual(fitPreviewGrid(raster, 200, 200), { x: -10, y: 65, scale: 0.25 });
  assert.deepEqual(fitPreviewGrid(raster, 600, 100), { x: 190, y: 15, scale: 0.25 });
});

it("keeps the selection highlight chip visible and clamped across viewport cases", async () => {
  const { placeSelectionChip } = await import("./markupTools.js");
  const size = { width: 220, height: 52 };
  // Fine pointer prefers above when it fits.
  assert.deepEqual(
    placeSelectionChip({ x: 300, top: 200, bottom: 220, minX: 8, maxX: 600, minY: 60, maxY: 500 }, size, false),
    { left: 190, top: 140 },
  );
  // Fine pointer flips below near the top edge.
  assert.deepEqual(
    placeSelectionChip({ x: 300, top: 70, bottom: 90, minX: 8, maxX: 600, minY: 60, maxY: 500 }, size, false),
    { left: 190, top: 98 },
  );
  // Coarse pointer prefers below with clearance for native selection handles.
  assert.deepEqual(
    placeSelectionChip({ x: 300, top: 200, bottom: 220, minX: 8, maxX: 600, minY: 60, maxY: 500 }, size, true),
    { left: 190, top: 248 },
  );
  // Tall selection exceeding the viewport stays clamped inside instead of hidden.
  assert.deepEqual(
    placeSelectionChip({ x: 20, top: 60, bottom: 495, minX: 8, maxX: 280, minY: 60, maxY: 500 }, size, false),
    { left: 8, top: 68 },
  );
  assert.deepEqual(
    placeSelectionChip({ x: 500, top: 60, bottom: 495, minX: 8, maxX: 280, minY: 60, maxY: 500 }, size, true),
    { left: 60, top: 448 },
  );
});
