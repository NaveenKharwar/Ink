import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { ScreenLoader } from "../ui/Loader";
import { ChevronSideIcon, DocumentIcon, DownloadIcon, FingerIcon, PenNibIcon } from "./icons";
import { SelectionHighlightChip, type SelectionPosition } from "./MarkupControls";
import { selectionRectsToStrokes, verticalSelectionRun, type MarkupColors, type MarkupSizes, type MarkupStroke, type MarkupTool } from "./markupTools";
import { PdfPage, usePdf } from "./PdfPreview";
import { StudyCard, StudyDialog, studyCompactIconClass, studyIconClass, studyPillIconClass, type StudySize } from "./StudySurface";

type Tool = "read" | MarkupTool;
type Reader = {
  recovery?: ReactNode;
  markSummary: string;
  markAnnouncement?: { sequence: number; text: string };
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
  onHighlightSelection: (strokes: MarkupStroke[]) => boolean;
  onEraseSelection: (strokes: MarkupStroke[]) => "removed" | "none" | "failed";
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
  experimentConsent?: ReactNode;
  touchCapable: boolean;
  inputMode: "finger" | "pen" | null;
  onInputMode: (mode: "finger" | "pen") => void;
  wide: boolean;
  size: StudySize;
  onAlign: (alignment: StudySize["alignment"]) => void;
  onHeight: (height: number) => void;
  onWidth: (width: number) => void;
  onResizeEnd: () => void;
  onResetSize: () => void;
};

function Pager({ page, count, onPage, compact = false, pill = false, short = false }: { page: number; count: number; onPage: (page: number) => void; compact?: boolean; pill?: boolean; short?: boolean }) {
  const button = pill ? studyPillIconClass : compact ? studyCompactIconClass : studyIconClass;
  return count > 1 && (
    <div role="group" aria-label="PDF pages" className="flex shrink-0 items-center justify-center font-sans text-[13px]">
      <Button aria-label="Previous page" aria-disabled={page === 1} className={button} onClick={() => { if (page > 1) onPage(page - 1); }}>
        <ChevronSideIcon dir="left" size={16} />
      </Button>
      <span role="status" className={`text-center tabular-nums ${pill ? (short ? "sr-only wide:not-sr-only wide:min-w-[3.25rem]" : "min-w-[3.25rem]") : "px-1"}`}>
        <span className="sr-only">Page </span>{page} of {count}
      </span>
      <Button aria-label="Next page" aria-disabled={page === count} className={button} onClick={() => { if (page < count) onPage(page + 1); }}>
        <ChevronSideIcon dir="right" size={16} />
      </Button>
    </div>
  );
}

function selectedTextRects(range: Range, layer: Element) {
  const rotation = Number(layer.getAttribute("data-main-rotation")) || 0;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const rects = [];
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!range.intersectsNode(text) || !text.parentElement) continue;
    const selected = document.createRange();
    selected.selectNodeContents(text);
    if (text === range.startContainer) selected.setStart(text, range.startOffset);
    if (text === range.endContainer) selected.setEnd(text, range.endOffset);
    const runRotation = parseFloat(getComputedStyle(text.parentElement).getPropertyValue("--rotate")) || 0;
    const vertical = verticalSelectionRun(rotation + runRotation);
    for (const rect of selected.getClientRects()) {
      rects.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height, vertical });
    }
  }
  return rects;
}

