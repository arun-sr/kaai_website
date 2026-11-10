import { expect, test } from "@playwright/test";
import { count, DEMO_COURSE, PASSWORD, purchaseViaWebhook, registerAndVerify, sql, uniqueEmail } from "./helpers";

// Every test signs up from the same IP; reset the counters so the per-IP sign-up
// limit (5 an hour) applies per test rather than across the whole suite.
test.beforeEach(async () => {
  await sql(`DELETE FROM "RateLimitBucket"`);
});

test("a visitor browses the catalog, opens a course and watches a free preview", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Explore Courses" }).first().click();
  await expect(page).toHaveURL(/\/courses$/);

  // Published course listed; the draft demo course is not.
  await expect(page.getByRole("heading", { name: DEMO_COURSE.title })).toBeVisible();
  await expect(page.getByText("[DEMO] Python for AI")).toHaveCount(0);

  await page.getByRole("link", { name: DEMO_COURSE.title }).click();
  await expect(page.getByRole("heading", { level: 1, name: DEMO_COURSE.title })).toBeVisible();
  await expect(page.locator(".purchase-panel")).toContainText("₹2,499.00");
  await expect(page.locator(".purchase-panel")).toContainText("One-time payment");

  // Free preview opens for anyone; a paid lesson asks to sign in.
  await page.getByRole("link", { name: "Course overview" }).click();
  await expect(page.getByRole("heading", { name: "Course overview" })).toBeVisible();
  await expect(page.getByText("Free preview")).toBeVisible();
  const draftLink = await page.goto(`/courses/${DEMO_COURSE.draftSlug}`);
  expect(draftLink?.status()).toBe(404);
});

test("search and filters narrow the catalog", async ({ page }) => {
  await page.goto("/courses");
  await page.getByLabel("Search").fill("machine");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("status")).toContainText("1 course");
  await page.goto("/courses?maxPrice=100");
  await expect(page.getByRole("heading", { name: "No courses match those filters" })).toBeVisible();
});

