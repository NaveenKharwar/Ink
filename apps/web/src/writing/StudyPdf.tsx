import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ScreenLoader } from "../ui/Loader";
import { TrashIcon } from "../ui/TrashIcon";
import { ChevronSideIcon, DocumentIcon, FocusIcon } from "./icons";
import { PdfPage, usePdf } from "./PdfPreview";

const quiet = "border-0! bg-transparent hover:bg-row-hover aria-disabled:cursor-default aria-disabled:text-ink-muted aria-disabled:opacity-50";
const icon = `flex w-11 shrink-0 items-center justify-center px-0! ${quiet}`;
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

function Pager({ page, count, onPage, compact = false }: { page: number; count: number; onPage: (page: number) => void; compact?: boolean }) {
  const button = compact ? compactIcon : icon;
  return count > 1 && <div role="group" aria-label="PDF pages" className="flex shrink-0 items-center justify-center font-sans text-[13px]">
    <Button aria-label="Previous page" aria-disabled={page === 1} className={button} onClick={() => { if (page > 1) onPage(page - 1); }}><ChevronSideIcon dir="left" size={16} /></Button>
    <span role="status" className="px-1 text-center tabular-nums"><span className="sr-only">Page </span>{page} of {count}</span>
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
    {reader && <Dialog title={name} wide={false} native focusTitle
      titleClassName="min-w-0 truncate pr-2 font-sans! text-sm! font-medium! leading-snug!" onClose={onClose}>
      <div role="toolbar" aria-label="PDF tools" className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 font-sans wide:px-6">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {(["read", "pen", "highlight"] as const).map((tool) => <Button key={tool} aria-pressed={reader.tool === tool}
            className={`min-w-11 shrink-0 px-3! text-[13px] ${quiet} aria-pressed:bg-row-hover aria-pressed:text-ink`}
            onClick={() => reader.selectTool(tool)}>
            <span aria-hidden="true" className="mr-2 text-base">{tool === "read" ? "↖" : tool === "pen" ? "✎" : "▰"}</span>{tool === "read" ? "Read" : tool === "pen" ? "Pen" : "Highlight"}
          </Button>)}
          <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
          <Button aria-disabled={!reader.undo} className={`min-w-11 shrink-0 px-3! text-[13px] ${quiet}`} onClick={reader.undo}><span aria-hidden="true" className="mr-2 text-base">↶</span>Undo</Button>
          {reader.tool !== "read" && <span className="shrink-0 px-2 text-xs text-ink-muted">Palm rejection · Experimental</span>}
          {reader.tool !== "read" && <span role="status" className="shrink-0 px-2 text-xs text-ink-muted">Marks are temporary</span>}
        </div>
        {count > 1 && <Pager page={page} count={count} onPage={onPage} />}
      </div>
      <div className="shrink-0 border-b border-line px-5 py-2 font-sans text-sm">
        <a href={url} download={name} className="text-accent underline">Download PDF</a>
      </div>
      <div ref={readerScroll} role="region" aria-label="PDF page" tabIndex={0} className="min-h-0 flex-1 overflow-auto bg-ground p-3 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-accent wide:p-8">
        <div className="mx-auto max-w-[900px]">{displayPage(reader.ink, reader.tool === "read")}</div>
      </div>
    </Dialog>}
  </>;
}
