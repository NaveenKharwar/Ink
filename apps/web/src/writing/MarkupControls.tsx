import { useLayoutEffect, useRef, type ComponentPropsWithRef, type Ref } from "react";
import { Button } from "../ui/Button";
import { CloseIcon, EraserIcon, HighlighterIcon } from "./icons";
import {
  MARKUP_PALETTES,
  MARKUP_SIZE_NAMES,
  MARKUP_SIZE_PREVIEWS,
  placeSelectionChip,
  type ChipBounds,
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

export type SelectionPosition = ChipBounds;

export function HighlightPalette({ className = "", children, ...props }: ComponentPropsWithRef<"div">) {
  return (
    <div role="group" aria-label="Highlight selected text" {...props}
      className={`flex max-w-full flex-wrap items-center rounded-[28px] border border-line bg-surface p-1 font-sans shadow-[var(--shadow-menu)] ${className}`}>
      {children}
    </div>
  );
}

export function HighlightColors({ activeColor, onHighlight }: { activeColor?: string; onHighlight: (color: string) => void }) {
  return MARKUP_PALETTES.highlight.map(([name, value]) => (
    <Button key={value} aria-label={`Highlight ${name.toLowerCase()}`} title={`Highlight ${name.toLowerCase()}`}
      className={`${markupSwatchButton} ${activeColor?.toLowerCase() === value.toLowerCase() ? "ring-2 ring-inset ring-ink/35" : ""}`}
      onClick={() => onHighlight(value)}>
      <MarkupSwatch color={value} />
    </Button>
  ));
}

export function SelectionHighlightChip({
  position,
  coarse,
  activeColor,
  onHighlight,
  onErase,
  onDismiss,
}: {
  position: SelectionPosition;
  coarse: boolean;
  activeColor?: string;
  onHighlight: (color: string) => void;
  onErase?: () => void;
  onDismiss?: () => void;
}) {
  const chip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = chip.current;
    if (!node) return;
    const { left, top } = placeSelectionChip(
      position,
      { width: node.offsetWidth, height: node.offsetHeight },
      coarse,
    );
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
    node.style.visibility = "visible";
  }, [coarse, position]);

  return (
    <HighlightPalette
      ref={chip}
      data-study-selection-chip
      className="absolute z-30 w-max justify-center gap-0.5"
      style={{ maxWidth: position.maxX - position.minX, visibility: "hidden" }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <span aria-hidden="true" className="flex h-11 w-9 shrink-0 items-center justify-center text-ink-muted">
        <HighlighterIcon size={16} />
      </span>
      <span aria-hidden="true" className="mr-0.5 h-6 w-px shrink-0 bg-line" />
      <HighlightColors activeColor={activeColor} onHighlight={onHighlight} />
      {onErase && <Button aria-label="Remove highlight" title="Remove highlight" className={`${markupSwatchButton} text-ink-muted`} onClick={onErase}><EraserIcon /></Button>}
      {onDismiss && (
        <>
          <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-line" />
          <Button
            aria-label="Clear selection"
            aria-keyshortcuts="Escape"
            title="Clear selection (Esc)"
            className={`${markupSwatchButton} text-ink-muted`}
            onClick={onDismiss}
          >
            <CloseIcon size={16} />
          </Button>
        </>
      )}
    </HighlightPalette>
  );
}
