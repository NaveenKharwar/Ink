import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ScreenLoader } from "../ui/Loader";
import { TrashIcon } from "../ui/TrashIcon";
import { ChevronSideIcon, CloseIcon, DocumentIcon, DownloadIcon, FocusIcon, HighlighterIcon, PenNibIcon, UndoIcon } from "./icons";
import { MarkupStyleButton, MarkupStylePanel, SelectionHighlightChip } from "./MarkupControls";
import { selectionRectsToStrokes, type MarkupColors, type MarkupSizes, type MarkupStroke, type MarkupTool } from "./markupTools";
import { PdfPage, usePdf } from "./PdfPreview";

const quiet = "border-0! bg-transparent hover:bg-row-hover aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:opacity-50";
const icon = `flex w-11 shrink-0 items-center justify-center px-0! ${quiet}`;
const pillIcon = `flex size-11 shrink-0 items-center justify-center rounded-full! px-0! ${quiet}`;
const toolButton = `${pillIcon} aria-pressed:bg-ink! aria-pressed:text-on-ink`;
const compactIcon = `${icon} size-8! [@media(hover:none)]:size-11!`;
const floatingControls = "pointer-events-none absolute z-10 opacity-0 transition-opacity duration-150 group-hover/pdf-frame:pointer-events-auto group-hover/pdf-frame:opacity-100 group-has-[:focus-visible]/pdf-frame:pointer-events-auto group-has-[:focus-visible]/pdf-frame:opacity-100 motion-reduce:transition-none";
const controlSurface = "rounded-md border border-line bg-surface";
const revealedControls = "pointer-events-auto! opacity-100!";
type Tool = "read" | "pen" | "highlight";
type ResizeAxis = "height" | "width";
type Reader = {
  ink: ReactNode;
  tool: Tool;
  selectTool: (tool: Tool) => void;
  undo?: () => void;
  colors: MarkupColors;
  sizes: MarkupSizes;
  stylePanelOpen: boolean;
  onStylePanelOpen: (open: boolean) => void;
  onColor: (tool: MarkupTool, color: string) => void;
  onSize: (tool: MarkupTool, sizeIndex: number) => void;
  onHighlightSelection: (strokes: MarkupStroke[]) => void;
};
type Props = {
  name: string;
  url: string;
  file?: Blob;
  page: number;
  onPage: (page: number) => void;
  ink: ReactNode;
  onOpen: () => void;
  onClose: () => void;
  onRemove: () => void;
  reader: Reader | null;
  wide: boolean;
  size: { height: number; width: number; limits: { min: number; max: number; leadingSpace: number; trailingSpace: number } };
  onHeight: (height: number) => void;
  onWidth: (width: number) => void;
};

function Pager({ page, count, onPage, compact = false, pill = false, short = false }: { page: number; count: number; onPage: (page: number) => void; compact?: boolean; pill?: boolean; short?: boolean }) {
  const button = pill ? pillIcon : compact ? compactIcon : icon;
  return count > 1 && <div role="group" aria-label="PDF pages" className="flex shrink-0 items-center justify-center font-sans text-[13px]">
    <Button aria-label="Previous page" aria-disabled={page === 1} className={button} onClick={() => { if (page > 1) onPage(page - 1); }}><ChevronSideIcon dir="left" size={16} /></Button>
    <span role="status" className={`text-center tabular-nums ${pill ? (short ? "sr-only wide:not-sr-only wide:min-w-[3.25rem]" : "min-w-[3.25rem]") : "px-1"}`}><span className="sr-only">Page </span>{page} of {count}</span>
    <Button aria-label="Next page" aria-disabled={page === count} className={button} onClick={() => { if (page < count) onPage(page + 1); }}><ChevronSideIcon dir="right" size={16} /></Button>
  </div>;
}

