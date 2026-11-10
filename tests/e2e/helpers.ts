import { createHmac, randomBytes } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E } from "../../playwright.config";

/**
 * End-to-end helpers. Tests check the database with plain SQL (the app's Prisma
 * client isn't loadable under Playwright's test compiler), which also keeps them
 * independent of the app's internals.
 */

export const PASSWORD = "e2e test passphrase 01";
export const DEMO_COURSE = { slug: "demo-machine-learning-basics", title: "[DEMO] Machine Learning Basics", draftSlug: "demo-python-for-ai" };

// Shared by every spec file in the worker; idle connections close on their own so the worker can exit.
const pool = new Pool({ connectionString: E2E.databaseUrl, max: 2, allowExitOnIdle: true, idleTimeoutMillis: 1000 });

export async function sql<T extends Record<string, unknown> = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(text, params)).rows;
}
export async function count(text: string, params: unknown[] = []): Promise<number> {
  const [row] = await sql<{ n: string }>(`SELECT count(*)::text AS n FROM (${text}) q`, params);
  return Number(row!.n);
}

const newId = () => `e2e${randomBytes(10).toString("hex")}`;
export const uniqueEmail = (label: string) => `${label}.${randomBytes(4).toString("hex")}@example.com`;

/** Register through the real form, then open the verification link from the email outbox. */
export async function registerAndVerify(page: Page, email: string, name = "E2E Student", next?: string) {
  await page.goto(next ? `/register?next=${encodeURIComponent(next)}` : "/register");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

  const [row] = await sql<{ payload: { url: string } }>(
    `SELECT payload FROM "EmailOutbox" WHERE "toEmail" = $1 AND template = 'verify_email' ORDER BY "createdAt" DESC LIMIT 1`,
    [email],
  );
  const url = new URL(row!.payload.url);
  await page.goto(url.pathname + url.search);
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
}

export async function signIn(page: Page, email: string, next = "/dashboard") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/**
 * Stand-in for a completed Razorpay checkout: create the order exactly as checkout
 * would, then deliver a signed `payment.captured` webhook to the running server.
 */
export async function purchaseViaWebhook(request: APIRequestContext, email: string, courseSlug = DEMO_COURSE.slug) {
  const [user] = await sql<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email]);
  const [course] = await sql<{ id: string; title: string; pricePaise: number }>(`SELECT id, title, "pricePaise" FROM "Course" WHERE slug = $1`, [courseSlug]);
  const n = await count(`SELECT 1 FROM "Order"`);
  const orderId = newId();
  const publicRef = `KAAI-2026-${String(900_000 + n).padStart(6, "0")}`;
  const gatewayOrderId = `order_e2e${randomBytes(6).toString("hex")}`;
  await sql(
    `INSERT INTO "Order" (id, "publicRef", "userId", "subtotalPaise", "totalPaise", "gatewayOrderId", "expiresAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $4, $5, now() + interval '30 minutes', now())`,
    [orderId, publicRef, user!.id, course!.pricePaise, gatewayOrderId],
  );
  await sql(
    `INSERT INTO "OrderItem" (id, "orderId", "courseId", "titleSnapshot", "unitPricePaise", "termsSnapshot") VALUES ($1, $2, $3, $4, $5, '{}'::jsonb)`,
    [newId(), orderId, course!.id, course!.title, course!.pricePaise],
  );

  const payment = {
    id: `pay_e2e${randomBytes(6).toString("hex")}`,
    entity: "payment",
    order_id: gatewayOrderId,
    status: "captured",
    amount: course!.pricePaise,
    currency: "INR",
    method: "upi",
    amount_refunded: 0,
    fee: 0,
    tax: 0,
    created_at: Math.floor(Date.now() / 1000),
  };
  const body = JSON.stringify({ entity: "event", event: "payment.captured", contains: ["payment"], payload: { payment: { entity: payment } } });
  const signature = createHmac("sha256", E2E.webhookSecret).update(body).digest("hex");
  const res = await request.post("/api/webhooks/razorpay", {
    data: body,
    headers: { "content-type": "application/json", "x-razorpay-signature": signature, "x-razorpay-event-id": `evt_${payment.id}` },
  });
  expect(res.status()).toBe(200);
  return { order: { id: orderId, publicRef }, body, signature, paymentId: payment.id };
}