export function StudyPdf({ name, url, file, page, onPage, onClose, ink, onOpen, onRemove, reader, experimentConsent, touchCapable, inputMode, onInputMode, size, onAlign, onHeight, onWidth, onResizeEnd, onResetSize }: Props) {
  const pdf = usePdf(file ?? url);
  const [resizing, setResizing] = useState(false);
  const inlineScroll = useRef<HTMLDivElement>(null);
  const readerScroll = useRef<HTMLDivElement>(null);
  const readerFrame = useRef<HTMLDivElement>(null);
  const selectedRange = useRef<Range | null>(null);
  const [selection, setSelection] = useState<SelectionPosition | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [zoom, setZoom] = useState(1);
  const readerTool = reader?.tool ?? null;
  const marking = reader !== null && reader.tool !== "read";
  const count = pdf.status === "ready" ? pdf.document.numPages : 0;
  const safePage = count > 0 ? Math.min(Math.max(1, page), count) : 1;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  useEffect(() => {
    if (count > 0 && page !== safePage) onPageRef.current(safePage);
  }, [count, page, safePage]);

  useEffect(() => {
    selectedRange.current = null;
    setSelection(null);
    setAnnouncement("");
    if (readerTool !== "read") return;
    const measure = () => {
      const host = readerFrame.current;
      const scroll = readerScroll.current;
      const range = selectedRange.current;
      if (!host || !scroll || !range || range.collapsed || !scroll.contains(range.commonAncestorContainer)) {
        setSelection(null);
        return;
      }
      const box = range.getBoundingClientRect();
      const frame = host.getBoundingClientRect();
      const viewport = window.visualViewport;
      const actions = host.querySelector("[data-study-reader-actions]")?.getBoundingClientRect();
      const tools = host.querySelector("[data-study-reader-tools]")?.getBoundingClientRect();
      const left = Math.max(frame.left, viewport?.offsetLeft ?? 0);
      const right = Math.min(frame.right, viewport ? viewport.offsetLeft + viewport.width : window.innerWidth);
      const top = Math.max(frame.top, actions?.bottom ?? frame.top, viewport?.offsetTop ?? 0);
      const bottom = Math.min(frame.bottom, tools?.top ?? frame.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight);
      if (!box.width || box.bottom < top || box.top > bottom || box.right < left || box.left > right) {
        setSelection(null);
        return;
      }
      setSelection({
        x: (Math.max(left, box.left) + Math.min(right, box.right)) / 2 - frame.left,
        top: Math.max(box.top, top) - frame.top,
        bottom: Math.min(box.bottom, bottom) - frame.top,
        minX: left - frame.left + 8, maxX: right - frame.left - 8,
        minY: top - frame.top + 8, maxY: bottom - frame.top - 8,
      });
    };
    let hadSelection = false;
    const updateSelection = () => {
      const chosen = window.getSelection();
      const range = chosen && !chosen.isCollapsed && chosen.rangeCount > 0 ? chosen.getRangeAt(0) : null;
      const layer = range && (range.commonAncestorContainer instanceof Element
        ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)?.closest(".pdf-text-layer");
      if (range && layer && readerScroll.current?.contains(layer)) {
        selectedRange.current = range.cloneRange();
        if (!hadSelection) {
          hadSelection = true;
          setAnnouncement("Text selected. Highlight colours are available.");
        }
      } else if (!document.activeElement?.closest("[data-study-selection-chip]")) {
        selectedRange.current = null;
        hadSelection = false;
      }
      measure();
    };
    let frameId = 0;
    const scheduleMeasure = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(measure);
    };
    const onScroll = (event: Event) => { if (event.target === readerScroll.current) scheduleMeasure(); };
    const clearSelection = () => {
      selectedRange.current = null;
      hadSelection = false;
      setSelection(null);
    };
    document.addEventListener("selectionchange", updateSelection);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", clearSelection);
    screen.orientation?.addEventListener("change", clearSelection);
    window.visualViewport?.addEventListener("scroll", scheduleMeasure);
    window.visualViewport?.addEventListener("resize", scheduleMeasure);
    return () => {
      cancelAnimationFrame(frameId);
      document.removeEventListener("selectionchange", updateSelection);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", clearSelection);
      screen.orientation?.removeEventListener("change", clearSelection);
      window.visualViewport?.removeEventListener("scroll", scheduleMeasure);
      window.visualViewport?.removeEventListener("resize", scheduleMeasure);
    };
  }, [readerTool, page, pdf.status]);

  const highlightSelection = (color: string) => {
    if (!reader) return;
    if (touchCapable && !inputMode) { setAnnouncement("Choose Finger or Stylus before highlighting."); return; }
    const range = selectedRange.current;
    const layer = readerScroll.current?.querySelector(".pdf-text-layer");
    const canvas = readerScroll.current?.querySelector("canvas");
    if (!range || range.collapsed || !layer?.contains(range.commonAncestorContainer) || !canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const group = `text-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const lines = selectionRectsToStrokes(selectedTextRects(range, layer), bounds, { color, group, page: safePage });
    if (lines.length === 0) {
      selectedRange.current = null;
      window.getSelection()?.removeAllRanges();
      setSelection(null);
      setAnnouncement("Nothing to highlight.");
      readerScroll.current?.focus({ preventScroll: true });
      return;
    }
    const highlighted = reader.onHighlightSelection(lines);
    if (!highlighted) {
      setAnnouncement("Couldn’t save highlight.");
      return;
    }
    selectedRange.current = null;
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    setAnnouncement(`Highlighted ${lines.length} ${lines.length === 1 ? "line" : "lines"}.`);
    readerScroll.current?.focus({ preventScroll: true });
  };

  const dismissSelection = () => {
    if (!selectedRange.current) return false;
    selectedRange.current = null;
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    setAnnouncement("");
    readerScroll.current?.focus({ preventScroll: true });
    return true;
  };

  const eraseSelection = () => {
    if (!reader) return;
    const range = selectedRange.current;
    const layer = readerScroll.current?.querySelector(".pdf-text-layer");
    const canvas = readerScroll.current?.querySelector("canvas");
    if (!range || range.collapsed || !layer?.contains(range.commonAncestorContainer) || !canvas) return;
    const lines = selectionRectsToStrokes(selectedTextRects(range, layer), canvas.getBoundingClientRect(), { color: "", group: "", page: safePage });
    const result = reader.onEraseSelection(lines);
    if (result === "failed") { setAnnouncement("Couldn’t remove highlight."); return; }
    selectedRange.current = null;
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    setAnnouncement(result === "removed" ? "Highlight removed." : "No text highlight in selection.");
    readerScroll.current?.focus({ preventScroll: true });
  };

  const coarse = typeof window !== "undefined" && window.matchMedia("(any-pointer: coarse)").matches;

  useLayoutEffect(() => {
    if (inlineScroll.current) inlineScroll.current.scrollTop = 0;
    if (readerScroll.current) readerScroll.current.scrollTop = 0;
  }, [page]);

  const displayPage = (overlay: ReactNode, selectable = true, inline = false) => {
    if (pdf.status === "error") return <p role="alert" className="bg-ground p-4 font-sans text-sm text-ink">This PDF couldn’t be displayed.</p>;
    if (pdf.status === "loading") return <ScreenLoader label="Loading PDF" className="min-h-36 bg-ground" />;
    const pageView = <PdfPage key={url} document={pdf.document} number={safePage} overlay={overlay} selectable={selectable} active={!inline || !reader} resizing={inline && resizing} />;
    return inline ? pageView : <div style={{ width: `${zoom * 100}%` }}>{pageView}</div>;
  };

  return (
    <>
      <StudyCard
        name={name}
        kindLabel="PDF"
        removeKind="pdf"
        icon={<DocumentIcon size={14} />}
        size={size}
        onAlign={onAlign}
        onHeight={onHeight}
        onWidth={onWidth}
        onResizeStart={() => setResizing(true)}
        onResizeEnd={() => { setResizing(false); onResizeEnd(); }}
        onResetSize={onResetSize}
        onOpen={onOpen}
        onRemove={onRemove}
        controls={count > 1 && <Pager page={safePage} count={count} onPage={onPage} compact />}
        scrollRef={inlineScroll}
      >
        {displayPage(ink, true, true)}
      </StudyCard>
      {reader && (
        <StudyDialog
          title={name}
          regionLabel="PDF page"
          regionDescription={reader.markSummary}
          onDismissSelection={dismissSelection}
          toolsLabel="PDF tools"
          markUpLabel="Mark up this PDF"
          statusText="Palm rejection is experimental"
          tool={reader.tool}
          selectTool={reader.selectTool}
          colors={reader.colors}
          sizes={reader.sizes}
          stylePanelOpen={reader.stylePanelOpen}
          onStylePanelOpen={reader.onStylePanelOpen}
          onColor={reader.onColor}
          onSize={reader.onSize}
          undo={reader.undo}
          onClose={onClose}
          recovery={reader.recovery}
          topSlot={experimentConsent}
          markingEnabled={!touchCapable || inputMode !== null}
          inputControls={touchCapable && (
            <div role="group" aria-label="Mark with" className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 font-sans shadow-[var(--shadow-menu)]">
              {!inputMode && <span className="px-2 text-xs text-ink-muted">Mark with</span>}
              {([{ id: "finger", label: "Finger", Icon: FingerIcon }, { id: "pen", label: "Stylus", Icon: PenNibIcon }] as const).map(({ id, label, Icon }) => (
                <Button key={id} aria-pressed={inputMode === id} title={label} className={`${studyPillIconClass} w-auto! px-3! text-xs aria-pressed:bg-ink! aria-pressed:text-on-ink [&>span]:flex [&>span]:items-center [&>span]:gap-1.5`} onClick={() => onInputMode(id)}>
                  <Icon size={18} />{label}
                </Button>
              ))}
            </div>
          )}
          frameRef={readerFrame}
          scrollRef={readerScroll}
          topActions={
            <a
              href={url}
              download={name}
              aria-label="Download PDF"
              title="Download PDF"
              className="flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink no-underline shadow-[var(--shadow-menu)] hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <DownloadIcon size={18} />
            </a>
          }
          overlaySlot={
            <>
              <span role="status" className="sr-only">{announcement}</span>
              <span role="status" className="sr-only">
                <span key={reader.markAnnouncement?.sequence}>{reader.markAnnouncement?.text}</span>
              </span>
              {selection && reader.tool === "read" && (!touchCapable || inputMode !== null) && (
                <SelectionHighlightChip
                  position={selection}
                  coarse={coarse}
                  activeColor={reader.colors.highlight}
                  onHighlight={highlightSelection}
                  onErase={eraseSelection}
                  onDismiss={dismissSelection}
                />
              )}
            </>
          }
          leadingControls={
            <>
              <div role="group" aria-label="PDF zoom" className="flex items-center">
                <Button aria-label="Zoom out" title="Zoom out" aria-disabled={zoom <= 1} className={studyPillIconClass} onClick={() => setZoom((value) => Math.max(1, value - 0.25))}>−</Button>
                <span role="status" className="min-w-10 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
                <Button aria-label="Zoom in" title="Zoom in" aria-disabled={zoom >= 2.5} className={studyPillIconClass} onClick={() => setZoom((value) => Math.min(2.5, value + 0.25))}>+</Button>
              </div>
              {count > 1 && <>
                <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
                <Pager page={safePage} count={count} onPage={onPage} pill short={marking} />
              </>}
              <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
            </>
          }
        >
          {displayPage(reader.ink, reader.tool === "read")}
        </StudyDialog>
      )}
    </>
  );
}
