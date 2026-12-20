import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Dialog } from "../ui/Dialog";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { DocumentItem } from "@ink/schemas";
import { PdfSource } from "./StudyPdfSource";
import { StoredStudyPdf } from "./StoredStudyPdf";
import { studyWidgetKey } from "../editor/studyWidgets";
import { PalmRejection, type ContactSample } from "./palmRejection";
import {
  DEFAULT_MARKUP_COLORS,
  DEFAULT_MARKUP_SIZES,
  straightLinePoints,
  strokeOpacity,
  strokeWidthForTool,
  undoLastStrokeGroup,
  type MarkupColors,
  type MarkupPoint as Point,
  type MarkupSizes,
  type MarkupStroke as Stroke,
  type MarkupTool,
} from "./markupTools";

type Resource = { id: string; kind: "pdf" | "sheet"; name: string; documentId?: string; strokes: Stroke[]; page?: number; image?: string; description?: string; previewHeight?: number; previewWidth?: number };
type Props = { editor: Editor; userId: string; pieceId: string; wide: boolean; resources: Resource[]; setResources: React.Dispatch<React.SetStateAction<Resource[]>>; active: string | null; setActive: (id: string | null) => void; onPdfAttach: (id: string, file: DocumentItem) => void; onPdfDetach: (id: string) => void; onPdfMarks?: (id: string, strokes: Stroke[]) => void; onPdfSize?: (id: string, size: { previewHeight?: number; previewWidth?: number }) => void };

const MIN_HEIGHT = 160;
const MAX_HEIGHT = 800;
function readHeight(key: string, fallback = 220): number {
  try {
    const saved = Number(localStorage.getItem(key));
    return Number.isFinite(saved) && saved >= MIN_HEIGHT && saved <= MAX_HEIGHT ? saved : fallback;
  } catch { return fallback; }
}

function path(points: Point[]) {
  if (points.length < 2) return points.length ? `M ${points[0]!.x} ${points[0]!.y} l .01 .01` : "";
  let result = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i]!; const b = points[i + 1]!;
    result += ` Q ${a.x} ${a.y} ${(a.x + b.x) / 2} ${(a.y + b.y) / 2}`;
  }
  const last = points[points.length - 1]!;
  return `${result} L ${last.x} ${last.y}`;
}

const toolClass = "touch-44 inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border-0 px-4 font-sans text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-35";
const toolTone = (selected: boolean) => selected ? "bg-ink text-surface" : "bg-transparent text-ink-muted hover:bg-row-hover hover:text-ink";

