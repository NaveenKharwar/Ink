import { chooseStyle, expect, signIn, test } from "./watch";

test("a writer writes a piece, it saves, and they delete it for good", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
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

  const title = `${line} ${"writing".repeat(16)}`;
  await page.getByRole("button", { name: /^Rename:/ }).click();
  const titleField = page.getByRole("textbox", { name: "Name of this piece" });
  await titleField.fill(title);
  await titleField.press("Enter");
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });

  await page.goto("/");
  await chooseStyle(page, "Notes");
  const note = `A browser test note ${Date.now()}`;
  await page.keyboard.insertText(note);
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });
  const noteId = page.url().split("/p/")[1]!;

  await page.goto("/");
  const recent = page.getByRole("complementary", { name: "Where you left off" });
  const piece = recent.getByRole("region", { name: "Poems" }).getByRole("link", { name: title });
  await expect(piece).toBeInViewport();
  await expect(recent.getByRole("region", { name: "Notes" }).getByRole("link", { name: note })).toHaveAttribute("href", `/p/${noteId}`);
  await expect(recent.getByText("Early release")).toBeInViewport();
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Early release")).toHaveCount(0);
  await page.setViewportSize({ width: 1199, height: 900 });
  await expect(recent).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Early release")).toBeAttached();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(recent.getByText("Early release")).toBeInViewport();
  await recent.getByRole("button", { name: "Dismiss early release note" }).click();
  await expect(recent.getByText("Early release")).toHaveCount(0);
  await expect(recent.getByRole("separator")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "What are you writing?" })).toBeFocused();
  await page.setViewportSize({ width: 1199, height: 900 });
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Early release")).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(piece).toBeInViewport();
  await piece.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/p/${id}$`));
  await expect(recent).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Your writing" })).toHaveText(line);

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
  const noteCleanup = await page.evaluate(async (pieceId) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))!;
    const token = JSON.parse(localStorage.getItem(key)!).access_token;
    return (await fetch(`/api/pieces/${pieceId}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } })).ok;
  }, noteId);
  expect(noteCleanup).toBe(true);
});

test("a blank page offers three actions without selecting a style or creating a piece", async ({ page, problems }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const styles = page.getByRole("group", { name: "How do you want to write?" });
  const editor = page.getByRole("textbox", { name: "Your writing" });
  const story = styles.getByRole("button", { name: /^Story/ });
  const poem = styles.getByRole("button", { name: /^Poem/ });
  const start = page.getByRole("button", { name: /^Start a / });
  const echoes = page.getByRole("button", { name: "Show echoes" });
  const panel = page.getByRole("complementary", { name: "Echoes", includeHidden: true });
  const recent = page.getByRole("complementary", { name: "Where you left off", includeHidden: true });
  await expect(styles.getByRole("button")).toHaveCount(3);
  await expect(styles.locator("[aria-pressed=false]")).toHaveCount(3);
  await expect(start).toHaveCount(0);
  await expect(panel).not.toBeInViewport();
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
  await expect(panel).not.toBeInViewport();
  await expect(editor).toHaveCount(0);
  await expect(echoes).toHaveCount(0);
  await page.clock.fastForward(1500);
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(styles).toBeVisible();
  await expect(start).toHaveCount(0);
  const heading = page.getByRole("heading", { name: "What are you writing?" });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = Array.from(document.querySelectorAll("img"));
    await Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }))));
    const drawer = document.querySelector(".style-drawer");
    if (drawer) await Promise.all(drawer.getAnimations().map((a) => a.finished.catch(() => {})));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const headingBefore = await heading.boundingBox();
  await poem.click();
  await expect(start).toHaveText("Start a poem");
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const headingAfter = await heading.boundingBox();
  expect(Math.abs(headingAfter!.y - headingBefore!.y)).toBeLessThanOrEqual(1);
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
  await expect(panel).toBeInViewport();
  await expect(recent).toHaveCount(0);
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
    await page.setViewportSize({ width: 667, height: 320 });
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(group).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 390, height: 844 });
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
    const focus = await page.getByRole("button", { name: "Focus", exact: true }).boundingBox();
    expect(title!.width).toBeGreaterThanOrEqual(24);
    expect(title!.x + title!.width).toBeLessThanOrEqual(focus!.x);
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

test("Where you left off shows only non-empty drafts, handles loading skeleton and errors", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const now = new Date().toISOString();
  const older = new Date(Date.now() - 60_000).toISOString();
  const oldest = new Date(Date.now() - 120_000).toISOString();
  const items = [
    { id: "00000000-0000-4000-8000-000000000001", title: "Finished poem", status: "finished", lines: ["Should hide"], language: "en", style: "poem", isFragment: false, includeInMemory: true, createdAt: now, updatedAt: now },
    { id: "00000000-0000-4000-8000-000000000002", title: null, status: "draft", lines: ["   "], language: "en", style: "poem", isFragment: false, includeInMemory: true, createdAt: now, updatedAt: now },
    { id: "00000000-0000-4000-8000-000000000003", title: "Titled empty story", status: "draft", lines: [], language: "en", style: "story", isFragment: false, includeInMemory: true, createdAt: oldest, updatedAt: now },
    { id: "00000000-0000-4000-8000-000000000004", title: null, status: "draft", lines: ["Newest poem"], language: "en", style: null, isFragment: false, includeInMemory: true, createdAt: oldest, updatedAt: now },
    { id: "00000000-0000-4000-8000-000000000005", title: null, status: "draft", lines: ["Second poem"], language: "en", style: "poem", isFragment: false, includeInMemory: true, createdAt: oldest, updatedAt: older },
    { id: "00000000-0000-4000-8000-000000000006", title: null, status: "draft", lines: ["Third poem excluded"], language: "en", style: "poem", isFragment: false, includeInMemory: true, createdAt: oldest, updatedAt: oldest }
  ];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/library", async (route) => {
    await gate;
    await route.fulfill({ json: { items } });
  });
  await signIn(page);
  await expect(page.getByRole("status", { name: "Loading recent drafts" })).toBeVisible();
  await expect(page.getByText("Early release")).toBeVisible();
  release();
  const recent = page.getByRole("complementary", { name: "Where you left off" });
  await expect(recent.getByRole("region", { name: "Poems" }).getByRole("link")).toHaveCount(2);
  await expect(recent.getByRole("link", { name: "Newest poem" })).toBeVisible();
  await expect(recent.getByRole("link", { name: "Second poem" })).toBeVisible();
  await expect(recent.getByRole("link", { name: "Third poem excluded" })).toHaveCount(0);
  await expect(recent.getByRole("link", { name: "Finished poem" })).toHaveCount(0);
  await expect(recent.getByRole("link", { name: "Untitled" })).toHaveCount(0);
  await expect(recent.getByRole("region", { name: "Stories" }).getByRole("link", { name: "Titled empty story" })).toBeVisible();
  await expect(recent.getByRole("region", { name: "Notes" })).toHaveCount(0);
  await page.unroute("**/api/library");
  await page.route("**/api/library", (route) => route.fulfill({ status: 500, json: { error: "failed" } }));
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.getByRole("status", { name: "Loading recent drafts" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
});
