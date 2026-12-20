import { PDF_FILE_BYTES } from "@ink/schemas";
import { PDFDocument } from "pdf-lib";

/** Copy a range of pages into a separate PDF. Page numbers are one-based and inclusive. */
export async function splitPdf(bytes: Uint8Array, first: number, last: number): Promise<Uint8Array> {
  const source = await PDFDocument.load(bytes);
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > source.getPageCount()) {
    throw new RangeError("Choose a valid range of pages.");
  }
  const result = await PDFDocument.create();
  const indices = Array.from({ length: last - first + 1 }, (_, index) => first - 1 + index);
  for (const page of await result.copyPages(source, indices)) result.addPage(page);
  return result.save({ useObjectStreams: true });
}

/** Render pages to JPEGs in a new PDF. This removes selectable text, forms and links. */
export async function compressPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: bytes.slice(), enableXfa: false });
  try {
    const source = await task.promise;
    const result = await PDFDocument.create();
    let imageBytes = 0;
    for (let number = 1; number <= source.numPages; number++) {
      const page = await source.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1.5, 4096 / Math.max(base.width, base.height), Math.sqrt(4_000_000 / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, background: "white" }).promise;
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Could not compress this page.")), "image/jpeg", 0.75));
      imageBytes += blob.size;
      if (imageBytes > PDF_FILE_BYTES) throw new RangeError("This copy is over 25 MiB. Try splitting the PDF.");
      const image = await result.embedJpg(await blob.arrayBuffer());
      const target = result.addPage([base.width, base.height]);
      target.drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }
    return await result.save({ useObjectStreams: true });
  } finally {
    await task.destroy();
  }
}
