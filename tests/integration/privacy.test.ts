import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { deleteAccount, deletedEmail, DELETED_NAME } from "@/lib/account/delete";
import { grantComplimentary } from "@/lib/admin/enrollments";
import { auth } from "@/lib/auth";
import { userFromHeaders } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { renderEmail } from "@/lib/email/templates";
import { requestRefund } from "@/lib/orders/refund-requests";
import { POLICY_VERSION, RETENTION } from "@/lib/policies";
import { runRetention } from "@/lib/retention";
import { truncateAll } from "./helpers";

const PASSWORD = "correct horse battery";

beforeEach(truncateAll);
afterAll(() => db.$disconnect());

async function signUp(email: string, termsVersion?: string) {
  return auth.api
    .signUpEmail({ body: { name: "Asha", email, password: PASSWORD, ...(termsVersion !== undefined ? { termsVersion } : {}) } as never })
    .then(() => true)
    .catch(() => false);
}

async function verifiedSession(email = "asha@example.com") {
  await signUp(email, POLICY_VERSION);
  await db.user.update({ where: { email }, data: { emailVerified: true } });
  const res = await auth.api.signInEmail({ body: { email, password: PASSWORD }, asResponse: true });
  return new Headers({ cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
}

describe("terms acceptance at sign-up", () => {
  it("records the accepted version and time", async () => {
    expect(await signUp("asha@example.com", POLICY_VERSION)).toBe(true);
    const u = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    expect(u.termsVersion).toBe(POLICY_VERSION);
    expect(u.termsAcceptedAt).toBeInstanceOf(Date);
  });

  it("refuses accounts that skip or fake acceptance, even via the API directly", async () => {
    expect(await signUp("none@example.com")).toBe(false);
    expect(await signUp("old@example.com", "2020-01-01")).toBe(false);
    expect(await db.user.count()).toBe(0);
  });

  it("acceptance can't be rewritten through the profile API", async () => {
    const headers = await verifiedSession();
    const before = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    await auth.api.updateUser({ body: { name: "Asha K", termsVersion: "forged" } as never, headers }).catch(() => undefined);
    const after = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    expect(after.termsVersion).toBe(POLICY_VERSION);
    expect(after.termsAcceptedAt).toEqual(before.termsAcceptedAt);
  });
});

async function paidOrder(email: string, opts: { paidDaysAgo?: number; completedLessons?: number } = {}) {
  const user = (await db.user.findUnique({ where: { email } })) ?? (await db.user.create({ data: { name: "Asha", email, emailVerified: true } }));
  const course =
    (await db.course.findFirst()) ??
    (await db.course.create({ data: { slug: "ml", title: "ML", description: "x", pricePaise: 100_000, status: "PUBLISHED", publishedAt: new Date() } }));
  let lessons = await db.lesson.findMany({ where: { module: { courseId: course.id } } });
  if (lessons.length === 0) {
    const m = await db.module.create({ data: { courseId: course.id, title: "M", sortOrder: 1 } });
    for (let i = 1; i <= 10; i++) await db.lesson.create({ data: { moduleId: m.id, title: `L${i}`, sortOrder: i, status: "PUBLISHED" } });
    lessons = await db.lesson.findMany({ where: { module: { courseId: course.id } } });
  }
  const paidAt = new Date(Date.now() - (opts.paidDaysAgo ?? 1) * 86_400_000);
  const n = await db.order.count();
  const order = await db.order.create({
    data: {
      publicRef: `KAAI-2026-${String(n + 1).padStart(6, "0")}`,
      userId: user.id,
      status: "PAID",
      subtotalPaise: 100_000,
      totalPaise: 100_000,
      paidAt,
      expiresAt: paidAt,
      items: { create: { courseId: course.id, titleSnapshot: "ML", unitPricePaise: 100_000, termsSnapshot: {} } },
    },
    include: { items: true },
  });
  await db.enrollment.upsert({
    where: { userId_courseId: { userId: user.id, courseId: course.id } },
    update: {},
    create: { userId: user.id, courseId: course.id, source: "PURCHASE", orderItemId: order.items[0]!.id },
  });
  for (const l of lessons.slice(0, opts.completedLessons ?? 0)) {
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: l.id, completedAt: new Date() } });
  }
  return { user, order, course };
}

