import { parseStudyScene } from "@ink/schemas";
import { downloadStudyJson } from "./StudyRecovery";
import { Excalidraw, newElementWith, sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./roughSheetTheme.css";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { Button } from "../ui/Button";
import { useVisibleArea } from "../lib/visibleArea";
import { TrashIcon } from "../ui/TrashIcon";
import { PenNibIcon } from "./icons";
import { markupSwatchButton, pressedSwatch } from "./MarkupControls";
import { studyPillIconClass } from "./StudySurface";
import { roughSheetText } from "./studyPersistence";
import { paintRoughGrid, roughGridImage } from "./roughSheetGrid";

type SheetTool = "selection" | "hand" | "freedraw" | "rectangle" | "ellipse" | "arrow" | "line" | "text" | "eraser";

const CANVAS_BACKGROUNDS = [
  ["Paper", "#fcfcfa"],
  ["Stone", "#ebebe7"],
  ["Saffron", "#fffaf0"],
  ["Warm cream", "#f4e2bd"],
  ["Night", "#1c1a17"],
] as const;

const DARK_MARK = "#1c1a17";
const LIGHT_MARK = "#fcfcfa";

function markForBackground(background: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(background)?.[1];
  if (!hex) return DARK_MARK;
  const red = parseInt(hex.slice(0, 2), 16);
  const green = parseInt(hex.slice(2, 4), 16);
  const blue = parseInt(hex.slice(4, 6), 16);
  return red * 0.2126 + green * 0.7152 + blue * 0.0722 < 128 ? LIGHT_MARK : DARK_MARK;
}

function CanvasColorSwatch({ background }: { background: string }) {
  return <span aria-hidden="true" className="relative block size-7 rounded-full border border-line-strong" style={{ backgroundColor: background }}>
    <span className="absolute right-1 bottom-1 size-2.5 rounded-full" style={{ backgroundColor: markForBackground(background) }} />
  </span>;
}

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
  if (raw === undefined) return { appState: { viewBackgroundColor: fallbackBg, currentItemStrokeColor: markForBackground(fallbackBg), gridModeEnabled: true } };
  const validated = parseStudyScene(raw);
  if (!validated) return undefined;
  const parsed = validated as unknown as ScenePayload;
  return {
    elements: parsed.elements,
    appState: {
      viewBackgroundColor: parsed.appState?.viewBackgroundColor ?? fallbackBg,
      currentItemStrokeColor: markForBackground(parsed.appState?.viewBackgroundColor ?? fallbackBg),
      gridModeEnabled: parsed.appState?.gridModeEnabled ?? true,
    },
    files: parsed.files,
    scrollToContent: true,
  };
}

export type RoughSheetEscape = (target: EventTarget | null) => "handled" | "delegate" | undefined;

export type RoughSheetPalette = { background: string; mark: string };

type CanvasProps = {
  escapeRef?: Ref<RoughSheetEscape>;
  scene?: string;
  revision?: string;
  onPaletteChange?: (palette: RoughSheetPalette) => void;
  onSceneChange?: (next: string, base: string | undefined, draftId: string) => string | undefined;
};

export default function RoughSheetCanvas(props: CanvasProps) {
  const [raw] = useState(props.scene);
  const initialData = useMemo(() => parseScene(raw), [raw]);
  if (!initialData) return (
    <div className="bg-surface p-4 font-sans text-sm text-ink">
      <p role="alert">This rough sheet can’t open. Download the original drawing to recover it.</p>
      {raw !== undefined &&
        <Button onClick={() => downloadStudyJson("rough-sheet.excalidraw", raw)}>Download drawing</Button>}
    </div>
  );
  return <Canvas {...props} scene={raw} initialData={initialData} />;
}

