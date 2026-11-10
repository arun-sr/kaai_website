import { expect, test } from "@playwright/test";
import { DEMO_COURSE } from "./helpers";

const PAGES = ["/", "/courses", `/courses/${DEMO_COURSE.slug}`, "/programs", "/about", "/contact", "/terms", "/privacy", "/refund-policy", "/course-access-policy", "/login", "/register"];

for (const path of PAGES) {
  test(`${path} fits a phone screen and has one main heading`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.locator("h1")).toHaveCount(1);
    // Every image has alternative text (empty for decorative ones).
    expect(await page.locator("img:not([alt])").count()).toBe(0);
  });
}

test("the mobile menu opens and navigates", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Menu", { exact: true }).click();
  await page.locator(".mobile-nav-panel").getByRole("link", { name: "Courses", exact: true }).click();
  await expect(page).toHaveURL(/\/courses$/);
});
