import type { DocumentItem } from "@ink/schemas";
import { ApiError, documents } from "./api";
import { clearCachedPdfs, forgetCachedPdf, readCachedPdf, saveCachedPdf } from "./pdfFileStorage";
import { clearPdfThumbnails, forgetPdfThumbnail } from "./pdfThumbnailStorage";

type Pending = { controller: AbortController; file: Promise<Blob> };
type WriterCache = {
  controller: AbortController;
  downloads: Map<string, Pending>;
  library?: ReturnType<typeof documents.list>;
};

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
    cache.library = documents.list(writer, cache.controller.signal).finally(() => { cache.library = undefined; });
  }
  return cache.library;
}

async function load(writer: string, id: string, cache: WriterCache, signal: AbortSignal): Promise<Blob> {
  const saved = await readCachedPdf(writer, id).catch(() => undefined);
  signal.throwIfAborted();
  if (saved) {
    const library = await libraryFor(writer, cache);
    signal.throwIfAborted();
    const item = library.items.find((item) => item.id === id);
    if (!item) {
      await Promise.allSettled([forgetCachedPdf(writer, id), forgetPdfThumbnail(writer, id)]);
      throw new ApiError(404, "not_found", "PDF not found");
    }
    if (item.bytes === saved.size) return saved;
  }
  try {
    const file = await documents.get(writer, id, signal);
    signal.throwIfAborted();
    await saveCachedPdf(writer, id, file, signal).catch(() => undefined);
    signal.throwIfAborted();
    return file;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      await Promise.allSettled([forgetCachedPdf(writer, id), forgetPdfThumbnail(writer, id)]);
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

export async function forgetPdf(writer: string, id: string) {
  const cache = writers.get(writer);
  cache?.downloads.get(id)?.controller.abort();
  cache?.downloads.delete(id);
  await Promise.allSettled([forgetCachedPdf(writer, id), forgetPdfThumbnail(writer, id)]);
}

export async function clearWriterPdfCache(writer: string) {
  const cache = writers.get(writer);
  cache?.controller.abort();
  if (cache) for (const pending of cache.downloads.values()) pending.controller.abort();
  writers.delete(writer);
  await Promise.allSettled([clearCachedPdfs(writer), clearPdfThumbnails(writer)]);
}
