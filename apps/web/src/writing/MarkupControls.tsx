import { useLayoutEffect, useRef, type Ref } from "react";
import { Button } from "../ui/Button";
import {
  MARKUP_PALETTES,
  MARKUP_SIZE_NAMES,
  MARKUP_SIZE_PREVIEWS,
  type MarkupColors,
  type MarkupSizes,
  type MarkupTool,
} from "./markupTools";

const quiet = "border-0! bg-transparent hover:bg-row-hover aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:opacity-50";
export const markupSwatchButton = `flex size-11 shrink-0 items-center justify-center rounded-full! px-0! ${quiet}`;

export const pressedSwatch = "aria-pressed:bg-row-hover aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-ink";

export function MarkupSwatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="block shrink-0 rounded-full border border-ink"
      style={{ background: color, width: 24, height: 24 }}
    />
  );
}

export function MarkupStyleButton({
  ref,
  tool,
  color,
  panelId,
  expanded,
  onClick,
}: {
  ref?: Ref<HTMLButtonElement>;
  tool: MarkupTool;
  color: string;
  panelId: string;
  expanded: boolean;
  onClick: () => void;
}) {
  const toolLabel = tool === "pen" ? "Pen" : "Highlight";
  return (
    <Button
      ref={ref}
      aria-label={`${toolLabel} colour and size`}
      title="Colour and size"
      aria-expanded={expanded}
      aria-controls={expanded ? panelId : undefined}
      className={markupSwatchButton}
      onClick={onClick}
    >
      <MarkupSwatch color={color} />
    </Button>
  );
}

export function MarkupStylePanel({
  id,
  tool,
  colors,
  sizes,
  onColor,
  onSize,
}: {
  id: string;
  tool: MarkupTool;
  colors: MarkupColors;
  sizes: MarkupSizes;
  onColor: (color: string) => void;
  onSize: (sizeIndex: number) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus({ preventScroll: true });
  }, []);
  const activeColor = colors[tool];
  const toolLabel = tool === "pen" ? "Pen" : "Highlight";
  return (
    <div
      ref={panel}
      id={id}
      role="group"
      aria-label={`${toolLabel} style`}
      className="pointer-events-auto flex max-w-full flex-col items-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 shadow-[var(--shadow-menu)]"
    >
      <div role="group" aria-label="Colour" className="flex max-w-full flex-wrap items-center justify-center gap-0.5">
        {MARKUP_PALETTES[tool].map(([name, value]) => (
          <Button
            key={value}
            aria-pressed={activeColor === value}
            aria-label={name}
            title={name}
            className={`${markupSwatchButton} ${pressedSwatch}`}
            onClick={() => onColor(value)}
          >
            <MarkupSwatch color={value} />
          </Button>
        ))}
      </div>
      <span aria-hidden="true" className="h-px w-[calc(100%-16px)] bg-line" />
      <div role="group" aria-label="Size" className="flex max-w-full flex-wrap items-center justify-center gap-0.5">
        {MARKUP_SIZE_NAMES.map((name, index) => (
          <Button
            key={name}
            aria-pressed={sizes[tool] === index}
            aria-label={name}
            title={name}
            className={`${markupSwatchButton} ${pressedSwatch} w-16!`}
            onClick={() => onSize(index)}
          >
            <span
              aria-hidden="true"
              className="block shrink-0 rounded-full border border-ink"
              style={{
                width: 32,
                height: MARKUP_SIZE_PREVIEWS[tool][index],
                background: activeColor,
                opacity: tool === "pen" ? 1 : 0.6,
              }}
            />
          </Button>
        ))}
      </div>
    </div>
  );
}

export type SelectionPosition = {
  x: number;
  top: number;
  bottom: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export function SelectionHighlightChip({
  position,
  coarse,
  onHighlight,
}: {
  position: SelectionPosition;
  coarse: boolean;
  onHighlight: (color: string) => void;
}) {
  const chip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = chip.current;
    if (!node) return;
    const { offsetWidth: width, offsetHeight: height } = node;
    const left = Math.max(position.minX, Math.min(position.x - width / 2, position.maxX - width));
    const above = position.top - height - 8;
    const below = position.bottom + (coarse ? 28 : 8);
    const fitsAbove = above >= position.minY;
    const fitsBelow = below + height <= position.maxY;
    node.style.left = `${left}px`;
    node.style.top = `${fitsBelow && (coarse || !fitsAbove) ? below : above}px`;
    node.style.visibility = fitsAbove || fitsBelow ? "visible" : "hidden";
  }, [coarse, position]);

  return (
    <div
      ref={chip}
      data-study-selection-chip
      role="group"
      aria-label="Highlight selected text"
      className="absolute z-30 flex w-max flex-wrap items-center justify-center gap-0.5 rounded-full border border-line bg-surface p-1 shadow-[var(--shadow-menu)]"
      style={{ maxWidth: position.maxX - position.minX }}
      onPointerDown={(event) => event.preventDefault()}

    >
      {MARKUP_PALETTES.highlight.map(([name, value]) => (
        <Button
          key={value}
          aria-label={`Highlight ${name.toLowerCase()}`}
          title={`Highlight ${name.toLowerCase()}`}
          className={markupSwatchButton}
          onClick={() => onHighlight(value)}
        >
          <MarkupSwatch color={value} />
        </Button>
      ))}
    </div>
  );
}
