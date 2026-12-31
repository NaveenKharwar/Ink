export type SourceSpan = { start: number; end: number };

export function exactPassage(text: string, span: SourceSpan): string | null {
  if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) || span.start < 0 || span.end <= span.start || span.end > text.length) return null;
  const boundaries = new Set([0, text.length]);
  for (const { index } of new Intl.Segmenter("und", { granularity: "grapheme" }).segment(text)) boundaries.add(index);
  return boundaries.has(span.start) && boundaries.has(span.end) ? text.slice(span.start, span.end) : null;
}
