import { openDB, type DBSchema } from "idb";

type Thumbnail = { id: string; source: string };

interface ThumbnailDB extends DBSchema {
  writers: { key: string; value: Thumbnail[] };
}

export const pdfThumbnailLimit = 48;
let connection: ReturnType<typeof openDB<ThumbnailDB>> | undefined;

const open = () => (connection ??= openDB<ThumbnailDB>("ink-pdf-thumbnails", 1, {
  upgrade(db) {
    db.createObjectStore("writers");
  }
}).catch((error: unknown) => {
  connection = undefined;
  throw error;
}));

export async function readPdfThumbnails(writer: string) {
  return (await (await open()).get("writers", writer)) ?? [];
}

export async function savePdfThumbnail(writer: string, thumbnail: Thumbnail, signal: AbortSignal) {
  const db = await open();
  signal.throwIfAborted();
  const tx = db.transaction("writers", "readwrite");
  const images = await tx.store.get(writer) ?? [];
  if (!signal.aborted) {
    const previous = images.filter(({ id }) => id !== thumbnail.id);
    await tx.store.put([thumbnail, ...previous].slice(0, pdfThumbnailLimit), writer);
  }
  await tx.done;
}

export async function forgetPdfThumbnail(writer: string, id: string) {
  const tx = (await open()).transaction("writers", "readwrite");
  const images = await tx.store.get(writer);
  if (images) await tx.store.put(images.filter((image) => image.id !== id), writer);
  await tx.done;
}

export async function clearPdfThumbnails(writer: string) {
  await (await open()).delete("writers", writer);
}
