import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { SCHEMES } from "../src/lib/theme";
import { expect, test } from "./watch";

const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const profiles = [
  ...SCHEMES.flatMap(({ value: scheme }) => [
    { scheme, colorScheme: "light" as const, width: 390, height: 844, touch: true },
    { scheme, colorScheme: "light" as const, width: 1440, height: 900, touch: false }
  ]),
  { scheme: "system", colorScheme: "light" as const, width: 390, height: 844, touch: true },
  { scheme: "system", colorScheme: "dark" as const, width: 1440, height: 900, touch: false }
].map(profile => ({ ...profile, name: `${profile.scheme}${profile.scheme === "system" ? `-${profile.colorScheme}` : ""} ${profile.width}px` }));

test.beforeEach(async ({ page, baseURL }) => {
  const localHosts = ["localhost", "127.0.0.1", "[::1]"];
  if (!baseURL || !localHosts.includes(new URL(baseURL).hostname)) {
    throw new Error("Accessibility checks require a local app and synthetic data");
  }
  await page.route(/\/auth\/v1\//, route => {
    if (!localHosts.includes(new URL(route.request().url()).hostname)) return route.abort();
    return route.continue();
  });
});

function writerCredentials() {
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;
  if (!email || !password) {
    if (process.env.E2E_REQUIRE_SIGN_IN) throw new Error("Disposable writer credentials required");
    test.skip(true, "Disposable local writer credentials are required for signed-in accessibility checks");
  }
  return { email: email!, password: password! };
}

async function tabTo(page: Page, control: Locator) {
  for (let tab = 0; tab < 24; tab++) {
    if (await control.evaluate(element => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
}

async function expectReflow(region: Locator, width: number) {
  await expect.poll(() => region.evaluate(element => {
    const { left, right } = element.getBoundingClientRect();
    return Math.max(element.scrollWidth - element.clientWidth, -left, right - innerWidth);
  }), `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
}

async function scan(page: Page, info: TestInfo, profile: string, state: string) {
  await page.evaluate(() => document.fonts.ready);
  const result = await new AxeBuilder({ page }).withTags(tags).analyze();
  const findings = result.violations.map(({ id, tags, nodes }) => ({ id, tags, targets: nodes.map(node => node.target) }));
  const file = info.outputPath(`accessibility-${state}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ state, profile, expectedProfiles: profiles.map(item => item.name), violations: findings, incomplete: result.incomplete.map(({ id, tags, nodes }) => ({ id, tags, targets: nodes.map(node => node.target) })) }, null, 2));
  await info.attach(`accessibility-${state}`, { path: file, contentType: "application/json" });
  expect.soft(findings, `${state} accessibility`).toEqual([]);
}

for (const profile of profiles) {
  test.describe(profile.name, () => {
    test.use({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(value => {
        if (value === "system") localStorage.removeItem("ink-scheme");
        else localStorage.setItem("ink-scheme", value);
      }, profile.scheme);
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: profile.colorScheme });
    });
    test("sign-in and password form", async ({ page, problems }, info) => {
      await page.goto("/");
      await expect(page.getByRole("button", { name: "Continue with email" })).toBeVisible();
      await scan(page, info, profile.name, "sign-in");
      await page.getByRole("button", { name: "Sign in with password" }).click();
      await expect(page.locator("#auth-password")).toBeVisible();
      await scan(page, info, profile.name, "password");
    });
    test("writing, library, files, search and settings", async ({ page, problems }, info) => {
      const { email, password } = writerCredentials();
      await page.goto("/");
      await page.getByPlaceholder("you@example.com").fill(email);
      await page.getByRole("button", { name: "Sign in with password" }).click();
      await page.locator("#auth-password").fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page).toHaveTitle(/(?:Welcome|Writing), Ink/, { timeout: 20_000 });
      if ((await page.title()).includes("Welcome")) {
        await scan(page, info, profile.name, "welcome");
        await page.getByRole("button", { name: "Skip to writing" }).click();
      }
      const notes = page.getByRole("button", { name: /^Notes.*Headings/ });
      await expect(notes).toHaveAttribute("aria-pressed", "false");
      await scan(page, info, profile.name, "style-drawer");
      if (profile.touch) await notes.tap();
      else await notes.click();
      await expect(notes).toHaveAttribute("aria-pressed", "true");
      await scan(page, info, profile.name, "style-preview");
      const start = page.getByRole("button", { name: "Start a note" });
      if (profile.touch) await start.tap();
      else await start.click();
      await expect(page.locator(".ProseMirror")).toBeVisible();
      await scan(page, info, profile.name, "writing");
      await page.goto("/all");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await scan(page, info, profile.name, "library");
      await page.keyboard.press("Control+k");
      const search = page.getByRole("dialog", { name: "Search your writing" });
      await expect(search).toBeVisible();
      await scan(page, info, profile.name, "search");
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
      await page.goto("/files");
      await expect(page.getByRole("heading", { name: "Your files" })).toBeVisible();
      await scan(page, info, profile.name, "files");
      await page.goto("/profile");
      await expect(page.getByRole("heading", { name: "Help improve Ink" })).toBeVisible();
      await scan(page, info, profile.name, "profile");
      const trigger = page.getByRole("button", { name: /Send feedback or join writer research/i });
      if (profile.touch) await trigger.tap();
      else {
        await trigger.focus();
        await page.keyboard.press("Enter");
      }
      const dialog = page.getByRole("dialog", { name: "Help improve Ink" });
      await expect(dialog).toBeVisible();
      await scan(page, info, profile.name, "feedback");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  });
}

