export const PDF_ZOOM_MIN = 1;
export const PDF_ZOOM_MAX = 2.5;

export function boundPdfZoom(value: number): number {
  if (!Number.isFinite(value)) return PDF_ZOOM_MIN;
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, value));
}

export function clampPdfZoom(value: number): number {
  return Math.round(boundPdfZoom(value) * 100) / 100;
}

export function pinchZoomGeometry(input: {
  startScrollLeft: number;
  startScrollTop: number;
  startWidth: number;
  startHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  anchorX: number;
  anchorY: number;
  startZoom: number;
  nextZoom: number;
}): { scale: number; tx: number; ty: number; scrollLeft: number; scrollTop: number } {
  if (input.startZoom <= 0 || input.nextZoom <= 0) {
    return {
      scale: 1,
      tx: 0,
      ty: 0,
      scrollLeft: Math.max(0, input.startScrollLeft),
      scrollTop: Math.max(0, input.startScrollTop),
    };
  }
  const scale = input.nextZoom / input.startZoom;
  const maxScrollLeft = Math.max(0, input.startWidth * scale - input.viewportWidth);
  const maxScrollTop = Math.max(0, input.startHeight * scale - input.viewportHeight);
  const scrollLeft = Math.min(maxScrollLeft, Math.max(0, input.startScrollLeft + input.anchorX * (scale - 1)));
  const scrollTop = Math.min(maxScrollTop, Math.max(0, input.startScrollTop + input.anchorY * (scale - 1)));
  return {
    scale,
    tx: input.startScrollLeft - scrollLeft,
    ty: input.startScrollTop - scrollTop,
    scrollLeft,
    scrollTop,
  };
}
