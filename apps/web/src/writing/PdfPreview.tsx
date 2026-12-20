import { useEffect, useRef, useState, type ReactNode } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { Loader } from "../ui/Loader";

GlobalWorkerOptions.workerSrc = worker;

type PdfState = { status: "loading" } | { status: "error" } | { status: "ready"; document: PDFDocumentProxy };

function openPdf(input: { url: string } | { data: ArrayBuffer }) {
  return getDocument({ ...input, enableXfa: false });
}

function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, viewport: ReturnType<PDFPageProxy["getViewport"]>, scale = 1) {
  canvas.width = Math.ceil(viewport.width * scale);
  canvas.height = Math.ceil(viewport.height * scale);
  return page.render({ canvas, viewport, transform: [scale, 0, 0, scale, 0, 0] });
}

export async function createPdfThumbnail(file: Blob, signal: AbortSignal) {
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const loading = openPdf({ data });
  const destroy = () => loading.destroy().catch(() => undefined);
  const abort = () => void destroy();
  signal.addEventListener("abort", abort, { once: true });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    signal.throwIfAborted();
    const viewport = page.getViewport({ scale: 1 });
    const canvas = document.createElement("canvas");
    await drawPage(page, canvas, page.getViewport({ scale: 320 / Math.max(viewport.width, viewport.height) })).promise;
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
    let task: ReturnType<typeof getDocument> | undefined;
    void (async () => {
      const input = typeof source === "string" ? { url: source } : { data: await source.arrayBuffer() };
      if (!active) return;
      task = openPdf(input);
      const document = await task.promise;
      if (active) setResult({ source, state: { status: "ready", document } });
    })().catch(() => {
      if (active) setResult({ source, state: { status: "error" } });
    });
    return () => { active = false; void task?.destroy().catch(() => undefined); };
  }, [source]);
  return result?.source === source ? result.state : { status: "loading" };
}

export function PdfPage({ document: pdf, number, overlay }: { document: PDFDocumentProxy; number: number; overlay?: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [renderedPage, setRenderedPage] = useState<number | null>(null);
  const [failedSize, setFailedSize] = useState<string | null>(null);
  const [pageText, setPageText] = useState<{ number: number; text: string } | null>(null);
  const key = `${number}:${width}`;

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    void pdf.getPage(number).then((page) => page.getTextContent()).then((content) => {
      if (!active) return;
      const text = content.items.map((item) => "str" in item ? item.str : "").filter(Boolean).join(" ");
      setPageText({ number, text });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [pdf, number]);

  useEffect(() => {
    if (!width) return;
    let active = true;
    let cancelRender: (() => void) | undefined;
    void (async () => {
      try {
        const page = await pdf.getPage(number);
        const target = canvas.current;
        if (!active || !target) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        const scale = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(viewport.width, viewport.height), Math.sqrt(8_000_000 / (viewport.width * viewport.height)));
        // Keep the current page visible until its resized render is ready.
        const buffer = document.createElement("canvas");
        const task = drawPage(page, buffer, viewport, scale);
        cancelRender = () => task.cancel();
        await task.promise;
        if (!active) return;
        const context = target.getContext("2d");
        if (!context) { setFailedSize(key); return; }
        target.width = buffer.width;
        target.height = buffer.height;
        context.drawImage(buffer, 0, 0);
        setRenderedPage(number);
        setFailedSize(null);
      } catch {
        if (active) setFailedSize(key);
      }
    })();
    return () => { active = false; cancelRender?.(); };
  }, [pdf, key, number, width]);

  const ready = renderedPage === number;
  const failed = !ready && failedSize === key;
  return <div ref={frame} className="relative w-full">
    {!ready && !failed && <Loader label={`Loading page ${number}`} delayMs={200} className="absolute inset-0 z-10 items-center justify-center" />}
    {failed && <p role="alert" className="p-4 text-sm text-ink">This page couldn’t be displayed.</p>}
    <div className={`relative ${ready ? "" : "invisible"}`}>
      <canvas ref={canvas} role="img" aria-label={`Page ${number}`} className="block h-auto w-full bg-white" />
      {ready && overlay}
    </div>
    {ready && pageText?.number === number && pageText.text && <p className="sr-only">{pageText.text}</p>}
  </div>;
}
