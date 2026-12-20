import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { ScreenLoader } from "../ui/Loader";
import { ChevronSideIcon, DocumentIcon, DownloadIcon } from "./icons";
import { SelectionHighlightChip } from "./MarkupControls";
import { selectionRectsToStrokes, type MarkupColors, type MarkupSizes, type MarkupStroke, type MarkupTool } from "./markupTools";
import { PdfPage, usePdf } from "./PdfPreview";
import { StudyCard, StudyDialog, studyCompactIconClass, studyIconClass, studyPillIconClass, type StudySize } from "./StudySurface";

type Tool = "read" | MarkupTool;
type Reader = {
  recovery?: ReactNode;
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
  size: StudySize;
  onHeight: (height: number) => void;
  onWidth: (width: number) => void;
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

export function StudyPdf({ name, url, file, page, onPage, onClose, ink, onOpen, onRemove, reader, size, onHeight, onWidth }: Props) {
  const pdf = usePdf(file ?? url);
  const inlineScroll = useRef<HTMLDivElement>(null);
  const readerScroll = useRef<HTMLDivElement>(null);
  const readerFrame = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const readerTool = reader?.tool ?? null;
  const marking = reader !== null && reader.tool !== "read";
  const count = pdf.status === "ready" ? pdf.document.numPages : 0;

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
    const highlighted = lines.length > 0 && reader.onHighlightSelection(lines);
    chosen.removeAllRanges();
    setSelection(null);
    setAnnouncement(highlighted ? `Highlighted ${lines.length} ${lines.length === 1 ? "line" : "lines"}.` : lines.length ? "" : "Nothing to highlight.");
    readerScroll.current?.focus({ preventScroll: true });
  };

  const dismissSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    readerScroll.current?.focus();
  };

  const coarse = typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;

  useLayoutEffect(() => {
    if (inlineScroll.current) inlineScroll.current.scrollTop = 0;
    if (readerScroll.current) readerScroll.current.scrollTop = 0;
  }, [page]);

  const displayPage = (overlay: ReactNode, selectable = true) => {
    if (pdf.status === "error") return <p role="alert" className="bg-ground p-4 font-sans text-sm text-ink">This PDF couldn’t be displayed.</p>;
    if (pdf.status === "loading") return <ScreenLoader label="Loading PDF" className="min-h-36 bg-ground" />;
    return <PdfPage key={url} document={pdf.document} number={page} overlay={overlay} selectable={selectable} />;
  };

  return (
    <>
      <StudyCard
        name={name}
        kindLabel="PDF"
        icon={<DocumentIcon size={14} />}
        size={size}
        onHeight={onHeight}
        onWidth={onWidth}
        onOpen={onOpen}
        onRemove={onRemove}
        controls={<Pager page={page} count={count} onPage={onPage} compact />}
        scrollRef={inlineScroll}
      >
        {displayPage(ink)}
      </StudyCard>
      {reader && (
        <StudyDialog
          title={name}
          regionLabel="PDF page"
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
            </>
          }
          leadingControls={
            count > 1 && (
              <>
                <Pager page={page} count={count} onPage={onPage} pill short={marking} />
                <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
              </>
            )
          }
        >
          {displayPage(reader.ink, reader.tool === "read")}
        </StudyDialog>
      )}
    </>
  );
}
