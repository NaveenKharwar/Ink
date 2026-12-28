import assert from "node:assert/strict";
import { test } from "node:test";
import { getRemoveConfirmation } from "./removeConfirmation.ts";

test("getRemoveConfirmation returns concise labels without repeating filenames", () => {
  const longPdf = "very-long-unbroken-filename-without-any-spaces-or-breaks-हिंदी-दस्तावेज़-2026-final-v2.pdf";
  const pdf = getRemoveConfirmation("pdf", longPdf);
  assert.equal(pdf.title, "Remove PDF?");
  assert.equal(pdf.filename, longPdf);
  assert.equal(pdf.description, "This will remove the PDF from your writing.");
  assert.equal(pdf.confirmLabel, "Remove PDF");
  assert.equal(pdf.title.includes(longPdf), false);
  assert.equal(pdf.confirmLabel.includes(longPdf), false);

  const pdfNoName = getRemoveConfirmation("pdf", "   ");
  assert.equal(pdfNoName.filename, undefined);
  assert.equal(pdfNoName.confirmLabel, "Remove PDF");

  const cover = getRemoveConfirmation("cover", "ignored.jpg");
  assert.equal(cover.title, "Remove cover?");
  assert.equal(cover.filename, undefined);
  assert.equal(cover.confirmLabel, "Remove cover");

  const image = getRemoveConfirmation("image", "ignored.png");
  assert.equal(image.title, "Remove image?");
  assert.equal(image.filename, undefined);
  assert.equal(image.confirmLabel, "Remove image");

  const rough = getRemoveConfirmation("rough", "Rough sheet");
  assert.equal(rough.title, "Remove rough sheet?");
  assert.equal(rough.filename, undefined);
  assert.equal(rough.confirmLabel, "Remove rough sheet");
});