describe("refund requests", () => {
  it("records the request, acknowledges it, alerts staff and leaves access alone", async () => {
    const { user, order, course } = await paidOrder("asha@example.com", { paidDaysAgo: 2, completedLessons: 1 });
    expect(await requestRefund(user.id, order.publicRef, "Not what I expected")).toEqual({ ok: true, withinPolicy: true });
    expect(await db.refundRecord.findFirstOrThrow()).toMatchObject({ kind: "REQUEST", status: "OPEN", reason: "Not what I expected" });
    expect((await db.enrollment.findFirstOrThrow({ where: { userId: user.id, courseId: course.id } })).status).toBe("ACTIVE");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PAID");
    expect(await db.emailOutbox.count({ where: { template: "refund_request_received", toEmail: "asha@example.com" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { template: "admin_alert" } })).toBe(1);
  });

  it("applies the 7-day and 20% rules to say whether it's within policy", async () => {
    const late = await paidOrder("late@example.com", { paidDaysAgo: 10 });
    expect(await requestRefund(late.user.id, late.order.publicRef, "")).toEqual({ ok: true, withinPolicy: false });
    await truncateAll();
    const watched = await paidOrder("watched@example.com", { paidDaysAgo: 1, completedLessons: 3 });
    expect(await requestRefund(watched.user.id, watched.order.publicRef, "")).toEqual({ ok: true, withinPolicy: false });
  });

  it("refuses a second open request, other people's orders and unpaid orders", async () => {
    const a = await paidOrder("a@example.com");
    const b = await db.user.create({ data: { name: "B", email: "b@example.com", emailVerified: true } });
    expect(await requestRefund(b.id, a.order.publicRef, "")).toMatchObject({ ok: false });
    await requestRefund(a.user.id, a.order.publicRef, "");
    expect(await requestRefund(a.user.id, a.order.publicRef, "")).toMatchObject({ ok: false, message: expect.stringMatching(/already/) });
    await db.order.update({ where: { id: a.order.id }, data: { status: "EXPIRED" } });
    expect(await requestRefund(a.user.id, a.order.publicRef, "")).toMatchObject({ ok: false });
    expect(await db.refundRecord.count()).toBe(1);
  });
});

describe("account deletion", () => {
  it("removes personal data, ends access and sessions, keeps anonymised orders", async () => {
    const headers = await verifiedSession("asha@example.com");
    const user = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    await db.user.update({ where: { id: user.id }, data: { phone: "+919876543210" } });
    const { order } = await paidOrder("asha@example.com", { completedLessons: 2 });
    await db.emailOutbox.create({ data: { template: "password_changed", toEmail: "asha@example.com", toUserId: user.id, payload: { name: "Asha" } } });
    await db.webhookEvent.create({
      data: { gateway: "razorpay", eventId: "evt_1", eventType: "payment.captured", payloadHash: "h", status: "PROCESSED", payload: { payload: { payment: { entity: { email: "asha@example.com", contact: "+919876543210" } } } } },
    });

    expect(await deleteAccount(user.id)).toEqual({ ok: true });

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after).toMatchObject({ name: DELETED_NAME, email: deletedEmail(user.id), phone: null, emailVerified: false });
    expect(after.deletedAt).toBeInstanceOf(Date);
    expect(await userFromHeaders(headers)).toBeNull();
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.account.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.lessonProgress.count({ where: { userId: user.id } })).toBe(0);
    expect((await db.enrollment.findFirstOrThrow({ where: { userId: user.id } })).status).toBe("REVOKED");
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "PAID", userId: user.id, totalPaise: 100_000 });

    const everything = JSON.stringify({
      emails: await db.emailOutbox.findMany(),
      hooks: await db.webhookEvent.findMany(),
      audit: await db.auditLog.findMany(),
    });
    expect(everything).not.toContain("asha@example.com");
    expect(everything).not.toContain("9876543210");
    expect(await db.emailOutbox.count({ where: { status: "PENDING" } })).toBe(0);
  });

  it("removes outstanding reset links and closes unpaid orders", async () => {
    await verifiedSession("asha@example.com");
    const user = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    await db.verification.create({ data: { identifier: "reset-password:tok", value: user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    const other = await db.verification.create({ data: { identifier: "reset-password:other", value: "someone-else", expiresAt: new Date(Date.now() + 3_600_000) } });
    const { order } = await paidOrder("asha@example.com");
    await db.order.update({ where: { id: order.id }, data: { status: "ATTEMPTED" } });

    await deleteAccount(user.id);
    expect(await db.verification.count({ where: { value: user.id } })).toBe(0);
    expect(await db.verification.findUnique({ where: { id: other.id } })).not.toBeNull();
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("EXPIRED");
  });

  it("can't sign in afterwards, and the email can register again as a new account", async () => {
    await verifiedSession("asha@example.com");
    const user = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    await deleteAccount(user.id);
    await expect(auth.api.signInEmail({ body: { email: "asha@example.com", password: PASSWORD } })).rejects.toThrow();
    expect(await signUp("asha@example.com", POLICY_VERSION)).toBe(true);
    expect(await db.user.count({ where: { email: "asha@example.com" } })).toBe(1);
  });

  it("admins can't delete themselves", async () => {
    const admin = await db.user.create({ data: { name: "A", email: "admin@example.com", emailVerified: true, role: "ADMIN" } });
    expect(await deleteAccount(admin.id)).toMatchObject({ ok: false });
    expect((await db.user.findUniqueOrThrow({ where: { id: admin.id } })).deletedAt).toBeNull();
  });
});

describe("notifications", () => {
  it("emails the student when an admin grants access", async () => {
    const admin = await db.user.create({ data: { name: "A", email: "admin@example.com", emailVerified: true, role: "ADMIN" } });
    const s = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    const c = await db.course.create({ data: { slug: "ml", title: "ML", description: "x", pricePaise: 100, status: "PUBLISHED" } });
    await grantComplimentary(admin.id, { userId: s.id, courseId: c.id, reason: "Scholarship 2026" });
    const email = await db.emailOutbox.findFirstOrThrow({ where: { template: "enrollment_granted" } });
    expect(email.toEmail).toBe("s@example.com");
    expect(JSON.stringify(email.payload)).toContain("/learn/ml");
  });

  it("every email links to the privacy policy and never contains a password", () => {
    const samples = [
      renderEmail("enrollment_granted", { name: "A", courseTitle: "C", learnUrl: "https://x/learn/c" }),
      renderEmail("refund_request_received", { name: "A", orderRef: "KAAI-2026-000001", withinPolicy: false }),
      renderEmail("purchase_confirmation", { name: "A", orderRef: "KAAI-2026-000001", items: ["C"], total: "₹1.00", dashboardUrl: "https://x/dashboard" }),
    ];
    for (const e of samples) {
      expect(e.html).toContain("/privacy");
      expect(e.text).toContain("/privacy");
      expect(e.text.toLowerCase()).not.toContain("password:");
    }
    expect(samples[1]!.text).toMatch(/outside the standard refund window/);
  });
});

describe("retention", () => {
  it("deletes old sent emails, prunes old payment payloads and expired sessions; keeps recent and pending", async () => {
    const day = 86_400_000;
    const old = new Date(Date.now() - (RETENTION.sentEmailsDays + 1) * day);
    const ancient = new Date(Date.now() - (RETENTION.webhookPayloadDays + 1) * day);
    await db.emailOutbox.create({ data: { template: "password_changed", toEmail: "a@x.com", payload: {}, status: "SENT", createdAt: old } });
    await db.emailOutbox.create({ data: { template: "password_changed", toEmail: "b@x.com", payload: {}, status: "SENT" } });
    await db.emailOutbox.create({ data: { template: "password_changed", toEmail: "c@x.com", payload: {}, status: "PENDING", createdAt: old } });
    await db.webhookEvent.create({ data: { gateway: "razorpay", eventId: "old", eventType: "x", payloadHash: "h", status: "PROCESSED", receivedAt: ancient, payload: { email: "a@x.com" } } });
    await db.webhookEvent.create({ data: { gateway: "razorpay", eventId: "new", eventType: "x", payloadHash: "h", status: "PROCESSED", payload: { email: "b@x.com" } } });
    const u = await db.user.create({ data: { name: "U", email: "u@x.com" } });
    await db.session.create({ data: { userId: u.id, token: "t1", expiresAt: new Date(Date.now() - 1000) } });
    await db.session.create({ data: { userId: u.id, token: "t2", expiresAt: new Date(Date.now() + day) } });

    const r = await runRetention();
    expect(r).toMatchObject({ emailsDeleted: 1, webhookPayloadsPruned: 1, expiredSessionsDeleted: 1 });
    expect((await db.emailOutbox.findMany()).map((e) => e.toEmail).sort()).toEqual(["b@x.com", "c@x.com"]);
    expect((await db.webhookEvent.findUniqueOrThrow({ where: { gateway_eventId: { gateway: "razorpay", eventId: "old" } } })).payload).toEqual({ pruned: true });
    expect((await db.webhookEvent.findUniqueOrThrow({ where: { gateway_eventId: { gateway: "razorpay", eventId: "new" } } })).payload).toEqual({ email: "b@x.com" });
    expect(await runRetention()).toMatchObject({ webhookPayloadsPruned: 0 });
  });
});
