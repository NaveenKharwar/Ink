import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chooseStyle, expect, signIn, test } from "./watch";

const SAMPLE = fileURLToPath(new URL("../../api/bruno/4 Pictures/sample.jpg", import.meta.url));

test("a writer drops a cover picture, sees it on the Files page and deletes it", async ({ page }) => {
  await signIn(page);
  await page.goto("/pictures");
  // "0 files", or "4 files · 1.3 MB" once there are some.
  const summary = page.getByText(/^\d+ files?\b/);
  const count = async () => Number((await summary.textContent())?.match(/^\d+/)?.[0] ?? -1);
  await expect(summary).toBeVisible();
  // The page is the writer's own; it needs no line saying the pictures are private.
  await expect(page.getByText("Only you can see these.")).toHaveCount(0);
  const before = await count();

  await page.goto("/");
  await chooseStyle(page, "Story");
  // Listen before choosing the file: the uploads can finish before the crop dialog shows.
  const uploads: string[] = [];
  page.on("response", (r) => {
    if (r.request().method() === "PUT" && r.url().includes("/api/files/pictures/")) uploads.push(`${r.status()} ${r.url().includes("size=small") ? "small copy" : "picture"}`);
  });
  const smallCopy = page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/files\/pictures\/[0-9a-f-]{36}\?size=small$/.test(r.url()));
  await page.getByRole("button", { name: "Add a cover" }).click();
  const picker = page.getByRole("dialog", { name: "Choose a cover" });
  await expect(picker).toBeVisible();
  await expect(picker).toHaveJSProperty("tagName", "DIALOG");
  expect(await picker.evaluate((element) => element.matches(":modal"))).toBe(true);
  const background = page.getByRole("button", { name: "Add a cover" });
  await background.evaluate((element) => element.focus());
  await expect(background).not.toBeFocused();
  const dropArea = picker.locator(".fade-scroll");
  const nonPicture = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["Text file"], "notes.txt", { type: "text/plain" }));
    return transfer;
  });
  await dropArea.dispatchEvent("drop", { dataTransfer: nonPicture });
  await expect(picker.getByRole("status")).toContainText("Ink can't open this format.");

  const picture = await page.evaluateHandle((bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "sample.jpg", { type: "image/jpeg" }));
    return transfer;
  }, [...readFileSync(SAMPLE)]);
  await dropArea.dispatchEvent("dragenter", { dataTransfer: picture });
  await expect(picker.getByText("Drop one picture to upload")).toBeVisible();
  await dropArea.dispatchEvent("drop", { dataTransfer: picture });
  await expect(page.getByText("Crop the cover")).toBeVisible();
  await smallCopy;
  // Uploaded in the background: the picture first, then its small copy.
  expect(uploads).toEqual(["204 picture", "204 small copy"]);
  await page.keyboard.press("Escape");

  await page.goto("/pictures");
  await expect.poll(count).toBe(before + 1);
  await page.getByRole("button", { name: "Open picture" }).first().click();
  await expect(page.getByText("Not in any piece yet.")).toBeVisible();
  await page.getByRole("button", { name: "Delete picture" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(count).toBe(before);
});
