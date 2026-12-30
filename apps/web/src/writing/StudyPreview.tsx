import { lazy, memo, Suspense, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type PointerEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { BlockAlignment, DocumentItem } from "@ink/schemas";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ScreenLoader } from "../ui/Loader";
import { useAttachmentColumn } from "../ui/ResizeMode";
import { CloseIcon, PenNibIcon } from "./icons";
import { PdfSource } from "./StudyPdfSource";
import { StoredStudyPdf } from "./StoredStudyPdf";
import { RoughSheetCard } from "./RoughSheetThumbnail";

import type { RoughSheetEscape } from "./RoughSheetCanvas";
import type { RoughSheetPalette } from "./roughSheetPalette";

const RoughSheetCanvas = lazy(() => import("./RoughSheetCanvas"));
import { studyWidgetKey } from "../editor/studyWidgets";
import { PalmRejection, type ContactSample } from "./palmRejection";
import { PalmCountsConsent } from "./PalmCountsConsent";
import { palmCountsEnabled, readPalmCountsChoice, readPalmCountsDismissed, savePalmCountsChoice, savePalmCountsDismissed, sendPalmCounts, type PalmCounts, type PalmCountsChoice, type PalmInputMode } from "./palmCounts";
import {
  DEFAULT_MARKUP_COLORS,
  DEFAULT_MARKUP_SIZES,
  describePageMarks,
  strokeKind,
  straightLinePoints,
  strokeOpacity,
  strokeWidthForTool,
  undoLastStrokeGroup,
  eraseSelectedTextHighlights,
  type MarkupColors,
  type MarkupPoint as Point,
  type MarkupSizes,
  type MarkupStroke as Stroke,
  type MarkupTool,
} from "./markupTools";

import { StudyRecovery } from "./StudyRecovery";
import { readStudyInputMode, writeStudyInputMode, type StudyInputMode } from "./studySession";
import type { SceneRevision } from "./studyPersistence";

export type StudyPreviewLayout = { alignment?: BlockAlignment; previewHeight?: number; previewWidth?: number };
type Resource = StudyPreviewLayout & { id: string; kind: "pdf" | "sheet"; name: string; documentId?: string; strokes: Stroke[]; page?: number; image?: string; description?: string; scenes?: SceneRevision[] };
type Props = { editor: Editor; userId: string; pieceId: string; wide: boolean; resources: Resource[]; setResources: React.Dispatch<React.SetStateAction<Resource[]>>; active: string | null; activePage?: number; setActive: (id: string | null) => void; onOpenActive?: (id: string, page: number) => void; onCloseActive?: (id: string) => void; onRemoveActive?: (id: string) => void; onPageChange?: (id: string, page: number) => void; onPdfAttach: (id: string, file: DocumentItem) => void; onPdfDetach: (id: string) => void; onPdfMarks?: (id: string, before: Stroke[], after: Stroke[]) => Stroke[] | null; onAttachmentLayout?: (id: string, layout: StudyPreviewLayout) => void; onSheetScene?: (id: string, scene: string, base: string | undefined, draftId: string) => string | undefined; recovery?: React.ReactNode };

