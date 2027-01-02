import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { chooseStyle, expect, signIn, test } from "./watch";

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const local = !!url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname);
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const folio = (page: Page, step: number) => page.getByRole("dialog", { name: new RegExp("Product tour step " + step) });

test("browser Back and Forward navigate sign-in steps without losing the email", async ({ page }) => {
  await page.route("**/auth/v1/otp*", (route) => route.fulfill({ json: {} }));
  await page.goto("/");
  const email = page.getByPlaceholder("you@example.com");
  await email.fill("writer@example.test");
  await button(page, "Sign in with password").click();
  await expect(page.locator("#auth-password")).toBeVisible();
  await page.goBack();
  await expect(email).toHaveValue("writer@example.test");
  await page.goForward();
  await expect(page.locator("#auth-password")).toBeVisible();
  await button(page, "Back").click();
  await expect(email).toHaveValue("writer@example.test");
  await page.goForward();
  await expect(page.locator("#auth-password")).toBeVisible();
  await page.reload();
  await expect(email).toBeVisible();
  await page.goBack();
  await expect(email).toBeVisible();
});

// Keep service credentials in the test process. The browser only receives the writer's code.
async function fixture(path: string, data: Record<string, unknown>) {
  if (!local || !serviceKey) throw new Error("Local Supabase required");
  const response = await fetch(url + "/auth/v1/admin/" + path, {
    method: "POST", redirect: "error",
    headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  expect(response.status).toBeLessThan(300);
  return response.json();
}

async function password(page: Page, email: string, value: string) {
  await page.goto("/");
  await page.getByPlaceholder("you@example.com").fill(email);
  await button(page, "Sign in with password").click();
  await page.locator("#auth-password").fill(value);
  await button(page, "Sign in").click();
}

async function openMenu(page: Page) {
  await button(page, "Open menu").click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

test("a returning writer can replay from Notebook without changing the piece or the Echoes preference", async ({ page, problems }) => {
  await signIn(page);
  const mark = button(page, "Show echoes");
  await expect(mark).toHaveCount(0);
  await chooseStyle(page, "Poem");
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await mark.click();
  await page.reload();
  await expect(mark).toHaveCount(0);
  await chooseStyle(page, "Poem");
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  await mark.click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  const editor = page.locator(".ProseMirror");
  await editor.fill("A temporary browser test");
  await expect(page).toHaveURL(/\/p\//);
  await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15000 });
  await openMenu(page);
  await expect(button(page, /Take a quick tour/)).toHaveCount(0);
  await page.getByRole("link", { name: /Profile/ }).click();
  await button(page, /Take a quick tour/).click();
  await expect(folio(page, 1)).toBeFocused();
  await button(page, /Writing style:/).click();
  await page.getByRole("option", { name: /Story/ }).click();
  await expect(button(page, "Writing style: Story")).toBeVisible();
  await editor.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(folio(page, 1)).toBeVisible();
  await button(page, "Next").click();
  await expect(folio(page, 2)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(folio(page, 3)).toBeFocused();
  await button(page, /^Search/).click();
  await expect(page.getByPlaceholder("Search your writing")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(folio(page, 3)).toBeVisible();
  await button(page, "Next").click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await mark.click();
  await button(page, "Exit tour").click();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Writing style: Poem")).toBeVisible();
  await expect(editor).toHaveText("A temporary browser test");
  await expect(page.getByRole("switch", { name: /Ink remembers/ })).toHaveAttribute("aria-checked", "true");
  await button(page, "Delete this piece").click();
  await button(page, "Delete").click();
  await expect(page.getByText("Piece deleted")).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe("local writer journeys", () => {
  test.beforeEach(async ({ baseURL }) => {
    const available = local && serviceKey && baseURL && ["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname);
    if (process.env.E2E_REQUIRE_SIGN_IN) expect(available).toBeTruthy();
    test.skip(!available, "Uses throwaway accounts on local Supabase only");
  });

  test("a real code opens the notebook once, with the draft, theme, invitation and tour scoped to the writer", async ({ page, problems }) => {
    const email = randomUUID() + "@ci.test";
    const value = randomUUID();
    const user = await fixture("users", { email, password: value, email_confirm: true });
    // Local Auth sends a link by default. Substitute delivery, then use the real verification endpoint.
    const { email_otp: code } = await fixture("generate_link", { type: "magiclink", email });
    expect(code).toMatch(/^\d{6}$/);
    let attempts = 0;
    page.on("request", (req) => { if (req.method() === "POST" && req.url().includes("/auth/v1/verify")) attempts++; });
    await page.route("**/auth/v1/otp*", (route) => route.fulfill({ json: {} }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const artwork = page.locator(".ink-notebook-spread > aside");
    await expect(artwork).toBeVisible();
    const coverHeight = await artwork.evaluate((el) => el.clientHeight);
    const header = page.getByRole("banner");
    const readHeaderSpacing = () => header.evaluate((el) => {
      const style = getComputedStyle(el);
      return { top: style.paddingTop, bottom: style.paddingBottom };
    });
    const coverHeaderSpacing = await readHeaderSpacing();
    const checkSharedLayout = async () => {
      await expect.poll(() => artwork.evaluate((el) => el.clientHeight)).toBe(coverHeight);
      expect(await readHeaderSpacing()).toEqual(coverHeaderSpacing);
    };
    await button(page, "Sign in with password").click();
    await page.locator("#auth-password-email").waitFor();
    await checkSharedLayout();
    await button(page, "Back").click();
    await page.getByPlaceholder("you@example.com").fill(email);
    await button(page, "Continue with email").click();
    const input = page.locator("#auth-code");
    await input.waitFor();
    await checkSharedLayout();
    await input.fill(code === "000000" ? "000001" : "000000");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeFocused();
    await input.fill(code.slice(0, 3) + "-" + code.slice(3));
    await page.locator("#notebook-pen-name").fill("Mira");
    await checkSharedLayout();
    const steps = page.getByRole("navigation", { name: "Notebook opening steps" }).getByRole("button");
    await expect(steps).toHaveCount(3);
    const targets = await steps.evaluateAll(buttons => buttons.map(button => {
      const { left, right, width, height } = button.getBoundingClientRect();
      return { left, right, width, height };
    }));
    for (const [index, target] of targets.entries()) {
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
      if (index > 0) expect(target.left).toBeGreaterThanOrEqual(targets[index - 1].right);
    }
    expect(attempts).toBe(2);
    await button(page, "Choose colours").click();
    await page.goBack();
    await expect(page.locator("#notebook-pen-name")).toHaveValue("Mira");
    await page.goForward();
    await expect(button(page, "Meet Echoes")).toBeVisible();
    await page.getByText("Saffron", { exact: true }).click();
    await checkSharedLayout();
    await button(page, "Meet Echoes").click();
    await checkSharedLayout();
    await page.setViewportSize({ width: 320, height: 420 });
    await page.reload();
    await expect(button(page, "Open your first page")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const plate = page.getByRole("img", { name: /two overlapping concentric/ });
    await expect(plate).toHaveCSS("opacity", "1");
    await expect(plate).toBeInViewport();
    await button(page, "Back").click();
    await button(page, "Back").click();
    await expect(page.locator("#notebook-pen-name")).toHaveValue("Mira");
    await button(page, "Choose colours").click();
    await button(page, "Meet Echoes").click();
    const starterCheckbox = page.getByRole("checkbox", { name: /Start with a poem, story, and guide note/ });
    await expect(starterCheckbox).toBeChecked();
    await starterCheckbox.uncheck();
    await expect(starterCheckbox).not.toBeChecked();
    await button(page, "Open your first page").click();
    await expect(button(page, "Open menu")).toBeInViewport();
    await page.goForward();
    await expect(page.getByRole("heading", { name: "What are you writing?" })).toBeVisible();
    await expect(page.locator("#notebook-pen-name")).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "What are you writing?" })).toBeVisible();
    await expect(button(page, "Show echoes")).toHaveCount(0);
    await expect(button(page, /Take a quick tour/)).not.toBeInViewport();
    await openMenu(page);
    await expect(page.getByRole("navigation", { name: "Main" }).getByText("Early release")).toBeVisible();
    await expect(page.getByRole("link", { name: "Mira Profile" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-scheme", "saffron");
    await expect(folio(page, 1)).toHaveCount(0);
    await button(page, /Take a quick tour/).click();
    await expect(folio(page, 1)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("link", { name: "Files" })).toBeInViewport();
    await page.reload();
    await expect(folio(page, 2)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(folio(page, 1)).toBeFocused();
    for (const width of [1199, 1200, 1201, 320]) {
      await page.setViewportSize({ width, height: 568 });
      await expect(button(page, /Writing style:/)).toBeInViewport();
    }
    for (const step of [2, 3, 4]) {
      await button(page, "Next").click();
      await expect(folio(page, step)).toBeFocused();
    }
    await expect(button(page, "Close panel")).toBeInViewport();
    await button(page, "Next").click();
    await button(page, "Focus").click();
    await expect(button(page, "Exit focus")).toBeVisible();
    await button(page, "Start writing").click();
    await expect(page.getByRole("heading", { name: "What are you writing?" })).toBeFocused();
    await chooseStyle(page, "Notes");
    await expect(page.locator(".ProseMirror")).toBeFocused();
    await page.reload();
    await openMenu(page);
    await expect(button(page, /Take a quick tour/)).toHaveCount(0);
    expect(await page.evaluate((id) => localStorage.getItem("ink:tour:" + id), user.id)).toBe("completed");
    expect(problems).toEqual([]);
  });

  test("starter content imports with progress bar and opens All writing on Start", async ({ page, problems }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const user = { email: randomUUID() + "@ci.test", password: randomUUID(), email_confirm: true };
    const { id } = await fixture("users", user);
    await password(page, user.email, user.password);
    await button(page, "Choose colours").click();
    await button(page, "Meet Echoes").click();
    const starterCheckbox = page.getByRole("checkbox", { name: /Start with a poem, story, and guide note/ });
    await expect(starterCheckbox).toBeChecked();
    await button(page, "Open your first page").click();
    await expect(page.getByRole("progressbar", { name: "Importing starter content" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your notebook is ready." })).toBeVisible({ timeout: 20000 });
    await button(page, "Start").click();
    await expect(page).toHaveURL(/\/all$/);
    await expect(page.getByText("Last Train Past the Harbour")).toBeVisible();
    await expect(page.getByText("The Ferryman’s Lantern")).toBeVisible();
    await expect(page.getByText("Welcome to Ink")).toBeVisible();
    expect(await page.evaluate((writer) => localStorage.getItem("ink:panel-open:" + writer), id)).toBe("1");
    const open = button(page, "Open menu");
    if (await open.isVisible()) await open.click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Write", exact: true }).click();
    const margin = page.getByRole("complementary", { name: "Where you left off" });
    await expect(margin.getByRole("region", { name: "Notes" })).toBeInViewport();
    const invitation = margin.getByRole("button", { name: /Take a quick tour/ });
    await expect(invitation).toBeInViewport();
    await expect(button(page, /Take a quick tour/)).toHaveCount(1);
    await invitation.click();
    await expect(folio(page, 1)).toBeFocused();
    expect(problems).toEqual([]);
  });

  test("skipping preserves the name and system colours, sign-out isolates progress and dismissal", async ({ page, problems }) => {
    await page.setViewportSize({ width: 1200, height: 850 });
    const first = { email: randomUUID() + "@ci.test", password: randomUUID(), email_confirm: true };
    const second = { ...first, email: randomUUID() + "@ci.test" };
    const writer = await fixture("users", first);
    await fixture("users", second);
    await password(page, first.email, first.password);
    await page.locator("#notebook-pen-name").fill("First");
    await button(page, "Skip to writing").click();
    const tourMargin = page.getByRole("complementary", { name: "Getting started" });
    const desktopTour = tourMargin.getByRole("button", { name: /Take a quick tour/ });
    await expect(desktopTour).toBeInViewport();
    await expect(button(page, /Take a quick tour/)).toHaveCount(1);
    await expect(button(page, "Show echoes")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ink-menu-open"))).toBeNull();
    await button(page, "Close menu").click();
    await page.reload();
    await expect(button(page, "Open menu")).toBeInViewport();
    await expect(desktopTour).toBeInViewport();
    await tourMargin.getByRole("button", { name: "Dismiss tour invitation" }).click();
    await expect(desktopTour).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "What are you writing?" })).toBeFocused();
    await chooseStyle(page, "Story");
    await expect(button(page, "Show echoes")).toHaveAttribute("aria-pressed", "true");
    await openMenu(page);
    await page.reload();
    await expect(page.getByRole("link", { name: "First Profile" })).toBeVisible();
    await expect(button(page, /Take a quick tour/)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ink-scheme"))).toBeNull();
    await page.goto("/profile");
    await button(page, /Take a quick tour/).click();
    await button(page, "Next").click();
    await page.getByRole("link", { name: /Profile/ }).click();
    await button(page, "Sign out").click();
    await expect(button(page, "Continue with email")).toBeVisible();
    expect(await page.evaluate((id) => sessionStorage.getItem("ink:tour-step:" + id), writer.id)).toBeNull();
    await password(page, second.email, second.password);
    await expect(page.locator("#notebook-pen-name")).toHaveValue("");
    await button(page, "Skip to writing").click();
    await expect(button(page, "Show echoes")).toHaveCount(0);
    await desktopTour.click();
    await button(page, "Skip").click();
    await expect(folio(page, 1)).toHaveCount(0);
    await page.goto("/profile");
    await button(page, /Take a quick tour/).click();
    await page.keyboard.press("Escape");
    await expect(folio(page, 1)).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test("a retry keeps the draft, a missing target leaves the tour usable and a second device bypasses setup", async ({ browser, page, baseURL, problems }) => {
    const user = { email: randomUUID() + "@ci.test", password: randomUUID(), email_confirm: true };
    const { id } = await fixture("users", user);
    await password(page, user.email, user.password);
    await page.locator("#notebook-pen-name").fill("Rain");
    await button(page, "Choose colours").click();
    await page.getByText("Saffron", { exact: true }).click();
    await page.getByText("Paper", { exact: true }).click();
    await page.reload();
    await expect(button(page, "Meet Echoes")).toBeVisible();
    await expect(button(page, "Skip to writing")).toHaveCount(0);
    await button(page, "Back").click();
    await page.route("**/api/account/onboarding", (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
    await button(page, "Skip to writing").click();
    await expect(page.getByText(/couldn’t finish opening/)).toBeVisible();
    await button(page, "Skip to writing").click();
    await expect(button(page, /Take a quick tour/)).toBeInViewport();
    await expect(page.getByRole("link", { name: "Rain Profile" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("ink-scheme"))).toBe("paper");
    await button(page, /Take a quick tour/).click();
    await button(page, "Next").click();
    await page.getByRole("link", { name: "Files" }).click();
    await expect(page).toHaveURL(/files/);
    await button(page, "Next").click();
    await button(page, "Next").click();
    await expect(folio(page, 4)).toBeVisible();
    await expect(button(page, "Show echoes")).toHaveAttribute("aria-pressed", "true");
    await button(page, "Exit tour").click();
    await expect(button(page, "Show echoes")).toHaveCount(0);
    expect(await page.evaluate((writer) => localStorage.getItem("ink:panel-open:" + writer), id)).toBeNull();
    const device = await browser.newPage({ baseURL: baseURL! });
    try {
      await password(device, user.email, user.password);
      await chooseStyle(device, "Story");
      await expect(device.locator(".ProseMirror")).toBeVisible();
      await expect(device.locator("#notebook-pen-name")).toHaveCount(0);
      await expect(button(device, "Open menu")).toBeInViewport();
    } finally {
      await device.close();
    }
    expect(problems).toEqual([]);
  });

  test("a password link survives a scanner visit and only verifies on Continue", async ({ page, problems }) => {
    const email = randomUUID() + "@ci.test";
    await fixture("users", { email, password: randomUUID(), email_confirm: true });
    const { hashed_token: hash } = await fixture("generate_link", { type: "recovery", email });
    const link = "/set-password?type=recovery&token_hash=" + encodeURIComponent(hash);
    let exchanges = 0;
    page.on("request", (req) => { if (req.url().includes("/auth/v1/verify") && req.method() === "POST") exchanges++; });
    await page.goto(link);
    await expect(button(page, "Continue")).toBeVisible();
    await expect(page).toHaveURL(/\/set-password$/);
    expect(exchanges).toBe(0);
    await page.goto(link);
    await button(page, "Continue").click();
    const field = page.getByLabel("New password");
    await expect(field).toBeFocused();
    await field.fill("short");
    await button(page, "Save password").click();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveValue("short");
    const value = randomUUID();
    await field.fill(value);
    expect(exchanges).toBe(1);
    await button(page, "Save password").click();
    await expect(page.getByRole("heading", { name: "Your password is saved" })).toBeFocused();
    await page.goto(link);
    await button(page, "Continue").click();
    await expect(page.getByRole("heading", { name: "This link can’t be used" })).toBeFocused();
    expect(problems).toEqual([]);
  });
});

test("the deletion link check retries without confirming deletion", async ({ page }) => {
  let checks = 0;
  let confirmations = 0;
  await page.route("**/api/account/deletion/check", (route) => {
    checks++;
    return checks === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { email: "writer@example.test", pieces: 2, pictures: 1 } });
  });
  await page.route("**/api/account/deletion", (route) => {
    confirmations++;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/delete-account#t=" + "s".repeat(43));
  await expect(page).toHaveURL(/\/delete-account$/);
  await expect(page.getByRole("status")).toContainText("Nothing was deleted");
  await button(page, "Try again").click();
  await expect(button(page, "Permanently delete account")).toBeVisible();
  expect(checks).toBe(2);
  expect(confirmations).toBe(0);
});

for (const sameWriter of [false, true]) {
  const outcome = sameWriter ? "clears the deleted writer's draft and session" : "preserves another writer's draft and session";
  test(`a deletion link ${outcome}`, async ({ page, problems }) => {
    const userId = randomUUID();
    const key = userId + ":" + randomUUID();
    const session = {
      access_token: "test-access", refresh_token: "test-refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: userId, email: "local@example.test" }
    };
    const configUrl = await page.request.get("/config.js").then(async (res) => {
      const text = await res.text();
      return text.match(/supabaseUrl:\s*"([^"]+)"/)?.[1] ?? "http://127.0.0.1:54321";
    });
    const storageKey = `sb-${new URL(configUrl).hostname.split(".")[0]}-auth-token`;
    await page.route("**/config.js", (route) => route.fulfill({
      contentType: "application/javascript",
      body: `window.__INK_CONFIG__ = { supabaseUrl: ${JSON.stringify(configUrl)}, supabaseAnonKey: "test" };
             localStorage.setItem(${JSON.stringify(storageKey)}, ${JSON.stringify(JSON.stringify(session))});`
    }));
    await page.route("**/api/account/deletion/check", (route) =>
      route.fulfill({ json: { email: sameWriter ? "LOCAL@example.test" : "other@example.test", pieces: 2, pictures: 1 } }));
    await page.route("**/api/account/deletion", (route) => route.fulfill({ status: 204 }));
    await page.route("**/auth/v1/logout*", (route) => route.fulfill({ status: 204 }));
    await page.goto("/delete-account#t=" + "s".repeat(43));
    await expect(page).toHaveURL(/\/delete-account$/);
    const confirm = button(page, "Permanently delete account");
    await expect(confirm).toBeVisible();
    await page.evaluate(({ key, userId }) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("ink-buffer", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("pieces", { keyPath: "key" }).createIndex("byUser", "userId");
      open.onsuccess = () => {
        const tx = open.result.transaction("pieces", "readwrite");
        tx.objectStore("pieces").put({ key, userId, state: new Uint8Array([1]) });
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
      open.onerror = () => reject(open.error);
    }), { key, userId });
    await confirm.press("Enter");
    await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeFocused();
    const draftExists = await page.evaluate((key) => new Promise<boolean>((resolve, reject) => {
      const open = indexedDB.open("ink-buffer");
      open.onsuccess = () => {
        const get = open.result.transaction("pieces").objectStore("pieces").getKey(key);
        get.onsuccess = () => resolve(get.result === key);
        get.onerror = () => reject(get.error);
        open.result.close();
      };
      open.onerror = () => reject(open.error);
    }), key);
    expect(draftExists).toBe(!sameWriter);
    expect(await page.evaluate((k) => !!localStorage.getItem(k), storageKey)).toBe(!sameWriter);
    expect(problems).toEqual([]);
  });
}
