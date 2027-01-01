import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import type { BlockAlignment } from "@ink/schemas";
import { attachmentLeft } from "../lib/attachmentAlignment";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ResizeHandles, type ResizeGripPalette } from "../ui/ResizeHandles";
import { useResizeMode } from "../ui/ResizeMode";
import { BlockMenu } from "../ui/BlockToolbar";
import type { RemoveTargetKind } from "../ui/removeConfirmation";
import { CloseIcon, FocusIcon, HighlighterIcon, PenNibIcon, UndoIcon } from "./icons";
import { MarkupSwatch, MarkupStylePanel } from "./MarkupControls";
import type { MarkupColors, MarkupSizes, MarkupTool } from "./markupTools";

const quiet = "border-0! bg-transparent hover:bg-row-hover aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:opacity-50";
export const studyIconClass = `flex w-11 shrink-0 items-center justify-center px-0! ${quiet}`;
export const studyPillIconClass = `flex size-11 shrink-0 items-center justify-center rounded-full! px-0! ${quiet}`;
export const studyCompactIconClass = `${studyIconClass} size-11!`;
const toolButton = `${studyPillIconClass} aria-pressed:bg-ink! aria-pressed:text-on-ink`;

const HandIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10V5a2 2 0 0 0-4 0v8l-1.5-1.5a2 2 0 0 0-2.8 2.8L7 20a6 6 0 0 0 11-3.3V11a2 2 0 0 0-4 0" />
  </svg>
);

export type StudySize = {
  height: number;
  normalHeight: number;
  width: number;
  alignment: BlockAlignment;
  limits: { min: number; max: number };
};

export function studyCardLayout(size: StudySize) {
  const width = Math.max(size.limits.min, Math.min(size.width, size.limits.max));
  return { width, style: { width: `${width}%`, marginLeft: `${attachmentLeft(width, size.alignment)}%` } };
}

