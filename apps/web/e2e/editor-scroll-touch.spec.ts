import { devices } from "@playwright/test";
import { chooseStyle, expect, signIn, test } from "./watch";

test.use({ ...devices["Pixel 7"] });

test("a viewport change while scrolling up does not return to the cursor", async ({ page }) => {
  await page.addInitScript(() => {
    const viewport = new EventTarget();
    Object.defineProperties(viewport, {
      height: { value: window.innerHeight, writable: true },
      offsetTop: { value: 0, writable: true }
    });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  });
  await signIn(page);
  await chooseStyle(page, "Poem");
  const editor = page.locator(".ProseMirror");
  await editor.click();
  await page.keyboard.insertText(Array.from({ length: 70 }, (_, i) => `A line on the page ${i + 1}`).join("\n"));
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("toolbar", { name: "Formatting" })).toContainText("Saved", { timeout: 15_000 });

  const scroll = page.locator(".ink-editor");
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "offsetTop", { value: 36, writable: true });
    Object.defineProperty(viewport, "height", { value: window.innerHeight - 40, writable: true });
    viewport.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => page.locator("main").evaluate((el) => el.parentElement?.parentElement?.style.top)).toBe("");
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "offsetTop", { value: 0, writable: true });
    Object.defineProperty(viewport, "height", { value: window.innerHeight, writable: true });
    viewport.dispatchEvent(new Event("scroll"));
    const editor = (document.querySelector(".ProseMirror") as unknown as { editor: any }).editor;
    editor.chain().focus().setTextSelection(editor.state.doc.content.size - 1).run();
  });
  const changeHeight = (covered: number) =>
    page.evaluate((amount) => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, "height", { value: window.innerHeight - amount, writable: true });
      viewport.dispatchEvent(new Event("resize"));
    }, covered);

  await changeHeight(220);
  await expect(page.getByRole("button", { name: "Hide keyboard" })).toBeVisible();
  await expect.poll(() => page.locator("main").evaluate((el) => el.parentElement?.parentElement?.style.height)).not.toBe("");
  await scroll.evaluate((el) => (el.scrollTop = 0));
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(0);
  await changeHeight(240);
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeLessThan(20);
  await page.getByRole("button", { name: "Hide keyboard" }).click();
  await changeHeight(0);
  await expect.poll(() => page.locator("main").evaluate((el) => el.parentElement?.parentElement?.style.height)).toBe("");

  const mark = page.getByRole("button", { name: "Show echoes" });
  if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.click();
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Piece deleted")).toBeVisible();
});
