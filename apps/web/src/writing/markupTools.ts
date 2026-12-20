export type MarkupTool = "pen" | "highlight";
export type MarkupPoint = { x: number; y: number };
export type MarkupStroke = {
  markId?: string;
  color: string;
  width: number;
  points: MarkupPoint[];
  page?: number;
  kind?: MarkupTool;
  group?: string;
};

export const MARKUP_PALETTES = {
  pen: [
    ["Ink", "#433f3a"],
    ["Light", "#f5f2eb"],
    ["Blue", "#2f5d9e"],
    ["Red", "#b3402f"],
    ["Green", "#3f7a4a"],
    ["Purple", "#7a4a8c"],
  ],
  highlight: [
    ["Yellow", "#e8bd43"],
    ["Green", "#8ccf7a"],
    ["Pink", "#f2a0b8"],
    ["Blue", "#86c4ec"],
    ["Orange", "#f0a45c"],
  ],
} as const;

export const MARKUP_WIDTHS = {
  pen: [2, 4, 8],
  highlight: [14, 22, 36],
} as const;

export const MARKUP_SIZE_NAMES = ["Thin", "Medium", "Thick"] as const;
export const MARKUP_SIZE_PREVIEWS = {
  pen: [2, 4, 7],
  highlight: [8, 14, 22],
} as const;

export type MarkupColors = Record<MarkupTool, string>;
export type MarkupSizes = Record<MarkupTool, number>;

export const DEFAULT_MARKUP_COLORS: MarkupColors = {
  pen: MARKUP_PALETTES.pen[0][1],
  highlight: MARKUP_PALETTES.highlight[0][1],
};

export const DEFAULT_MARKUP_SIZES: MarkupSizes = {
  pen: 1,
  highlight: 1,
};

export function strokeKind(stroke: Pick<MarkupStroke, "kind" | "color">): MarkupTool {
  if (stroke.kind) return stroke.kind;
  return stroke.color === "#e8bd43" ? "highlight" : "pen";
}

export function describePageMarks(strokes: readonly MarkupStroke[], page: number): string {
  let pens = 0;
  let highlights = 0;
  const groups = new Set<string>();
  for (const stroke of strokes) {
    if ((stroke.page ?? 1) !== page) continue;
    if (strokeKind(stroke) === "pen") pens++;
    else if (!stroke.group) highlights++;
    else groups.add(stroke.group);
  }
  highlights += groups.size;
  const counts = [
    pens ? `${pens} pen ${pens === 1 ? "mark" : "marks"}` : "",
    highlights ? `${highlights} ${highlights === 1 ? "highlight" : "highlights"}` : "",
  ].filter(Boolean).join(", ");
  return counts ? `Page ${page} has ${counts}. Undo available.` : `Page ${page} has no marks. Undo unavailable.`;
}

export function strokeOpacity(stroke: Pick<MarkupStroke, "kind" | "color">): number {
  return strokeKind(stroke) === "highlight" ? 0.48 : 1;
}

export function strokeWidthForTool(tool: MarkupTool, sizeIndex: number): number {
  const options = MARKUP_WIDTHS[tool];
  return options[Math.max(0, Math.min(options.length - 1, sizeIndex))] ?? options[1];
}

export type RectLike = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  vertical?: boolean;
};

export function selectionRectsToStrokes(
  rects: ReadonlyArray<RectLike>,
  bounds: { left: number; top: number; width: number; height: number },
  options: { color: string; group: string; page: number; viewWidth?: number; viewHeight?: number },
): MarkupStroke[] {
  if (bounds.width <= 0 || bounds.height <= 0) return [];
  const viewWidth = options.viewWidth ?? 1000;
  const viewHeight = options.viewHeight ?? 1400;
  const strokes: MarkupStroke[] = [];
  for (const rect of rects) {
    if (rect.width <= 2 || rect.height <= 2) continue;
    const left = (rect.left - bounds.left) / bounds.width * viewWidth;
    const top = (rect.top - bounds.top) / bounds.height * viewHeight;
    const width = rect.width / bounds.width * viewWidth;
    const height = rect.height / bounds.height * viewHeight;
    const x = left + width / 2;
    const y = top + height / 2;
    strokes.push({
      kind: "highlight",
      color: options.color,
      group: options.group,
      page: options.page,
      width: rect.vertical ? width : height,
      points: rect.vertical
        ? [{ x, y: top }, { x, y: top + height }]
        : [{ x: left, y }, { x: left + width, y }],
    });
  }
  return strokes;
}

export function verticalSelectionRun(angle: number): boolean {
  return Math.abs(Math.sin(angle * Math.PI / 180)) > 0.999;
}