const MIN_HEIGHT = 160;
const MAX_HEIGHT = 800;
const DEFAULT_HEIGHT = { pdf: 280, sheet: 220 };
function readHeight(key: string, fallback: number): number {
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

const strokePaths = new WeakMap<Point[], string>();

const CommittedPdfMarks = memo(function CommittedPdfMarks({ strokes, page }: { strokes: Stroke[]; page?: number }) {
  return strokes.filter((stroke) => page === undefined || (stroke.page ?? 1) === page).map((stroke, index) => {
    let geometry = strokePaths.get(stroke.points);
    if (geometry === undefined) {
      geometry = path(stroke.points);
      strokePaths.set(stroke.points, geometry);
    }
    return <path key={stroke.markId ?? index} d={geometry} fill="none" stroke={stroke.color} strokeWidth={stroke.width}
      strokeLinecap={stroke.group ? "butt" : "round"} strokeLinejoin="round" opacity={strokeOpacity(stroke)} />;
  });
});

type PendingStroke = Stroke & { id: number };
type ShowPending = (strokes: PendingStroke[]) => void;

function PendingPdfMarks({ ref }: { ref: Ref<ShowPending> }) {
  const [strokes, setStrokes] = useState<PendingStroke[]>([]);
  useImperativeHandle(ref, () => setStrokes, []);
  return strokes.map((stroke) => (
    <path key={stroke.id} d={path(stroke.points)} fill="none" stroke={stroke.color} strokeWidth={stroke.width}
      strokeLinecap="round" strokeLinejoin="round" opacity={strokeOpacity(stroke)} />
  ));
}

export function StudyPreview({ editor, userId, pieceId, wide, resources, setResources, active, activePage, setActive, onOpenActive, onCloseActive, onRemoveActive, onPageChange, onPdfAttach, onPdfDetach, onPdfMarks, onAttachmentLayout, onSheetScene, recovery }: Props) {
  const sheetEscape = useRef<RoughSheetEscape>(null);
  const [sheetPalette, setSheetPalette] = useState<RoughSheetPalette>();
  const [markAnnouncement, setMarkAnnouncement] = useState<{ sequence: number; text: string }>();
  const announceMark = (text: string) => setMarkAnnouncement((current) => ({ sequence: (current?.sequence ?? 0) + 1, text }));
  const resourcesRef = useRef(resources);
  resourcesRef.current = resources;
  const item = resources.find((resource) => resource.id === active);
  const [mode, setMode] = useState<"write" | "move">("write");
  const [markupTool, setMarkupTool] = useState<MarkupTool>("pen");
  const [colors, setColors] = useState<MarkupColors>(DEFAULT_MARKUP_COLORS);
  const [sizes, setSizes] = useState<MarkupSizes>(DEFAULT_MARKUP_SIZES);
  const [stylePanelOpen, setStylePanelOpen] = useState(false);
  const heightKey = (kind: Resource["kind"]) => `ink-study-preview-height:${userId}:${pieceId}:${kind}`;
  const [heights] = useState(() => ({ pdf: readHeight(heightKey("pdf"), DEFAULT_HEIGHT.pdf), sheet: readHeight(heightKey("sheet"), DEFAULT_HEIGHT.sheet) }));
  const { width: columnWidth, maxPercent } = useAttachmentColumn();
  const widthLimits = { min: columnWidth ? Math.min(100, Math.max(50, Math.ceil(224 / columnWidth * 100))) : 50, max: maxPercent };
  const pendingSizes = useRef<Map<string, { previewHeight?: number; previewWidth?: number }>>(new Map());
  const saveSize = useRef(onAttachmentLayout);
  saveSize.current = onAttachmentLayout;
  const flushSize = (id: string) => {
    const size = pendingSizes.current.get(id);
    pendingSizes.current.delete(id);
    if (size) saveSize.current?.(id, size);
  };
  useLayoutEffect(() => {
    const flush = () => { for (const id of pendingSizes.current.keys()) flushSize(id); };
    const onVisibility = () => { if (document.hidden) flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);
  const queueSize = (id: string, size: { previewHeight?: number; previewWidth?: number }) => {
    pendingSizes.current.set(id, { ...pendingSizes.current.get(id), ...size });
  };
  const changeWidth = (id: string, value: number) => {
    if (!Number.isFinite(value)) return;
    const width = Math.max(50, widthLimits.min, Math.min(widthLimits.max, Math.round(value)));
    setResources((all) => all.map((resource) => resource.id === id ? { ...resource, previewWidth: width } : resource));
    const current = resourcesRef.current.find((resource) => resource.id === id);
    if (current && (current.kind === "sheet" || current.documentId)) queueSize(id, { previewWidth: width });
  };
  const changeHeight = (resource: Resource, value: number) => {
    const height = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(value)));
    try { localStorage.setItem(heightKey(resource.kind), String(height)); } catch { /* ignore */ }
    setResources((all) => all.map((entry) => entry.id === resource.id ? { ...entry, previewHeight: height } : entry));
    if (resource.kind === "sheet" || resource.documentId) queueSize(resource.id, { previewHeight: height });
  };
  const changeAlignment = (id: string, alignment: BlockAlignment) => {
    setResources((all) => all.map((entry) => entry.id === id ? { ...entry, alignment } : entry));
    onAttachmentLayout?.(id, { alignment });
  };
  const resetSize = (resource: Resource) => {
    const size = { previewWidth: 100, previewHeight: DEFAULT_HEIGHT[resource.kind] };
    setResources((all) => all.map((entry) => entry.id === resource.id ? { ...entry, ...size } : entry));
    queueSize(resource.id, size);
    flushSize(resource.id);
  };
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const update = () => requestAnimationFrame(() => setRevision((value) => value + 1));
    editor.on("transaction", update);
    update();
    return () => { editor.off("transaction", update); };
  }, [editor]);
  const [initialInputMode] = useState<StudyInputMode | null>(() => readStudyInputMode(userId));
  const contacts = useRef(new PalmRejection<Omit<Stroke, "points">>({ fingerMode: initialInputMode === "finger" }));
  const [touchCapable] = useState(() => navigator.maxTouchPoints > 0 || window.matchMedia("(any-pointer: coarse)").matches);
  const [inputMode, setInputMode] = useState<StudyInputMode | null>(initialInputMode);
  const pendingLayer = useRef<ShowPending>(null);
  const pendingFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pendingFrame.current), []);
  const [countsChoice, setCountsChoice] = useState<PalmCountsChoice | null>(() => readPalmCountsChoice(userId));
  const [countsExpanded, setCountsExpanded] = useState(() => readPalmCountsChoice(userId) === null);
  const [countsDismissed, setCountsDismissed] = useState(() => readPalmCountsDismissed(userId));
  const [countsFailed, setCountsFailed] = useState(false);
  const counts = useRef<PalmCounts>({ contacts: 0, completed: 0, cancelled: 0, undo: 0 });
  const countedPointers = useRef(new Set<number>());
  const drawingContacts = useRef(new Map<number, { straight: boolean; surface: SVGSVGElement }>());
  const sharingCounts = palmCountsEnabled && countsChoice === "yes";
  const resetCounts = () => { counts.current = { contacts: 0, completed: 0, cancelled: 0, undo: 0 }; countedPointers.current.clear(); };
  const reportMode = (): PalmInputMode => touchCapable ? inputMode ?? "unknown" : "mouse";
  const closeActive = () => {
    if (sharingCounts) sendPalmCounts(userId, counts.current, reportMode());
    resetCounts();
    setSheetPalette(undefined);
    if (active && onCloseActive) onCloseActive(active);
    else setActive(null);
  };
  const chooseInputMode = (next: StudyInputMode) => {
    if (inputMode === next) return;
    if (sharingCounts && inputMode) sendPalmCounts(userId, counts.current, inputMode);
    resetCounts();
    clearPending();
    writeStudyInputMode(userId, next);
    contacts.current = new PalmRejection({ fingerMode: next === "finger" });
    setInputMode(next);
  };
  const chooseCounts = (value: PalmCountsChoice) => {
    if (!savePalmCountsChoice(userId, value)) { setCountsFailed(true); return; }
    resetCounts(); setCountsChoice(value); setCountsExpanded(false); setCountsFailed(false);
  };
  const dismissCounts = () => {
    savePalmCountsDismissed(userId);
    setCountsDismissed(true);
  };
  const experimentConsent = palmCountsEnabled && !countsDismissed ? <PalmCountsConsent choice={countsChoice} expanded={countsExpanded} failed={countsFailed} onExpand={() => setCountsExpanded((value) => !value)} onChoose={chooseCounts} onDismiss={dismissCounts} /> : null;
  const clearPending = () => {
    contacts.current.reset();
    for (const [id, { surface }] of drawingContacts.current) {
      if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    }
    drawingContacts.current.clear();
    cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = 0;
    pendingLayer.current?.([]);
  };
  useEffect(() => {
    if (mode !== "write") return;
    window.addEventListener("resize", clearPending);
    screen.orientation?.addEventListener("change", clearPending);
    return () => {
      window.removeEventListener("resize", clearPending);
      screen.orientation?.removeEventListener("change", clearPending);
    };
  }, [mode]);

  useEffect(() => {
    const choice = readPalmCountsChoice(userId);
    const savedMode = readStudyInputMode(userId);
    setCountsChoice(choice); setCountsExpanded(choice === null); setCountsDismissed(readPalmCountsDismissed(userId)); setCountsFailed(false);
    counts.current = { contacts: 0, completed: 0, cancelled: 0, undo: 0 }; countedPointers.current.clear();
    contacts.current = new PalmRejection({ fingerMode: savedMode === "finger" });
    setInputMode(savedMode);
  }, [userId]);

  const removePdf = (id: string) => {
    onPdfDetach(id);
    const anchors = studyWidgetKey.getState(editor.state) ?? [];
    editor.view.dispatch(editor.state.tr.setMeta(studyWidgetKey, anchors.filter((anchor) => anchor.id !== id)));
    setResources((all) => all.filter((resource) => resource.id !== id));
    if (active === id) {
      if (onRemoveActive) onRemoveActive(id);
      else setActive(null);
    }
    editor.commands.focus();
  };

  useEffect(() => {
    setMarkAnnouncement(undefined);
    setMode(item?.kind === "pdf" ? "move" : "write");
    setStylePanelOpen(false);
    clearPending();
  }, [active, item?.kind]);
  const updateStrokes = (change: (resource: Resource) => Stroke[]) => {
    const target = resourcesRef.current.find((resource) => resource.id === active);
    if (!target) return false;
    const next = change(target);
    const saved = target.kind === "pdf" && target.documentId && onPdfMarks
      ? onPdfMarks(target.id, target.strokes, next)
      : next;
    if (!saved) return false;
    const previous = new Map(target.strokes.filter((stroke) => stroke.markId).map((stroke) => [stroke.markId, stroke]));
    const strokes = saved.map((stroke) => previous.get(stroke.markId) ?? stroke);
    resourcesRef.current = resourcesRef.current.map((resource) => resource.id === target.id ? { ...resource, strokes } : resource);
    setResources((all) => all.map((resource) => resource.id === target.id ? { ...resource, strokes } : resource));
    return true;
  };
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width * 1000, y: (event.clientY - rect.top) / rect.height * 1400 };
  };
  const sample = (event: PointerEvent<SVGSVGElement>): ContactSample => ({ id: event.pointerId, type: event.pointerType, width: event.width, height: event.height, clientX: event.clientX, clientY: event.clientY, point: point(event), time: event.timeStamp });
  const showPending = () => {
    if (pendingFrame.current) return;
    pendingFrame.current = requestAnimationFrame(() => {
      pendingFrame.current = 0;
      pendingLayer.current?.(contacts.current.previews().map((value) => ({
        ...value.value, id: value.id,
        points: drawingContacts.current.get(value.id)?.straight ? straightLinePoints(value.points) : value.points,
      })));
    });
  };
  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (mode !== "write" || event.button !== 0 || (item?.kind === "pdf" && touchCapable && !inputMode)) return;
    event.preventDefault();
    setStylePanelOpen(false);
    drawingContacts.current.set(event.pointerId, { straight: event.shiftKey, surface: event.currentTarget });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (sharingCounts && counts.current.contacts < 5000) { counts.current.contacts++; countedPointers.current.add(event.pointerId); }
    const stroke: Omit<Stroke, "points"> = {
      kind: markupTool,
      color: colors[markupTool],
      width: strokeWidthForTool(markupTool, sizes[markupTool]),
      ...(item?.kind === "pdf" ? { page: activePage ?? item.page ?? 1 } : {}),
    };
    contacts.current.down(sample(event), stroke);
    showPending();
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const contact = drawingContacts.current.get(event.pointerId);
    if (!contact) return;
    contact.straight = event.shiftKey;
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const rect = event.currentTarget.getBoundingClientRect();
    if (coalesced.length) {
      for (const point of coalesced) contacts.current.move({ id: point.pointerId, type: point.pointerType, width: point.width, height: point.height, clientX: point.clientX, clientY: point.clientY, point: { x: (point.clientX - rect.left) / rect.width * 1000, y: (point.clientY - rect.top) / rect.height * 1400 }, time: point.timeStamp });
    } else contacts.current.move(sample(event));
    showPending();
  };
  const end = (event: PointerEvent<SVGSVGElement>) => {
    const straight = drawingContacts.current.has(event.pointerId) && event.shiftKey;
    drawingContacts.current.delete(event.pointerId);
    const completed = contacts.current.up(event.pointerId, false, event.timeStamp);
    if (countedPointers.current.delete(event.pointerId) && completed) counts.current.completed++;
    if (completed) {
      const points = straight ? straightLinePoints(completed.points) : completed.points;
      if (updateStrokes((resource) => [...resource.strokes, { ...completed.value, points }])) {
        announceMark(strokeKind(completed.value) === "pen" ? "Pen mark added." : "Highlight added.");
      }
    }
    showPending();
  };
  const cancel = (event: PointerEvent<SVGSVGElement>) => {
    drawingContacts.current.delete(event.pointerId);
    contacts.current.up(event.pointerId, true, event.timeStamp);
    if (countedPointers.current.delete(event.pointerId)) counts.current.cancelled++;
    showPending();
  };
  const undo = () => {
    clearPending();
    if (sharingCounts) counts.current.undo = Math.min(5000, counts.current.undo + 1);
    const currentPage = activePage ?? item?.page ?? 1;
    if (updateStrokes((resource) => undoLastStrokeGroup(resource.strokes, (stroke) => resource.kind === "sheet" || (stroke.page ?? 1) === (active === resource.id ? currentPage : (resource.page ?? 1))))) {
      announceMark("Last mark undone.");
    }
  };
  const drawing = (resource: Resource, interactive = false, pageOverride?: number) => (
    <svg viewBox="0 0 1000 1400" preserveAspectRatio="none" data-study-drawing={interactive ? "active" : "preview"} aria-hidden="true" focusable="false"
      className={`absolute inset-0 z-10 h-full w-full ${interactive && mode === "write" ? "pointer-events-auto touch-none select-none" : "pointer-events-none"}`}
      onPointerDown={interactive ? start : undefined} onPointerMove={interactive ? move : undefined} onPointerUp={interactive ? end : undefined} onPointerCancel={interactive ? cancel : undefined} onLostPointerCapture={interactive ? cancel : undefined}>
      <CommittedPdfMarks strokes={resource.strokes} page={resource.kind === "pdf" ? (pageOverride ?? resource.page ?? 1) : undefined} />
      {interactive && <PendingPdfMarks ref={pendingLayer} />}
    </svg>
  );
  const sceneRevision = item?.scenes?.at(-1);
  // Portal hosts are ProseMirror decorations: they are never written into the Yjs document.
  void revision;
  const resourceHosts = new Map<string, HTMLElement>();
  editor.view.dom.querySelectorAll<HTMLElement>("[data-study-widget]").forEach((host) => { if (host.dataset.studyWidget) resourceHosts.set(host.dataset.studyWidget, host); });
  return <>
    {resources.map((resource) => {
      const host = resourceHosts.get(resource.id);
      if (!host) return null;
      const height = resource.previewHeight ?? heights[resource.kind];
      const size = { height, normalHeight: DEFAULT_HEIGHT[resource.kind], width: resource.previewWidth ?? 100, limits: widthLimits, alignment: resource.alignment ?? "center" as const };
      if (resource.kind === "pdf" && !resource.documentId) {
        return createPortal(<PdfSource name={resource.name} writer={userId}
          onChoose={(file) => onPdfAttach(resource.id, file)} onRemove={() => removePdf(resource.id)} />, host, resource.id);
      }
      if (resource.kind === "pdf" && resource.documentId) {
        const page = active === resource.id && activePage !== undefined ? activePage : (resource.page ?? 1);
        return createPortal(<StoredStudyPdf key={resource.documentId} writer={userId} id={resource.documentId} name={resource.name} page={page} wide={wide}
          size={size} onAlign={(value) => changeAlignment(resource.id, value)} onHeight={(value) => changeHeight(resource, value)} onWidth={(value) => changeWidth(resource.id, value)} onResizeEnd={() => flushSize(resource.id)} onResetSize={() => resetSize(resource)}
          onOpen={() => { setMode("move"); if (onOpenActive) onOpenActive(resource.id, page); else setActive(resource.id); }} onClose={closeActive} onRemove={() => removePdf(resource.id)} experimentConsent={experimentConsent}
          touchCapable={touchCapable} inputMode={inputMode} onInputMode={chooseInputMode}
          onPage={(number) => {
            clearPending();
            setMarkAnnouncement(undefined);
            setResources((all) => all.map((entry) => entry.id === resource.id ? { ...entry, page: number } : entry));
            onPageChange?.(resource.id, number);
          }}
          ink={drawing(resource, false, page)} reader={active === resource.id ? {
            ink: drawing(resource, true, page),
            recovery,
            markSummary: describePageMarks(resource.strokes, page),
            markAnnouncement,
            tool: mode === "move" ? "read" : markupTool,
            selectTool: (tool) => {
              clearPending();
              if (touchCapable && !inputMode && tool !== "read") return;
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
              return updateStrokes((entry) => [...entry.strokes, ...strokes]);
            },
            onEraseSelection: (selection) => {
              const next = eraseSelectedTextHighlights(resource.strokes, selection);
              if (next.length === resource.strokes.length && next.every((stroke, index) => stroke === resource.strokes[index])) return "none";
              clearPending();
              return updateStrokes(() => next) ? "removed" : "failed";
            },
          } : null} />, host, resource.id);
      }
      if (resource.kind !== "sheet") return null;
      return createPortal(
        <RoughSheetCard
          name={resource.name}
          kindLabel="rough sheet"
          icon={<PenNibIcon size={14} />}
          size={size}
          onAlign={(value) => changeAlignment(resource.id, value)}
          onHeight={(value) => changeHeight(resource, value)}
          onWidth={(value) => changeWidth(resource.id, value)}
          onResizeEnd={() => flushSize(resource.id)}
          onResetSize={() => resetSize(resource)}
          onOpen={() => { setMode("write"); if (onOpenActive) onOpenActive(resource.id, 1); else setActive(resource.id); }}
          onRemove={() => removePdf(resource.id)}
          thumbnailId={`${userId}:${resource.id}`}
          scene={resource.scenes?.at(-1)?.scene}
          revision={resource.scenes?.at(-1)?.id}
        />,
        host,
        resource.id,
      ); })}
    {item?.kind === "sheet" && (
      <Dialog title={item.name} wide={false} native focusTitle headless onClose={closeActive} onEscape={(target) => sheetEscape.current?.(target)}>
        {recovery}
        <StudyRecovery drafts={[]} scenes={item.scenes} />
        <div className="relative min-h-0 flex-1 overflow-hidden bg-ground">
          <div className="absolute top-[max(12px,env(safe-area-inset-top))] right-[max(12px,env(safe-area-inset-right))] z-50 wide:right-4">
            <Button
              aria-label="Close"
              title="Close"
              className="flex size-11 items-center justify-center rounded-full! border-[var(--sheet-close-border,var(--line))]! bg-[var(--sheet-close-bg,var(--surface))]! px-0! shadow-[var(--shadow-menu)] hover:border-[var(--sheet-close-mark,var(--ink))]! hover:bg-[var(--sheet-close-hover,var(--row-hover))]!"
              style={sheetPalette && {
                "--sheet-close-bg": sheetPalette.background,
                "--sheet-close-mark": sheetPalette.mark,
                "--sheet-close-border": `color-mix(in srgb, ${sheetPalette.mark} 30%, ${sheetPalette.background})`,
                "--sheet-close-hover": `color-mix(in srgb, ${sheetPalette.mark} 10%, ${sheetPalette.background})`,
                color: sheetPalette.mark,
              } as React.CSSProperties}
              onClick={closeActive}
            >
              <CloseIcon size={18} />
            </Button>
          </div>
          <Suspense fallback={<ScreenLoader label="Loading rough sheet" className="h-full bg-ground" />}>
            <RoughSheetCanvas key={item.id} escapeRef={sheetEscape} scene={sceneRevision?.scene} revision={sceneRevision?.id}
              onPaletteChange={setSheetPalette}
              onSceneChange={(next, base, draftId) => onSheetScene?.(item.id, next, base, draftId)} />
          </Suspense>
        </div>
      </Dialog>
    )}
  </>;
}

export type StudyResource = Resource;
