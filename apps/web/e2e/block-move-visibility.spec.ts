import AxeBuilder from "@axe-core/playwright";
import { PDFDocument } from "pdf-lib";
import type { Locator } from "@playwright/test";
import { chooseStyle, expect, signIn, test } from "./watch";

async function samplePdf() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 400]);
  page.drawRectangle({ x: 20, y: 20, width: 100, height: 100 });
  page.drawText("Selectable text", { x: 20, y: 350 });
  return Buffer.from(await pdf.save());
}

async function expectInsetHandle(block: Locator, slider: Locator) {
  const [frame, handle] = await Promise.all([block.boundingBox(), slider.boundingBox()]);
  expect(handle!.width).toBe(44);
  expect(handle!.height).toBe(44);
  expect(handle!.x).toBeGreaterThan(frame!.x);
  expect(handle!.y).toBeGreaterThan(frame!.y);
  expect(handle!.x + handle!.width).toBeLessThan(frame!.x + frame!.width);
  expect(handle!.y + handle!.height).toBeLessThan(frame!.y + frame!.height);
}

test("PDF and rough sheet previews align with a picture across editor widths", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
  await signIn(page);
  await chooseStyle(page, "Notes");

  const editor = page.locator(".ProseMirror");
  await editor.evaluate(async (element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 80;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#485d75";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([blob], "alignment.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  const picture = editor.locator("figure img");
  await expect(picture).toBeVisible();
  await editor.locator("p").last().click();
  await page.keyboard.type("/rough");
  await page.keyboard.press("Enter");
  const sheetDialog = page.getByRole("dialog", { name: "Rough sheet" });
  await sheetDialog.getByRole("button", { name: "Close", exact: true }).click();
  await editor.locator("p").last().click();
  await page.keyboard.type("/pdf");
  await page.keyboard.press("Enter");
  await editor.locator('[data-study-resource] input[type="file"]').setInputFiles({ name: "alignment.pdf", mimeType: "application/pdf", buffer: await samplePdf() });

  const pdf = editor.getByRole("article", { name: "alignment.pdf" });
  const roughSheet = editor.getByRole("article", { name: "Rough sheet" });
  await expect(pdf.locator('canvas[aria-label="Page 1"]')).toBeVisible();
  for (const width of [1440, 499, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => {
      const image = (await picture.boundingBox())!;
      const cards = await Promise.all([pdf.boundingBox(), roughSheet.boundingBox()]);
      return Math.max(...cards.flatMap((card) => card ? [Math.abs(card.x - image.x), Math.abs(card.x + card.width - image.x - image.width)] : [Infinity]));
    }, { message: `Attachment edges at ${width}px` }).toBeLessThan(1);
  }

  const pictureBlock = editor.locator("figure");
  const [pictureTrigger, pdfTrigger, sheetTrigger] = [
    pictureBlock.getByRole("button", { name: "Picture options", exact: true }),
    pdf.getByRole("button", { name: "alignment.pdf options" }),
    roughSheet.getByRole("button", { name: "Rough sheet options" })
  ];
  const alignmentGroup = page.getByRole("group", { name: "Alignment", exact: true });
  const alignmentButton = page.getByRole("button", { name: "Align", exact: true });
  const sizeButton = page.getByRole("button", { name: "Size", exact: true });
  const manualButton = page.getByRole("button", { name: "Resize manually", exact: true });
  const doneButton = page.getByRole("button", { name: "Done resizing" });
  const eighty = page.getByRole("radio", { name: "80%", exact: true });
  const resetButton = page.getByRole("button", { name: "Reset size", exact: true });
  const pictureSize = pictureBlock.getByRole("slider", { name: "Picture size" });
  const pdfWidth = pdf.getByRole("slider", { name: "Preview width" });
  const sheetWidth = roughSheet.getByRole("slider", { name: "Preview width" });
  const sheetHeight = roughSheet.getByRole("slider", { name: "Preview height" });
  const touch = await page.context().newCDPSession(page);
  const setTouch = (enabled: boolean) => touch.send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 1 });
  const tap = async (control: Locator) => {
    await control.scrollIntoViewIfNeeded();
    const bounds = (await control.boundingBox())!;
    const point = { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const save = () => page.waitForResponse((response) =>
    response.ok() && response.request().method() === "POST" && response.url().includes("/api/pieces/") && response.url().endsWith("/sync")
  );
  const frameGeometry = () => editor.locator("figure img, article[data-study-resource]").evaluateAll((frames) =>
    frames.map((frame) => {
      const box = frame.getBoundingClientRect();
      const scroll = frame.closest(".ink-editor")?.scrollTop ?? 0;
      return [box.x, box.y + scroll, box.width, box.height];
    })
  );
  const assertEdge = async (block: Locator, side: "left" | "right") => {
    await expect.poll(async () => {
      const [bounds, column] = await Promise.all([block.boundingBox(), editor.boundingBox()]);
      if (!bounds || !column) return Infinity;
      return side === "left" ? Math.abs(bounds.x - column.x)
        : Math.abs(bounds.x + bounds.width - column.x - column.width);
    }).toBeLessThan(1);
  };
  const reveal = async (trigger: Locator) => {
    if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
  };
  const startResize = async (trigger: Locator) => {
    await reveal(trigger);
    await sizeButton.press("Enter");
    await manualButton.press("Enter");
    await expect(page.locator(".attachment-tool-panel")).toHaveCount(0);
  };

  const assertMoveAnchor = async (block: Locator, name: string) => {
    const move = page.getByRole("button", { name: `Move ${name}`, exact: true });
    await expect.poll(async () => {
      const [frame, handle] = await Promise.all([block.boundingBox(), move.boundingBox()]);
      if (!frame || !handle) return Infinity;
      return Math.max(Math.abs(handle.x + handle.width - frame.x), Math.abs(handle.y + 8 - frame.y));
    }).toBeLessThan(1);
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await pictureTrigger.scrollIntoViewIfNeeded();
  const desktopBefore = await frameGeometry();
  for (const trigger of [pictureTrigger, pdfTrigger, sheetTrigger]) {
    await expect(trigger).toHaveCSS("height", "32px");
    await expect(trigger).toHaveCSS("width", "32px");
  }
  await expect(pictureTrigger.locator("..")).toHaveAttribute("data-look", "chip");
  await expect(pdfTrigger.locator("..")).toHaveAttribute("data-look", "inline");
  await expect(sheetTrigger.locator("..")).toHaveAttribute("data-look", "inline");
  // Under reduced motion, discrete attachment layout transitions are disabled.
  await expect(pdf).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(pdf).toHaveCSS("transition-duration", "0.22s, 0.22s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(0, 0);
  await expect(pictureTrigger.locator("..")).toHaveCSS("opacity", "0");
  await picture.hover();
  await expect(pictureTrigger.locator("..")).toHaveCSS("opacity", "1");
  await pictureTrigger.hover();
  const hoverChipBg = await pictureTrigger.evaluate((element) => getComputedStyle(element, "::before").backgroundColor);
  await pictureTrigger.click();
  const openChipBg = await pictureTrigger.evaluate((element) => getComputedStyle(element, "::before").backgroundColor);
  expect(openChipBg).toBe(hoverChipBg);
  await expect(sizeButton).toBeFocused();
  // Repeated trigger clicks toggle open -> closed -> open reliably.
  await pictureTrigger.click();
  await expect(pictureTrigger).toHaveAttribute("aria-expanded", "false");
  await pictureTrigger.click();
  await expect(pictureTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(sizeButton).toBeFocused();
  await expect(sizeButton).toHaveCSS("height", "32px");
  await expect(page.getByRole("group", { name: "Picture actions" })).toHaveCSS("width", "172px");
  await expect(pictureTrigger).toHaveAttribute("aria-expanded", "true");
  expect(await frameGeometry()).toEqual(desktopBefore);
  await expect(editor.locator(".ProseMirror-selectednode")).toHaveCount(0);
  await expect(alignmentButton).toHaveCount(0);
  await expect(pictureSize).toHaveCount(0);

  await sizeButton.click();
  await expect(pictureTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("group", { name: "Height", exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Picture actions" })).toHaveCount(0);
  const initialWidthSaved = save();
  await eighty.click();
  await initialWidthSaved;
  await expect(eighty).toBeChecked();
  await page.getByRole("button", { name: "Size, back to actions" }).press("Enter");
  await alignmentButton.press("Enter");
  const center = alignmentGroup.getByRole("radio", { name: "Center" });
  const left = alignmentGroup.getByRole("radio", { name: "Left" });
  const right = alignmentGroup.getByRole("radio", { name: "Right" });
  await expect(center).toBeChecked();
  await page.getByRole("button", { name: "Align, back to actions" }).press("Tab");
  await expect(center).toBeFocused();
  await expect(center.locator("..")).toHaveCSS("outline-width", "2px");
  const initialMenuX = (await alignmentGroup.boundingBox())!.x;
  const alignmentSaved = save();
  await center.press("ArrowRight");
  await alignmentSaved;
  await expect(right).toBeChecked();
  await expect(right).toBeFocused();
  expect((await alignmentGroup.boundingBox())!.x).toBeGreaterThan(initialMenuX + 3);
  await assertEdge(picture, "right");
  await assertMoveAnchor(picture, "block");
  await right.press("Escape");
  await expect(sizeButton).toBeFocused();
  await expect(alignmentGroup).toHaveCount(0);
  await startResize(pictureTrigger);
  await expect(doneButton).toBeFocused();
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "80");
  await pictureSize.scrollIntoViewIfNeeded();
  const beforeDrag = (await picture.boundingBox())!;
  const corner = (await pictureSize.boundingBox())!;
  await expectInsetHandle(picture, pictureSize);
  expect(Math.abs(corner.x - beforeDrag.x - 4)).toBeLessThan(1);
  await page.mouse.move(corner.x + 22, corner.y + 22);
  await page.mouse.down();
  await page.mouse.move(corner.x + 52, corner.y + 2);
  const dragged = save();
  await page.mouse.up();
  await dragged;
  await assertEdge(picture, "right");
  expect((await picture.boundingBox())!.width).toBeLessThan(beforeDrag.width);
  await assertMoveAnchor(picture, "block");

  await startResize(pdfTrigger);
  await expect(pdf).toHaveAttribute("data-attachment-resizing", "true");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Direct manual resize disables layout transitions so dragging never lags behind the pointer.
  await expect(pdf).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(alignmentButton).toHaveCount(0);
  await pdfWidth.press("ArrowLeft");
  await expect(pdfWidth).toHaveAttribute("aria-valuenow", "95");
  const focusGrip = pdfWidth.locator("[data-resize-grip]");
  await expect(focusGrip).toHaveCSS("outline-width", "2px");
  await expect(focusGrip).toHaveCSS("outline-offset", "2px");
  await expect(focusGrip).toHaveCSS("box-shadow", /0px 0px 0px 2px$/);
  await expectInsetHandle(pdf, pdfWidth);
  await expectInsetHandle(pdf, pdf.getByRole("slider", { name: "Preview height" }));
  await pdfWidth.press("Escape");
  await expect(pdfTrigger).toBeFocused();
  await expect(pdfWidth).toHaveCount(0);
  await reveal(pdfTrigger);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  const pdfConfirm = page.getByRole("group", { name: "Remove PDF?" });
  await expect(pdfConfirm).toBeVisible();
  await expect(pdfConfirm.locator("[data-confirm-filename]")).toHaveText("alignment.pdf");
  const pdfRemoveBtn = pdfConfirm.getByRole("button", { name: "Remove PDF", exact: true });
  await expect(pdfRemoveBtn).toBeVisible();
  expect(await pdfConfirm.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  for (const scheme of ["paper", "saffron", "night"]) {
    await page.evaluate((value) => { document.documentElement.dataset.scheme = value; }, scheme);
    const check = await pdfRemoveBtn.evaluate((el) => {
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
    expect(check.ratio, `PDF confirm danger contrast in ${scheme} (${check.color} on ${check.bg})`).toBeGreaterThanOrEqual(4.5);
  }
  await page.evaluate(() => { delete document.documentElement.dataset.scheme; });
  await pdfConfirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await alignmentButton.click();
  const pdfSaved = save();
  await left.click();
  await pdfSaved;
  await assertEdge(pdf, "left");
  await assertMoveAnchor(pdf, "alignment.pdf");

  await page.setViewportSize({ width: 390, height: 844 });
  await setTouch(true);
  await sheetTrigger.scrollIntoViewIfNeeded();
  const mobileBefore = await frameGeometry();
  await expect(sheetTrigger).toHaveCSS("height", "44px");
  expect(await sheetTrigger.evaluate((element) => getComputedStyle(element, "::before").blockSize)).toBe("32px");
  await tap(sheetTrigger);
  await expect(sheetTrigger).toHaveAttribute("aria-expanded", "true");
  expect(await frameGeometry()).toEqual(mobileBefore);
  const toolbarId = (await sheetTrigger.getAttribute("aria-controls"))!;
  await expect(alignmentButton).toHaveCount(0);
  await tap(sizeButton);
  const tall = page.getByRole("radio", { name: "Tall", exact: true });
  for (const control of [sheetTrigger, eighty, tall, manualButton]) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
  }
  const sheetWidthSaved = save();
  await tap(eighty);
  await sheetWidthSaved;
  const sheetHeightSaved = save();
  await tap(tall);
  await sheetHeightSaved;
  await expect(tall).toBeChecked();
  await expect(eighty).toBeChecked();
  await expect(sheetHeight).toHaveCount(0);
  await tap(page.getByRole("button", { name: "Size, back to actions" }));
  await tap(alignmentButton);
  await expect(center).toBeChecked();
  const sheetSaved = save();
  await tap(right);
  await sheetSaved;
  await assertEdge(roughSheet, "right");
  await expect(right).toBeChecked();
  await assertMoveAnchor(roughSheet, "Rough sheet");

  for (const scheme of ["paper", "night", "saffron"]) {
    await page.evaluate((value) => { document.documentElement.dataset.scheme = value; }, scheme);
    const accessibility = await new AxeBuilder({ page }).include(`[id="${toolbarId}"]`)
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
    expect(accessibility.violations, scheme).toEqual([]);
  }
  await page.emulateMedia({ forcedColors: "active" });
  await expect(right.locator("..")).toHaveCSS("border-top-width", "2px");
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(alignmentGroup).toBeVisible();
  const menuBox = (await alignmentGroup.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(320);

  await page.reload();
  await assertEdge(picture, "right");
  await assertEdge(pdf, "left");
  await assertEdge(roughSheet, "right");
  await reveal(sheetTrigger);
  await sizeButton.press("Enter");
  await expect(eighty).toHaveCount(0);
  await manualButton.press("Enter");
  const minimum = Number(await sheetWidth.getAttribute("aria-valuemin"));
  await expect(sheetWidth).toHaveAttribute("aria-valuenow", String(minimum));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sheetHeight).toHaveAttribute("aria-valuenow", "320");
  await expect(sheetWidth).toHaveAttribute("aria-valuenow", "80");
  await doneButton.press("Enter");
  await reveal(sheetTrigger);
  const resetSaved = save();
  await resetButton.press("Enter");
  await resetSaved;
  await expect(sheetTrigger).toBeFocused();
  await startResize(sheetTrigger);
  await expect(sheetWidth).toHaveAttribute("aria-valuenow", "100");
  await expect(sheetHeight).toHaveAttribute("aria-valuenow", "220");
  await sheetWidth.press("ArrowLeft");
  await sheetWidth.press("Escape");
  await reveal(sheetTrigger);
  await alignmentButton.press("Enter");
  await expect(right).toBeChecked();

  await setTouch(false);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await startResize(pictureTrigger);
  await expect.poll(async () => Number(await pictureSize.getAttribute("aria-valuemax"))).toBeGreaterThan(100);
  const maximum = Number(await pictureSize.getAttribute("aria-valuemax"));
  const wideSaved = save();
  await pictureSize.press("End");
  await wideSaved;
  await expect(pictureSize).toHaveAttribute("aria-valuenow", String(maximum));
  expect((await picture.boundingBox())!.width / (await editor.boundingBox())!.width).toBeCloseTo(maximum / 100, 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "100");
  const tinySaved = save();
  await pictureSize.press("Home");
  await tinySaved;
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "1");
  await expectInsetHandle(pictureBlock, pictureSize);
  await pictureSize.press("Escape");
  await expect(pictureTrigger).toBeFocused();
});

test("moving a PDF keeps its canvas mounted and saves its position", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
  await signIn(page);
  await chooseStyle(page, "Notes");
  await page.locator(".ProseMirror").fill("A paragraph before the PDF");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/pdf");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A paragraph after the PDF");
  await page.locator('[data-study-resource] input[type="file"]').setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: await samplePdf() });
  const card = page.locator("article[data-study-resource]");
  await expect(card.locator('canvas[aria-label="Page 1"]')).toBeVisible();
  const neighbors = () => card.evaluate((element) => {
    const block = element.closest("[data-study-widget]");
    return [block?.previousElementSibling?.textContent, block?.nextElementSibling?.textContent];
  });
  const surroundingText = ["A paragraph before the PDF", "A paragraph after the PDF"];
  await expect.poll(neighbors).toEqual(surroundingText);
  await page.reload();
  await expect.poll(neighbors).toEqual(surroundingText);
  await card.hover();
  await card.getByRole("button", { name: "Open sample.pdf" }).click();
  const reader = page.getByRole("dialog", { name: "sample.pdf" });
  const readerBox = await reader.boundingBox();
  expect(readerBox).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 });
  const tools = reader.getByRole("group", { name: "PDF tools" });
  const text = reader.locator(".pdf-text-layer span").filter({ hasText: /^Selectable text$/ });
  await expect(text).toBeAttached();
  await text.dblclick({ position: { x: 8, y: 8 } });
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain("Selectable");
  await tools.getByRole("button", { name: "Mark up this PDF" }).click();
  await tools.getByRole("button", { name: "Highlight", exact: true }).click();
  await expect(tools.getByRole("button", { name: "Highlight", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(reader.getByRole("status").filter({ hasText: "Palm rejection is experimental" })).toBeVisible();
  const drawing = reader.locator('svg[data-study-drawing="active"]');
  const surface = (await drawing.boundingBox())!;
  await page.mouse.move(surface.x + 60, surface.y + 120);
  await page.mouse.down();
  await page.mouse.move(surface.x + 160, surface.y + 130, { steps: 6 });
  await page.mouse.up();
  await expect(drawing.locator("path")).toHaveCount(1);
  await tools.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(drawing.locator("path")).toHaveCount(0);
  await reader.getByRole("button", { name: "Close", exact: true }).click();
  await expect(reader).toHaveCount(0);
  await page.evaluate(() => {
    const host = document.querySelector("[data-study-widget]")!;
    (window as unknown as { pdfMoveTest: unknown }).pdfMoveTest = { host, canvas: host.querySelector("canvas") };
  });
  await card.hover();
  await page.getByRole("button", { name: "Move sample.pdf", exact: true }).click();
  const synced = page.waitForResponse((response) => response.ok() && response.request().method() === "POST" && /\/api\/pieces\/[^/]+\/sync$/.test(response.url()));
  await page.getByRole("button", { name: "Move up" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Moved sample.pdf up" })).toBeAttached();
  await expect.poll(() => page.evaluate(() => {
    const saved = (window as unknown as { pdfMoveTest: { host: Element; canvas: Element } }).pdfMoveTest;
    const host = document.querySelector("[data-study-widget]");
    return host === saved.host && host?.querySelector("canvas") === saved.canvas;
  })).toBe(true);
  const atStart = () => card.evaluate((element) => {
    const block = element.closest("[data-study-widget]");
    return block?.parentElement?.firstElementChild === block;
  });
  await expect.poll(atStart).toBe(true);
  await synced;
  await page.reload();
  await expect(card.locator('canvas[aria-label="Page 1"]')).toBeVisible();
  await expect.poll(atStart).toBe(true);
  const fresh = await browser.newContext({ storageState: await page.context().storageState() });
  try {
    const device = await fresh.newPage();
    await device.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
    await device.goto(page.url());
    await expect(device.locator('.ProseMirror > [data-study-widget]:first-child canvas')).toBeVisible();
  } finally {
    await fresh.close();
  }
  const mark = page.getByRole("button", { name: "Show echoes" });
  if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.click();
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Piece deleted")).toBeVisible();
});

test("moving writing blocks keeps them clear of the formatting toolbar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
  await signIn(page);
  await chooseStyle(page, "Notes");
  const editor = page.locator(".ProseMirror");
  await editor.fill(Array.from({ length: 35 }, (_, i) => `Move visibility line ${i + 1}`).join("\n"));
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  const scroller = page.locator(".ink-editor");
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  const candidate = await page.evaluate(() => {
    const toolbar = document.querySelector('[role="toolbar"][aria-label="Formatting"]')!.getBoundingClientRect();
    return [...document.querySelectorAll(".ProseMirror > p")].find((el) => {
      const rect = el.getBoundingClientRect();
      return rect.bottom < toolbar.top - 10 && rect.bottom > toolbar.top - 65;
    })?.textContent;
  });
  expect(candidate).toBeTruthy();
  await page.getByText(candidate!, { exact: true }).hover();
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Move block", exact: true }).click();
    await page.getByRole("button", { name: "Move down" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Moved block down, position` })).toBeAttached();
    await expect.poll(async () => page.getByText(candidate!, { exact: true }).evaluate((el) => {
      const item = el.getBoundingClientRect();
      const toolbar = document.querySelector('[role="toolbar"][aria-label="Formatting"]')!.getBoundingClientRect();
      return item.bottom <= toolbar.top;
    })).toBe(true);
  }
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const mark = page.getByRole("button", { name: "Show echoes" });
  if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.click();
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Piece deleted")).toBeVisible();
});
