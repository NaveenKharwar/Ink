import { openDB, type DBSchema } from "idb";

type Key = [string, string];
type CachedPdf = { writer: string; id: string; file: Blob; accessedAt?: number };
type PdfMetadata = { writer: string; id: string; bytes: number; accessedAt: number };

interface PdfDB extends DBSchema {
  pdfs: { key: Key; value: CachedPdf; indexes: { byWriter: string } };
  metadata: { key: Key; value: PdfMetadata; indexes: { byWriter: string } };
}

let connection: ReturnType<typeof openDB<PdfDB>> | undefined;

const open = () => (connection ??= openDB<PdfDB>("ink-pdf-cache", 2, {
  upgrade(db, version, _newVersion, tx) {
    if (version === 0) {
      db.createObjectStore("pdfs", { keyPath: ["writer", "id"] }).createIndex("byWriter", "writer");
    }
    const metadata = db.createObjectStore("metadata", { keyPath: ["writer", "id"] });
    metadata.createIndex("byWriter", "writer");
    if (version === 1) {
      void (async () => {
        for await (const cursor of tx.objectStore("pdfs")) {
          const { writer, id, file, accessedAt = 0 } = cursor.value;
          await metadata.put({ writer, id, bytes: file.size, accessedAt });
        }
      })().catch(() => tx.abort());
    }
  },
  blocking(_currentVersion, _blockedVersion, event) {
    if (event.target instanceof IDBDatabase) event.target.close();
    connection = undefined;
  },
}).catch((error: unknown) => {
  connection = undefined;
  throw error;
}));

const cachedPdfBytes = 100 * 1024 * 1024;

export async function readCachedPdf(writer: string, id: string) {
  const tx = (await open()).transaction(["pdfs", "metadata"], "readwrite");
  const record = await tx.objectStore("pdfs").get([writer, id]);
  if (record) {
    await tx.objectStore("metadata").put({ writer, id, bytes: record.file.size, accessedAt: Date.now() });
  }
  await tx.done;
  return record?.file;
}

export async function saveCachedPdf(writer: string, id: string, file: Blob, signal: AbortSignal) {
  const db = await open();
  signal.throwIfAborted();
  if (file.size > cachedPdfBytes) return;
  const tx = db.transaction(["pdfs", "metadata"], "readwrite");
  const pdfs = tx.objectStore("pdfs");
  const metadata = tx.objectStore("metadata");
  const records = await metadata.index("byWriter").getAll(writer);
  if (!signal.aborted) {
    let total = file.size;
    for (const record of records.sort((a, b) => b.accessedAt - a.accessedAt)) {
      if (record.id === id) continue;
      if (total + record.bytes > cachedPdfBytes) {
        await metadata.delete([writer, record.id]);
        await pdfs.delete([writer, record.id]);
      } else total += record.bytes;
    }
    if (!signal.aborted) {
      await pdfs.put({ writer, id, file });
      await metadata.put({ writer, id, bytes: file.size, accessedAt: Date.now() });
    }
  }
  await tx.done;
}

export async function forgetCachedPdf(writer: string, id: string) {
  const tx = (await open()).transaction(["pdfs", "metadata"], "readwrite");
  await tx.objectStore("pdfs").delete([writer, id]);
  await tx.objectStore("metadata").delete([writer, id]);
  await tx.done;
}

export async function clearCachedPdfs(writer: string) {
  const tx = (await open()).transaction(["pdfs", "metadata"], "readwrite");
  const pdfs = tx.objectStore("pdfs");
  const metadata = tx.objectStore("metadata");
  for (const key of await pdfs.index("byWriter").getAllKeys(writer)) {
    await pdfs.delete(key);
    await metadata.delete(key);
  }
  await tx.done;
}
