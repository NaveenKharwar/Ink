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

  await page.setViewportSize({ width: 1440, height: 900 });
  const pdfOptions = pdf.getByRole("button", { name: "alignment.pdf options" });
  const sheetOptions = roughSheet.getByRole("button", { name: "Rough sheet options" });
  const resize = pdf.getByRole("slider", { name: "Preview width" });
  await page.mouse.move(0, 0);
  await expect(resize).toHaveCSS("opacity", "0");
  await pdf.hover();
  await expect(resize).toHaveCSS("opacity", "1");
  await resize.press("ArrowLeft");
  await expect(resize).toHaveAttribute("aria-valuenow", "95");
  const focusMark = resize.locator("[data-resize-grip]");
  await expect(focusMark).toHaveCSS("outline-width", "2px");
  await expect(focusMark).toHaveCSS("outline-offset", "2px");
  await expect(focusMark).toHaveCSS("box-shadow", /0px 0px 0px 2px$/);
  const focusColors = await focusMark.evaluate((element) => {
    const { outlineColor, boxShadow } = getComputedStyle(element);
    return [outlineColor, boxShadow.slice(0, boxShadow.indexOf(")") + 1)];
  });
  expect(focusColors[0]).not.toBe(focusColors[1]);
  await expectInsetHandle(pdf, resize);
  await expectInsetHandle(pdf, pdf.getByRole("slider", { name: "Preview height" }));
  const assertCenteredResize = async () => {
    const image = (await picture.boundingBox())!;
    const resized = (await pdf.boundingBox())!;
    const sheet = (await roughSheet.boundingBox())!;
    expect(resized.width / image.width).toBeCloseTo(0.95, 2);
    expect(Math.abs(resized.x + resized.width / 2 - image.x - image.width / 2)).toBeLessThan(1);
    expect(Math.abs(sheet.width - image.width)).toBeLessThan(1);
  };
  await assertCenteredResize();

  await page.setViewportSize({ width: 390, height: 900 });
  await roughSheet.hover();
  const heightHandle = roughSheet.getByRole("slider", { name: "Preview height" });
  await heightHandle.scrollIntoViewIfNeeded();
  await expectInsetHandle(roughSheet, heightHandle);
  await expectInsetHandle(roughSheet, roughSheet.getByRole("slider", { name: "Preview width" }));
  const initialHeight = Number(await heightHandle.getAttribute("aria-valuenow"));
  const handle = (await heightHandle.boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 40);
  await page.mouse.up();
  await expect(heightHandle).toHaveAttribute("aria-valuenow", String(initialHeight + 40));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.mouse.move(0, 0);
  await expect(resize).toHaveAttribute("aria-valuenow", "95");
  await resize.press("Escape");
  await expect(pdfOptions).toBeFocused();
  await expect(resize).toHaveCSS("opacity", "0");
  await expect(heightHandle).toHaveAttribute("aria-valuenow", String(initialHeight + 40));
  await assertCenteredResize();

  const pictureBlock = editor.locator("figure");
  const pictureOptions = pictureBlock.getByRole("button", { name: "Picture options" });
  const pictureSize = pictureBlock.getByRole("slider", { name: "Picture size" });

  const waitForSave = () => page.waitForResponse((response) =>
    response.ok() && response.request().method() === "POST" && /\/api\/pieces\/[^/]+\/sync$/.test(response.url())
  );
  const widthSaved = waitForSave();
  await pictureSize.press("ArrowLeft");
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "95");
  await widthSaved;

  await page.setViewportSize({ width: 390, height: 844 });
  await pictureSize.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const assertInsetGrip = async () => {
    const image = (await picture.boundingBox())!;
    const handle = (await pictureSize.boundingBox())!;
    const aspect = await picture.evaluate((element: HTMLImageElement) => element.naturalWidth / element.naturalHeight);
    expect(Math.abs(image.width - image.height * aspect)).toBeLessThan(1);
    expect(handle.width).toBe(44);
    expect(handle.height).toBe(44);
    expect(Math.abs(image.x + image.width - handle.x - handle.width - 4)).toBeLessThan(1);
    expect(Math.abs(image.y + image.height - handle.y - handle.height - 4)).toBeLessThan(1);
  };
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await pictureOptions.scrollIntoViewIfNeeded();
  const options = (await pictureOptions.boundingBox())!;
  const tap = { x: Math.round(options.x + options.width / 2), y: Math.round(options.y + options.height / 2) };
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [tap] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(pictureOptions).toHaveAttribute("aria-expanded", "true");
  await expect(pictureSize).toHaveCSS("opacity", "1");
  await assertInsetGrip();
  const handleBox = (await pictureSize.boundingBox())!;
  const corner = { x: Math.round(handleBox.x + handleBox.width / 2), y: Math.round(handleBox.y + handleBox.height / 2) };
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [corner] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: corner.x - 24, y: corner.y - 24 }] });
  await expect.poll(async () => Number(await pictureSize.getAttribute("aria-valuenow"))).toBeLessThan(90);
  await assertInsetGrip();
  const savedSize = await pictureSize.getAttribute("aria-valuenow");
  const pictureSaved = waitForSave();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await pictureSaved;

  await page.reload();
  await expect(pictureSize).toHaveCSS("opacity", "0");
  await expect(pictureSize).toHaveAttribute("aria-valuenow", savedSize!);
  await assertInsetGrip();
  await pictureSize.press("Escape");
  await expect(pictureOptions).toBeFocused();
  await expect(pictureSize).toHaveCSS("opacity", "0");
  await pictureSize.press("Home");
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "1");
  const [tinyPicture, compactGrip] = await Promise.all([picture.boundingBox(), pictureSize.boundingBox()]);
  expect(compactGrip!.y).toBeGreaterThan(tinyPicture!.y + tinyPicture!.height);
  await expectInsetHandle(pictureBlock, pictureSize);

  await pictureOptions.press("Enter");
  const pictureReset = waitForSave();
  await pictureBlock.getByRole("button", { name: "Reset size" }).press("Enter");
  await pictureReset;
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "100");
  await pdfOptions.press("Enter");
  await pdf.getByRole("button", { name: "Reset size" }).press("Enter");
  await expect(resize).toHaveAttribute("aria-valuenow", "100");
  await sheetOptions.press("Enter");
  const studyReset = waitForSave();
  await roughSheet.getByRole("button", { name: "Reset size" }).press("Enter");
  await studyReset;
  await page.reload();
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "100");
  await expect(resize).toHaveAttribute("aria-valuenow", "100");
  await expect(heightHandle).toHaveAttribute("aria-valuenow", "220");

  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect.poll(async () => Number(await pictureSize.getAttribute("aria-valuemax"))).toBeGreaterThan(100);
  const maximum = (await pictureSize.getAttribute("aria-valuemax"))!;
  await expect(resize).toHaveAttribute("aria-valuemax", maximum);
  await expect(roughSheet.getByRole("slider", { name: "Preview width" })).toHaveAttribute("aria-valuemax", maximum);
  const wideSaved = waitForSave();
  await pictureSize.press("End");
  await expect(pictureSize).toHaveAttribute("aria-valuenow", maximum);
  await wideSaved;
  const assertWidePicture = async () => {
    const image = (await picture.boundingBox())!;
    const writingColumn = (await pictureBlock.boundingBox())!;
    expect(image.width / writingColumn.width).toBeCloseTo(Number(maximum) / 100, 2);
    expect(Math.abs(image.x + image.width / 2 - writingColumn.x - writingColumn.width / 2)).toBeLessThan(1);
    await assertInsetGrip();
  };
  await assertWidePicture();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(pictureSize).toHaveAttribute("aria-valuenow", "100");
  await expect(pictureSize).toHaveAttribute("aria-valuemax", "100");
  await expect.poll(() => editor.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(pictureSize).toHaveAttribute("aria-valuenow", maximum);
  await assertWidePicture();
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
