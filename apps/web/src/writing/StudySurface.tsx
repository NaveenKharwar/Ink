import { useId, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { TrashIcon } from "../ui/TrashIcon";
import { CloseIcon, FocusIcon, HighlighterIcon, MenuIcon, PenNibIcon, UndoIcon } from "./icons";
import { MarkupStyleButton, MarkupStylePanel } from "./MarkupControls";
import type { MarkupColors, MarkupSizes, MarkupTool } from "./markupTools";

const quiet = "border-0! bg-transparent hover:bg-row-hover aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:opacity-50";
export const studyIconClass = `flex w-11 shrink-0 items-center justify-center px-0! ${quiet}`;
export const studyPillIconClass = `flex size-11 shrink-0 items-center justify-center rounded-full! px-0! ${quiet}`;
export const studyCompactIconClass = `${studyIconClass} size-11!`;
const toolButton = `${studyPillIconClass} aria-pressed:bg-ink! aria-pressed:text-on-ink`;
const floatingControls = "pointer-events-none absolute z-10 opacity-0 transition-opacity duration-150 group-hover/study-frame:pointer-events-auto group-hover/study-frame:opacity-100 group-has-[:focus-visible]/study-frame:pointer-events-auto group-has-[:focus-visible]/study-frame:opacity-100 motion-reduce:transition-none";
const controlSurface = "rounded-md border border-line bg-surface";
const revealedControls = "pointer-events-auto! opacity-100!";

type ResizeAxis = "height" | "width";
export type StudySize = {
  height: number;
  width: number;
  limits: { min: number; max: number; leadingSpace: number; trailingSpace: number };
};

export function StudyCard({
  name,
  kindLabel,
  icon,
  size,
  onHeight,
  onWidth,
  onResizeEnd,
  onResizeStart,
  onOpen,
  onRemove,
  controls,
  scrollRef,
  children,
}: {
  name: string;
  kindLabel: string;
  icon: ReactNode;
  size: StudySize;
  onHeight: (height: number) => void;
  onWidth: (width: number) => void;
  onResizeEnd: () => void;
  onResizeStart?: () => void;
  onOpen: () => void;
  onRemove: () => void;
  controls?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const actionsId = useId();
  const [touchControls, setTouchControls] = useState(false);
  const [resizing, setResizing] = useState(false);
  const card = useRef<HTMLElement>(null);
  const resize = useRef<{ pointer: number; axis: ResizeAxis; start: number; value: number; column: number; moved: boolean } | null>(null);
  const width = Math.max(size.limits.min, Math.min(size.width, size.limits.max));
  const extraWidth = width - 100;
  const startOffset = (size.limits.trailingSpace - size.limits.leadingSpace - extraWidth) / 2;

  const startResize = (event: PointerEvent<HTMLButtonElement>, axis: ResizeAxis) => {
    const column = card.current?.parentElement?.getBoundingClientRect().width;
    if (!column || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
    onResizeStart?.();
    const isWidth = axis === "width";
    resize.current = { pointer: event.pointerId, axis, start: isWidth ? event.clientX : event.clientY, value: isWidth ? width : size.height, column, moved: false };
  };
  const trackResize = (event: PointerEvent<HTMLButtonElement>) => {
    const start = resize.current;
    if (!start || start.pointer !== event.pointerId) return;
    const isWidth = start.axis === "width";
    const delta = (isWidth ? event.clientX : event.clientY) - start.start;
    if (!start.moved && Math.abs(delta) < 4) return;
    start.moved = true;
    if (isWidth) onWidth(start.value + Math.round(delta * 200 / start.column));
    else onHeight(start.value + delta);
  };
  const finishResize = (event: PointerEvent<HTMLButtonElement>) => {
    if (resize.current?.pointer !== event.pointerId) return;
    resize.current = null;
    setResizing(false);
    onResizeEnd();
  };

  const resizeHandle = (axis: ResizeAxis) => (
    <Button
      role="slider"
      aria-label={`Resize preview ${axis}`}
      aria-orientation={axis === "width" ? "horizontal" : "vertical"}
      aria-valuemin={axis === "width" ? size.limits.min : 160}
      aria-valuemax={axis === "width" ? size.limits.max : 800}
      aria-valuenow={axis === "width" ? width : size.height}
      aria-valuetext={axis === "width" ? `${width} percent` : `${size.height} pixels`}
      title={`Drag or use arrow keys to resize ${axis}`}
      className={`flex h-11 w-11 touch-none items-center justify-center px-0! text-ink-muted ${quiet} ${axis === "width" ? "cursor-ew-resize!" : "cursor-ns-resize!"}`}
      onPointerDown={(event) => startResize(event, axis)}
      onPointerMove={trackResize}
      onPointerUp={finishResize}
      onPointerCancel={finishResize}
      onLostPointerCapture={finishResize}
      onKeyDown={(event) => {
        const isWidth = axis === "width";
        const minimum = isWidth ? size.limits.min : 160;
        const maximum = isWidth ? size.limits.max : 800;
        const current = isWidth ? width : size.height;
        const step = isWidth ? 5 : 20;
        const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? current + step
          : event.key === "ArrowLeft" || event.key === "ArrowDown" ? current - step
          : event.key === "Home" ? minimum : event.key === "End" ? maximum : null;
        if (next === null) return;
        event.preventDefault();
        if (isWidth) onWidth(next); else onHeight(next);
        onResizeEnd();
      }}
    >
      <span aria-hidden="true" className={`flex items-center justify-center gap-0.5 rounded-full border border-line-strong bg-surface ${axis === "width" ? "h-9 w-3.5 flex-col" : "h-3.5 w-9"}`}>
        {[0, 1, 2, 3, 4].map((dot) => <span key={dot} className="size-0.5 shrink-0 rounded-full bg-current" />)}
      </span>
    </Button>
  );

  return (
    <article
      ref={card}
      data-study-resource
      data-study-name={name}
      aria-label={name}
      style={{ width: `${width}%`, marginInlineStart: `${startOffset}%` }}
      className={`group/study-frame relative min-w-0 rounded-lg border border-line-strong bg-surface font-sans text-ink hover:z-20 hover:border-ink-muted/60 focus-within:z-20 has-[:focus-visible]:border-ink-muted ${touchControls || resizing ? "z-20" : ""}`}
    >
      <div className="flex border-b border-line">
        <Button
          aria-label={`Open ${name}`}
          title={`Open ${kindLabel}`}
          className="flex min-h-11 min-w-11 flex-1 items-center rounded-none! border-0! bg-transparent! px-3! text-left text-sm hover:bg-row-hover! [&>span]:w-full [&>span]:min-w-0"
          onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); onOpen(); }}
        >
          <span className="flex items-center gap-2">
            <span className="shrink-0">{icon}</span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="shrink-0 text-ink-muted"><FocusIcon size={16} /></span>
          </span>
        </Button>
        <Button
          aria-label={`Actions for ${name}`}
          aria-controls={actionsId}
          aria-expanded={touchControls}
          className={`${studyIconClass} hidden rounded-none! border-0! border-l! border-line [@media(any-pointer:coarse)]:flex`}
          onClick={() => setTouchControls((shown) => !shown)}
        >
          <MenuIcon size={18} />
        </Button>
      </div>
      <div>
        <div
          ref={scrollRef}
          role="region"
          aria-label={`Preview of ${name}`}
          tabIndex={0}
          className="overflow-y-auto rounded-[7px] bg-ground [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent"
          style={{ maxHeight: size.height }}
        >
          {children}
        </div>
        <div id={actionsId} className="contents">
          <div className={`${floatingControls} top-full left-1/2 -translate-x-1/2 -translate-y-1/2 ${touchControls || resizing ? revealedControls : ""}`}>
            {resizeHandle("height")}
          </div>
          <div
            role="group"
            aria-label={`Controls for ${name}`}
            className={`${floatingControls} ${controlSurface} top-12 right-2 flex max-w-[calc(100%-16px)] flex-wrap items-center shadow-[var(--shadow-menu)] ${touchControls || resizing ? revealedControls : ""}`}
          >
            {controls}
            <Button aria-label={`Remove ${name} from writing`} title="Remove from note" className={`${studyCompactIconClass} text-ink-muted hover:text-danger`} onClick={onRemove}>
              <TrashIcon size={16} />
            </Button>
          </div>
          <div className={`${floatingControls} left-full top-1/2 -translate-x-1/2 -translate-y-1/2 ${touchControls || resizing ? revealedControls : ""}`}>
            {resizeHandle("width")}
          </div>
        </div>
      </div>
    </article>
  );
}

