import { expect, test as base, type Page } from "@playwright/test";

// Every test watches the page: a Content-Security-Policy block or an uncaught error fails it.
export const test = base.extend<{ problems: string[] }>({
  problems: async ({ page }, use) => {
    const problems: string[] = [];
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => {
        console.error(`CSP blocked ${e.violatedDirective}: ${e.blockedURI}`);
      });
    });
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().startsWith("CSP blocked")) problems.push(message.text());
    });
    page.on("pageerror", (err) => problems.push(`Page error: ${err.message}`));
    await use(problems);
    expect(problems, "the page blocked something or threw").toEqual([]);
  }
});

export { expect };

/** Signs in the way a returning writer with a password does: directly from the password step. */
export async function signIn(page: Page) {
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;
  if (!email || !password) {
    if (process.env.E2E_REQUIRE_SIGN_IN) throw new Error("E2E_EMAIL and E2E_PASSWORD are not set");
    test.skip(true, "Set E2E_EMAIL and E2E_PASSWORD (a throwaway writer) to run the signed-in tests");
  }
  // The page's clock runs as usual, but can be moved on.
  await page.clock.install();
  await page.goto("/");
  await page.getByPlaceholder("you@example.com").fill(email!);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await page.locator("#auth-password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveTitle(/Writing, Ink/, { timeout: 20_000 });
}

export async function chooseStyle(page: Page, style: "Poem" | "Story" | "Notes") {
  const drawer = page.getByRole("group", { name: "How do you want to write?" });
  const card = drawer.getByRole("button", { name: new RegExp("^" + style + " ") });
  await card.click();
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("textbox", { name: "Your writing" })).toHaveCount(0);
  const start = { Poem: "Start a poem", Story: "Start a story", Notes: "Start a note" };
  await page.getByRole("button", { name: start[style], exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Your writing" })).toBeFocused();
  await expect(drawer).toHaveCount(0);
}
