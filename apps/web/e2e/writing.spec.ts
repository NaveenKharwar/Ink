import { chooseStyle, expect, signIn, test } from "./watch";

test("a writer writes a piece, it saves, and they delete it for good", async ({ page }) => {
  await signIn(page);
  const line = `A browser test line ${Date.now()}`;
  await chooseStyle(page, "Poem");
  await page.locator(".ProseMirror").click();
  await page.keyboard.type(line);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Writing style: Poem" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Your writing" })).toHaveText(line);
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });
  const id = page.url().split("/p/")[1]!;

  // On a wide screen Echoes may already be open (it is remembered); the mark's pressed state says which.
  const mark = page.getByRole("button", { name: "Show echoes" });
  if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await page.getByText("Delete this piece").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Piece deleted")).toBeVisible();

  const status = await page.evaluate(async (pieceId) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))!;
    const token = JSON.parse(localStorage.getItem(key)!).access_token;
    return (await fetch(`/api/pieces/${pieceId}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })).status;
  }, id);
  expect(status).toBe(404);
});

test("a blank page offers three actions without selecting a style or creating a piece", async ({ page, problems }) => {
  await signIn(page);
  const styles = page.getByRole("group", { name: "How do you want to write?" });
  const editor = page.getByRole("textbox", { name: "Your writing" });
  const story = styles.getByRole("button", { name: /^Story/ });
  const poem = styles.getByRole("button", { name: /^Poem/ });
  const start = page.getByRole("button", { name: /^Start a / });
  const echoes = page.getByRole("button", { name: "Show echoes" });
  await expect(styles.getByRole("button")).toHaveCount(3);
  await expect(styles.locator("[aria-pressed=false]")).toHaveCount(3);
  await expect(start).toHaveCount(0);
  await expect(echoes).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  await story.focus();
  await page.keyboard.type("a quick thought ");
  await expect(page.getByRole("status").filter({ hasText: "Choose a style before typing" })).toBeVisible();
  await expect(start).toHaveCount(0);
  await page.evaluate(() => document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { bubbles: true })));
  await expect(page.getByText("Choose a style, then paste again.")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(start).toHaveText("Start a story");
  await expect(editor).toHaveCount(0);
  await expect(echoes).toHaveCount(0);
  await page.clock.fastForward(1500);
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(styles).toBeVisible();
  await expect(start).toHaveCount(0);
  await poem.click();
  await expect(start).toHaveText("Start a poem");
  await page.keyboard.press("Tab");
  await expect(story).toBeFocused();
  await page.keyboard.press("Space");
  await expect(poem).toHaveAttribute("aria-pressed", "false");
  await expect(story).toHaveAttribute("aria-pressed", "true");
  await start.focus();
  await page.keyboard.press("Escape");
  await expect(story).toBeFocused();
  await expect(start).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(echoes).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText("");
  await expect(page.getByRole("button", { name: "Writing style: Story" })).toBeVisible();
  await page.clock.fastForward(1500);
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(styles).toBeVisible();
  await expect(editor).toHaveCount(0);
  expect(problems).toEqual([]);
});

test.describe("touch writing", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("the sheet fits short screens and remains usable with enlarged text and missing art", async ({ page }) => {
    await page.route("**/styles/*.webp", route => route.abort());
    await signIn(page);
    const group = page.getByRole("group", { name: "How do you want to write?" });
    const heading = page.getByRole("heading", { name: "What are you writing?" });
    await expect(group).toBeVisible();
    await expect(group.locator("img")).toHaveCount(0);
    await group.getByRole("button", { name: /^Story/ }).tap();
    await page.touchscreen.tap(190, 160);
    await expect(page.getByRole("button", { name: "Start a story" })).toBeVisible();
    await page.getByRole("button", { name: "Focus", exact: true }).tap();
    await page.setViewportSize({ width: 667, height: 320 });
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(group).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Exit focus" }).tap();
    await page.setViewportSize({ width: 320, height: 256 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await expect(heading).toBeInViewport();
    const title = await page.getByRole("button", { name: /^Rename:/ }).boundingBox();
    const language = await page.getByRole("button", { name: /^Language:/ }).boundingBox();
    expect(title!.width).toBeGreaterThanOrEqual(24);
    expect(title!.x + title!.width).toBeLessThanOrEqual(language!.x);
    expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth && document.body.scrollWidth <= innerWidth)).toBe(true);
    const notes = group.getByRole("button", { name: /^Notes/ });
    await notes.focus();
    await expect(notes).toBeInViewport();
    await notes.tap();
    await expect(notes).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Start a note" }).tap();
    await expect(page.getByRole("textbox", { name: "Your writing" })).toBeFocused();
  });

  test("Start opens the editor and switching styles keeps the first sentence", async ({ page, problems }) => {
    await signIn(page);
    await page.getByRole("button", { name: /^Notes.*Headings/ }).tap();
    const editor = page.getByRole("textbox", { name: "Your writing" });
    await expect(editor).toHaveCount(0);
    await page.getByRole("button", { name: "Start a note" }).tap();
    await expect(editor).toBeFocused();
    await expect(page.getByRole("button", { name: "Show echoes" })).toHaveAttribute("aria-pressed", "false");
    await expect(editor).toHaveAttribute("spellcheck", "true");
    const line = "Test 01 – café नमस्ते";
    await page.keyboard.insertText(line);
    await page.getByRole("button", { name: "Writing style: Notes" }).tap();
    await page.getByRole("option", { name: /^Poem/ }).tap();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText(line);
    await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByRole("button", { name: "Writing style: Poem" })).toBeVisible();
    await expect(editor).toHaveText(line);
    await expect(page.getByRole("group", { name: "How do you want to write?" })).toHaveCount(0);
    await page.getByRole("button", { name: "Show echoes" }).tap();
    await page.getByText("Delete this piece").tap();
    await page.getByRole("button", { name: "Delete", exact: true }).tap();
    await expect(page.getByText("Piece deleted")).toBeVisible();
    expect(problems).toEqual([]);
  });
});
