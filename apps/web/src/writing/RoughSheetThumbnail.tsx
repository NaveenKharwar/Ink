import { parseStudyScene } from "@ink/schemas";
import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect, useRef, useState } from "react";
import { roughSheetText } from "./studyPersistence";

type Thumbnail = { image?: Blob; background?: string; grid?: boolean; text?: string[] };
const thumbnails = new Map<string, Promise<Thumbnail>>();
const limit = 24;

function loadThumbnail(key: string, scene: string, maxSize: number, dark: boolean): Promise<Thumbnail> {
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
    const { exportToBlob, getNonDeletedElements, restoreElements } = await import("@excalidraw/excalidraw");
    const elements = restoreElements(parsed.elements as unknown as ExcalidrawElement[], null);
    const settings: Partial<AppState> = { viewBackgroundColor: background, exportBackground: true, exportWithDarkMode: dark };
    const image = await exportToBlob({
      elements: getNonDeletedElements(elements),
      appState: settings,
      files: (parsed.files ?? {}) as BinaryFiles,
      maxWidthOrHeight: maxSize,
      exportPadding: 16,
      mimeType: "image/png",
    });
    return { image, background, grid, text };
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

function schemeFor(media: MediaQueryList) {
  return document.documentElement.dataset.scheme ?? (media.matches ? "night" : "paper");
}

export function RoughSheetThumbnail({ id, revision, scene, height }: {
  id: string;
  revision?: string;
  scene?: string;
  height: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [size, setSize] = useState<{ width: number; height: number; scheme: string }>();
  const [preview, setPreview] = useState<{ url?: string; grid?: boolean; background?: string; text?: string[]; error?: boolean }>();

  useEffect(() => {
    const element = host.current;
    if (!visible || !element) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      const scheme = schemeFor(media);
      setSize((previous) => previous?.width === width && previous.height === height && previous.scheme === scheme
        ? previous : { width, height, scheme });
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(measure, 120); };
    const observer = new ResizeObserver(schedule);
    const theme = new MutationObserver(schedule);
    observer.observe(element);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme"] });
    media.addEventListener("change", schedule);
    measure();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      theme.disconnect();
      media.removeEventListener("change", schedule);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    if (!scene || !size?.width) {
      setPreview(undefined);
      return;
    }
    const { width, height, scheme } = size;
    const key = `${id}:${revision ?? scene}:${width}:${height}:${scheme}`;
    let active = true;
    void loadThumbnail(key, scene, Math.min(768, Math.max(width, height) * 2), scheme === "night").then((result) => {
      if (!active) return;
      const url = result.image && URL.createObjectURL(result.image);
      setPreview({ url, grid: result.grid, background: result.background, text: result.text });
    }, () => {
      if (active) setPreview({ error: true, text: roughSheetText(parseStudyScene(scene)?.elements ?? []) });
    });
    return () => { active = false; };
  }, [id, revision, scene, size, visible]);

  const url = preview?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  return (
    <div ref={host} className="relative w-full overflow-hidden bg-surface" style={{ height, backgroundColor: preview?.background }}>
      {preview?.url &&
        <img src={preview.url} alt="Rough sheet drawing" className="block h-full w-full object-contain" draggable={false} />}
      {!!preview?.text?.length && (
        <ul role="list" aria-label="Rough sheet text" className="sr-only">
          {preview.text.map((text, index) => <li key={index}>{text}</li>)}
        </ul>
      )}
      {preview?.grid && <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,color-mix(in_srgb,var(--ink)_25%,transparent)_1px,transparent_1px)] bg-size-[28px_28px]" />}
      {preview?.error && <p className="m-0 p-4 font-sans text-sm text-ink">Open the rough sheet to view the drawing.</p>}
    </div>
  );
}
