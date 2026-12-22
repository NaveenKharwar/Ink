import { expect, signIn, test } from "./watch";

test("Profile exposes Help improve Ink with separate feedback and research flows", async ({ page }) => {
  const requests: unknown[] = [];
  let nextStatus = 503;

  await page.route("**/api/feedback", async (route) => {
    requests.push(route.request().postDataJSON());
    if (nextStatus === 204) {
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({
      status: nextStatus,
      contentType: "application/json",
      body: JSON.stringify({ error: "email_unavailable", message: "Ink can't send feedback right now." })
    });
  });

  await signIn(page);
  await page.goto("/profile");

  await expect(page.getByRole("heading", { name: "Help improve Ink" })).toBeVisible();
  const badge = page.getByRole("link", { name: /WCAG 2.2 AA target/ });
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute("href", /docs\/accessibility\.md$/);
  const sticker = badge.getByRole("img", { name: "Accessibility: WCAG 2.2 AA target" });
  await expect(sticker).toHaveAttribute("src", "/accessibility-target.svg");
  await expect.poll(() => sticker.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(224);
  expect((await badge.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.getByRole("button", { name: /Send feedback or join writer research/i }).click();

  const dialog = page.getByRole("dialog", { name: "Help improve Ink" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tabpanel")).toHaveJSProperty("tagName", "DIV");
  const firstTab = dialog.getByRole("tab", { name: "Send feedback", exact: true });
  await firstTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "Writer research" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(firstTab).toBeFocused();
  await expect(dialog.locator('input[type="email"]')).toHaveCount(0);

  // Contact permission starts unchecked and does not carry over between tabs.
  const feedbackConsent = dialog.getByLabel(/You may contact me about this feedback/i);
  await expect(feedbackConsent).not.toBeChecked();
  await feedbackConsent.check();
  await expect(feedbackConsent).toBeChecked();

  await dialog.getByRole("tab", { name: "Writer research" }).click();
  const researchConsent = dialog.getByLabel(/You may contact me by email about optional writer research/i);
  await expect(researchConsent).not.toBeChecked();

  // Switch back to Send feedback, enter synthetic Hindi + English note, verify failure preserves draft.
  await dialog.getByRole("tab", { name: "Send feedback" }).click();
  await expect(feedbackConsent).toBeChecked();
  await feedbackConsent.uncheck();

  const message = dialog.getByLabel("Message");
  await message.fill("Echoes felt calm and helpful — बारिश वाली कविता।");
  await dialog.getByRole("button", { name: "Send feedback" }).click();

  await expect(dialog.getByRole("alert")).toContainText(/can’t send feedback right now/i);
  await expect(message).toHaveValue("Echoes felt calm and helpful — बारिश वाली कविता।");
  expect(requests).toHaveLength(1);

  // Retry succeeds only when API confirms 204.
  nextStatus = 204;
  await dialog.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByRole("dialog", { name: "Thank you" })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual({
    kind: "feedback",
    topic: "general",
    message: "Echoes felt calm and helpful — बारिश वाली कविता।",
    allowContact: false
  });
});
