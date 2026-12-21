import { expect, signIn, test } from "./watch";

test("rough sheet gestures do not move the phone to the menu", async ({ page }) => {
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
  await page.keyboard.type("/rough");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Open Rough sheet" }).click();
  const sheet = page.getByRole("dialog", { name: "Rough sheet" });
  await expect(sheet).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.scheme = "night"; });
  await sheet.getByRole("button", { name: "Canvas background" }).click();
  await sheet.getByRole("button", { name: "Stone background with dark marks" }).click();
  const canvas = sheet.locator("canvas.excalidraw__canvas.static");
  await expect.poll(() => canvas.evaluate((element) => {
    const pixel = (element as HTMLCanvasElement).getContext("2d")?.getImageData(10, 10, 1, 1).data;
    return pixel ? Array.from(pixel).slice(0, 3) : [];
  })).toEqual([235, 235, 231]);
  await expect(canvas).toHaveCSS("filter", "none");
  await sheet.evaluate((dialog) => {
    dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: 90 }));
    dialog.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", clientX: 220 }));
  });
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to the page" })).toHaveCount(0);
  await expect(page.locator(".ProseMirror")).toBeVisible();
  const echoes = page.getByRole("button", { name: "Show echoes" });
  if ((await echoes.getAttribute("aria-pressed")) !== "true") await echoes.click();
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
});
