import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { chooseStyle, expect, signIn, test } from "./watch";

const SAMPLE = fileURLToPath(new URL("../../api/bruno/4 Pictures/sample.jpg", import.meta.url));

// Writes a new piece in the given style and waits until it is saved; returns its id.
async function write(page: Page, style: "Poem" | "Notes", text: string) {
  await page.goto("/");
  await chooseStyle(page, style);
  await page.keyboard.type(text);
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: `Writing style: ${style}` })).toBeVisible();
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });
  return page.url().split("/p/")[1]!;
}

const token = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))!;
    return JSON.parse(localStorage.getItem(key)!).access_token as string;
  });

test("All writing keeps its narrowing in the address through refresh and Back", async ({ page }) => {
  await signIn(page);
  // A poem and a Notes piece, so the list holds more than one style.
  const stamp = Date.now();
  const line = `An address test note ${stamp}`;
  const ids = [await write(page, "Poem", `An address test poem ${stamp}`), await write(page, "Notes", line)];
  const id = ids[1]!;

  // Drafts from the menu, then Notes on the page: the address says both.
  await page.goto("/all");
  const menu = page.getByRole("button", { name: "Open menu" });
  await expect(menu).toBeVisible();
  await menu.click();
  const drafts = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Drafts/ });
  await expect(drafts).toBeInViewport();
  await drafts.click();
  await expect(page).toHaveURL(/\/all\?filter=draft$/);
  await page.getByRole("group", { name: "Writing style" }).getByRole("button", { name: /^Notes/ }).click();
  await expect(page).toHaveURL(/\/all\?filter=draft&style=notes$/);

  // A refresh keeps it.
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem;
    const reads: string[] = [];
    Object.assign(window, { cacheReads: reads });
    Storage.prototype.getItem = function (key: string) {
      if (this === sessionStorage && /^ink:(library|noticed):/.test(key)) reads.push(key.split(":")[1]!);
      return read.call(this, key);
    };
  });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Drafts");
  await expect(page.getByRole("group", { name: "Writing style" }).getByRole("button", { name: /^Notes/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(line)).toBeVisible();
  const reads = await page.evaluate(() => Reflect.get(window, "cacheReads") as string[]);
  expect(reads.sort()).toEqual(["library", "noticed"]);

  // Opening a piece and coming Back returns to the same narrowed list.
  await page.getByText(line).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/all\?filter=draft&style=notes$/);
  await expect(page.getByRole("group", { name: "Writing style" }).getByRole("button", { name: /^Notes/ })).toHaveAttribute("aria-pressed", "true");

  // A list with one style still shows its words, and a chosen style it doesn't hold leaves the address.
  await page.getByRole("group", { name: "Writing style" }).getByRole("button", { name: /^Poems/ }).click();
  await expect(page).toHaveURL(/\/all\?filter=draft&style=poem$/);
  await page.goto(`/all?season=2020-winter&style=notes`);
  await expect(page).toHaveURL(/\/all\?season=2020-winter$/);
  await page.goBack();

  // Choosing again replaced the step: Back leaves All writing instead of undoing each choice.
  await page.goBack();
  await expect(page).not.toHaveURL(/\/all/);

  for (const piece of ids) {
    const res = await page.request.delete(`/api/pieces/${piece}`, { headers: { Authorization: `Bearer ${await token(page)}` } });
    expect(res.status()).toBe(204);
  }
});