export function StudyCard({
  name,
  kindLabel,
  removeKind,
  icon,
  size,
  onAlign,
  onHeight,
  onWidth,
  onResizeEnd,
  onResizeStart,
  onResetSize,
  onOpen,
  onRemove,
  gripPalette,
  controls,
  scrollRef,
  children,
}: {
  name: string;
  kindLabel: string;
  removeKind?: RemoveTargetKind;
  icon: ReactNode;
  size: StudySize;
  onAlign: (alignment: BlockAlignment) => void;
  onHeight: (height: number) => void;
  onWidth: (width: number) => void;
  onResizeEnd: () => void;
  onResizeStart?: () => void;
  onResetSize: () => void;
  onOpen: () => void;
  onRemove: () => void;
  gripPalette?: ResizeGripPalette;
  controls?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const [resizing, setResizing] = useState(false);
  const resizeMode = useResizeMode();
  const card = useRef<HTMLElement>(null);
  const { width, style } = studyCardLayout(size);
  const fallbackScroll = useRef<HTMLDivElement>(null);
  const preview = scrollRef ?? fallbackScroll;

  return (
    <article
      ref={card}
      data-study-resource
      data-block-move-anchor
      data-study-name={name}
      data-resize-attachment
      data-alignment={size.alignment}
      data-attachment-active={resizeMode.active}
      data-attachment-resizing={resizeMode.resizing || undefined}
      aria-label={name}
      style={style}
      className={`group/study-frame relative z-10 min-w-0 rounded-lg border border-line-strong bg-surface font-sans text-ink hover:z-20 hover:border-ink-muted/60 focus-within:z-20 has-[:focus-visible]:border-ink-muted ${resizing ? "z-20" : ""}`}
    >
      <div className="flex items-center border-b border-line pr-1">
        <Button
          aria-label={`Open ${name}`}
          title={`Open ${kindLabel}`}
          className="flex min-h-11 min-w-11 flex-1 items-center rounded-none! border-0! bg-transparent! px-3! text-left text-sm hover:bg-row-hover! [&>span]:w-full [&>span]:min-w-0"
          onClick={(event) => { resizeMode.close(); event.currentTarget.focus({ preventScroll: true }); onOpen(); }}
        >
          <span className="flex items-center gap-2">
            <span className="shrink-0">{icon}</span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="shrink-0 text-ink-muted"><FocusIcon size={16} /></span>
          </span>
        </Button>
        <BlockMenu name={name} removeKind={removeKind} mode={resizeMode} look="inline" className="shrink-0"
          alignment={width < 100 ? { value: size.alignment, onChange: onAlign } : undefined}
          width={{ value: width, min: size.limits.min, onChange: (value) => { onWidth(value); onResizeEnd(); } }}
          height={{ value: size.height, normal: size.normalHeight, onChange: (value) => { onHeight(value); onResizeEnd(); } }}
          onReset={size.width !== 100 || size.height !== size.normalHeight ? onResetSize : undefined}
          onRemove={() => {
            card.current?.closest(".ink-editor")?.querySelector<HTMLElement>(".ProseMirror")?.focus();
            onRemove();
          }} />
      </div>
      <div>
        {controls && <div role="group" aria-label={`Controls for ${name}`} className="flex flex-wrap items-center justify-end border-b border-line bg-surface">
          {controls}
        </div>}
        <div className="relative">
          <div
            ref={preview}
            data-resize-preview
            role="region"
            aria-label={`Preview of ${name}`}
            tabIndex={0}
            className="overflow-y-auto rounded-[7px] bg-ground [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent"
            style={{ maxHeight: size.height }}
          >
            {children}
          </div>
        </div>
        {resizeMode.resizing && <ResizeHandles
          palette={gripPalette}
          alignment={size.alignment}
          width={{ value: width, ...size.limits, step: 5, onChange: onWidth }}
          height={{ value: size.height, min: 160, max: 800, step: 20, onChange: onHeight }}
          getColumnWidth={() => card.current?.parentElement?.getBoundingClientRect().width}
          onResizeStart={() => { setResizing(true); onResizeStart?.(); }}
          onResizeEnd={() => { setResizing(false); onResizeEnd(); }}
          onEscape={resizeMode.escape}
        />}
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
  recovery,
  topActions,
  overlaySlot,
  navigation,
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
  recovery?: ReactNode;
  topActions?: ReactNode;
  overlaySlot?: ReactNode;
  navigation: { label: string; controls: ReactNode };
  extraActions?: ReactNode;
  frameRef?: RefObject<HTMLDivElement | null>;
  scrollRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const readButton = useRef<HTMLButtonElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const navigationButton = useRef<HTMLButtonElement>(null);
  const navigationPanel = useRef<HTMLDivElement>(null);
  const navigationId = useId();
  const [navigationOpen, setNavigationOpen] = useState(false);
  const styleButton = useRef<HTMLButtonElement>(null);
  const stylePanelId = useId();
  const descriptionId = useId();
  const activeMarkupTool: MarkupTool | null = tool === "pen" || tool === "highlight" ? tool : null;
  const marking = tool !== "read";
  const panelVisible = marking && stylePanelOpen;

  useEffect(() => {
    if (!navigationOpen && !panelVisible) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !controls.current?.contains(event.target)) {
        setNavigationOpen(false);
        onStylePanelOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [navigationOpen, panelVisible, onStylePanelOpen]);

  useLayoutEffect(() => {
    if (navigationOpen) navigationPanel.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [navigationOpen]);

  const chooseTool = (next: "read" | MarkupTool) => {
    setNavigationOpen(false);
    onStylePanelOpen(false);
    selectTool(next);
  };

  const stopMarking = () => {
    onStylePanelOpen(false);
    selectTool("read");
    requestAnimationFrame(() => readButton.current?.focus());
  };

  const closeLayer = () => {
    if (onDismissSelection?.()) return "handled" as const;
    if (navigationOpen) {
      setNavigationOpen(false);
      navigationButton.current?.focus({ preventScroll: true });
    } else if (panelVisible) {
      onStylePanelOpen(false);
      styleButton.current?.focus({ preventScroll: true });
    } else if (marking) stopMarking();
    else return undefined;
    return "handled" as const;
  };

  return (
    <Dialog title={title} wide={false} native focusTitle headless onClose={onClose} onEscape={closeLayer}>
      {recovery}
      <div ref={frameRef} className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          role="region"
          aria-label={regionLabel}
          aria-describedby={descriptionId}
          tabIndex={0}
          className="h-full overflow-auto bg-ground p-3 pt-16 pb-20 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-accent wide:p-8 wide:pb-20"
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
        <div ref={controls} className="pointer-events-none absolute right-[max(12px,env(safe-area-inset-right))] bottom-[max(12px,env(safe-area-inset-bottom))] left-[max(12px,env(safe-area-inset-left))] z-20 flex flex-col items-center gap-2">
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
          {navigationOpen && (
            <div ref={navigationPanel} id={navigationId} role="group" aria-label="PDF navigation" className="pointer-events-auto flex max-w-full flex-col items-center rounded-2xl border border-line bg-surface p-2 shadow-[var(--shadow-menu)]">
              {navigation.controls}
            </div>
          )}
          <div role="group" aria-label={toolsLabel} data-study-reader-tools className="pointer-events-auto flex max-w-full shrink-0 items-center gap-0.5 rounded-full border border-line bg-surface p-1 font-sans shadow-[var(--shadow-menu)]">
            <Button ref={readButton} aria-label="Read" title="Read · scroll and select text" aria-pressed={tool === "read"} className={toolButton} onClick={() => chooseTool("read")}><HandIcon /></Button>
            <Button aria-label="Pen" title="Pen" aria-pressed={tool === "pen"} className={toolButton} onClick={() => chooseTool("pen")}><PenNibIcon /></Button>
            <Button aria-label="Highlighter" title="Highlighter" aria-pressed={tool === "highlight"} className={toolButton} onClick={() => chooseTool("highlight")}><HighlighterIcon /></Button>
            <Button ref={styleButton} disabled={!activeMarkupTool} aria-label={activeMarkupTool ? `${activeMarkupTool === "pen" ? "Pen" : "Highlighter"} colour and size` : "Colour and size"} title={activeMarkupTool ? "Colour and size" : "Select Pen or Highlighter to change colour and size"} aria-expanded={panelVisible} aria-controls={panelVisible ? stylePanelId : undefined} className={`${studyPillIconClass} disabled:opacity-40`} onClick={() => { setNavigationOpen(false); onStylePanelOpen(!panelVisible); }}>
              <MarkupSwatch color={colors[activeMarkupTool ?? "pen"]} />
            </Button>
            <Button aria-label="Undo" title="Undo last mark on this page" aria-disabled={!undo} className={studyPillIconClass} onClick={undo}><UndoIcon /></Button>
            {extraActions}
            <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-line" />
            <Button ref={navigationButton} aria-label="Page and zoom" title="Page and zoom" aria-expanded={navigationOpen} aria-controls={navigationOpen ? navigationId : undefined} className={`${studyPillIconClass} text-xs tabular-nums`} onClick={() => { onStylePanelOpen(false); setNavigationOpen(open => !open); }}>{navigation.label}</Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
