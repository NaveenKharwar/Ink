import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { chooseStyle, expect, signIn, test } from "./watch";

const SAMPLE = fileURLToPath(new URL("../../api/bruno/4 Pictures/sample.jpg", import.meta.url));

// The server's answer when a writer's pictures have used all their space, for every picture upload.
async function spaceIsFull(page: Page) {
  await page.route("**/api/files/pictures/*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: "picture_space_full", message: "Your pictures have used all their space." }) })
      : route.fallback()
  );
}

async function upload(page: Page, button: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: button, exact: true }).click();
  await (await chooser).setFiles(SAMPLE);
}

test("when picture space is full, a piece's picture picker says where to make room", async ({ page }) => {
  await signIn(page);
  await spaceIsFull(page);
  await chooseStyle(page, "Notes");
  await page.getByRole("button", { name: "Add a cover" }).click();
  await upload(page, "Upload a picture");
  await expect(page.getByText("Your pictures have used all their space. Delete some on the Files page to add more.")).toBeVisible();
});

test("when picture space is full, the Pictures page says to delete some here", async ({ page }) => {
  await signIn(page);
  await page.goto("/pictures");
  await expect(page.getByText(/^\d+ files?\b/)).toBeVisible();
  const before = await page.getByText(/^\d+ files?\b/).textContent();
  await spaceIsFull(page);
  await upload(page, "Upload");
  await expect(page.getByText("Your pictures have used all their space. Delete some here to add more.")).toBeVisible();
  await expect(page.getByText(/^\d+ files?\b/)).toHaveText(before!);
});

test("a full picture appears in the grid when the small-copy space is full", async ({ page }) => {
  await signIn(page);
  await page.goto("/pictures");
  const summary = page.getByText(/^\d+ files?\b/);
  await expect(summary).toBeVisible();
  const before = Number((await summary.textContent())?.match(/^\d+/)?.[0] ?? -1);
  await page.route("**/api/files/pictures/*", (route) => {
    const request = route.request();
    return request.method() === "PUT" && new URL(request.url()).searchParams.get("size") === "small"
      ? route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: "picture_space_full", message: "Your pictures have used all their space." }) })
      : route.fallback();
  });
  await upload(page, "Upload");
  await expect(summary).toHaveText(new RegExp(`^${before + 1} files?\\b`));
  const smallMissing = page.waitForResponse((response) =>
    response.request().method() === "GET" && response.url().includes("/api/files/pictures/") &&
    response.url().includes("size=small") && response.status() === 404
  );
  const fullLoaded = page.waitForResponse((response) =>
    response.request().method() === "GET" && /\/api\/files\/pictures\/[0-9a-f-]{36}$/.test(response.url()) && response.status() === 200
  );
  await page.reload();
  await smallMissing;
  await fullLoaded;
  await page.getByRole("button", { name: "Open picture" }).first().click();
  await page.getByRole("button", { name: "Delete picture" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(summary).toHaveText(new RegExp(`^${before} files?\\b`));
});
