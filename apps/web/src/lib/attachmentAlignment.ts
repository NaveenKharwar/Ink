import type { BlockAlignment } from "@ink/schemas";

export function attachmentLeft(width: number, alignment: BlockAlignment) {
  const gap = 100 - width;
  if (gap < 0 || alignment === "center") return gap / 2;
  return alignment === "left" ? 0 : gap;
}