test("the open picture is in the address (/pictures?id=<id>): Back closes it, a refresh opens it, an unknown one shows the grid", async ({ page }) => {
  await signIn(page);
  await page.goto("/pictures");
  await expect(page.getByText(/^\d+ files?\b/)).toBeVisible();
  const pictures = page.getByRole("button", { name: "Open picture" });
  const previous = await pictures.count();
  const uploaded = page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/files\/pictures\/[0-9a-f-]{36}\?size=small$/.test(r.url()));
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await (await chooser).setFiles(SAMPLE);
  const id = (await uploaded).url().match(/pictures\/([0-9a-f-]{36})/)![1]!;

  // The upload response can precede React inserting the new first tile.
  await expect(pictures).toHaveCount(previous + 1);
  await pictures.first().click();
  await expect(page).toHaveURL(new RegExp(`/files\\?id=${id}$`));
  await expect(page.getByRole("dialog", { name: "Picture" })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/files$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto(`/pictures?id=${id}`);
  await expect(page.getByRole("dialog", { name: "Picture" })).toBeVisible();
  // Opened from the address, closing has no step to take back: the address just drops the picture.
  await page.getByRole("dialog", { name: "Picture" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/files$/);

  await page.goto("/pictures?id=00000000-0000-4000-8000-000000000000");
  await expect(page.getByText(/^\d+ files?\b/)).toBeVisible();
  await expect(page).toHaveURL(/\/files$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const res = await page.request.delete(`/api/files/pictures/${id}`, { headers: { Authorization: `Bearer ${await token(page)}` } });
  expect(res.status()).toBe(204);
});

test("open search is in the address as ?search, never the words typed: Back closes it, a piece from it replaces it", async ({ page }) => {
  await signIn(page);
  const word = `searchaddress${Date.now()}`;
  const line = "A search address note";
  const id = await write(page, "Notes", line);
  await page.getByRole("button", { name: `Rename: ${line}` }).click();
  await page.getByRole("textbox", { name: "Name of this piece" }).fill(word);
  await page.getByRole("textbox", { name: "Name of this piece" }).press("Enter");
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });

  await page.goto("/all?style=notes");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Search your writing" });
  const menu = page.getByRole("button", { name: "Open menu" });

  // Opening adds one step; typing never reaches the address.
  await menu.focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/all\?style=notes&search$/);
  await expect(dialog.locator('[data-scrollbar="visible"]')).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Clear search" })).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Search" }).fill(word);
  await expect(dialog.getByRole("button", { name: "Clear search" })).toBeVisible();
  await expect(dialog.getByRole("option").first()).toContainText(word);
  await expect(dialog.getByRole("option").first()).toContainText(line);
  await expect(dialog.getByRole("option").first().locator("mark")).toHaveText(word);
  await expect(dialog.getByText("Your words", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Close in meaning", { exact: true })).toHaveCount(0);
  // Clear empties the search and returns focus to the search field.
  await dialog.getByRole("button", { name: "Clear search" }).click();
  await expect(dialog.getByRole("combobox", { name: "Search" })).toHaveValue("");
  await expect(dialog.getByRole("combobox", { name: "Search" })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Clear search" })).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Search" }).fill(word);
  await expect(dialog.getByRole("option").first()).toContainText(word);
  // Segmented content style narrows results and All restores them.
  await dialog.getByRole("group", { name: "Content style" }).getByRole("button", { name: /^Stories/ }).click();
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await dialog.getByRole("group", { name: "Content style" }).getByRole("button", { name: /^All/ }).click();
  await expect(dialog.getByRole("option").first()).toContainText(word);
  // Enter used to accept an input-method composition must not open the result.
  await dialog.getByRole("combobox", { name: "Search" }).evaluate((element) => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
  });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/all\?style=notes&search$/);
  expect(page.url()).not.toContain(word);

  // Enter on Close closes the dialog instead of opening the active result.
  await dialog.getByRole("button", { name: "Close search" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/all\?style=notes$/);
  await expect(menu).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  await dialog.getByRole("combobox", { name: "Search" }).fill(word);
  await expect(dialog.getByRole("option").first()).toContainText(word);

  // Back closes search and keeps the list as it was.
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/all\?style=notes$/);

  // A piece opened from search takes the search step's place: Back returns to the list without search.
  await page.keyboard.press("ControlOrMeta+k");
  await dialog.getByRole("combobox", { name: "Search" }).fill(word);
  await expect(dialog.getByRole("option").first()).toContainText(word);
  await dialog.getByRole("combobox", { name: "Search" }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`/p/${id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/all\?style=notes$/);
  await expect(dialog).toBeHidden();

  // Desktop footer "All writing" replaces the search step with /all instead of bouncing back.
  await page.keyboard.press("ControlOrMeta+k");
  const allWritingBtn = dialog.getByRole("button", { name: "All writing", exact: true });
  if (await allWritingBtn.isVisible()) {
    await allWritingBtn.click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/all$/);
    await page.goto(`/all?style=notes`);
  } else {
    await page.goBack();
  }

  // A refresh with ?search opens an empty search; Clear recent hides recent items; closing takes ?search out.
  await page.goto("/all?style=notes&search");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Search" })).toHaveValue("");
  const clearRecentBtn = dialog.getByRole("button", { name: "Clear recent" });
  if (await clearRecentBtn.isVisible()) {
    await clearRecentBtn.click();
    await expect(dialog.getByRole("option")).toHaveCount(0);
    await expect(dialog.getByRole("combobox", { name: "Search" })).toBeFocused();
  }
  await dialog.getByRole("button", { name: "Close search" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/all\?style=notes$/);
  const res = await page.request.delete(`/api/pieces/${id}`, { headers: { Authorization: `Bearer ${await token(page)}` } });
  expect(res.status()).toBe(204);
});

test("a mistyped address says the page isn't here and offers a new piece", async ({ page }) => {
  await signIn(page);

  for (const path of ["/alll", "/profil/x"]) {
    await page.goto(path);
    await expect(page.getByText("This page isn't here.")).toBeVisible();
    await expect(page).toHaveTitle("Not here, Ink");
    // The address stays as typed until the writer moves on.
    expect(new URL(page.url()).pathname).toBe(path);
  }

  await page.getByRole("button", { name: "Write something new" }).click();
  await expect(page).toHaveURL(/\/$/);
  await chooseStyle(page, "Story");
  await expect(page.locator(".ProseMirror")).toBeVisible();

  // A piece address with no real id, or an id no piece of this writer has, says the piece isn't
  // here: with no Echoes (nothing to delete) and nothing marked in the menu.
  for (const path of ["/p/not-an-id", `/p/${crypto.randomUUID()}`]) {
    await page.goto(path);
    await expect(page.getByText("This piece isn't here.")).toBeVisible();
    await expect(page).toHaveTitle("Not here, Ink");
    await expect(page.getByRole("button", { name: "Delete this piece" })).toHaveCount(0);
    const menu = page.getByRole("button", { name: "Open menu" });
    if (await menu.isVisible()) await menu.click();
    await expect(page.getByRole("link", { name: /^All writing/ })).toBeVisible();
    await expect(page.locator('[aria-current="page"]')).toHaveCount(0);
  }
});

test("Focus mode survives blank page save and refresh, and clears when switching pieces", async ({ page }) => {
  await signIn(page);
  const stamp = Date.now();
  const secondId = await write(page, "Notes", `Second piece ${stamp}`);

  // Start on a blank page, enter Focus mode, write a piece, and confirm ?focus=1 follows /p/<id>.
  await page.goto("/");
  await chooseStyle(page, "Notes");
  await page.getByRole("button", { name: "Focus", exact: true }).click();
  await expect(page).toHaveURL(/\/\?focus=1$/);
  await page.locator(".ProseMirror").click();
  await page.keyboard.type(`Focused note ${stamp}`);
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}\?focus=1$/);
  await expect(page.getByRole("button", { name: "Exit focus" })).toBeVisible();
  const firstId = new URL(page.url()).pathname.split("/p/")[1]!;

  // Refresh keeps Focus mode active on the saved piece.
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/p/${firstId}\\?focus=1$`));
  await expect(page.getByRole("button", { name: "Exit focus" })).toBeVisible();

  // Exit focus drops ?focus=1 with replaceState.
  await page.getByRole("button", { name: "Exit focus" }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${firstId}$`));

  // Navigating to another piece clears piece-scoped query params.
  await page.goto(`/p/${firstId}?focus=1`);
  await expect(page.getByRole("button", { name: "Exit focus" })).toBeVisible();
  await page.getByRole("button", { name: "Exit focus" }).click();
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: /^All writing/ }).click();
  await expect(page).toHaveURL(/\/all$/);
  await page.getByText(`Second piece ${stamp}`).click();
  await expect(page).toHaveURL(new RegExp(`/p/${secondId}$`));

  // Cleanup synthetic pieces.
  for (const id of [firstId, secondId]) {
    const res = await page.request.delete(`/api/pieces/${id}`, { headers: { Authorization: `Bearer ${await token(page)}` } });
    expect(res.status()).toBe(204);
  }
});

test("Files filters, invalid piece params, and History URL state restore safely", async ({ page }) => {
  await signIn(page);
  const stamp = Date.now();
  const id = await write(page, "Notes", `History url test ${stamp}`);

  // Invalid piece query params fall back safely without blank screens.
  await page.goto(`/p/${id}?focus=maybe&study=not-a-uuid&page=0&history=no&view=invalid`);
  await expect(page.locator(".ProseMirror")).toContainText(`History url test ${stamp}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // History URL persistence: open, switch to Clean, select an older version, refresh, and Back closes it.
  const v1Id = "11111111-1111-4111-8111-111111111111";
  const v2Id = "22222222-2222-4222-8222-222222222222";
  const mockVersions = [
    {
      id: v2Id,
      title: `History url test ${stamp}`,
      text: `Second version ${stamp}`,
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `Second version ${stamp}` }] }] },
      studyBlocks: [],
      reason: "manual",
      createdAt: "2026-12-20T10:00:00.000Z"
    },
    {
      id: v1Id,
      title: `History url test ${stamp}`,
      text: `First version ${stamp}`,
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `First version ${stamp}` }] }] },
      studyBlocks: [],
      reason: "manual",
      createdAt: "2026-12-19T10:00:00.000Z"
    }
  ];
  await page.route(`**/api/pieces/${id}/versions`, async (route) => {
    await route.fulfill({ json: { items: mockVersions } });
  });

  await page.goto(`/p/${id}`);
  const historyBtn = page.getByRole("button", { name: "History", exact: true });
  await expect(historyBtn).toBeVisible();
  await historyBtn.click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1$`));
  const dialog = page.getByRole("dialog", { name: "Piece history" });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Clean", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1&view=clean$`));
  await dialog.getByRole("button", { name: "Earlier version", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1&version=${v1Id}&view=clean$`));

  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Clean", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).toContainText(`First version ${stamp}`);

  // Stale version UUID falls back safely to the newest version and drops ?version=.
  await page.goto(`/p/${id}?history=1&version=99999999-9999-4999-8999-999999999999`);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1$`));
  await expect(dialog).toContainText(`Second version ${stamp}`);

  // Search opened over History: Escape closes Search first and keeps History underneath.
  await page.keyboard.press("ControlOrMeta+k");
  const searchDialog = page.getByRole("dialog", { name: "Search your writing" });
  await expect(searchDialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1&search$`));
  await page.keyboard.press("Escape");
  await expect(searchDialog).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1$`));

  // Mutual exclusion: when both study and history appear, History takes precedence.
  await page.goto(`/p/${id}?focus=1&study=${v1Id}&page=4&history=1&view=clean`);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Clean", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Back from an overlay opened via pushState closes it cleanly.
  await page.goto(`/p/${id}`);
  await historyBtn.click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/p/${id}$`));

  await page.unroute(`**/api/pieces/${id}/versions`);

  // Files filter persists across refresh and preserves search beneath it.
  await page.goto("/files?filter=pdf");
  await expect(page.getByText(/^\d+ files?\b/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^\d+ files?\b/)).toBeVisible();
  await expect(page).toHaveURL(/\/files\?filter=pdf$/);
  await page.getByRole("button", { name: "Open menu" }).focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page).toHaveURL(/\/files\?filter=pdf&search$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/files\?filter=pdf$/);

  // Back/Forward on History restores the view in both directions.
  await page.route(`**/api/pieces/${id}/versions`, async (route) => {
    await route.fulfill({ json: { items: mockVersions } });
  });
  await page.goto(`/p/${id}`);
  await expect(historyBtn).toBeVisible();
  await historyBtn.click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1$`));
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await page.goForward();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1$`));

  // History version=live persists when the live draft differs from the newest saved version.
  await page.goto(`/p/${id}?history=1&version=live`);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1&version=live$`));
  await expect(dialog).toContainText(`History url test ${stamp}`);

  // History version=live falls back to the newest saved version when the live draft matches it.
  await page.route(`**/api/pieces/${id}/versions`, async (route) => {
    await route.fulfill({
      json: {
        items: [
          {
            id: v2Id,
            title: null,
            text: `History url test ${stamp}`,
            content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `History url test ${stamp}` }] }] },
            studyBlocks: [],
            reason: "manual",
            createdAt: "2026-12-20T10:00:00.000Z"
          }
        ]
      }
    });
  });
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/p/${id}\\?history=1$`));
  await page.unroute(`**/api/pieces/${id}/versions`);

  // Invalid /files viewer IDs are cleared safely while preserving ?filter=.
  await page.goto("/files?filter=pdf&id=not-a-uuid&pdf=00000000-0000-4000-8000-000000000000&page=9");
  await expect(page.getByText(/^\d+ files?\b/)).toBeVisible();
  await expect(page).toHaveURL(/\/files\?filter=pdf$/);

  const res = await page.request.delete(`/api/pieces/${id}`, { headers: { Authorization: `Bearer ${await token(page)}` } });
  expect(res.status()).toBe(204);
});

test("BesidePaper restores tabs per writer and piece and removes deleted tabs", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = Date.now();
  const baseId = await write(page, "Notes", `Base beside piece ${stamp}`);
  const readId = await write(page, "Notes", `Read beside piece ${stamp}`);
  const missingId = crypto.randomUUID();
  const userId = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))!;
    return JSON.parse(localStorage.getItem(key)!).user.id as string;
  });

  // Seed BesidePaper tabs for this writer and a separate writer.
  await page.evaluate(({ uid, base, read, missing }) => {
    sessionStorage.setItem(`ink:beside:${uid}:${base}`, JSON.stringify({
      tabs: [
        { id: read, title: "Saved tab", createdAt: "2026-12-20T10:00:00.000Z" },
        { id: missing, title: "Gone tab", createdAt: "2026-12-19T10:00:00.000Z" }
      ],
      active: read
    }));
    sessionStorage.setItem(`ink:beside:00000000-0000-4000-8000-000000000099:${base}`, JSON.stringify({
      tabs: [{ id: read, title: "Other writer tab", createdAt: "2026-12-20T10:00:00.000Z" }],
      active: read
    }));
  }, { uid: userId, base: baseId, read: readId, missing: missingId });

  await page.goto(`/p/${baseId}`);
  const reader = page.getByRole("region", { name: "Older writing, read only" });
  await expect(reader).toBeVisible();
  await expect(reader).toContainText(`Read beside piece ${stamp}`);
  await expect(reader.getByRole("button", { name: "Saved tab", exact: true })).toBeVisible();
  await expect(reader.getByRole("button", { name: "Other writer tab", exact: true })).toHaveCount(0);

  // Refresh restores the active tab.
  await page.reload();
  await expect(reader).toBeVisible();
  await expect(reader).toContainText(`Read beside piece ${stamp}`);

  // Selecting the missing/deleted tab prunes it safely.
  await reader.getByRole("button", { name: "Gone tab", exact: true }).click();
  await expect(reader.getByRole("button", { name: "Gone tab", exact: true })).toHaveCount(0);
  await expect(reader.getByRole("button", { name: "Saved tab", exact: true })).toBeVisible();

  // Delete synthetic pieces before testing sign-out session cleanup.
  const authHeader = { Authorization: `Bearer ${await token(page)}` };
  for (const id of [baseId, readId]) {
    const res = await page.request.delete(`/api/pieces/${id}`, { headers: authHeader });
    expect(res.status()).toBe(204);
  }

  // Signing out clears writer-scoped BesidePaper state.
  const menuBtn = page.getByRole("button", { name: "Open menu" });
  if (await menuBtn.isVisible()) await menuBtn.click();
  await page.getByRole("link", { name: /Profile/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveTitle(/Sign in, Ink/, { timeout: 15_000 });
  const remaining = await page.evaluate((uid) => ({
    beside: Object.keys(sessionStorage).filter((k) => k.startsWith(`ink:beside:${uid}:`))
  }), userId);
  expect(remaining.beside).toEqual([]);
});
