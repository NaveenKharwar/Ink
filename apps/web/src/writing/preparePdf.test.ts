import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { splitPdf } from "./preparePdf";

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
