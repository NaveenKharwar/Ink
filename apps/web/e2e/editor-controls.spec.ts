import { chooseStyle, expect, signIn, test } from "./watch";

test("editor controls remain reachable on phone, tablet and desktop widths", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await signIn(page);
  await chooseStyle(page, "Notes");
  await expect(page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: /^Text style:/ })).toBeAttached();

  const editor = page.locator(".ProseMirror");
  await editor.click();
  await page.keyboard.type("A small note");
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Writing style: Notes" })).toBeVisible();
  await expect(editor).toContainText("A small note");
  await expect(page.getByRole("toolbar", { name: "Formatting" })).toContainText("Saved", { timeout: 15_000 });

  for (const width of [390, 900, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(editor).toContainText("A small note");
    const toolbar = page.getByRole("toolbar", { name: "Formatting" });
    await expect(toolbar).toBeVisible();
    const textStyle = toolbar.getByRole("button", { name: /^Text style:/ });
    await expect(textStyle).toBeAttached();
    await textStyle.click();
    const blockMenu = page.getByRole("listbox", { name: "Text style" });
    await expect(blockMenu).toBeVisible();
    for (const label of ["Paragraph", "Heading 1", "Heading 2", "Heading 3"]) {
      await expect(blockMenu.getByRole("option", { name: label, exact: true })).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(blockMenu).toHaveCount(0);
    for (const label of ["Bold", "Italic", "Bullet list", "Numbered list", "Link", "Picture", "Quote", "Scene break"]) {
      await expect(toolbar.getByRole("button", { name: label, exact: true })).toBeAttached();
    }
    await toolbar.getByRole("button", { name: "Link", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Link address" })).toBeVisible();
    await page.keyboard.press("Escape");
    await toolbar.getByRole("button", { name: "Picture" }).click();
    await expect(page.getByRole("dialog", { name: "Add a picture" })).toBeVisible();
    await page.getByRole("dialog", { name: "Add a picture" }).getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog", { name: "Add a picture" })).toHaveCount(0);
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    await page.getByRole("button", { name: "Close menu" }).click();
  }

  await page.evaluate(() => {
    const editor = (document.querySelector(".ProseMirror") as unknown as { editor: any }).editor;
    editor.chain().focus().setTextSelection({ from: 3, to: 8 }).run();
  });
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(editor.locator("strong")).toContainText("small");
  await page.keyboard.press("ControlOrMeta+i");
  await expect(editor.locator("strong em, em strong")).toContainText("small");

  const mark = page.getByRole("button", { name: "Show echoes" });
  await page.setViewportSize({ width: 1200, height: 640 });
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  const toolbar = page.getByRole("toolbar", { name: "Formatting" });
  const rowControls = [
    toolbar.getByRole("button", { name: /^Text style:/ }),
    toolbar.getByRole("button", { name: /^Language:/ }),
    toolbar.getByRole("button", { name: "Hide the tool bar" })
  ];
  await expect.poll(async () => {
    const centers = await Promise.all(rowControls.map((control) =>
      control.evaluate((element) => {
        const { top, height } = element.getBoundingClientRect();
        return top + height / 2;
      })
    ));
    return Math.max(...centers) - Math.min(...centers);
  }).toBeLessThan(2);
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Piece deleted")).toBeVisible();
});