test("a writer signs in, saves and reopens writing by keyboard at 320 CSS pixels", async ({ page, problems }) => {
  const { email, password } = writerCredentials();
  const width = 320;
  await page.setViewportSize({ width, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await tabTo(page, page.getByPlaceholder("you@example.com"));
  await page.keyboard.insertText(email);
  await tabTo(page, page.getByRole("button", { name: "Sign in with password" }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.locator("#auth-password"));
  await page.keyboard.insertText(password);
  await tabTo(page, page.getByRole("button", { name: "Sign in", exact: true }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveTitle(/(?:Welcome|Writing), Ink/, { timeout: 20_000 });
  if ((await page.title()).includes("Welcome")) {
    await tabTo(page, page.getByRole("button", { name: "Skip to writing" }));
    await page.keyboard.press("Enter");
  }

  await tabTo(page, page.getByRole("button", { name: /^Story.*paragraphs/ }));
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByRole("button", { name: "Start a story" }));
  await page.keyboard.press("Enter");
  const editor = page.getByRole("textbox", { name: "Your writing" });
  await expect(editor).toBeFocused();
  await tabTo(page, editor);
  const word = `keyboard${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const line = `A synthetic writing test ${word}`;
  await page.keyboard.insertText(line);
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  const piece = new URL(page.url()).pathname;
  try {
    await expect(page.getByText(/^Saved( just now)?$/)).toBeVisible({ timeout: 15_000 });
    await expectReflow(page.locator("html"), width);
    await expectReflow(editor, width);

    // Reload the entry page to exercise search and reopen using persisted writing.
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "What are you writing?" })).toBeVisible();
    await page.keyboard.press("Control+k");
    const search = page.getByRole("dialog", { name: "Search your writing" });
    const query = search.getByRole("combobox", { name: "Search" });
    const close = search.getByRole("button", { name: "Close search" });
    await expect(query).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(query).toBeFocused();
    // Shift+Tab from the first control wraps to the last focusable control inside the dialog.
    await page.keyboard.press("Shift+Tab");
    await expect(search.locator("input, button").last()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(query).toBeFocused();
    await page.keyboard.insertText(word);
    const match = search.getByRole("option").filter({ hasText: word });
    await expect(match).toBeVisible({ timeout: 10_000 });
    await expectReflow(search, width);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await expect(query).toHaveAttribute("aria-activedescendant", await match.getAttribute("id") ?? "");
    await page.keyboard.press("Enter");
    await expect(search).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${piece}$`));
    await expect(editor).toHaveText(line);
    await expectReflow(editor, width);

    await tabTo(page, editor);
    await page.keyboard.press("Control+k");
    await expect(query).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toHaveCount(0);
    await expect(editor).toBeFocused();

    await page.goto("/profile");
    const feedback = page.getByRole("button", { name: /Send feedback or join writer research/i });
    await feedback.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Help improve Ink" });
    await expect(dialog).toBeVisible();
    await expectReflow(dialog, width);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(feedback).toBeFocused();
  } finally {
    const status = await page.evaluate(async path => {
      const key = Object.keys(localStorage).find(name => name.startsWith("sb-") && name.endsWith("-auth-token"));
      const token = key && JSON.parse(localStorage.getItem(key) ?? "null")?.access_token;
      if (!token) throw new Error("Synthetic writing cleanup needs the local test session");
      return (await fetch(`/api/pieces/${path.split("/").at(-1)}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${token}` }
      })).status;
    }, piece);
    expect(status, "synthetic writing cleanup").toBe(204);
  }
});