export function StudyDialog({
  title,
  regionLabel,
  regionDescription,
  onDismissSelection,
  toolsLabel,
  markUpLabel,
  statusText,
  tool,
  selectTool,
  colors,
  sizes,
  stylePanelOpen,
  onStylePanelOpen,
  onColor,
  onSize,
  undo,
  onClose,
  topSlot,
  recovery,
  topActions,
  overlaySlot,
  leadingControls,
  extraActions,
  frameRef,
  scrollRef,
  children,
}: {
  title: string;
  regionLabel: string;
  regionDescription: string;
  onDismissSelection?: () => boolean;
  toolsLabel: string;
  markUpLabel: string;
  statusText: string;
  tool: "read" | MarkupTool;
  selectTool: (tool: "read" | MarkupTool) => void;
  colors: MarkupColors;
  sizes: MarkupSizes;
  stylePanelOpen: boolean;
  onStylePanelOpen: (open: boolean) => void;
  onColor: (tool: MarkupTool, color: string) => void;
  onSize: (tool: MarkupTool, sizeIndex: number) => void;
  undo?: () => void;
  onClose: () => void;
  topSlot?: ReactNode;
  recovery?: ReactNode;
  topActions?: ReactNode;
  overlaySlot?: ReactNode;
  leadingControls?: ReactNode;
  extraActions?: ReactNode;
  frameRef?: RefObject<HTMLDivElement | null>;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const penButton = useRef<HTMLButtonElement>(null);
  const penTool = useRef<HTMLButtonElement>(null);
  const styleButton = useRef<HTMLButtonElement>(null);
  const stylePanelId = useId();
  const descriptionId = useId();
  const activeMarkupTool: MarkupTool | null = tool !== "read" ? tool : null;
  const marking = activeMarkupTool !== null;
  const panelVisible = marking && stylePanelOpen;

  const stopMarking = () => {
    onStylePanelOpen(false);
    selectTool("read");
    requestAnimationFrame(() => penButton.current?.focus());
  };

  const closeLayer = () => {
    if (onDismissSelection?.()) return "handled" as const;
    if (panelVisible) {
      onStylePanelOpen(false);
      styleButton.current?.focus({ preventScroll: true });
    } else if (marking) stopMarking();
    else return undefined;
    return "handled" as const;
  };

  return (
    <Dialog title={title} wide={false} native focusTitle headless onClose={onClose} onEscape={closeLayer}>
      {topSlot}
      {recovery}
      <div ref={frameRef} className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          role="region"
          aria-label={regionLabel}
          aria-describedby={descriptionId}
          tabIndex={0}
          className="h-full overflow-auto bg-ground p-3 pt-16 pb-28 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-accent wide:p-8 wide:pb-28"
        >
          <p id={descriptionId} className="sr-only">{regionDescription}</p>
          <div className="mx-auto max-w-[900px]">{children}</div>
        </div>
        {overlaySlot}
        <div data-study-reader-actions className="absolute top-[max(12px,env(safe-area-inset-top))] right-[max(12px,env(safe-area-inset-right))] z-20 flex gap-2 wide:right-4">
          {topActions}
          <Button
            aria-label="Close"
            title="Close"
            className="flex size-11 items-center justify-center rounded-full! border-line bg-surface px-0! shadow-[var(--shadow-menu)] hover:bg-row-hover"
            onClick={onClose}
          >
            <CloseIcon size={18} />
          </Button>
        </div>
        <div className="pointer-events-none absolute right-[max(12px,env(safe-area-inset-right))] bottom-[max(12px,env(safe-area-inset-bottom))] left-[max(12px,env(safe-area-inset-left))] z-20 flex flex-col items-center gap-2">
          {panelVisible && activeMarkupTool && (
            <MarkupStylePanel
              id={stylePanelId}
              tool={activeMarkupTool}
              colors={colors}
              sizes={sizes}
              onColor={(color) => onColor(activeMarkupTool, color)}
              onSize={(sizeIndex) => onSize(activeMarkupTool, sizeIndex)}
            />
          )}
          {marking && (
            <p role="status" className="m-0 max-w-full rounded-full border border-line bg-surface px-3 py-1 text-center text-xs text-ink-muted shadow-[var(--shadow-menu)]">
              {statusText}
            </p>
          )}
          <div
            role="group"
            aria-label={toolsLabel}
            data-study-reader-tools
            className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 font-sans shadow-[var(--shadow-menu)]"
          >
            {leadingControls}
            {activeMarkupTool ? (
              <>
                <Button ref={penTool} aria-label="Pen" title="Pen" aria-pressed={activeMarkupTool === "pen"} className={toolButton} onClick={() => { onStylePanelOpen(false); selectTool("pen"); }}>
                  <PenNibIcon />
                </Button>
                <Button aria-label="Highlight" title="Highlight" aria-pressed={activeMarkupTool === "highlight"} className={toolButton} onClick={() => { onStylePanelOpen(false); selectTool("highlight"); }}>
                  <HighlighterIcon />
                </Button>
                <MarkupStyleButton
                  ref={styleButton}
                  tool={activeMarkupTool}
                  color={colors[activeMarkupTool]}
                  panelId={stylePanelId}
                  expanded={panelVisible}
                  onClick={() => onStylePanelOpen(!panelVisible)}
                />
                <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
                <Button aria-label="Undo" title="Undo last mark on this page" aria-disabled={!undo} className={studyPillIconClass} onClick={undo}>
                  <UndoIcon />
                </Button>
                {extraActions}
                <Button aria-label="Stop marking" title="Stop marking (Esc)" className={studyPillIconClass} onClick={stopMarking}>
                  <CloseIcon size={16} />
                </Button>
              </>
            ) : (
              <>
                <Button ref={penButton} aria-label={markUpLabel} title="Mark up" className={studyPillIconClass} onClick={() => { onStylePanelOpen(false); selectTool("pen"); requestAnimationFrame(() => penTool.current?.focus()); }}>
                  <PenNibIcon />
                </Button>
                {extraActions}
              </>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
