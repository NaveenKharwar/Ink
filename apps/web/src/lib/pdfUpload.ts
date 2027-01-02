import { PDF_FILE_BYTES, pdfName, type DocumentItem } from "@ink/schemas";
import { newId } from "./newId";

export class PdfUploadError extends Error {}

export async function preparePdfUpload(file: File): Promise<{ file: Blob; item: DocumentItem }> {
  const name = pdfName.safeParse(file.name);
  if (!name.success || !file.size) throw new PdfUploadError("Choose a nonempty .pdf file with a valid filename.");
  if (file.size > 4 * PDF_FILE_BYTES) throw new PdfUploadError("This PDF is over 100 MiB. Split it on your device first.");

  let bytes: Uint8Array;
  try {
    const { optimizePdf } = await import("../writing/preparePdf");
    bytes = await optimizePdf(new Uint8Array(await file.arrayBuffer()), true);
  } catch {
    throw new PdfUploadError("Couldn’t compress this PDF. Check that it opens and try again.");
  }
  if (bytes.byteLength > PDF_FILE_BYTES) {
    throw new PdfUploadError("This PDF is still over 25 MiB after compression. Split it into smaller PDFs and try again.");
  }
  const prepared = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
  return { file: prepared, item: { id: newId(), name: name.data, bytes: prepared.size } };
}
