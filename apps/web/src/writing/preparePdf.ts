import { loadPdfRuntime } from "./pdfRuntime";
import { PDF_FILE_BYTES } from "@ink/schemas";
import { zlibSync } from "fflate";
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

export async function optimizePdf(bytes: Uint8Array, compressImages = false): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  const objects = pdf.context.enumerateIndirectObjects();
  const signed = objects.some(([, object]) =>
    object instanceof PDFDict && object.has(PDFName.of("ByteRange")));
  if (pdf.isEncrypted || signed) return bytes;

  for (const [ref, object] of objects) {
    if (!(object instanceof PDFRawStream) || object.dict.has(PDFName.of("Filter")) ||
      object.dict.has(PDFName.of("DecodeParms")) || object.dict.has(PDFName.of("F")) ||
      object.dict.get(PDFName.of("Type")) === PDFName.of("Metadata")) continue;
    const compressed = zlibSync(object.getContents());
    if (compressed.length >= object.getContentsSize()) continue;
    const dict = object.dict.clone();
    dict.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
    pdf.context.assign(ref, PDFRawStream.of(dict, compressed));
  }
  const optimized = await pdf.save({ useObjectStreams: true, updateFieldAppearances: false });
  const lossless = optimized.byteLength < bytes.byteLength ? optimized : bytes;
  if (!compressImages || lossless.byteLength <= PDF_FILE_BYTES) return lossless;

  let remaining = optimized.byteLength;
  const streams = pdf.context.enumerateIndirectObjects()
    .filter((entry): entry is [typeof entry[0], PDFRawStream] => entry[1] instanceof PDFRawStream)
    .sort((a, b) => b[1].getContentsSize() - a[1].getContentsSize());
  for (const [ref, stream] of streams) {
    const replacement = await compressRgbImage(stream);
    if (!replacement) continue;
    remaining -= stream.getContentsSize() - replacement.getContentsSize();
    pdf.context.assign(ref, replacement);
    if (remaining <= PDF_FILE_BYTES) {
      const candidate = await pdf.save({ useObjectStreams: true, updateFieldAppearances: false });
      if (candidate.byteLength <= PDF_FILE_BYTES) return candidate;
      remaining = candidate.byteLength;
    }
  }
  const smaller = await pdf.save({ useObjectStreams: true, updateFieldAppearances: false });
  return smaller.byteLength < lossless.byteLength ? smaller : lossless;
}

async function compressRgbImage(stream: PDFRawStream): Promise<PDFRawStream | undefined> {
  const dict = stream.dict;
  if (stream.getContentsSize() < 64 * 1024 ||
    dict.get(PDFName.of("Subtype")) !== PDFName.of("Image") ||
    dict.get(PDFName.of("Filter")) !== PDFName.of("FlateDecode") ||
    ["DecodeParms", "Decode", "Mask", "SMask", "ImageMask", "F"].some((key) => dict.has(PDFName.of(key)))) return;

  const color = dict.lookup(PDFName.of("ColorSpace"));
  const profile = color instanceof PDFArray && color.get(0) === PDFName.of("ICCBased") ? color.lookup(1) : undefined;
  const rgb = color === PDFName.of("DeviceRGB") ||
    (profile instanceof PDFRawStream && profile.dict.get(PDFName.of("N"))?.toString() === "3");
  if (!rgb || dict.get(PDFName.of("BitsPerComponent"))?.toString() !== "8") return;
  const width = dict.lookup(PDFName.of("Width"));
  const height = dict.lookup(PDFName.of("Height"));
  if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber)) return;
  const w = width.asNumber();
  const h = height.asNumber();
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w <= 0 || h <= 0 ||
    w > 8192 || h > 8192 || w * h > 16_000_000) return;

  const canvas = document.createElement("canvas");
  try {
    const pixels = decodePDFRawStream(stream).decode();
    if (pixels.length !== w * h * 3) return;
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d");
    if (!context) return;
    const image = context.createImageData(w, h);
    for (let input = 0, output = 0; input < pixels.length; input += 3, output += 4) {
      image.data[output] = pixels[input]!;
      image.data[output + 1] = pixels[input + 1]!;
      image.data[output + 2] = pixels[input + 2]!;
      image.data[output + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!jpeg || jpeg.type !== "image/jpeg" || jpeg.size >= stream.getContentsSize()) return;
    const replacement = dict.clone();
    replacement.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
    return PDFRawStream.of(replacement, new Uint8Array(await jpeg.arrayBuffer()));
  } catch {
    return;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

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
  const { getDocument } = await loadPdfRuntime();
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
