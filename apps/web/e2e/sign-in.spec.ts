import { chooseStyle, expect, signIn, test } from "./watch";

test("the sign-in page loads under the security policy", async ({ page, problems }) => {
  const response = await page.goto("/");
  await expect(page).toHaveTitle(/Sign in, Ink/);
  await expect(page.getByRole("button", { name: "Continue with email" })).toBeVisible();
  expect(await page.evaluate(() => window.__INK_CONFIG__?.version)).toMatch(/^(ci|development|\d+\.\d+\.\d+)$/);
  const policy = response?.headers()["content-security-policy"];
  expect(policy).toContain("default-src 'self'");
  // The external colour scheme script in the page's head runs under the policy.
  await page.evaluate(() => localStorage.setItem("ink-scheme", "night"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "night");
  // Requests anywhere but Ink and Supabase are refused.
  const outside = await page.evaluate(() => fetch("https://example.com/").then(() => "reached", () => "refused"));
  expect(outside).toBe("refused");
  problems.length = 0; // that refusal was on purpose
});

test("a writer signs in with their password and reaches the writing page", async ({ page, problems }) => {
  await signIn(page);
  await chooseStyle(page, "Poem");
  await expect(page.locator(".ProseMirror")).toBeVisible();
  expect(problems).toEqual([]);
});
