import { PDFDocument } from "pdf-lib";
import { expect, signIn, test } from "./watch";

test.use({ hasTouch: true });

test("a touch reader chooses Finger or Stylus before marking a PDF", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
  await signIn(page);
  const styles = page.getByRole("group", { name: "How do you want to write?" });
  const notesWindow = styles.locator("button[aria-pressed]").filter({ hasText: "Notes" });
  if (await notesWindow.count()) {
    await notesWindow.click();
    await styles.getByRole("button", { name: /^Notes .+/ }).click();
  } else await styles.getByRole("button", { name: /^Notes/ }).click();
  await page.locator(".ProseMirror").fill("A note");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/pdf");
  await page.keyboard.press("Enter");
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 480]).drawText("Test text");
  const upload = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await (await upload).setFiles({ name: "Touch study.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await page.getByRole("button", { name: "Open Touch study.pdf" }).click();
  const reader = page.getByRole("dialog", { name: "Touch study.pdf" });
  const mode = reader.getByRole("group", { name: "Mark with" });
  await expect(mode).toBeVisible();
  await expect(reader.getByRole("button", { name: "Mark up this PDF" })).toBeDisabled();
  await expect(reader.getByRole("button", { name: "Highlight", exact: true })).toHaveCount(0);
  await mode.getByRole("button", { name: "Finger" }).click();
  await reader.getByRole("button", { name: "Mark up this PDF" }).click();
  await reader.getByRole("button", { name: "Highlight", exact: true }).click();
  await expect(reader.locator('[data-study-drawing="active"]')).toHaveClass(/touch-none/);
  await mode.getByRole("button", { name: "Stylus" }).click();
  await expect(mode.getByRole("button", { name: "Stylus" })).toHaveAttribute("aria-pressed", "true");
  await reader.getByRole("button", { name: "Close" }).click();
  const echoes = page.getByRole("button", { name: "Show echoes" });
  if ((await echoes.getAttribute("aria-pressed")) !== "true") await echoes.click();
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
});
