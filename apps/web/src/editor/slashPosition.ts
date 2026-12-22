type Bounds = { top: number; bottom: number; left: number; right: number };
type Viewport = { top: number; left: number; width: number; height: number };

export function slashMenuPosition(caret: Bounds, editor: Bounds, viewport: Viewport, itemCount: number) {
  const edge = 12;
  const gap = 6;
  const topEdge = Math.max(editor.top, viewport.top) + edge;
  const bottomEdge = Math.min(editor.bottom, viewport.top + viewport.height) - edge;
  const leftEdge = Math.max(editor.left, viewport.left) + edge;
  const rightEdge = Math.min(editor.right, viewport.left + viewport.width) - edge;
  const width = Math.min(248, rightEdge - leftEdge);
  if (width <= 0 || caret.bottom < topEdge || caret.top > bottomEdge) return null;

  const naturalHeight = itemCount * 50 + 12;
  const aboveSpace = caret.top - gap - topEdge;
  const belowSpace = bottomEdge - caret.bottom - gap;
  const above = belowSpace < Math.min(naturalHeight, 220) && aboveSpace > belowSpace;
  const space = above ? aboveSpace : belowSpace;
  if (space < 44) return null;
  const height = Math.min(320, naturalHeight, space);
  return {
    left: Math.max(leftEdge, Math.min(caret.left, rightEdge - width)),
    top: above ? caret.top - gap - height : caret.bottom + gap,
    width,
    maxH: height - 14,
  };
}