function Canvas({ scene, revision, onSceneChange, initialData, escapeRef, onPaletteChange }:
  CanvasProps & { initialData: ExcalidrawInitialDataState }) {
  const keyboard = useVisibleArea(true)?.keyboard ?? 0;
  const [theme, setTheme] = useState<"light" | "dark">(readInkTheme);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [activeTool, setActiveTool] = useState<SheetTool>("freedraw");
  const [textReady, setTextReady] = useState(false);
  const [canvasBg, setCanvasBg] = useState<string>(() => initialData.appState?.viewBackgroundColor ?? readInkSurface());
  const [showGrid, setShowGrid] = useState<boolean>(() => Boolean(initialData.appState?.gridModeEnabled));
  useLayoutEffect(() => {
    onPaletteChange?.({ background: canvasBg, mark: markForBackground(canvasBg) });
  }, [canvasBg, onPaletteChange]);
  const viewport = useRef<Pick<AppState, "scrollX" | "scrollY" | "offsetLeft" | "offsetTop" | "zoom"> | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const gridFrame = useRef(0);
  const paintGrid = () => {
    if (!grid.current || gridFrame.current) return;
    gridFrame.current = requestAnimationFrame(() => {
      gridFrame.current = 0;
      const element = grid.current;
      const state = viewport.current;
      if (!element || !state) return;
      const { x, y } = sceneCoordsToViewportCoords({ sceneX: 0, sceneY: 0 }, state);
      const bounds = element.getBoundingClientRect();
      paintRoughGrid(element, { x: x - bounds.left, y: y - bounds.top, scale: state.zoom.value });
    });
  };
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const [bgOpen, setBgOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const bgButtonRef = useRef<HTMLButtonElement>(null);
  const resetButtonRef = useRef<HTMLButtonElement>(null);
  const bgPanelId = useId();
  const resetPanelId = useId();
  const helpId = useId();
  const root = useRef<HTMLDivElement>(null);
  const resetCancel = useRef<HTMLButtonElement>(null);
  const bgPanel = useRef<HTMLDivElement>(null);
  const [textElements, setTextElements] = useState(() => roughSheetText(initialData.elements ?? []));
  const [announcement, setAnnouncement] = useState("");

  const baseRef = useRef(revision);
  const draftId = useRef<string | undefined>(undefined);
  const interacted = useRef(false);
  const saveScene = (next: string) => {
    draftId.current ??= crypto.randomUUID();
    const saved = onChangeRef.current?.(next, baseRef.current, draftId.current);
    if (saved !== undefined) baseRef.current = saved;
  };
  const lastSavedRef = useRef(scene ?? "");
  const pendingRef = useRef<ScenePayload | null>(null);
  const previous = useRef<{
    elements: ReadonlyArray<Pick<OrderedExcalidrawElement, "id" | "version" | "versionNonce" | "isDeleted">>;
    files: BinaryFiles;
    background: string;
    grid: boolean;
  } | undefined>(undefined);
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
    if (!api) return;
    api.setActiveTool({ type: "freedraw" });
    let active = true;
    // Wait for the default drawing font before Excalidraw measures the first text element.
    void document.fonts.load("20px Excalifont").catch(() => []).then(() => {
      if (!active) return;
      setTextReady(true);
    });
    return () => { active = false; };
  }, [api]);

  const flush = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) return;
    if (root.current?.isConnected) setTextElements(roughSheetText(pending.elements));
    const serialized = JSON.stringify(pending);
    if (serialized === lastSavedRef.current) return;
    lastSavedRef.current = serialized;
    saveScene(serialized);
  };

  useLayoutEffect(() => {
    const onHide = () => { if (document.hidden) flush(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      cancelAnimationFrame(gridFrame.current);
      gridFrame.current = 0;
      flush();
    };
  }, []);

  useLayoutEffect(() => {
    if (!showGrid || !api || !root.current) return;
    viewport.current = api.getAppState();
    paintGrid();
    const observer = new ResizeObserver(paintGrid);
    observer.observe(root.current);
    const unsubscribe = api.onScrollChange((scrollX, scrollY, zoom) => {
      const { offsetLeft, offsetTop } = api.getAppState();
      viewport.current = { scrollX, scrollY, zoom, offsetLeft, offsetTop };
      paintGrid();
    });
    window.addEventListener("resize", paintGrid);
    return () => {
      observer.disconnect();
      unsubscribe();
      window.removeEventListener("resize", paintGrid);
    };
  }, [showGrid, api]);

  const queueScene = (elements: readonly OrderedExcalidrawElement[], background: string, files: BinaryFiles) => {
    const saved = previous.current;
    const gridEnabled = showGridRef.current;
    const sameFiles = saved?.files === files || (saved !== undefined &&
      Object.keys(saved.files).length === Object.keys(files).length &&
      Object.entries(files).every(([id, file]) => file.dataURL === saved.files[id]?.dataURL));
    if (saved && saved.grid === gridEnabled && saved.background === background && sameFiles &&
        elements.length === saved.elements.length && elements.every((element, index) => {
          const last = saved.elements[index];
          return last?.id === element.id && last.version === element.version &&
            last.versionNonce === element.versionNonce && last.isDeleted === element.isDeleted;
        })) return;
    previous.current = {
      elements: elements.map(({ id, version, versionNonce, isDeleted }) => ({ id, version, versionNonce, isDeleted })),
      files,
      background,
      grid: gridEnabled,
    };
    if (!interacted.current) return;
    pendingRef.current = { elements, files, appState: { viewBackgroundColor: background, gridModeEnabled: gridEnabled } };
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, 400);
  };

  const dismissReset = () => {
    setConfirmReset(false);
    resetButtonRef.current?.focus({ preventScroll: true });
  };

  useImperativeHandle(escapeRef, () => (target) => {
    if (confirmReset) {
      dismissReset();
      return "handled";
    }
    if (bgOpen) {
      setBgOpen(false);
      bgButtonRef.current?.focus({ preventScroll: true });
      return "handled";
    }
    const state = api?.getAppState();
    if (target instanceof Element && target.closest(".excalidraw") && state && (
      target.matches("textarea, input, [contenteditable=true]") || state.editingTextElement ||
      state.editingLinearElement || state.multiElement || state.newElement || state.croppingElementId ||
      state.openDialog || state.openPopup || Object.values(state.selectedElementIds).some(Boolean)
    )) return "delegate";
    return undefined;
  }, [api, bgOpen, confirmReset]);

  useLayoutEffect(() => {
    if (bgOpen) (bgPanel.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      ?? bgPanel.current?.querySelector("button"))?.focus({ preventScroll: true });
  }, [bgOpen]);

  useLayoutEffect(() => {
    if (confirmReset) resetCancel.current?.focus({ preventScroll: true });
  }, [confirmReset]);

  useLayoutEffect(() => {
    const canvas = root.current?.querySelector(".excalidraw-container");
    if (!canvas) return;
    canvas.setAttribute("role", "region");
    canvas.setAttribute("aria-label", "Rough sheet canvas");
    canvas.setAttribute("aria-describedby", helpId);
  }, [api, helpId]);

  const selectTool = (tool: SheetTool) => {
    setBgOpen(false);
    setConfirmReset(false);
    setActiveTool(tool);
    api?.setActiveTool({ type: tool });
  };

  const changeBackground = (color: string) => {
    if (!api) return;
    interacted.current = true;
    const previousMark = markForBackground(api.getAppState().viewBackgroundColor);
    const nextMark = markForBackground(color);
    const elements = api.getSceneElementsIncludingDeleted().map((element) =>
      !element.isDeleted && element.strokeColor.toLowerCase() === previousMark && previousMark !== nextMark
        ? newElementWith(element, { strokeColor: nextMark })
        : element
    );
    api.updateScene({
      elements,
      appState: { viewBackgroundColor: color, currentItemStrokeColor: nextMark },
    });
    queueScene(elements, color, api.getFiles());
  };

  const toggleGrid = () => {
    interacted.current = true;
    const next = !showGrid;
    showGridRef.current = next;
    setShowGrid(next);
    setBgOpen(false);
    setConfirmReset(false);
    if (api) queueScene(api.getSceneElementsIncludingDeleted(), canvasBg, api.getFiles());
  };

  const resetCanvas = () => {
    interacted.current = true;
    api?.resetScene();
    const bg = canvasBg || readInkSurface();
    api?.updateScene({ appState: { viewBackgroundColor: bg, currentItemStrokeColor: markForBackground(bg) } });
    queueScene([], bg, {});
    setConfirmReset(false);
    setAnnouncement("Canvas reset.");
    requestAnimationFrame(() => resetButtonRef.current?.focus());
  };

  const handleChange = (
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => {
    const background = appState.viewBackgroundColor || canvasBg;
    if (background !== canvasBg) setCanvasBg(background);
    const last = viewport.current;
    if (!last || last.scrollX !== appState.scrollX || last.scrollY !== appState.scrollY ||
        last.offsetLeft !== appState.offsetLeft || last.offsetTop !== appState.offsetTop || last.zoom.value !== appState.zoom.value) {
      viewport.current = {
        scrollX: appState.scrollX, scrollY: appState.scrollY,
        offsetLeft: appState.offsetLeft, offsetTop: appState.offsetTop, zoom: appState.zoom,
      };
      paintGrid();
    }
    const toolType = appState.activeTool?.type;
    if (toolType && SHEET_TOOLS.some((entry) => entry.id === toolType) && toolType !== activeTool) {
      setActiveTool(toolType as SheetTool);
    }
    queueScene(elements, background, files);
  };

  const fitTextInput = (input: HTMLTextAreaElement) => {
    if (input.dataset.type !== "wysiwyg" || input.style.whiteSpace !== "pre") return;
    const measure = () => {
      if (!input.isConnected || !root.current) return;
      input.style.minWidth = "";
      const zoom = api?.getAppState().zoom.value ?? 1;
      const bounds = root.current.getBoundingClientRect();
      const remaining = Math.max(input.clientWidth, (bounds.right - input.getBoundingClientRect().left - 8) / zoom);
      input.style.setProperty("--ink-text-max-width", `${remaining}px`);
      input.dataset.inkAutoText = "true";
      if (!CSS.supports("field-sizing", "content")) {
        input.style.minWidth = `${Math.min(remaining, input.scrollWidth + 2)}px`;
      }
    };
    requestAnimationFrame(measure);
    if (document.fonts.status === "loading") void document.fonts.ready.then(() => requestAnimationFrame(measure));
  };
  useEffect(() => {
    const onFonts = () => {
      const input = root.current?.querySelector<HTMLTextAreaElement>("textarea[data-type=wysiwyg]");
      if (input) fitTextInput(input);
    };
    document.fonts.addEventListener("loadingdone", onFonts);
    return () => document.fonts.removeEventListener("loadingdone", onFonts);
  }, [api]);

  const gridImage = roughGridImage(canvasBg);

  return (
    <div
      ref={root}
      onPointerDownCapture={() => { interacted.current = true; }}
      onKeyDownCapture={(event) => {
        interacted.current = true;
        if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey &&
            event.target instanceof HTMLTextAreaElement && event.target.dataset.type === "wysiwyg") {
          event.stopPropagation();
        }
      }}
      onInputCapture={(event) => {
        if (event.target instanceof HTMLTextAreaElement) fitTextInput(event.target);
      }}
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLTextAreaElement && event.target.dataset.type === "wysiwyg") {
          event.target.setAttribute("aria-label", "Edit rough sheet text");
          fitTextInput(event.target);
        }
      }}
      onPasteCapture={() => { interacted.current = true; }}
      className="ink-rough-sheet ink-rough-sheet-editor relative h-full w-full"
    >
      <p id={helpId} className="sr-only">Use Tab to reach the sheet tools. In a text box, Escape finishes editing.</p>
      <span role="status" className="sr-only">{announcement}</span>
      {textElements.length > 0 && (
        <ul role="list" aria-label="Rough sheet text" className="sr-only">
          {textElements.map((text, index) => <li key={index}>{text}</li>)}
        </ul>
      )}
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData}
        theme={theme}
        gridModeEnabled={false}
        onChange={handleChange}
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
      {showGrid && (
        <div
          aria-hidden="true"
          ref={grid}
          data-rough-dot-grid
          className="pointer-events-none absolute inset-0 z-[2]"
          style={{
            backgroundImage: gridImage,
            backgroundSize: "112px 112px, 28px 28px",
            backgroundPosition: "-56px -56px, -14px -14px",
          }}
        />
      )}
      <div
        className="pointer-events-none absolute right-[max(12px,env(safe-area-inset-right))] left-[max(12px,env(safe-area-inset-left))] z-40 flex flex-col items-center gap-2 overflow-y-auto"
        style={{
          bottom: `calc(${keyboard}px + max(12px, env(safe-area-inset-bottom)))`,
          maxHeight: `calc(100% - ${keyboard}px - max(12px, env(safe-area-inset-bottom)) - 44px - max(20px, env(safe-area-inset-top)))`,
        }}
      >
        {bgOpen && (
          <div
            id={bgPanelId}
            ref={bgPanel}
            role="group"
            aria-label="Canvas background"
            className="pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center justify-center gap-0.5 rounded-[28px] border border-line bg-surface p-1 shadow-[var(--shadow-menu)]"
          >
            {CANVAS_BACKGROUNDS.map(([label, color]) => (
              <Button
                key={color}
                aria-label={`${label} background with ${markForBackground(color) === LIGHT_MARK ? "light" : "dark"} marks`}
                title={`${label} background`}
                aria-pressed={canvasBg.toLowerCase() === color.toLowerCase()}
                className={`${markupSwatchButton} ${pressedSwatch}`}
                onClick={() => changeBackground(color)}
              >
                <CanvasColorSwatch background={color} />
              </Button>
            ))}
          </div>
        )}
        {confirmReset && (
          <div
            id={resetPanelId}
            role="group"
            aria-label="Confirm reset canvas"
            className="pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center justify-center gap-2 rounded-[28px] border border-line bg-surface py-1 pr-1.5 pl-4 font-sans text-[13px] text-ink shadow-[var(--shadow-menu)]"
          >
            <span>Reset canvas?</span>
            <Button look="main" className="min-h-11 min-w-11 rounded-full! px-3! text-[13px]" onClick={resetCanvas}>
              Reset
            </Button>
            <Button ref={resetCancel} className="min-h-11 min-w-11 rounded-full! border-0! bg-transparent px-3! text-[13px] hover:bg-row-hover" onClick={dismissReset}>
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
              title={id === "text" && !textReady ? "Loading text tool" : label}
              disabled={id === "text" && !textReady}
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
            aria-controls={bgOpen ? bgPanelId : undefined}
            className={markupSwatchButton}
            onClick={() => { setConfirmReset(false); setBgOpen((open) => !open); }}
          >
            <CanvasColorSwatch background={canvasBg} />
          </Button>
          <Button
            ref={resetButtonRef}
            aria-label="Reset canvas"
            title="Reset canvas"
            aria-expanded={confirmReset}
            aria-controls={confirmReset ? resetPanelId : undefined}
            className={`${studyPillIconClass} text-ink-muted hover:text-danger`}
            onClick={() => { setBgOpen(false); setConfirmReset((open) => !open); }}
          >
            <TrashIcon size={18} />
          </Button>
        </div>
      </div>
    </div>
  );
}
