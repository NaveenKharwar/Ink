// Shared 4x4 Bayer ordered dithering helpers used by both the Front Cover
// sign-in plate and the three-step notebook onboarding plates.
export const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5]
] as const;

// Calm tactile print cadence (~11 fps) so quantized Bayer pixels step cleanly without heavy CPU use.
export const HALFTONE_FRAME_MS = 90;

export function inkReveal(elapsedMs: number): number {
  const progress = Math.max(0, Math.min(1, elapsedMs / 920));
  return 1 - Math.pow(1 - progress, 3);
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadCachedImage(src: string): Promise<HTMLImageElement> {
  let pending = imageCache.get(src);
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = (err) => {
        imageCache.delete(src);
        reject(err);
      };
      img.src = src;
    });
    imageCache.set(src, pending);
  }
  return pending;
}

export function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export function quantizeChannel(value: number, bayerOffset: number, levels: number, spread: number): number {
  const step = 255 / (levels - 1);
  const shifted = value + bayerOffset * spread;
  return clampByte(Math.round(shifted / step) * step);
}