export function StudyPreview({ editor, userId, pieceId, wide, resources, setResources, active, setActive, onPdfAttach, onPdfDetach, onPdfMarks, onPdfSize }: Props) {
  const resourcesRef = useRef(resources);
  resourcesRef.current = resources;
  const item = resources.find((resource) => resource.id === active);
  const [mode, setMode] = useState<"write" | "move">("write");
  const [markupTool, setMarkupTool] = useState<MarkupTool>("pen");
  const [colors, setColors] = useState<MarkupColors>(DEFAULT_MARKUP_COLORS);
  const [sizes, setSizes] = useState<MarkupSizes>(DEFAULT_MARKUP_SIZES);
  const [stylePanelOpen, setStylePanelOpen] = useState(false);
  const [show, setShow] = useState<string[]>([]);
  const heightKey = (kind: Resource["kind"]) => `ink-study-preview-height:${userId}:${pieceId}:${kind}`;
  const [heights] = useState(() => ({ pdf: readHeight(heightKey("pdf"), 280), sheet: readHeight(heightKey("sheet")) }));
  const widthKey = `ink-study-preview-width:${userId}:${pieceId}`;
  const [defaultPdfWidth] = useState(() => { try { const value = Number(localStorage.getItem(widthKey)); return value >= 50 && value <= 200 ? value : 100; } catch { return 100; } });
  const [widthLimits, setWidthLimits] = useState({ min: 50, max: 100, leadingSpace: 0, trailingSpace: 0 });
  useEffect(() => {
    const column = editor.view.dom;
    const paper = column.closest<HTMLElement>(".ink-editor");
    const writingContent = column.closest<HTMLElement>("[data-writing-content]");
    if (!paper || !writingContent) return;
    const measure = () => {
      const paperBounds = paper.getBoundingClientRect();
      const content = column.getBoundingClientRect();
      if (!content.width) return;
      const visibleLeft = paperBounds.left + paper.clientLeft;
      const padding = getComputedStyle(writingContent);
      const visibleRight = visibleLeft + paper.clientWidth;
      const edgeSpace = Math.max(44, parseFloat(padding.paddingRight) + 22);
      const leadingSpace = content.left - visibleLeft - edgeSpace;
      const trailingSpace = visibleRight - content.right - edgeSpace;
      const maximum = Math.max(1, Math.min(200, Math.floor((visibleRight - visibleLeft - 2 * edgeSpace) / content.width * 100)));
      setWidthLimits({
        min: Math.min(maximum, Math.max(50, Math.ceil(224 / content.width * 100))),
        max: maximum,
        leadingSpace: leadingSpace / content.width * 100,
        trailingSpace: trailingSpace / content.width * 100
      });
    };
    const observer = new ResizeObserver(measure); observer.observe(paper); observer.observe(column); observer.observe(writingContent);
    window.addEventListener("resize", measure); measure();
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [editor]);
  const sizeSaveTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingPdfSizes = useRef<Map<string, { previewHeight?: number; previewWidth?: number }>>(new Map());
  useEffect(() => () => {
    for (const timer of sizeSaveTimers.current.values()) clearTimeout(timer);
    sizeSaveTimers.current.clear();
    pendingPdfSizes.current.clear();
  }, []);
  const persistPdfSize = (id: string, size: { previewHeight?: number; previewWidth?: number }) => {
    if (!onPdfSize) return;
    pendingPdfSizes.current.set(id, { ...pendingPdfSizes.current.get(id), ...size });
    const prev = sizeSaveTimers.current.get(id);
    if (prev) clearTimeout(prev);
    sizeSaveTimers.current.set(id, setTimeout(() => {
      sizeSaveTimers.current.delete(id);
      const merged = pendingPdfSizes.current.get(id);
      pendingPdfSizes.current.delete(id);
      if (merged) onPdfSize(id, merged);
    }, 150));
  };
  const changeWidth = (id: string, value: number) => {
    const width = Math.max(widthLimits.min, Math.min(widthLimits.max, Math.round(value)));
    try { localStorage.setItem(widthKey, String(width)); } catch { /* ignore */ }
    setResources((all) => all.map((resource) => resource.id === id ? { ...resource, previewWidth: width } : resource));
    const current = resourcesRef.current.find((resource) => resource.id === id);
    if (current?.kind === "pdf" && current.documentId) persistPdfSize(id, { previewWidth: width });
  };
  const resizing = useRef<{ id: string; pointer: number; startY: number; height: number } | null>(null);
  const changeHeight = (resource: Resource, value: number) => {
    const height = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(value)));
    try { localStorage.setItem(heightKey(resource.kind), String(height)); } catch { /* ignore */ }
    setResources((all) => all.map((entry) => entry.id === resource.id ? { ...entry, previewHeight: height } : entry));
    if (resource.kind === "pdf" && resource.documentId) persistPdfSize(resource.id, { previewHeight: height });
  };
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const update = () => requestAnimationFrame(() => setRevision((value) => value + 1));
    editor.on("transaction", update);
    update();
    return () => { editor.off("transaction", update); };
  }, [editor]);
  const imagePicker = useRef<HTMLInputElement>(null);
  const contacts = useRef(new PalmRejection<Omit<Stroke, "points">>());
  const [pending, setPending] = useState<Array<Stroke & { id: number }>>([]);
  const shiftLineRef = useRef(false);
  const clearPending = () => { contacts.current.reset(); setPending([]); };

  const removePdf = (id: string) => {
    onPdfDetach(id);
    const anchors = studyWidgetKey.getState(editor.state) ?? [];
    editor.view.dispatch(editor.state.tr.setMeta(studyWidgetKey, anchors.filter((anchor) => anchor.id !== id)));
    setResources((all) => all.filter((resource) => resource.id !== id));
    if (active === id) setActive(null);
    editor.commands.focus();
  };

  useEffect(() => {
    setMode(item?.kind === "pdf" ? "move" : "write");
    setStylePanelOpen(false);
    clearPending();
  }, [active, item?.kind]);
  const update = (change: (item: Resource) => Resource) => setResources((all) => all.map((resource) => resource.id === active ? change(resource) : resource));
  const updateStrokes = (change: (resource: Resource) => Stroke[]) => {
    const target = resourcesRef.current.find((resource) => resource.id === active);
    if (!target) return;
    const nextStrokes = change(target);
    setResources((all) => all.map((resource) => resource.id === target.id ? { ...resource, strokes: nextStrokes } : resource));
    if (target.kind === "pdf" && target.documentId) onPdfMarks?.(target.id, nextStrokes);
  };
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width * 1000, y: (event.clientY - rect.top) / rect.height * 1400 };
  };
  const sample = (event: PointerEvent<SVGSVGElement>): ContactSample => ({ id: event.pointerId, type: event.pointerType, width: event.width, height: event.height, clientX: event.clientX, clientY: event.clientY, point: point(event), time: event.timeStamp });
  const showPending = (values: ReturnType<PalmRejection<Omit<Stroke, "points">>["previews"]>) => setPending(values.map((value) => ({ ...value.value, id: value.id, points: shiftLineRef.current ? straightLinePoints(value.points) : value.points })));
  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (mode !== "write" || event.button !== 0) return;
    event.preventDefault();
    setStylePanelOpen(false);
    shiftLineRef.current = event.shiftKey;
    event.currentTarget.setPointerCapture(event.pointerId);
    const stroke: Omit<Stroke, "points"> = {
      kind: markupTool,
      color: colors[markupTool],
      width: strokeWidthForTool(markupTool, sizes[markupTool]),
      ...(item?.kind === "pdf" ? { page: item.page ?? 1 } : {}),
    };
    showPending(contacts.current.down(sample(event), stroke));
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    shiftLineRef.current = event.shiftKey;
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const rect = event.currentTarget.getBoundingClientRect();
    if (coalesced.length) {
      for (const point of coalesced) contacts.current.move({ id: point.pointerId, type: point.pointerType, width: point.width, height: point.height, clientX: point.clientX, clientY: point.clientY, point: { x: (point.clientX - rect.left) / rect.width * 1000, y: (point.clientY - rect.top) / rect.height * 1400 }, time: point.timeStamp });
      showPending(contacts.current.previews());
    } else showPending(contacts.current.move(sample(event)));
  };
  const end = (event: PointerEvent<SVGSVGElement>) => {
    const straight = event.shiftKey || shiftLineRef.current;
    shiftLineRef.current = false;
    const completed = contacts.current.up(event.pointerId, false, event.timeStamp);
    if (completed) {
      const points = straight ? straightLinePoints(completed.points) : completed.points;
      updateStrokes((resource) => [...resource.strokes, { ...completed.value, points }]);
    }
    showPending(contacts.current.previews());
  };
  const cancel = (event: PointerEvent<SVGSVGElement>) => {
    shiftLineRef.current = false;
    contacts.current.up(event.pointerId, true, event.timeStamp);
    showPending(contacts.current.previews());
  };
  const undo = () => {
    clearPending();
    updateStrokes((resource) => undoLastStrokeGroup(resource.strokes, (stroke) => resource.kind === "sheet" || (stroke.page ?? 1) === (resource.page ?? 1)));
  };
  const drawing = (resource: Resource, interactive = false) => (
    <svg viewBox="0 0 1000 1400" preserveAspectRatio="none" aria-label={interactive ? "Drawing surface" : undefined} aria-hidden={!interactive} role={interactive ? "img" : undefined}
      className={`absolute inset-0 z-10 h-full w-full ${interactive && mode === "write" ? "pointer-events-auto touch-none select-none" : "pointer-events-none"}`}
      onPointerDown={interactive ? start : undefined} onPointerMove={interactive ? move : undefined} onPointerUp={interactive ? end : undefined} onPointerCancel={interactive ? cancel : undefined} onLostPointerCapture={interactive ? cancel : undefined}>
      {resource.strokes.filter((stroke) => resource.kind === "sheet" || (stroke.page ?? 1) === (resource.page ?? 1)).map((stroke, index) => <path key={index} d={path(stroke.points)} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap={stroke.group ? "butt" : "round"} strokeLinejoin="round" opacity={strokeOpacity(stroke)} />)}
      {interactive && pending.map((stroke) => <path key={`pending-${stroke.id}`} d={path(stroke.points)} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" opacity={strokeOpacity(stroke)} />)}
    </svg>
  );
  const sheet = (resource: Resource, interactive = false) => (
    <div className="relative mx-auto aspect-[5/7] w-full max-w-[650px] overflow-hidden rounded-md bg-white shadow-[0_10px_40px_rgba(30,25,20,0.12)]">
      {resource.image && <img src={resource.image} alt="" className="absolute top-[12%] left-[12%] max-h-[38%] max-w-[65%] object-contain" />}
      {drawing(resource, interactive)}
    </div>
  );
  // Portal hosts are ProseMirror decorations: they are never written into the Yjs document.
  void revision;
  const resourceHosts = new Map<string, HTMLElement>();
  editor.view.dom.querySelectorAll<HTMLElement>("[data-study-widget]").forEach((host) => { if (host.dataset.studyWidget) resourceHosts.set(host.dataset.studyWidget, host); });
  return <>
    {resources.map((resource) => {
      const host = resourceHosts.get(resource.id);
      if (!host) return null;
      const height = resource.previewHeight ?? heights[resource.kind];
      if (resource.kind === "pdf" && !resource.documentId) {
        return createPortal(<PdfSource name={resource.name} writer={userId}
          onChoose={(file) => onPdfAttach(resource.id, file)} onRemove={() => removePdf(resource.id)} />, host, resource.id);
      }
      if (resource.kind === "pdf" && resource.documentId) {
        const page = resource.page ?? 1;
        return createPortal(<StoredStudyPdf key={resource.documentId} writer={userId} id={resource.documentId} name={resource.name} page={page} wide={wide}
          size={{ height, width: resource.previewWidth ?? defaultPdfWidth, limits: widthLimits }} onHeight={(value) => changeHeight(resource, value)} onWidth={(value) => changeWidth(resource.id, value)}
          onOpen={() => { setMode("move"); setActive(resource.id); }} onClose={() => setActive(null)} onRemove={() => removePdf(resource.id)}
          onPage={(number) => {
            clearPending();
            setResources((all) => all.map((entry) => entry.id === resource.id ? { ...entry, page: number } : entry));
          }}
          ink={drawing(resource)} reader={active === resource.id ? {
            ink: drawing(resource, true),
            tool: mode === "move" ? "read" : markupTool,
            selectTool: (tool) => {
              clearPending();
              setMode(tool === "read" ? "move" : "write");
              if (tool !== "read") setMarkupTool(tool);
            },
            undo: resource.strokes.some((stroke) => (stroke.page ?? 1) === page) ? undo : undefined,
            colors,
            sizes,
            stylePanelOpen,
            onStylePanelOpen: setStylePanelOpen,
            onColor: (tool, value) => setColors((all) => ({ ...all, [tool]: value })),
            onSize: (tool, sizeIndex) => setSizes((all) => ({ ...all, [tool]: sizeIndex })),
            onHighlightSelection: (strokes) => {
              clearPending();
              updateStrokes((entry) => [...entry.strokes, ...strokes]);
            },
          } : null} />, host, resource.id);
      }
      if (resource.kind !== "sheet") return null;
      return createPortal(<div data-study-resource data-study-name={resource.name} className="relative font-sans">
        <article className="overflow-hidden rounded-xl border border-line bg-surface shadow-[var(--shadow-control)]">
        <div className="flex flex-wrap items-center gap-3 p-3">
          <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-ground text-[12px] font-semibold text-accent">✎</span>
          <button type="button" className="min-h-11 min-w-0 flex-1 cursor-pointer rounded-md border-0 bg-transparent py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" onClick={() => setActive(resource.id)}><span className="block truncate text-[14px] font-semibold">{resource.name}</span><span className="block text-[12px] text-ink-muted">Rough sheet · Open</span>{resource.description && <span className="sr-only">{resource.description}</span>}</button>
          <button type="button" aria-label={`${show.includes(resource.id) ? "Hide" : "Show"} preview of ${resource.name}`} aria-expanded={show.includes(resource.id)} onClick={() => setShow((ids) => ids.includes(resource.id) ? ids.filter((id) => id !== resource.id) : [...ids, resource.id])} className="touch-44 ml-auto min-h-11 rounded-full px-3 text-[13px] font-medium text-accent hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-accent">{show.includes(resource.id) ? "Hide" : "Preview"}</button>
        </div>
        {show.includes(resource.id) && <>
          <div role="region" aria-label={`Preview of ${resource.name}`} tabIndex={0} className="overflow-auto overscroll-contain border-t border-line bg-ground p-4 focus-visible:outline-2 focus-visible:outline-accent" style={{ height, touchAction: "pan-y pan-x" }}>
            {sheet(resource)}
          </div>
          <div role="slider" tabIndex={0} aria-label={`Preview height for ${resource.name}`} aria-orientation="vertical" aria-valuemin={MIN_HEIGHT} aria-valuemax={MAX_HEIGHT} aria-valuenow={height} aria-valuetext={`${height} pixels`}
            onPointerDown={(event) => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); resizing.current = { id: resource.id, pointer: event.pointerId, startY: event.clientY, height }; }}
            onPointerMove={(event) => { const drag = resizing.current; if (drag?.id === resource.id && drag.pointer === event.pointerId) changeHeight(resource, drag.height + event.clientY - drag.startY); }}
            onPointerUp={(event) => { if (resizing.current?.pointer === event.pointerId) resizing.current = null; }}
            onPointerCancel={(event) => { if (resizing.current?.pointer === event.pointerId) resizing.current = null; }}
            onKeyDown={(event) => { const value = event.key === "ArrowUp" || event.key === "ArrowRight" ? height + 20 : event.key === "ArrowDown" || event.key === "ArrowLeft" ? height - 20 : event.key === "Home" ? MIN_HEIGHT : event.key === "End" ? MAX_HEIGHT : null; if (value !== null) { event.preventDefault(); changeHeight(resource, value); } }}
            className="group flex h-11 touch-none cursor-ns-resize items-center justify-center border-t border-line bg-surface focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accent" title="Drag to resize preview">
            <span aria-hidden="true" className="h-1 w-10 rounded-full bg-ink-muted/40 transition-colors group-hover:bg-ink-muted group-focus-visible:bg-accent motion-reduce:transition-none" />
          </div>
        </>}
        </article>
      </div>, host, resource.id); })}
    {item?.kind === "sheet" && <Dialog title={item.name} wide={wide} native focusTitle className="h-[min(900px,94vh)] w-[1100px]" onClose={() => setActive(null)}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2">
        <div className="flex items-center rounded-full bg-ground p-1" aria-label="Interaction mode">
          <button type="button" aria-pressed={mode === "write"} onClick={() => setMode("write")} className={`${toolClass} ${toolTone(mode === "write")}`}><span aria-hidden="true">✎</span> Write</button>
          <button type="button" aria-pressed={mode === "move"} onClick={() => setMode("move")} className={`${toolClass} ${toolTone(mode === "move")}`}><span aria-hidden="true">✥</span> Move</button>
        </div>
        <div className="flex w-full items-center gap-1 overflow-x-auto wide:w-auto">
          <button type="button" aria-pressed={markupTool === "pen" && mode === "write"} onClick={() => { setMarkupTool("pen"); setMode("write"); }} className={`${toolClass} ${toolTone(markupTool === "pen" && mode === "write")}`}><span aria-hidden="true">●</span> Pen</button>
          <button type="button" aria-pressed={markupTool === "highlight" && mode === "write"} onClick={() => { setMarkupTool("highlight"); setMode("write"); }} className={`${toolClass} ${toolTone(markupTool === "highlight" && mode === "write")}`}><span aria-hidden="true" className="text-[#d0a329]">●</span> Highlight</button>
          <button type="button" disabled={!item.strokes.length} onClick={undo} className={`${toolClass} ${toolTone(false)}`}><span aria-hidden="true">↶</span> Undo</button>
          <button type="button" onClick={() => imagePicker.current?.click()} className={`${toolClass} ${toolTone(false)}`}><span aria-hidden="true">＋</span> Image</button><input ref={imagePicker} className="hidden" type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { if (typeof reader.result === "string") update((resource) => ({ ...resource, image: reader.result as string })); }; reader.readAsDataURL(file); event.target.value = ""; }} />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-line bg-surface px-5 py-2 font-sans text-[12px] text-ink-muted"><span>Preview only · Your marks are not saved</span><span>{mode === "write" ? "Palm rejection · Experimental" : "Scroll or navigate the document"}</span></div>
      <label className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-5 py-2 font-sans text-[13px] text-ink-muted">Sheet description <span>(optional)</span><input value={item.description ?? ""} onChange={(event) => update((resource) => ({ ...resource, description: event.target.value }))} placeholder="Describe the drawing or image" className="min-h-11 min-w-0 grow rounded-md border border-line bg-surface px-3 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" /></label>
      <div className="relative min-h-0 grow">
        <div className="h-full overflow-auto bg-ground p-4 wide:p-7">{sheet(item, true)}</div>
      </div>
      <div className="shrink-0 border-t border-line px-5 py-2 font-sans text-[12px] text-ink-muted">Close this sheet to type in the note.</div>
    </Dialog>}
  </>;
}

export type StudyResource = Resource;
