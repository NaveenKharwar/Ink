import { parseStudyScene } from "@ink/schemas";
import { downloadStudyJson } from "./StudyRecovery";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./roughSheetTheme.css";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { useVisibleArea } from "../lib/visibleArea";
import { TrashIcon } from "../ui/TrashIcon";
import { PenNibIcon } from "./icons";
import { MarkupSwatch, markupSwatchButton } from "./MarkupControls";
import { studyPillIconClass } from "./StudySurface";

type SheetTool = "selection" | "hand" | "freedraw" | "rectangle" | "ellipse" | "arrow" | "line" | "text" | "eraser";

const CANVAS_BACKGROUNDS = [
  ["Paper", "#fcfcfa"],
  ["Stone", "#ebebe7"],
  ["Saffron", "#fffaf0"],
  ["Warm cream", "#f4e2bd"],
  ["Night", "#1c1a17"],
] as const;

const toolButton = `${studyPillIconClass} aria-pressed:bg-ink! aria-pressed:text-on-ink`;
const iconProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

const SelectIcon = () => (
  <svg {...iconProps}>
    <path d="M5 3l14 9-6.5 1.5L9.5 20 5 3z" />
  </svg>
);
const HandIcon = () => (
  <svg {...iconProps}>
    <path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10V5a2 2 0 0 0-4 0v8l-1.5-1.5a2 2 0 0 0-2.8 2.8L7 20a6 6 0 0 0 11-3.3V11a2 2 0 0 0-4 0" />
  </svg>
);
const RectIcon = () => (
  <svg {...iconProps}>
    <rect x="4" y="6" width="16" height="12" rx="2" />
  </svg>
);
const EllipseIcon = () => (
  <svg {...iconProps}>
    <ellipse cx="12" cy="12" rx="8" ry="6.5" />
  </svg>
);
const ArrowIcon = () => (
  <svg {...iconProps}>
    <path d="M5 19L19 5M11 5h8v8" />
  </svg>
);
const LineIcon = () => (
  <svg {...iconProps}>
    <path d="M5 19L19 5" />
  </svg>
);
const TextIcon = () => (
  <svg {...iconProps}>
    <path d="M5 6h14M12 6v13M9 19h6" />
  </svg>
);
const EraserIcon = () => (
  <svg {...iconProps}>
    <path d="M20 20H9l-5-5a2 2 0 0 1 0-2.8l8.2-8.2a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L12 20" />
    <path d="M7.5 8.5l8 8" />
  </svg>
);
const GridIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {[6, 12, 18].flatMap((y) => [6, 12, 18].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" />))}
  </svg>
);

const SHEET_TOOLS: ReadonlyArray<{ id: SheetTool; label: string; icon: () => React.ReactNode }> = [
  { id: "selection", label: "Select", icon: SelectIcon },
  { id: "hand", label: "Pan", icon: HandIcon },
  { id: "freedraw", label: "Pen", icon: () => <PenNibIcon size={18} /> },
  { id: "rectangle", label: "Rectangle", icon: RectIcon },
  { id: "ellipse", label: "Ellipse", icon: EllipseIcon },
  { id: "arrow", label: "Arrow", icon: ArrowIcon },
  { id: "line", label: "Line", icon: LineIcon },
  { id: "text", label: "Text", icon: TextIcon },
  { id: "eraser", label: "Eraser", icon: EraserIcon },
];

type ScenePayload = {
  elements: readonly OrderedExcalidrawElement[];
  appState?: { viewBackgroundColor?: string; gridModeEnabled?: boolean };
  files?: BinaryFiles;
};

function readInkTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  const scheme = document.documentElement.dataset.scheme;
  if (scheme === "night") return "dark";
  if (scheme === "paper" || scheme === "saffron") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readInkSurface(): string {
  if (typeof document === "undefined") return "#fcfcfa";
  return getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#fcfcfa";
}

function parseScene(raw?: string): ExcalidrawInitialDataState | undefined {
  const fallbackBg = readInkSurface();
  if (raw === undefined) return { appState: { viewBackgroundColor: fallbackBg } };
  const validated = parseStudyScene(raw);
  if (!validated) return undefined;
  const parsed = validated as unknown as ScenePayload;
  return {
    elements: parsed.elements,
    appState: {
      viewBackgroundColor: parsed.appState?.viewBackgroundColor ?? fallbackBg,
      gridModeEnabled: Boolean(parsed.appState?.gridModeEnabled),
    },
    files: parsed.files,
    scrollToContent: true,
  };
}

function serializeScene(
  elements: readonly OrderedExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
  gridModeEnabled: boolean,
): string {
  const payload: ScenePayload = {
    elements,
    appState: {
      viewBackgroundColor: appState.viewBackgroundColor,
      gridModeEnabled,
    },
    files,
  };
  return JSON.stringify(payload);
}

function isDarkColor(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

const GRID_STEP = 28;

type CanvasProps = {
  scene?: string;
  revision?: string;
  onSceneChange?: (next: string, base: string | undefined, draftId: string) => string | undefined;
  readOnly?: boolean;
  previewHeight?: number;
};

export default function RoughSheetCanvas(props: CanvasProps) {
  const [openedScene] = useState(props.scene);
  const raw = props.readOnly ? props.scene : openedScene;
  const initialData = useMemo(() => parseScene(raw), [raw]);
  if (!initialData) return (
    <div className="bg-surface p-4 font-sans text-sm text-ink">
      <p role="alert">This rough sheet can’t open. Download the original drawing to recover it.</p>
      {!props.readOnly && raw !== undefined &&
        <Button onClick={() => downloadStudyJson("rough-sheet.excalidraw", raw)}>Download drawing</Button>}
    </div>
  );
  return <Canvas {...props} scene={raw} initialData={initialData} />;
}

function Canvas({ scene, revision, onSceneChange, readOnly = false, previewHeight = 220, initialData }:
  CanvasProps & { initialData: ExcalidrawInitialDataState }) {
  const keyboard = useVisibleArea(!readOnly)?.keyboard ?? 0;
  const [theme, setTheme] = useState<"light" | "dark">(readInkTheme);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [activeTool, setActiveTool] = useState<SheetTool>("freedraw");
  const [canvasBg, setCanvasBg] = useState<string>(() => initialData.appState?.viewBackgroundColor ?? readInkSurface());
  const [showGrid, setShowGrid] = useState<boolean>(() => Boolean(initialData.appState?.gridModeEnabled));
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const [bgOpen, setBgOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const bgButtonRef = useRef<HTMLButtonElement>(null);
  const resetButtonRef = useRef<HTMLButtonElement>(null);
  const bgPanelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef(revision);
  const draftId = useRef<string | undefined>(undefined);
  const interacted = useRef(false);
  const saveScene = (next: string) => {
    draftId.current ??= crypto.randomUUID();
    const saved = onChangeRef.current?.(next, baseRef.current, draftId.current);
    if (saved !== undefined) baseRef.current = saved;
  };
  const lastSavedRef = useRef(scene ?? "");
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onSceneChange);
  onChangeRef.current = onSceneChange;

  useEffect(() => {
    const update = () => setTheme(readInkTheme());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", update);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    if (!readOnly && api) {
      api.setActiveTool({ type: "freedraw" });
    }
  }, [api, readOnly]);

  useLayoutEffect(() => {
    const flush = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      if (pendingRef.current !== null) {
        saveScene(pendingRef.current);
        pendingRef.current = null;
      }
    };
    const onHide = () => { if (document.hidden) flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, []);

  useEffect(() => {
    const elements = initialData.elements;
    const node = containerRef.current;
    if (!readOnly || !api || !elements?.length || !node) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        api.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.85 });
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [api, initialData, readOnly]);

  const flushScene = (serialized: string) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = null;
    lastSavedRef.current = serialized;
    saveScene(serialized);
  };

  const selectTool = (tool: SheetTool) => {
    setBgOpen(false);
    setConfirmReset(false);
    setActiveTool(tool);
    api?.setActiveTool({ type: tool });
  };

  const changeBackground = (color: string) => {
    setCanvasBg(color);
    api?.updateScene({ appState: { viewBackgroundColor: color } });
    if (api) {
      const serialized = JSON.stringify({
        elements: api.getSceneElements(),
        appState: { viewBackgroundColor: color, gridModeEnabled: showGrid },
        files: api.getFiles(),
      } satisfies ScenePayload);
      flushScene(serialized);
    }
  };

  const toggleGrid = () => {
    const next = !showGrid;
    showGridRef.current = next;
    setShowGrid(next);
    setBgOpen(false);
    setConfirmReset(false);
    if (api) {
      const serialized = JSON.stringify({
        elements: api.getSceneElements(),
        appState: { viewBackgroundColor: canvasBg, gridModeEnabled: next },
        files: api.getFiles(),
      } satisfies ScenePayload);
      flushScene(serialized);
    }
  };

  const resetCanvas = () => {
    api?.resetScene();
    const bg = canvasBg || readInkSurface();
    api?.updateScene({ appState: { viewBackgroundColor: bg } });
    flushScene(JSON.stringify({ elements: [], appState: { viewBackgroundColor: bg, gridModeEnabled: showGrid }, files: {} }));
    setConfirmReset(false);
    requestAnimationFrame(() => resetButtonRef.current?.focus());
  };

  const handleChange = (
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => {
    if (readOnly || !onChangeRef.current) return;
    if (appState.viewBackgroundColor && appState.viewBackgroundColor !== canvasBg) {
      setCanvasBg(appState.viewBackgroundColor);
    }
    const nextX = appState.scrollX ?? 0;
    const nextY = appState.scrollY ?? 0;
    const nextZoom = appState.zoom?.value ?? 1;
    setViewport((prev) =>
      prev.x === nextX && prev.y === nextY && prev.zoom === nextZoom
        ? prev
        : { x: nextX, y: nextY, zoom: nextZoom },
    );
    const toolType = appState.activeTool?.type;
    if (toolType && SHEET_TOOLS.some((entry) => entry.id === toolType) && toolType !== activeTool) {
      setActiveTool(toolType as SheetTool);
    }
    const serialized = serializeScene(elements, appState, files, showGridRef.current);
    if (!interacted.current) { lastSavedRef.current = serialized; return; }
    if (serialized === lastSavedRef.current) return;
    lastSavedRef.current = serialized;
    pendingRef.current = serialized;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (pendingRef.current !== null && onChangeRef.current) {
        saveScene(pendingRef.current);
        pendingRef.current = null;
      }
    }, 400);
  };

  const effectiveGrid = readOnly ? Boolean(initialData.appState?.gridModeEnabled) : showGrid;
  const effectiveBg = readOnly ? initialData.appState?.viewBackgroundColor ?? readInkSurface() : canvasBg;
  const dotStep = Math.max(12, Math.min(80, GRID_STEP * viewport.zoom));
  const dotRadius = Math.max(1.1, Math.min(2.2, 1.35 * Math.sqrt(viewport.zoom)));
  // Excalidraw's dark theme inverts canvas colours via CSS filter, so flip dot contrast to match what is rendered.
  const visuallyDark = theme === "dark" ? !isDarkColor(effectiveBg) : isDarkColor(effectiveBg);
  const dotColor = visuallyDark ? "rgba(237, 237, 236, 0.28)" : "rgba(23, 24, 26, 0.24)";

  return (
    <div
      ref={containerRef}
      onPointerDownCapture={() => { interacted.current = true; }}
      onKeyDownCapture={() => { interacted.current = true; }}
      onPasteCapture={() => { interacted.current = true; }}
      className={readOnly ? "ink-rough-sheet ink-rough-sheet-preview pointer-events-none relative w-full" : "ink-rough-sheet ink-rough-sheet-editor relative h-full w-full"}
      style={readOnly ? { height: previewHeight } : undefined}
    >
      <Excalidraw
        key={readOnly ? scene ?? "empty" : "editor"}
        excalidrawAPI={setApi}
        initialData={initialData}
        theme={theme}
        gridModeEnabled={false}
        viewModeEnabled={readOnly}
        zenModeEnabled={readOnly}
        onChange={readOnly ? undefined : handleChange}
        UIOptions={{
          canvasActions: {
            changeViewBackgroundColor: false,
            clearCanvas: false,
            export: false,
            loadScene: false,
            saveAsImage: false,
            saveToActiveFile: false,
            toggleTheme: false,
          },
        }}
      />
      {effectiveGrid && (
        <div
          aria-hidden="true"
          data-rough-dot-grid
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            backgroundImage: `radial-gradient(circle, ${dotColor} ${dotRadius}px, transparent ${dotRadius}px)`,
            backgroundSize: `${dotStep}px ${dotStep}px`,
            backgroundPosition: `${(viewport.x * viewport.zoom) % dotStep}px ${(viewport.y * viewport.zoom) % dotStep}px`,
          }}
        />
      )}
      {!readOnly && (
        <div
          className="pointer-events-none absolute right-[max(12px,env(safe-area-inset-right))] left-[max(12px,env(safe-area-inset-left))] z-40 flex flex-col items-center gap-2 overflow-y-auto"
          style={{
            bottom: `calc(${keyboard}px + max(12px, env(safe-area-inset-bottom)))`,
            maxHeight: `calc(100% - ${keyboard}px - max(12px, env(safe-area-inset-bottom)) - 44px - max(20px, env(safe-area-inset-top)))`,
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            if (bgOpen) {
              event.preventDefault();
              event.stopPropagation();
              setBgOpen(false);
              bgButtonRef.current?.focus();
            } else if (confirmReset) {
              event.preventDefault();
              event.stopPropagation();
              setConfirmReset(false);
              resetButtonRef.current?.focus();
            }
          }}
        >
          {bgOpen && (
            <div
              id={bgPanelId}
              role="group"
              aria-label="Canvas background"
              className="pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center justify-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 shadow-[var(--shadow-menu)]"
            >
              {CANVAS_BACKGROUNDS.map(([label, color]) => (
                <Button
                  key={color}
                  aria-label={label}
                  title={label}
                  aria-pressed={canvasBg.toLowerCase() === color.toLowerCase()}
                  className={`${markupSwatchButton} aria-pressed:bg-row-hover aria-pressed:ring-2 aria-pressed:ring-accent`}
                  onClick={() => changeBackground(color)}
                >
                  <MarkupSwatch color={color} />
                </Button>
              ))}
            </div>
          )}
          {confirmReset && (
            <div
              role="group"
              aria-label="Confirm reset canvas"
              className="pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center justify-center gap-2 rounded-[28px] border border-line bg-surface py-1 pr-1.5 pl-4 font-sans text-[13px] text-ink shadow-[var(--shadow-menu)]"
            >
              <span>Reset canvas?</span>
              <Button look="main" className="min-h-11 min-w-11 rounded-full! px-3! text-[13px]" onClick={resetCanvas}>
                Reset
              </Button>
              <Button className="min-h-11 min-w-11 rounded-full! border-0! bg-transparent px-3! text-[13px] hover:bg-row-hover" onClick={() => { setConfirmReset(false); resetButtonRef.current?.focus(); }}>
                Cancel
              </Button>
            </div>
          )}
          <div
            role="group"
            aria-label="Sheet tools"
            className="pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center justify-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 font-sans shadow-[var(--shadow-menu)]"
          >
            {SHEET_TOOLS.map(({ id, label, icon }) => (
              <Button
                key={id}
                aria-label={label}
                title={label}
                aria-pressed={activeTool === id}
                className={toolButton}
                onClick={() => selectTool(id)}
              >
                {icon()}
              </Button>
            ))}
            <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
            <Button
              aria-label="Show grid"
              title="Show grid"
              aria-pressed={showGrid}
              className={toolButton}
              onClick={toggleGrid}
            >
              <GridIcon />
            </Button>
            <Button
              ref={bgButtonRef}
              aria-label="Canvas background"
              title="Canvas background"
              aria-expanded={bgOpen}
              aria-controls={bgPanelId}
              className={markupSwatchButton}
              onClick={() => { setConfirmReset(false); setBgOpen((open) => !open); }}
            >
              <MarkupSwatch color={canvasBg} />
            </Button>
            <Button
              ref={resetButtonRef}
              aria-label="Reset canvas"
              title="Reset canvas"
              aria-expanded={confirmReset}
              className={`${studyPillIconClass} text-ink-muted hover:text-danger`}
              onClick={() => { setBgOpen(false); setConfirmReset((open) => !open); }}
            >
              <TrashIcon size={18} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
