import { expect, signIn, test } from "./watch";

test("shows a card when a newer version is deployed, reloads into it, and shows what changed", async ({ page, problems }) => {
  let servedVersion = "0.2.0";
  let failConfig = false;

  await page.route("**/version.json*", async (route) => {
    if (failConfig) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ version: servedVersion })
    });
  });

  await page.route("**/config.js", async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/version:\s*["'][^"']+["']/, `version: "${servedVersion}"`);
    await route.fulfill({ status: 200, contentType: "application/javascript", body });
  });

  await signIn(page);
  await expect(page.getByText("A newer version of Ink is ready")).toHaveCount(0);

  // Deploy a newer version and wake the tab so the monitor checks immediately.
  servedVersion = "0.3.0";
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  await expect(page.getByText("A newer version of Ink is ready")).toBeVisible();
  await expect(page.getByText("0.2.0 → 0.3.0")).toBeVisible();

  // Subsequent failures keep the notice available.
  failConfig = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("A newer version of Ink is ready")).toBeVisible();
  failConfig = false;
  problems.length = 0;

  await page.getByRole("button", { name: "Reload Ink" }).click();

  const dialog = page.getByRole("dialog", { name: "What’s new in Ink" });
  await expect(dialog).toBeVisible();
  await expect(page.getByText("Updated from 0.2.0 to 0.3.0")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);

  // Manual reload or returning after multiple releases still shows every missed version.
  servedVersion = "0.5.0";
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(page.getByText("Updated from 0.3.0 to 0.5.0")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "0.5.0" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "0.4.0" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  expect(problems).toEqual([]);
});
