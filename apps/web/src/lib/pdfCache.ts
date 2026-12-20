import type { DocumentItem } from "@ink/schemas";
import { ApiError, documents, signedInWriter } from "./api";
import { clearCachedPdfs, forgetCachedPdf, readCachedPdf, saveCachedPdf } from "./pdfFileStorage";
import { clearPdfThumbnails, forgetPdfThumbnail } from "./pdfThumbnailStorage";

type Pending = { controller: AbortController; file: Promise<Blob> };
type WriterCache = {
  controller: AbortController;
  downloads: Map<string, Pending>;
  library?: ReturnType<typeof documents.list>;
};

type Invalidation = { writer: string; id?: string };
const invalidations = new EventTarget();
let channel: BroadcastChannel | undefined;

function notifyInvalidation(detail: Invalidation, broadcast = true) {
  invalidations.dispatchEvent(new CustomEvent("pdf-invalidated", { detail }));
  if (broadcast) invalidationChannel()?.postMessage(detail);
}

function invalidationChannel() {
  if (!channel && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("ink-pdf-cache");
    channel.onmessage = ({ data }: MessageEvent<Invalidation>) => {
      if (typeof data?.writer !== "string" || typeof data.id !== "string") return;
      abortDownload(data.writer, data.id);
      notifyInvalidation(data, false);
    };
  }
  return channel;
}

export function watchPdfInvalidation(writer: string, id: string | undefined, forget: (id?: string) => void) {
  invalidationChannel();
  const handle = (event: Event) => {
    const detail = (event as CustomEvent<Invalidation>).detail;
    if (detail.writer === writer && (!id || !detail.id || id === detail.id)) forget(detail.id);
  };
  invalidations.addEventListener("pdf-invalidated", handle);
  return () => invalidations.removeEventListener("pdf-invalidated", handle);
}

const writers = new Map<string, WriterCache>();

function writerCache(writer: string): WriterCache {
  let cache = writers.get(writer);
  if (!cache) {
    cache = { controller: new AbortController(), downloads: new Map() };
    writers.set(writer, cache);
  }
  return cache;
}

function libraryFor(writer: string, cache: WriterCache) {
  if (!cache.library) {
    cache.library = documents.list(writer, AbortSignal.any([cache.controller.signal, AbortSignal.timeout(5000)])).finally(() => { cache.library = undefined; });
  }
  return cache.library;
}

async function load(writer: string, id: string, cache: WriterCache, signal: AbortSignal): Promise<Blob> {
  if (await signedInWriter() !== writer) throw new ApiError(401, "unauthorized", "Not signed in");
  const saved = await readCachedPdf(writer, id).catch(() => undefined);
  signal.throwIfAborted();
  if (saved) {
    if (navigator.onLine === false) return saved;
    try {
      const library = await libraryFor(writer, cache);
      signal.throwIfAborted();
      const item = library.items.find((item) => item.id === id);
      if (!item) throw new ApiError(404, "not_found", "PDF not found");
      if (item.bytes === saved.size) return saved;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError") ||
          (error instanceof ApiError && error.status >= 500)) return saved;
      if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
        await invalidatePdf(writer, id);
      }
      throw error;
    }
  }
  try {
    const file = await documents.get(writer, id, signal);
    signal.throwIfAborted();
    await saveCachedPdf(writer, id, file, signal).catch(() => undefined);
    signal.throwIfAborted();
    return file;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      await invalidatePdf(writer, id);
    }
    throw error;
  }
}

export async function getCachedPdf(writer: string, id: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const cache = writerCache(writer);
  let pending = cache.downloads.get(id);
  if (!pending) {
    const controller = new AbortController();
    const file = load(writer, id, cache, controller.signal).finally(() => {
      if (cache.downloads.get(id)?.controller === controller) cache.downloads.delete(id);
    });
    pending = { controller, file };
    cache.downloads.set(id, pending);
  }
  const file = await pending.file;
  signal?.throwIfAborted();
  return file;
}

export async function uploadPdf(writer: string, item: DocumentItem, file: Blob) {
  const { signal } = writerCache(writer).controller;
  await documents.put(writer, item, file);
  if (!signal.aborted) await saveCachedPdf(writer, item.id, file, signal).catch(() => undefined);
}

function abortDownload(writer: string, id: string) {
  const cache = writers.get(writer);
  cache?.downloads.get(id)?.controller.abort();
  cache?.downloads.delete(id);
}

async function invalidatePdf(writer: string, id: string) {
  notifyInvalidation({ writer, id });
  await Promise.allSettled([forgetCachedPdf(writer, id), forgetPdfThumbnail(writer, id)]);
}

export async function forgetPdf(writer: string, id: string) {
  abortDownload(writer, id);
  await invalidatePdf(writer, id);
}

export async function clearWriterPdfCache(writer: string) {
  const cache = writers.get(writer);
  cache?.controller.abort();
  if (cache) for (const pending of cache.downloads.values()) pending.controller.abort();
  writers.delete(writer);
  notifyInvalidation({ writer }, false);
  await Promise.allSettled([clearCachedPdfs(writer), clearPdfThumbnails(writer)]);
}
