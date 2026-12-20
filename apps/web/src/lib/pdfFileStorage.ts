import { openDB, type DBSchema } from "idb";

type CachedPdf = { writer: string; id: string; file: Blob; accessedAt: number };

interface PdfDB extends DBSchema {
  pdfs: { key: [string, string]; value: CachedPdf; indexes: { byWriter: string } };
}

let connection: ReturnType<typeof openDB<PdfDB>> | undefined;

const open = () => (connection ??= openDB<PdfDB>("ink-pdf-cache", 1, {
  upgrade(db) {
    db.createObjectStore("pdfs", { keyPath: ["writer", "id"] }).createIndex("byWriter", "writer");
  }
}).catch((error: unknown) => {
  connection = undefined;
  throw error;
}));

const cachedPdfBytes = 100 * 1024 * 1024;

export async function readCachedPdf(writer: string, id: string) {
  const db = await open();
  const tx = db.transaction("pdfs", "readwrite");
  const record = await tx.store.get([writer, id]);
  if (record) await tx.store.put({ ...record, accessedAt: Date.now() });
  await tx.done;
  return record?.file;
}

export async function saveCachedPdf(writer: string, id: string, file: Blob, signal: AbortSignal) {
  const db = await open();
  signal.throwIfAborted();
  const tx = db.transaction("pdfs", "readwrite");
  const records = await tx.store.index("byWriter").getAll(writer);
  if (!signal.aborted) {
    let total = file.size;
    for (const record of records.sort((a, b) => b.accessedAt - a.accessedAt)) {
      if (record.id === id) continue;
      total += record.file.size;
      if (total > cachedPdfBytes) await tx.store.delete([writer, record.id]);
    }
    if (!signal.aborted) await tx.store.put({ writer, id, file, accessedAt: Date.now() });
  }
  await tx.done;
}

export async function forgetCachedPdf(writer: string, id: string) {
  await (await open()).delete("pdfs", [writer, id]);
}

export async function clearCachedPdfs(writer: string) {
  const tx = (await open()).transaction("pdfs", "readwrite");
  for (const key of await tx.store.index("byWriter").getAllKeys(writer)) await tx.store.delete(key);
  await tx.done;
}
