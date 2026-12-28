import { fileURLToPath } from "node:url";
import type { Locator } from "@playwright/test";
import { chooseStyle, expect, signIn, test } from "./watch";

const sample = fileURLToPath(new URL("../../api/bruno/4 Pictures/sample.jpg", import.meta.url));

async function visibleArea(frame: Locator) {
  const image = frame.getByTestId("cover-image").or(frame.locator("..").locator(".reactEasyCrop_Image"));
  const [bounds, photo] = await Promise.all([frame.boundingBox(), image.boundingBox()]);
  if (!bounds || !photo || photo.width === 0 || photo.height === 0) return null;
  return [
    ((bounds.x - photo.x) / photo.width) * 100,
    ((bounds.y - photo.y) / photo.height) * 100,
    (bounds.width / photo.width) * 100,
    (bounds.height / photo.height) * 100
  ];
}

test("a saved cover keeps the crop frame across screen sizes and reopens with the same crop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await chooseStyle(page, "Poem");
  await page.locator(".ProseMirror").click();
  await page.keyboard.type("A piece with a cover");
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);

  await page.getByRole("button", { name: "Add a cover" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload a picture" }).click();
  await (await chooser).setFiles(sample);
  const frame = page.getByTestId("cropper");
  const use = page.getByRole("button", { name: "Use this", exact: true });
  await expect(use).toBeEnabled();
  await page.getByLabel("Zoom").fill("2.25");
  await frame.press("ArrowRight");
  await frame.press("ArrowDown");
  const expected = (await visibleArea(frame))!;
  const cover = page.getByTestId("piece-cover");
  const compare = async (target: Locator) => {
    await expect.poll(async () => {
      const actual = await visibleArea(target);
      return actual ? Math.max(...actual.map((value, i) => Math.abs(value - expected[i]!))) : Infinity;
    }).toBeLessThan(0.35);
  };

  await use.click();
  await expect(cover.getByTestId("cover-image")).toHaveCSS("opacity", "1");
  await compare(cover);
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });
  for (const width of [1920, 768, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await compare(cover);
    await expect.poll(() => cover.evaluate((element) => {
      const frame = element.getBoundingClientRect();
      const paper = element.closest(".ink-editor")?.firstElementChild?.getBoundingClientRect();
      return paper ? Math.max(Math.abs(frame.left - paper.left), Math.abs(frame.right - paper.right)) : Infinity;
    })).toBeLessThan(1);
  }

  await page.reload();
  await expect(cover.getByTestId("cover-image")).toHaveCSS("opacity", "1");
  await compare(cover);
  const toolbar = cover.locator("..").locator(".action-chip-toolbar");
  await page.mouse.move(0, 0);
  await expect(toolbar).toHaveCSS("opacity", "0");
  await cover.hover();
  await expect(toolbar).toHaveCSS("opacity", "1");
  const styleButton = toolbar.getByRole("button", { name: "Style", exact: true });
  await expect(toolbar).toHaveCSS("height", "32px");
  await expect(toolbar).toHaveCSS("gap", "4px");
  await expect(styleButton).toHaveCSS("height", "28px");
  await styleButton.click();
  const stylePanel = page.getByRole("listbox", { name: "Cover style for this piece" });
  await expect(stylePanel).toHaveClass(/action-chip/);
  await expect(stylePanel.getByRole("option").first()).toHaveCSS("height", "32px");
  await styleButton.click();
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  await compare(frame);
  await use.click();
  await compare(cover);

  await cover.hover();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  const confirmDialog = page.getByRole("alertdialog", { name: "Remove cover?" });
  await expect(confirmDialog).toBeVisible();
  const dangerButton = confirmDialog.getByRole("button", { name: "Remove cover", exact: true });
  expect(await confirmDialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const contrast = await dangerButton.evaluate((el) => {
    const parse = (css: string) => css.match(/\d+(\.\d+)?/g)!.map(Number).slice(0, 3);
    const lum = (rgb: number[]) => rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const s = getComputedStyle(el);
    const [a, b] = [lum(parse(s.color)), lum(parse(s.backgroundColor))].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  await confirmDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(cover).toBeVisible();
  await cover.hover();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await confirmDialog.getByRole("button", { name: "Remove cover", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add a cover" })).toBeVisible();
});
