import { parseStudyScene } from "@ink/schemas";
import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { roughSheetText } from "./studyPersistence";
import { fitPreviewGrid, paintRoughGrid, roughGridImage, type PreviewTransform } from "./roughSheetGrid";
import { markForBackground } from "./roughSheetPalette";
import { StudyCard } from "./StudySurface";

type Thumbnail = { image?: Blob; background?: string; grid?: boolean; text?: string[]; transform?: PreviewTransform; renderedBackground?: string };
const thumbnails = new Map<string, Promise<Thumbnail>>();
const limit = 24;

export function clearRoughSheetThumbnails() {
  thumbnails.clear();
}

function loadThumbnail(key: string, scene: string, maxSize: number): Promise<Thumbnail> {
  const existing = thumbnails.get(key);
  if (existing) {
    thumbnails.delete(key);
    thumbnails.set(key, existing);
    return existing;
  }
  const thumbnail = (async () => {
    const parsed = parseStudyScene(scene);
    if (!parsed) throw new Error("Invalid rough sheet");
    const background = parsed.appState?.viewBackgroundColor;
    const grid = parsed.appState?.gridModeEnabled;
    const text = roughSheetText(parsed.elements);
    if (!parsed.elements.some((element) => !element.isDeleted)) return { background, grid, text };
    const { exportToCanvas, getCommonBounds, getNonDeletedElements, restoreElements } = await import("@excalidraw/excalidraw");
    const elements = getNonDeletedElements(restoreElements(parsed.elements as unknown as ExcalidrawElement[], null));
    const frames = new Set(elements.filter((element) => element.type === "frame").map((element) => element.id));
    const rootElements = elements.filter((element) => frames.has(element.id) || !element.frameId || !frames.has(element.frameId));
    const [, , maxX, maxY] = getCommonBounds(rootElements);
    const padding = 16;
    let transform: PreviewTransform | undefined;
    const settings: Partial<AppState> = { viewBackgroundColor: background, exportBackground: true, exportWithDarkMode: false };
    const canvas = await exportToCanvas({
      elements,
      appState: settings,
      files: (parsed.files ?? {}) as BinaryFiles,
      exportPadding: padding,
      getDimensions(width: number, height: number) {
        const scale = Math.min(1, maxSize / Math.max(width, height));
        const rasterWidth = Math.max(1, Math.trunc(width * scale));
        const rasterHeight = Math.max(1, Math.trunc(height * scale));
        // Export fits the root elements, with optional frame labels above them.
        // Its actual dimensions include padding on both sides and the label space.
        transform = {
          x: (width - maxX - padding) * scale,
          y: (height - maxY - padding) * scale,
          scale, width: rasterWidth, height: rasterHeight,
        };
        return { width: rasterWidth, height: rasterHeight, scale };
      },
    });
    const pixel = canvas.getContext("2d")?.getImageData(0, 0, 1, 1).data;
    const renderedBackground = pixel ? `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})` : undefined;
    const image = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob: Blob | null) => blob ? resolve(blob) : reject(new Error("Could not render rough sheet")), "image/png");
    });
    return { image, background, renderedBackground, grid, text, transform };
  })().catch((error: unknown) => {
    if (thumbnails.get(key) === thumbnail) thumbnails.delete(key);
    throw error;
  });
  thumbnails.set(key, thumbnail);
  if (thumbnails.size > limit) {
    const oldest = thumbnails.keys().next().value;
    if (oldest !== undefined) thumbnails.delete(oldest);
  }
  return thumbnail;
}

export function RoughSheetThumbnail({ id, revision, scene, height, onBackgroundChange }: {
  id: string;
  revision?: string;
  scene?: string;
  height: number;
  onBackgroundChange?: (background: string | undefined) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [preview, setPreview] = useState<Omit<Thumbnail, "image"> & { url?: string; error?: boolean }>();

  useEffect(() => {
    const element = host.current;
    if (!visible || !element) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((previous) => previous?.width === width && previous.height === height
        ? previous : { width, height });
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(measure, 120); };
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    measure();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    if (!scene || !size?.width) {
      setPreview(undefined);
      return;
    }
    const { width, height } = size;
    const key = `${id}:${revision ?? scene}:${width}:${height}`;
    let active = true;
    void loadThumbnail(key, scene, Math.min(768, Math.max(width, height) * 2)).then((result) => {
      if (!active) return;
      const url = result.image && URL.createObjectURL(result.image);
      const { image: _image, ...metadata } = result;
      setPreview({ url, ...metadata });
    }, () => {
      if (active) setPreview({ error: true, text: roughSheetText(parseStudyScene(scene)?.elements ?? []) });
    });
    return () => { active = false; };
  }, [id, revision, scene, size, visible]);

  const url = preview?.url;
  const background = preview?.background;
  useLayoutEffect(() => { onBackgroundChange?.(background); }, [background, onBackgroundChange]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  useLayoutEffect(() => {
    const element = host.current;
    const grid = overlay.current;
    if (!element || !grid || !visible) return;
    const paint = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height) return;
      paintRoughGrid(grid, preview?.transform
        ? fitPreviewGrid(preview.transform, width, height)
        : { x: 0, y: 0, scale: 1 });
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(element);
    return () => observer.disconnect();
  }, [preview, visible]);

  return (
    <div ref={host} data-resize-preview className="relative w-full overflow-hidden bg-surface" style={{ height, backgroundColor: preview?.renderedBackground ?? preview?.background }}>
      {preview?.url &&
        <img src={preview.url} alt="Rough sheet drawing" className="block h-full w-full object-contain" draggable={false} />}
      {!!preview?.text?.length && (
        <ul aria-label="Rough sheet text" className="sr-only">
          {preview.text.map((text, index) => <li key={index}>{text}</li>)}
        </ul>
      )}
      {preview?.grid && <div ref={overlay} data-rough-dot-grid aria-hidden="true" className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: roughGridImage(preview.background ?? "#fcfcfa") }} />}
      {preview?.error && <p className="m-0 p-4 font-sans text-sm text-ink">Open the rough sheet to view the drawing.</p>}
    </div>
  );
}

export function RoughSheetCard({ thumbnailId, scene, revision, ...card }: Omit<ComponentProps<typeof StudyCard>, "children" | "gripPalette"> & {
  thumbnailId: string;
  scene?: string;
  revision?: string;
}) {
  const [background, setBackground] = useState<string>();
  return <StudyCard {...card} removeKind="rough" gripPalette={background ? { background, mark: markForBackground(background) } : undefined}>
    <RoughSheetThumbnail id={thumbnailId} height={card.size.height} scene={scene} revision={revision} onBackgroundChange={setBackground} />
  </StudyCard>;
}
