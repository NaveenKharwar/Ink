import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { loadPdfRuntime } from "./pdfRuntime";
import { Loader } from "../ui/Loader";
import "./pdfTextLayer.css";

type PdfState = { status: "loading" } | { status: "error" } | { status: "ready"; document: PDFDocumentProxy };

function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, viewport: ReturnType<PDFPageProxy["getViewport"]>, scale = 1) {
  canvas.width = Math.ceil(viewport.width * scale);
  canvas.height = Math.ceil(viewport.height * scale);
  return page.render({ canvas, viewport, transform: [scale, 0, 0, scale, 0, 0] });
}

export async function createPdfThumbnail(file: Blob, signal: AbortSignal, maxSize = 320) {
  const [{ getDocument }, data] = await Promise.all([loadPdfRuntime(), file.arrayBuffer()]);
  signal.throwIfAborted();
  const loading = getDocument({ data, enableXfa: false });
  const destroy = () => loading.destroy().catch(() => undefined);
  const abort = () => void destroy();
  signal.addEventListener("abort", abort, { once: true });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    signal.throwIfAborted();
    const viewport = page.getViewport({ scale: 1 });
    const rawScale = maxSize / Math.max(viewport.width, viewport.height);
    const maxDimScale = Math.min(8192 / Math.max(viewport.width, 1), 8192 / Math.max(viewport.height, 1));
    const maxAreaScale = Math.sqrt(8_000_000 / Math.max(viewport.width * viewport.height, 1));
    const scale = Math.min(rawScale, maxDimScale, maxAreaScale);
    const canvas = document.createElement("canvas");
    await drawPage(page, canvas, page.getViewport({ scale })).promise;
    signal.throwIfAborted();
    return canvas.toDataURL("image/webp", 0.85);
  } finally {
    signal.removeEventListener("abort", abort);
    if (!signal.aborted) await destroy();
  }
}

export function usePdf(source: string | Blob): PdfState {
  const [result, setResult] = useState<{ source: string | Blob; state: PdfState }>();
  useEffect(() => {
    if (!source) return;
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    void (async () => {
      const [{ getDocument }, input] = await Promise.all([
        loadPdfRuntime(),
        typeof source === "string" ? { url: source } : source.arrayBuffer().then((data) => ({ data })),
      ]);
      if (!active) return;
      task = getDocument({ ...input, enableXfa: false });
      const document = await task.promise;
      if (active) setResult({ source, state: { status: "ready", document } });
    })().catch(() => {
      if (active) setResult({ source, state: { status: "error" } });
    });
    return () => { active = false; void task?.destroy().catch(() => undefined); };
  }, [source]);
  return result?.source === source ? result.state : { status: "loading" };
}

export function PdfPage({ document: pdf, number, overlay, selectable = true, active = true, resizing = false }: { document: PDFDocumentProxy; number: number; overlay?: ReactNode; selectable?: boolean; active?: boolean; resizing?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textHost = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [renderedPage, setRenderedPage] = useState<{ pdf: PDFDocumentProxy; number: number } | null>(null);
  const [failedSize, setFailedSize] = useState<string | null>(null);
  const [layout, setLayout] = useState<{ page: PDFPageProxy; viewport: ReturnType<PDFPageProxy["getViewport"]> }>();
  const key = `${number}:${width}`;
  const painted = useRef<{ pdf: PDFDocumentProxy; key: string } | undefined>(undefined);

  useEffect(() => {
    const element = frame.current;
    if (!element || !active || resizing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setWidth(element.clientWidth), 120);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [active, resizing]);

  useEffect(() => {
    const host = textHost.current;
    if (!layout || !host || !active || resizing) return;
    let live = true;
    let cancel: (() => void) | undefined;
    void loadPdfRuntime().then(async ({ TextLayer }) => {
      if (!live) return;
      const layer = document.createElement("div");
      layer.className = "pdf-text-layer";
      layer.style.setProperty("--total-scale-factor", String(layout.viewport.scale * layout.page.userUnit));
      const text = new TextLayer({ textContentSource: layout.page.streamTextContent(), container: layer, viewport: layout.viewport });
      cancel = () => text.cancel();
      await text.render();
      if (live) host.replaceChildren(layer);
    }).catch(() => undefined);
    return () => {
      live = false;
      cancel?.();
      host.replaceChildren();
    };
  }, [layout, active, resizing]);

  useEffect(() => {
    if (!width || !active || resizing || frame.current?.clientWidth !== width || (painted.current?.pdf === pdf && painted.current.key === key)) return;
    let live = true;
    let cancelRender: (() => void) | undefined;
    void (async () => {
      try {
        const page = await pdf.getPage(number);
        const target = canvas.current;
        if (!live || !target) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        const scale = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(viewport.width, viewport.height), Math.sqrt(8_000_000 / (viewport.width * viewport.height)));
        // Keep the current page visible until its resized render is ready.
        const buffer = document.createElement("canvas");
        const task = drawPage(page, buffer, viewport, scale);
        cancelRender = () => task.cancel();
        await task.promise;
        if (!live) return;
        const context = target.getContext("2d");
        if (!context) { setFailedSize(key); return; }
        target.width = buffer.width;
        target.height = buffer.height;
        context.drawImage(buffer, 0, 0);
        painted.current = { pdf, key };
        setRenderedPage({ pdf, number });
        setFailedSize(null);
        setLayout({ page, viewport });
      } catch {
        if (live) setFailedSize(key);
      }
    })();
    return () => { live = false; cancelRender?.(); };
  }, [pdf, key, number, width, active, resizing]);

  const ready = renderedPage?.pdf === pdf && renderedPage.number === number;
  const failed = !ready && failedSize === key;
  return <div ref={frame} className="relative w-full">
    {!ready && !failed && <Loader label={`Loading page ${number}`} delayMs={200} className="absolute inset-0 z-10 items-center justify-center" />}
    {failed && <p role="alert" className="p-4 text-sm text-ink">This page couldn’t be displayed.</p>}
    <div className={`relative overflow-hidden ${ready ? "" : "invisible"}`}>
      <canvas ref={canvas} role="img" aria-label={`Page ${number}`} className="block h-auto w-full bg-white" />
      <div ref={textHost} className={`absolute inset-0 ${selectable ? "select-text" : "pointer-events-none select-none"}`}
        data-pdf-text-selectable={selectable} />
      {ready && overlay}
    </div>
  </div>;
}
