import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import type { BlockAlignment } from "@ink/schemas";
import { attachmentLeft } from "../lib/attachmentAlignment";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ResizeHandles, type ResizeGripPalette } from "../ui/ResizeHandles";
import { useResizeMode } from "../ui/ResizeMode";
import { BlockMenu } from "../ui/BlockToolbar";
import type { RemoveTargetKind } from "../ui/removeConfirmation";
import { CloseIcon, FocusIcon, HighlighterIcon, PenNibIcon, UndoIcon } from "./icons";
import { MarkupStyleButton, MarkupStylePanel } from "./MarkupControls";
import type { MarkupColors, MarkupSizes, MarkupTool } from "./markupTools";

const quiet = "border-0! bg-transparent hover:bg-row-hover aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:opacity-50";
export const studyIconClass = `flex w-11 shrink-0 items-center justify-center px-0! ${quiet}`;
export const studyPillIconClass = `flex size-11 shrink-0 items-center justify-center rounded-full! px-0! ${quiet}`;
export const studyCompactIconClass = `${studyIconClass} size-11!`;
const toolButton = `${studyPillIconClass} aria-pressed:bg-ink! aria-pressed:text-on-ink`;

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
  inputControls,
  markingEnabled = true,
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
  inputControls?: ReactNode;
  markingEnabled?: boolean;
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
          {inputControls}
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
                <Button ref={penButton} aria-label={markUpLabel} title={markingEnabled ? "Mark up" : "Choose Finger or Stylus first"} aria-disabled={!markingEnabled} className={studyPillIconClass} onClick={() => { if (!markingEnabled) return; onStylePanelOpen(false); selectTool("pen"); requestAnimationFrame(() => penTool.current?.focus()); }}>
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
