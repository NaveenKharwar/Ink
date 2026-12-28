import { PDFDocument } from "pdf-lib";
import { chooseStyle, expect, signIn, test } from "./watch";

async function samplePdf() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 400]);
  page.drawRectangle({ x: 20, y: 20, width: 100, height: 100 });
  page.drawText("Selectable text", { x: 20, y: 350 });
  return Buffer.from(await pdf.save());
}

test("PDF block controls preserve toggle, submenu focus, confirmation containment, contrast, and motion", async ({ page }) => {
  const filename = "VeryLongUnbrokenPDFFilenameWithoutAnySpaces_2026_Check.pdf";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
  await signIn(page);
  await chooseStyle(page, "Notes");

  const editor = page.locator(".ProseMirror");
  await editor.click();
  await page.keyboard.type("/pdf");
  await page.keyboard.press("Enter");
  await editor.locator('[data-study-resource] input[type="file"]').setInputFiles({
    name: filename,
    mimeType: "application/pdf",
    buffer: await samplePdf()
  });

  const card = editor.getByRole("article", { name: filename });
  await expect(card.locator('canvas[aria-label="Page 1"]')).toBeVisible({ timeout: 20_000 });

  // Layout motion tokens apply on discrete changes and disable for reduced motion.
  await expect(card).toHaveCSS("transition-duration", "0.22s, 0.22s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(card).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  const trigger = card.getByRole("button", { name: `${filename} options` });
  const actionsGroup = page.getByRole("group", { name: `${filename} actions` });

  // Open -> submenu mouse-click retention (WebKit focusin regression).
  await trigger.click();
  await expect(actionsGroup).toBeVisible();
  await actionsGroup.getByRole("button", { name: "Size", exact: true }).click();
  await expect(page.getByRole("group", { name: "Size" })).toBeVisible();
  await page.getByRole("radio", { name: "80%", exact: true }).click({ force: true });
  await expect(page.getByRole("radio", { name: "80%", exact: true })).toBeChecked();

  // Manual resize disables transitions so direct manipulation stays immediate.
  await page.getByRole("button", { name: "Resize manually", exact: true }).click();
  await expect(card).toHaveAttribute("data-attachment-resizing", "true");
  await expect(card).toHaveCSS("transition-duration", "0s");
  await page.getByRole("button", { name: "Done resizing" }).click();

  // Repeated trigger click toggles open -> closed -> open reliably (WebKit focusin regression).
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(actionsGroup).toBeVisible();
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(actionsGroup).toHaveCount(0);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");

  // Confirmation view: concise label, separate wrapped filename, zero overflow, AA contrast.
  await actionsGroup.getByRole("button", { name: "Remove", exact: true }).click();
  const confirm = page.getByRole("group", { name: "Remove PDF?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.locator("[data-confirm-filename]")).toHaveText(filename);
  const removeBtn = confirm.getByRole("button", { name: "Remove PDF", exact: true });
  await expect(removeBtn).toBeVisible();
  expect(await confirm.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  for (const scheme of ["paper", "saffron", "night"]) {
    await page.evaluate((value) => { document.documentElement.dataset.scheme = value; }, scheme);
    const check = await removeBtn.evaluate((el) => {
      const parse = (css: string) => {
        const srgb = css.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
        if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255];
        return css.match(/\d+(\.\d+)?/g)!.map(Number).slice(0, 3);
      };
      const lum = (rgb: number[]) => rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
      const s = getComputedStyle(el);
      const [a, b] = [lum(parse(s.color)), lum(parse(s.backgroundColor))].sort((x, y) => y - x);
      return { ratio: (a! + 0.05) / (b! + 0.05), color: s.color, bg: s.backgroundColor };
    });
    expect(check.ratio, `PDF confirm contrast in ${scheme} (${check.color} on ${check.bg})`).toBeGreaterThanOrEqual(4.5);
  }
  await page.evaluate(() => { delete document.documentElement.dataset.scheme; });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(card).toBeVisible();
});
