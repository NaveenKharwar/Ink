import { useEffect, useMemo } from "react";
import { getCachedPdf, watchPdfInvalidation } from "../lib/pdfCache";
import { forgetPdfThumbnail, pdfThumbnailLimit, readPdfThumbnails, savePdfThumbnail } from "../lib/pdfThumbnailStorage";
import { createPdfThumbnail } from "./PdfPreview";

function createCache(writer: string) {
  const images = new Map<string, string>();
  const loading = new Map<string, { controller: AbortController; image: Promise<string> }>();
  let saved: ReturnType<typeof readPdfThumbnails> | undefined;

  const remember = (id: string, image: string) => {
    images.delete(id);
    images.set(id, image);
    const oldest = images.keys().next();
    if (images.size > pdfThumbnailLimit && !oldest.done) images.delete(oldest.value);
  };

  const loadImage = async (id: string, signal: AbortSignal, file?: Blob) => {
    const snapshot = saved ??= readPdfThumbnails(writer).catch(() => []);
    const fromDisk = (await snapshot).find((thumbnail) => thumbnail.id === id);
    signal.throwIfAborted();
    if (fromDisk) return fromDisk.source;
    const source = await createPdfThumbnail(file ?? await getCachedPdf(writer, id, signal), signal);
    await savePdfThumbnail(writer, { id, source }, signal).catch(() => undefined);
    if (saved === snapshot) saved = undefined;
    return source;
  };

  return {
    peek: (id: string) => images.get(id),
    load(id: string, file?: Blob) {
      const cached = images.get(id);
      if (cached) {
        remember(id, cached);
        return Promise.resolve(cached);
      }
      const pending = loading.get(id);
      if (pending) return pending.image;
      const controller = new AbortController();
      const { signal } = controller;
      const image = loadImage(id, signal, file)
        .then((source) => {
          signal.throwIfAborted();
          remember(id, source);
          return source;
        })
        .finally(() => {
          if (loading.get(id)?.controller === controller) loading.delete(id);
        });
      loading.set(id, { controller, image });
      return image;
    },
    async forget(id: string) {
      loading.get(id)?.controller.abort();
      loading.delete(id);
      images.delete(id);
      saved = undefined;
      const removal = forgetPdfThumbnail(writer, id).catch(() => undefined);
      saved = removal.then(() => readPdfThumbnails(writer).catch(() => []));
      await removal;
    },
    clear() {
      for (const request of loading.values()) request.controller.abort();
      loading.clear();
      images.clear();
      saved = undefined;
    }
  };
}

export type PdfThumbnailCache = ReturnType<typeof createCache>;

export function usePdfThumbnailCache(writer: string, shared?: PdfThumbnailCache) {
  const cache = useMemo(() => shared ?? createCache(writer), [shared, writer]);
  useEffect(() => {
    if (shared) return;
    const stop = watchPdfInvalidation(writer, undefined, (id) => {
      if (id) void cache.forget(id);
      else cache.clear();
    });
    return () => { stop(); cache.clear(); };
  }, [cache, shared, writer]);
  return cache;
}