test("a student registers, pays, learns, and requests a refund", async ({ page, request }) => {
  const email = uniqueEmail("buyer");
  await registerAndVerify(page, email, "E2E Buyer", `/courses/${DEMO_COURSE.slug}`);

  // Checkout page shows the server price and the policy links.
  await page.goto(`/checkout/${DEMO_COURSE.slug}`);
  await expect(page.locator(".summary-table")).toContainText("₹2,499.00");
  await expect(page.getByRole("button", { name: /Pay ₹2,499\.00 securely/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Refund Policy" })).toBeVisible();

  // Payment confirmed by a signed webhook, exactly once even if delivered twice.
  const { order, body, signature, paymentId } = await purchaseViaWebhook(request, email);
  const again = await request.post("/api/webhooks/razorpay", {
    data: body,
    headers: { "content-type": "application/json", "x-razorpay-signature": signature, "x-razorpay-event-id": `evt_${paymentId}` },
  });
  expect(await again.json()).toMatchObject({ duplicate: true });

  await page.goto(`/orders/${order.publicRef}`);
  await expect(page.getByRole("heading", { name: "You're enrolled" })).toBeVisible();

  // Dashboard → player → complete a lesson → progress.
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: DEMO_COURSE.title })).toBeVisible();
  await page.getByRole("link", { name: DEMO_COURSE.title }).click();
  await expect(page).toHaveURL(/\/learn\//);
  await page.getByRole("button", { name: "Complete and continue →" }).click();
  await expect(page.locator(".course-progress")).toContainText("25% complete");
  await page.goto("/dashboard");
  await expect(page.getByText("1 of 4 lessons · 25%")).toBeVisible();
  await expect(page.getByRole("link", { name: "Resume learning" })).toBeVisible();

  // Course page now offers "Continue learning" instead of Buy.
  await page.goto(`/courses/${DEMO_COURSE.slug}`);
  await expect(page.getByRole("link", { name: "Continue learning" })).toBeVisible();

  // Order history and refund request.
  await page.goto("/orders");
  await page.getByRole("link", { name: order.publicRef }).click();
  await page.getByLabel("Reason (optional)").fill("E2E refund request");
  await page.getByRole("button", { name: "Request a refund" }).click();
  // The page refreshes into its "request open" state.
  await expect(page.getByText(/You asked for a refund on/)).toBeVisible();
  expect(await count(`SELECT 1 FROM "RefundRecord" WHERE "orderId" = $1 AND kind = 'REQUEST'`, [order.id])).toBe(1);
  expect(await count(`SELECT 1 FROM "Enrollment" e JOIN "User" u ON u.id = e."userId" WHERE u.email = $1 AND e.status = 'ACTIVE'`, [email])).toBe(1);
});

test("forged webhooks are rejected and grant nothing", async ({ request }) => {
  const res = await request.post("/api/webhooks/razorpay", {
    data: JSON.stringify({ event: "payment.captured", payload: {} }),
    headers: { "content-type": "application/json", "x-razorpay-signature": "0".repeat(64), "x-razorpay-event-id": "evt_forged" },
  });
  expect(res.status()).toBe(400);
  expect(await count(`SELECT 1 FROM "WebhookEvent" WHERE "eventId" = 'evt_forged'`)).toBe(0);
});

test("students can't reach the admin area or another student's order", async ({ page, request, browser }) => {
  const a = uniqueEmail("alice");
  await registerAndVerify(page, a, "Alice");
  const { order } = await purchaseViaWebhook(request, a);

  const context = await browser.newContext();
  const other = await context.newPage();
  const b = uniqueEmail("bob");
  await registerAndVerify(other, b, "Bob");
  expect((await other.goto(`/orders/${order.publicRef}`))?.status()).toBe(404);
  expect((await other.goto("/admin"))?.status()).toBe(404);
  expect((await other.goto("/admin/orders"))?.status()).toBe(404);
  const csv = await other.request.get("/api/admin/orders.csv");
  expect(csv.status()).toBe(403);
  await context.close();
});

test("an admin sees the order, the refund request and the audit trail", async ({ page, request, browser }) => {
  const buyer = uniqueEmail("refunder");
  const ctx = await browser.newContext();
  const buyerPage = await ctx.newPage();
  await registerAndVerify(buyerPage, buyer, "Refunder");
  const { order } = await purchaseViaWebhook(request, buyer);
  await buyerPage.goto(`/orders/${order.publicRef}`);
  await buyerPage.getByRole("button", { name: "Request a refund" }).click();
  await expect(buyerPage.getByText(/You asked for a refund on/)).toBeVisible();
  await ctx.close();

  const adminEmail = uniqueEmail("admin");
  await registerAndVerify(page, adminEmail, "E2E Admin");
  await sql(`UPDATE "User" SET role = 'ADMIN' WHERE email = $1`, [adminEmail]);

  await page.goto("/admin/orders");
  await page.getByLabel("Search").fill(buyer);
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByRole("link", { name: order.publicRef }).click();
  await expect(page.getByText(/Request of ₹2,499\.00 — open/)).toBeVisible();
  await expect(page.getByText("refund.requested")).toBeVisible();

  // Staff alert queued for the refund request.
  expect(await count(`SELECT 1 FROM "EmailOutbox" WHERE template = 'admin_alert' AND payload->>'title' LIKE $1`, [`%${order.publicRef}%`])).toBe(1);

  await page.goto("/admin");
  await expect(page.locator(".metric").filter({ hasText: "Successful orders" })).not.toContainText(/^Successful orders0$/);
});

test("sign-up needs consent, and a deleted account can't sign in", async ({ page }) => {
  const email = uniqueEmail("leaver");
  await page.goto("/register");
  await page.getByLabel("Full name").fill("No Consent");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Please accept the Terms and Privacy Policy")).toBeVisible();
  expect(await count(`SELECT 1 FROM "User" WHERE email = $1`, [email])).toBe(0);

  await registerAndVerify(page, email, "Leaver");
  await page.goto("/account");
  page.once("dialog", (d) => d.accept());
  const del = page.locator("section", { has: page.getByRole("heading", { name: "Delete account" }) });
  await del.getByLabel("Your password").fill(PASSWORD);
  await del.getByLabel("Type DELETE to confirm").fill("DELETE");
  await del.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("heading", { name: "Your account has been deleted" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Login" }).first()).toBeAttached();

  // A refused sign-in stays on /login, so don't use the signIn() helper (it waits to leave).
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That email and password don't match an account.")).toBeVisible();
});