/** Remove selected portions of text highlights, preserving pen and freehand marks. */
export function eraseSelectedTextHighlights(strokes: readonly MarkupStroke[], selection: readonly MarkupStroke[]): MarkupStroke[] {
  return strokes.flatMap((stroke) => {
    if (!stroke.group?.startsWith("text-") || strokeKind(stroke) !== "highlight" || stroke.points.length !== 2) return [stroke];
    const [start, end] = stroke.points;
    if (!start || !end) return [stroke];
    const vertical = Math.abs(end.y - start.y) > Math.abs(end.x - start.x);
    const axis = vertical ? "y" : "x";
    const cross = vertical ? "x" : "y";
    const lo = Math.min(start[axis], end[axis]);
    const hi = Math.max(start[axis], end[axis]);
    let ranges: Array<[number, number]> = [[lo, hi]];
    for (const cut of selection) {
      if ((cut.page ?? 1) !== (stroke.page ?? 1) || cut.points.length !== 2) continue;
      const [a, b] = cut.points;
      if (!a || !b || (Math.abs(b.y - a.y) > Math.abs(b.x - a.x)) !== vertical) continue;
      if (Math.abs(a[cross] - start[cross]) > Math.min(stroke.width, cut.width) / 2) continue;
      const left = Math.min(a[axis], b[axis]);
      const right = Math.max(a[axis], b[axis]);
      ranges = ranges.flatMap(([l, r]) => right <= l || left >= r ? [[l, r]] : [
        ...(left > l ? [[l, Math.min(left, r)] as [number, number]] : []),
        ...(right < r ? [[Math.max(right, l), r] as [number, number]] : []),
      ]);
    }
    if (ranges.length === 1 && ranges[0]?.[0] === lo && ranges[0]?.[1] === hi) return [stroke];
    return ranges.map(([l, r]) => {
      const { markId: _markId, ...rest } = stroke;
      return { ...rest, points: vertical ? [{ x: start.x, y: l }, { x: start.x, y: r }] : [{ x: l, y: start.y }, { x: r, y: start.y }] };
    });
  });
}

export type ChipBounds = {
  x: number;
  top: number;
  bottom: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export function placeSelectionChip(
  position: ChipBounds,
  size: { width: number; height: number },
  coarse: boolean,
): { left: number; top: number } {
  const maxLeft = Math.max(position.minX, position.maxX - size.width);
  const left = Math.max(position.minX, Math.min(position.x - size.width / 2, maxLeft));
  const above = position.top - size.height - 8;
  const below = position.bottom + (coarse ? 28 : 8);
  const fitsAbove = above >= position.minY;
  const fitsBelow = below + size.height <= position.maxY;
  const maxTop = Math.max(position.minY, position.maxY - size.height);
  if (coarse) {
    if (fitsBelow) return { left, top: below };
    if (fitsAbove) return { left, top: above };
    return { left, top: maxTop };
  }
  if (fitsAbove) return { left, top: above };
  if (fitsBelow) return { left, top: below };
  return { left, top: Math.max(position.minY, Math.min(position.top + 8, maxTop)) };
}

export function straightLinePoints(points: ReadonlyArray<MarkupPoint>): MarkupPoint[] {
  if (points.length < 2) return [...points];
  return [points[0]!, points[points.length - 1]!];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function compactStrokes(strokes: ReadonlyArray<MarkupStroke>): MarkupStroke[] {
  return strokes.map((stroke) => {
    const step = stroke.points.length > 2000 ? Math.ceil(stroke.points.length / 2000) : 1;
    const points: MarkupPoint[] = [];
    for (let i = 0; i < stroke.points.length; i += step) {
      const p = stroke.points[i]!;
      points.push({ x: round1(p.x), y: round1(p.y) });
    }
    const last = stroke.points[stroke.points.length - 1];
    if (last && (points.length === 0 || points[points.length - 1]!.x !== round1(last.x) || points[points.length - 1]!.y !== round1(last.y))) {
      if (points.length >= 2000) points[points.length - 1] = { x: round1(last.x), y: round1(last.y) };
      else points.push({ x: round1(last.x), y: round1(last.y) });
    }
    return {
      color: stroke.color,
      width: round1(stroke.width),
      points,
      ...(stroke.page !== undefined ? { page: stroke.page } : {}),
      ...(stroke.kind !== undefined ? { kind: stroke.kind } : {}),
      ...(stroke.group !== undefined ? { group: stroke.group } : {}),
    };
  });
}

export function undoLastStrokeGroup<T extends { group?: string }>(
  strokes: ReadonlyArray<T>,
  matchesScope: (stroke: T) => boolean,
): T[] {
  let lastIndex = -1;
  for (let i = strokes.length - 1; i >= 0; i--) {
    if (matchesScope(strokes[i]!)) {
      lastIndex = i;
      break;
    }
  }
  if (lastIndex === -1) return [...strokes];
  const group = strokes[lastIndex]!.group;
  if (!group) return strokes.filter((_, index) => index !== lastIndex);
  return strokes.filter((stroke) => !(matchesScope(stroke) && stroke.group === group));
}
