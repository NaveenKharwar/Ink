import type { CoverStyle } from "@ink/schemas";

export type { CoverStyle };

export const COVER_STYLES: ReadonlyArray<{ value: CoverStyle; label: string }> = [
  { value: "crisp", label: "Crisp" },
  { value: "mounted", label: "Mounted" },
  { value: "deckled", label: "Deckled" },
  { value: "curve", label: "Curve" },
  { value: "vignette", label: "Top vignette" }
];

export const DEFAULT_COVER_STYLE: CoverStyle = "crisp";

export const CURVE_MASK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M0 0 H100 V93 Q50 100 0 93 Z' fill='%23000'/%3E%3C/svg%3E")`;
export const DECKLED_MASK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 100' preserveAspectRatio='none'%3E%3Cpath d='M0 0 H400 V96 L392 98 L384 95 L376 97 L366 94 L356 97 L347 95 L338 98 L328 96 L319 94 L310 97 L300 95 L290 98 L281 95 L271 97 L262 94 L252 97 L242 95 L233 98 L224 95 L214 97 L204 94 L195 97 L185 95 L176 98 L166 95 L157 97 L148 94 L138 97 L128 95 L119 98 L109 95 L100 97 L90 94 L80 97 L71 95 L61 98 L52 95 L42 97 L33 94 L23 97 L14 95 L6 97 L0 95 Z' fill='%23000'/%3E%3C/svg%3E")`;

export function coverStyleFromStored(value: unknown): CoverStyle {
  return typeof value === "string" && COVER_STYLES.some((s) => s.value === value) ? (value as CoverStyle) : DEFAULT_COVER_STYLE;
}
