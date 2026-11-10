import { expect, test } from "@playwright/test";
import { DEMO_COURSE, sql } from "./helpers";

test("security headers are sent", async ({ request }) => {
  const res = await request.get("/");
  const h = res.headers();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("SAMEORIGIN");
  expect(h["strict-transport-security"]).toContain("max-age=31536000");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'self'");
  expect(h["content-security-policy-report-only"]).toContain("https://checkout.razorpay.com");
  expect(h["x-powered-by"]).toBeUndefined();
  expect((await request.get("/login")).headers()["x-robots-tag"]).toContain("noindex");
  expect((await request.get("/api/health")).headers()["cache-control"]).toContain("no-store");
});

test("the site's own pages cause no Content-Security-Policy violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(msg.text())) violations.push(`${page.url()} @ ${msg.location().url}:${msg.location().lineNumber} :: ${msg.text().slice(0, 90)}`);
  });
  const [preview] = await sql<{ id: string }>(
    `SELECT l.id FROM "Lesson" l JOIN "Module" m ON m.id = l."moduleId" JOIN "Course" c ON c.id = m."courseId" WHERE c.slug = $1 AND l."isPreview" LIMIT 1`,
    [DEMO_COURSE.slug],
  );
  for (const path of ["/", "/courses", `/courses/${DEMO_COURSE.slug}`, `/learn/${DEMO_COURSE.slug}/${preview!.id}`, "/register", "/privacy"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);
});

test("cron endpoints refuse requests without the secret", async ({ request }) => {
  for (const path of ["/api/cron/outbox", "/api/cron/reconcile", "/api/cron/retention"]) {
    expect((await request.post(path)).status()).toBe(401);
    expect((await request.post(path, { headers: { authorization: "Bearer wrong-secret-0123456789" } })).status()).toBe(401);
  }
});

test("auth endpoints the site doesn't use over HTTP are closed", async ({ request }) => {
  for (const path of ["/api/auth/sign-in/email", "/api/auth/sign-up/email", "/api/auth/request-password-reset", "/api/auth/send-verification-email", "/api/auth/update-user"]) {
    expect((await request.post(path, { data: { email: "someone@example.com", password: "irrelevant-password" } })).status()).toBe(404);
  }
  expect((await request.get("/api/auth/get-session")).status()).toBe(200);
});
