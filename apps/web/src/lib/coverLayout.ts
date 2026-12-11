import type { PictureCrop } from "@ink/schemas";

// The frame for a new cover. An existing cover uses the shape of its saved rectangle.
export const COVER_ASPECT = 820 / 280;

type Size = { width: number; height: number };

/** Keep the rectangle within the picture, including percentage rounding in older saves. */
export function tidyCrop(crop: PictureCrop): PictureCrop {
  const width = Math.min(100, Math.max(0.001, crop.width));
  const height = Math.min(100, Math.max(0.001, crop.height));
  return {
    x: Math.min(Math.max(0, crop.x), 100 - width),
    y: Math.min(Math.max(0, crop.y), 100 - height),
    width,
    height
  };
}

/** Position the full photo relative to a frame with the saved rectangle's aspect ratio. */
export function coverLayout(picture: Size, saved: PictureCrop) {
  const crop = tidyCrop(saved);
  return {
    aspectRatio: (picture.width * crop.width) / (picture.height * crop.height),
    width: `${10000 / crop.width}%`,
    height: `${10000 / crop.height}%`,
    left: `${-100 * crop.x / crop.width}%`,
    top: `${-100 * crop.y / crop.height}%`
  };
}
