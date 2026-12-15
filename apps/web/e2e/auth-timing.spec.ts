import { expect, signIn, test } from "./watch";

test("code resend waits sixty seconds and resets after a successful resend", async ({ page, problems }) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
  let requests = 0;
  await page.route("**/auth/v1/otp*", async (route) => {
    requests++;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.goto("/");
  await page.getByPlaceholder("you@example.com").fill("resend@example.test");
  await page.getByRole("button", { name: "Continue with email" }).click();
  const resend = page.getByRole("button", { name: "Send a new code", exact: true });
  await expect(page.getByText("New code available in 1:00.", { exact: false })).toBeVisible();
  await expect(resend).toBeHidden();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.getByRole("button", { name: "Sign in with password instead" }).click();
  await page.getByRole("button", { name: "Enter your 6-digit code" }).click();
  expect(requests).toBe(1);
  for (let left = 59; left > 0; left--) {
    await page.clock.runFor(1_000);
    await expect(page.getByText(`New code available in 0:${String(left).padStart(2, "0")}.`, { exact: false })).toBeVisible();
  }
  await expect(resend).toBeHidden();
  expect(requests).toBe(1);
  await page.clock.runFor(1_000);
  await expect(resend).toBeVisible();
  await resend.click();
  await expect(page.getByText("New code sent. Only the newest code works.")).toBeVisible();
  await expect(page.getByText("New code available in 1:00.", { exact: false })).toBeVisible();
  await expect(resend).toBeHidden();
  expect(requests).toBe(2);
  expect(problems).toEqual([]);
});

test("the expired password page states the ten-minute link lifetime", async ({ page, problems }) => {
  await page.goto("/set-password");
  await expect(page.getByText("A link works for 10 minutes and only once.", { exact: false })).toBeVisible();
  await expect(page.getByText(/2 hours|two hours/)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("Profile password-link resend uses the same sixty-second wait", async ({ page, problems }) => {
  await signIn(page);
  let requests = 0;
  await page.route("**/auth/v1/recover*", async (route) => {
    requests++;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
  const password = page.getByRole("button", { name: /^(Add a password|Change password)$/ });
  await password.click();
  await expect(page.getByRole("status").filter({ hasText: "Check your email." })).toBeFocused();
  await expect(page.getByText("It works once, for 10 minutes, on any device.")).toBeVisible();
  await expect(page.getByText("Send again in 1:00")).toBeVisible();
  const resend = page.getByRole("button", { name: "Send again", exact: true });
  await expect(resend).toBeHidden();
  for (let left = 59; left > 0; left--) {
    await page.clock.runFor(1_000);
    await expect(page.getByText(`Send again in 0:${String(left).padStart(2, "0")}`)).toBeVisible();
  }
  await expect(resend).toBeHidden();
  expect(requests).toBe(1);
  await page.clock.runFor(1_000);
  await expect(resend).toBeVisible();
  await resend.click();
  await expect(page.getByText("Send again in 1:00")).toBeVisible();
  await expect(resend).toBeHidden();
  expect(requests).toBe(2);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(password).toBeFocused();
  await expect(password).toBeDisabled();
  await page.keyboard.press("Enter");
  expect(requests).toBe(2);
  await page.clock.fastForward(61_000);
  await expect(password).toBeEnabled();
  expect(problems).toEqual([]);
});
