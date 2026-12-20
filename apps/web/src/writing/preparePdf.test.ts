import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { PDF_FILE_BYTES } from "@ink/schemas";
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { optimizePdf, splitPdf } from "./preparePdf";
import { preparePdfUpload, PdfUploadError } from "../lib/pdfUpload";

test("splitting copies the selected pages and rejects invalid ranges", async () => {
  const source = await PDFDocument.create();
  source.addPage([100, 200]);
  source.addPage([200, 300]);
  source.addPage([300, 400]);
  const bytes = await source.save();
  const part = await PDFDocument.load(await splitPdf(bytes, 2, 3));
  assert.equal(part.getPageCount(), 2);
  assert.equal(part.getPage(0).getWidth(), 200);
  assert.equal(part.getPage(1).getWidth(), 300);
  await assert.rejects(splitPdf(bytes, 0, 1), RangeError);
  await assert.rejects(splitPdf(bytes, 2, 4), RangeError);
});

test("upload compression preserves the document and checks the resulting size", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 480]).drawText("Selectable text");
  pdf.setTitle("Sample");
  const data = new Uint8Array(PDF_FILE_BYTES + 1024).fill(65);
  const ref = pdf.context.register(pdf.context.stream(data));
  const original = await pdf.save({ useObjectStreams: false });
  assert.ok(original.byteLength > PDF_FILE_BYTES);

  const prepared = await preparePdfUpload(new File([new Uint8Array(original)], "sample.pdf"));
  assert.ok(prepared.file.size <= PDF_FILE_BYTES);
  assert.equal(prepared.item.bytes, prepared.file.size);
  assert.equal(prepared.item.name, "sample.pdf");
  const result = await PDFDocument.load(await prepared.file.arrayBuffer());
  assert.equal(result.getPageCount(), 1);
  assert.equal(result.getTitle(), "Sample");
  assert.deepEqual(decodePDFRawStream(result.context.lookup(ref) as PDFRawStream).decode(), data);

  const packed = result.context.lookup(ref) as PDFRawStream;
  assert.equal(packed.dict.get(PDFName.of("Filter")), PDFName.of("FlateDecode"));
  assert.ok((await optimizePdf(new Uint8Array(await prepared.file.arrayBuffer()))).byteLength <= prepared.file.size);
});

test("upload rejects a PDF that still exceeds the limit after compression", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 480]);
  pdf.context.register(pdf.context.flateStream(randomBytes(PDF_FILE_BYTES + 1024)));
  const original = await pdf.save();
  await assert.rejects(
    preparePdfUpload(new File([new Uint8Array(original)], "large.pdf")),
    (error: unknown) => error instanceof PdfUploadError && error.message.includes("after compression")
  );
});
