import { PDFDocument } from "pdf-lib";
import { expect, signIn, test } from "./watch";

async function samplePdf() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 400]);
  page.drawRectangle({ x: 20, y: 20, width: 100, height: 100 });
  page.drawText("Selectable text", { x: 20, y: 350 });
  return Buffer.from(await pdf.save());
}

test("moving a PDF keeps its canvas mounted and saves its position", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => sessionStorage.setItem("ink-study-preview", "1"));
  await signIn(page);
  await page.getByRole("button", { name: /Notes.*Headings/ }).click();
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
  await page.getByRole("button", { name: /Notes.*Headings/ }).click();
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