export function StudyPdf({ name, url, file, page, onPage, onClose, ink, onOpen, onRemove, reader, size, onHeight, onWidth }: Props) {
  const pdf = usePdf(file ?? url);
  const [touchControls, setTouchControls] = useState(false);
  const [resizing, setResizing] = useState(false);
  const card = useRef<HTMLElement>(null);
  const resize = useRef<{ pointer: number; axis: ResizeAxis; start: number; value: number; column: number; moved: boolean } | null>(null);
  const inlineScroll = useRef<HTMLDivElement>(null);
  const readerScroll = useRef<HTMLDivElement>(null);
  const readerFrame = useRef<HTMLDivElement>(null);
  const penButton = useRef<HTMLButtonElement>(null);
  const penTool = useRef<HTMLButtonElement>(null);
  const styleButton = useRef<HTMLButtonElement>(null);
  const stylePanelId = useId();
  const [selection, setSelection] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const readerTool = reader?.tool ?? null;
  const activeMarkupTool: MarkupTool | null = reader && reader.tool !== "read" ? reader.tool : null;
  const marking = activeMarkupTool !== null;
  const stylePanelOpen = marking && Boolean(reader?.stylePanelOpen);
  const stopMarking = () => {
    reader?.onStylePanelOpen(false);
    reader?.selectTool("read");
    requestAnimationFrame(() => penButton.current?.focus());
  };

  useEffect(() => {
    if (readerTool !== "read") {
      setSelection(null);
      return;
    }
    const updateSelection = () => {
      const chosen = window.getSelection();
      const host = readerFrame.current;
      if (!host || !chosen || chosen.isCollapsed || chosen.rangeCount === 0) {
        setSelection(null);
        return;
      }
      const range = chosen.getRangeAt(0);
      if (!(range.commonAncestorContainer instanceof Node) || !readerScroll.current?.contains(range.commonAncestorContainer)) {
        setSelection(null);
        return;
      }
      const box = range.getBoundingClientRect();
      const area = host.getBoundingClientRect();
      if (!box.width) {
        setSelection(null);
        return;
      }
      setSelection({ x: box.left + box.width / 2 - area.left, top: box.top - area.top, bottom: box.bottom - area.top });
      setAnnouncement("Text selected. Highlight colours are available.");
    };
    document.addEventListener("selectionchange", updateSelection);
    return () => document.removeEventListener("selectionchange", updateSelection);
  }, [readerTool]);

  const highlightSelection = (color: string) => {
    if (!reader) return;
    const chosen = window.getSelection();
    const canvas = readerScroll.current?.querySelector("canvas");
    if (!chosen || chosen.rangeCount === 0 || !canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const group = `text-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const lines = selectionRectsToStrokes([...chosen.getRangeAt(0).getClientRects()], bounds, { color, group, page });
    if (lines.length) reader.onHighlightSelection(lines);
    chosen.removeAllRanges();
    setSelection(null);
    setAnnouncement(lines.length ? `Highlighted ${lines.length} ${lines.length === 1 ? "line" : "lines"}.` : "Nothing to highlight.");
    readerScroll.current?.focus({ preventScroll: true });
  };

  const dismissSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    readerScroll.current?.focus();
  };

  const coarse = typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
  const count = pdf.status === "ready" ? pdf.document.numPages : 0;
  const width = Math.max(size.limits.min, Math.min(size.width, size.limits.max));
  const extraWidth = width - 100;
  const startOffset = (size.limits.trailingSpace - size.limits.leadingSpace - extraWidth) / 2;

  const startResize = (event: PointerEvent<HTMLButtonElement>, axis: ResizeAxis) => {
    const column = card.current?.parentElement?.getBoundingClientRect().width;
    if (!column || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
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
  };

  const resizeHandle = (axis: ResizeAxis) => <Button
    role="slider" aria-label={`Resize preview ${axis}`} aria-orientation={axis === "width" ? "horizontal" : "vertical"}
    aria-valuemin={axis === "width" ? size.limits.min : 160} aria-valuemax={axis === "width" ? size.limits.max : 800}
    aria-valuenow={axis === "width" ? width : size.height} aria-valuetext={axis === "width" ? `${width} percent` : `${size.height} pixels`}
    title={`Drag or use arrow keys to resize ${axis}`}
    className={`flex h-11 w-11 touch-none items-center justify-center px-0! text-ink-muted ${quiet} ${axis === "width" ? "cursor-ew-resize!" : "cursor-ns-resize!"}`}
    onPointerDown={(event) => startResize(event, axis)} onPointerMove={trackResize}
    onPointerUp={finishResize} onPointerCancel={finishResize} onLostPointerCapture={finishResize}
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
    }}>
    <span aria-hidden="true" className={`flex items-center justify-center gap-0.5 rounded-full border border-line-strong bg-surface ${axis === "width" ? "h-9 w-3.5 flex-col" : "h-3.5 w-9"}`}>
      {[0, 1, 2, 3, 4].map((dot) => <span key={dot} className="size-0.5 shrink-0 rounded-full bg-current" />)}
    </span>
  </Button>;

  useLayoutEffect(() => {
    if (inlineScroll.current) inlineScroll.current.scrollTop = 0;
    if (readerScroll.current) readerScroll.current.scrollTop = 0;
  }, [page]);

  const displayPage = (overlay: ReactNode, selectable = true) => {
    if (pdf.status === "error") return <p role="alert" className="bg-ground p-4 font-sans text-sm text-ink">This PDF couldn’t be displayed.</p>;
    if (pdf.status === "loading") return <ScreenLoader label="Loading PDF" className="min-h-36 bg-ground" />;
    return <PdfPage key={url} document={pdf.document} number={page} overlay={overlay} selectable={selectable} />;
  };

  return <>
    <article ref={card} data-study-resource data-study-name={name} aria-label={name} style={{ width: `${width}%`, marginInlineStart: `${startOffset}%` }}
      className={`group/pdf-frame relative min-w-0 rounded-lg border border-line-strong bg-surface font-sans text-ink hover:z-20 hover:border-ink-muted/60 focus-within:z-20 has-[:focus-visible]:border-ink-muted ${touchControls || resizing ? "z-20" : ""}`}>
      <div>
          <Button aria-label={"Open " + name} title="Open PDF" className="flex h-9! w-full min-w-0 items-center rounded-none! border-0! border-b! border-line! bg-transparent! px-3! text-left text-sm hover:bg-row-hover! [&>span]:w-full [&>span]:min-w-0"
            onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); onOpen(); }}>
            <span className="flex items-center gap-2">
              <span className="shrink-0"><DocumentIcon size={14} /></span>
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="shrink-0 text-ink-muted"><FocusIcon size={16} /></span>
            </span>
          </Button>
          <div ref={inlineScroll} role="region" aria-label={`Preview of ${name}`} tabIndex={0}
            className="overflow-y-auto rounded-[7px] bg-ground [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent" style={{ maxHeight: size.height }}
            onClick={() => { if (window.matchMedia("(hover: none)").matches) setTouchControls((shown) => !shown); }}>
            {displayPage(ink)}
          </div>
          <div className={`${floatingControls} top-full left-1/2 -translate-x-1/2 -translate-y-1/2 ${touchControls || resizing ? revealedControls : ""}`}>{resizeHandle("height")}</div>
          <div role="group" aria-label={`Controls for ${name}`} className={`${floatingControls} ${controlSurface} top-11 right-4 flex max-w-[calc(100%-24px)] items-center shadow-[var(--shadow-menu)] ${touchControls || resizing ? revealedControls : ""}`}>
            <Pager page={page} count={count} onPage={onPage} compact />
            <Button aria-label={`Remove ${name} from writing`} title="Remove from note" className={`${compactIcon} text-ink-muted hover:text-danger`} onClick={onRemove}>
              <TrashIcon size={16} />
            </Button>
          </div>
          <div className={`${floatingControls} left-full top-1/2 -translate-x-1/2 -translate-y-1/2 ${touchControls || resizing ? revealedControls : ""}`}>{resizeHandle("width")}</div>
      </div>
    </article>
    {reader && <Dialog title={name} wide={false} native focusTitle headless onClose={onClose}>
      <div ref={readerFrame} className="relative min-h-0 flex-1">
        <div ref={readerScroll} role="region" aria-label="PDF page" tabIndex={0} className="h-full overflow-auto bg-ground p-3 pt-16 pb-28 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-accent wide:p-8 wide:pb-28">
          <div className="mx-auto max-w-[900px]">{displayPage(reader.ink, reader.tool === "read")}</div>
        </div>
        <span role="status" aria-live="polite" className="sr-only">{announcement}</span>
        {selection && reader.tool === "read" && (
          <SelectionHighlightChip
            position={selection}
            coarse={coarse}
            containerWidth={readerFrame.current?.clientWidth ?? 390}
            onHighlight={highlightSelection}
            onDismiss={dismissSelection}
          />
        )}
        <div className="absolute top-3 right-3 z-20 flex gap-2 wide:right-4">
          <a href={url} download={name} aria-label="Download PDF" title="Download PDF"
            className="flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink no-underline shadow-[var(--shadow-menu)] hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <DownloadIcon size={18} />
          </a>
          <Button aria-label="Close" title="Close" className="flex size-11 items-center justify-center rounded-full! border-line bg-surface px-0! shadow-[var(--shadow-menu)] hover:bg-row-hover" onClick={onClose}><CloseIcon size={18} /></Button>
        </div>
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-col items-center gap-2 pb-[env(safe-area-inset-bottom)]">
          {stylePanelOpen && activeMarkupTool && (
            <MarkupStylePanel
              id={stylePanelId}
              tool={activeMarkupTool}
              colors={reader.colors}
              sizes={reader.sizes}
              onColor={(color) => reader.onColor(activeMarkupTool, color)}
              onSize={(sizeIndex) => reader.onSize(activeMarkupTool, sizeIndex)}
            />
          )}
          {marking && <p role="status" className="m-0 max-w-full rounded-full border border-line bg-surface px-3 py-1 text-center text-xs text-ink-muted shadow-[var(--shadow-menu)]">
            Palm rejection is experimental
          </p>}
          <div role="group" aria-label="PDF tools" className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 font-sans shadow-[var(--shadow-menu)]"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !marking) return;
              event.preventDefault();
              event.stopPropagation();
              if (stylePanelOpen) {
                reader.onStylePanelOpen(false);
                styleButton.current?.focus();
              } else {
                stopMarking();
              }
            }}>
            {count > 1 && <Pager page={page} count={count} onPage={onPage} pill short={marking} />}
            {count > 1 && <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />}
            {activeMarkupTool ? <>
              <Button ref={penTool} aria-label="Pen" title="Pen" aria-pressed={activeMarkupTool === "pen"} className={toolButton} onClick={() => { reader.onStylePanelOpen(false); reader.selectTool("pen"); }}><PenNibIcon /></Button>
              <Button aria-label="Highlight" title="Highlight" aria-pressed={activeMarkupTool === "highlight"} className={toolButton} onClick={() => { reader.onStylePanelOpen(false); reader.selectTool("highlight"); }}><HighlighterIcon /></Button>
              <MarkupStyleButton
                ref={styleButton}
                tool={activeMarkupTool}
                color={reader.colors[activeMarkupTool]}
                panelId={stylePanelId}
                expanded={stylePanelOpen}
                onClick={() => reader.onStylePanelOpen(!stylePanelOpen)}
              />
              <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
              <Button aria-label="Undo" title="Undo" aria-disabled={!reader.undo} className={pillIcon} onClick={reader.undo}><UndoIcon /></Button>
              <Button aria-label="Stop marking" title="Stop marking (Esc)" className={pillIcon} onClick={stopMarking}><CloseIcon size={16} /></Button>
            </> : <Button ref={penButton} aria-label="Mark up this PDF" title="Mark up" className={pillIcon} onClick={() => { reader.onStylePanelOpen(false); reader.selectTool("pen"); requestAnimationFrame(() => penTool.current?.focus()); }}><PenNibIcon /></Button>}
          </div>
        </div>
      </div>
    </Dialog>}
  </>;
}
