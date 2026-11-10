import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { grantComplimentary, revokeEnrollment } from "@/lib/admin/enrollments";
import { db } from "@/lib/db";
import { deliverEmail } from "@/lib/email/outbox";
import { startCheckout } from "@/lib/orders/checkout";
import { confirmCheckoutPayment } from "@/lib/orders/confirm";
import { reconcileOrder, reconcilePaidRefunds, reconcilePendingOrders } from "@/lib/orders/reconcile";
import { requestRefund } from "@/lib/orders/refund-requests";
import { issueRefund, recordRefundRequest } from "@/lib/orders/refunds";
import { GatewayError } from "@/lib/payments/gateway";
import { handleRazorpayWebhook, retryWebhookEvents } from "@/lib/payments/webhook";
import { FakeRazorpay } from "./fake-razorpay";
import { truncateAll } from "./helpers";

const NO_TAX = { mode: "none" as const, rateBps: 0 };
let rzp: FakeRazorpay;

beforeEach(async () => {
  await truncateAll();
  rzp = new FakeRazorpay();
});
afterAll(() => db.$disconnect());

async function student(email = "asha@example.com") {
  return db.user.create({ data: { name: "Asha", email, emailVerified: true } });
}

async function course(overrides: { slug?: string; pricePaise?: number; status?: "PUBLISHED" | "DRAFT" } = {}) {
  return db.course.create({
    data: { slug: overrides.slug ?? "ml-basics", title: "ML Basics", description: "x", pricePaise: overrides.pricePaise ?? 149_900, status: overrides.status ?? "PUBLISHED", publishedAt: new Date() },
  });
}

async function checkout(userId: string, slug = "ml-basics", extra: Partial<Parameters<typeof startCheckout>[0]> = {}) {
  return startCheckout({ userId, courseSlug: slug, gateway: rzp.gateway, tax: NO_TAX, expiryMinutes: 30, ...extra });
}

async function payable(userId: string, slug = "ml-basics") {
  const r = await checkout(userId, slug);
  if (r.kind !== "pay") throw new Error(`expected a payable order, got ${JSON.stringify(r)}`);
  return r;
}

const enrollmentOf = (userId: string, courseId: string) => db.enrollment.findUnique({ where: { userId_courseId: { userId, courseId } } });

async function deliver(hook: { rawBody: string; signature: string | null; eventId: string | null }) {
  return handleRazorpayWebhook(hook, rzp.gateway);
}

describe("checkout: server-side pricing and order creation", () => {
  it("creates an order at the database price with a snapshot of the terms", async () => {
    const u = await student();
    const c = await course({ pricePaise: 249_900 });
    const r = await payable(u.id);
    expect(r.amountPaise).toBe(249_900);
    const gatewayOrder = rzp.orders.get(r.gatewayOrderId)!;
    expect(gatewayOrder.amount).toBe(249_900);
    expect(gatewayOrder.receipt).toBe(r.publicRef);
    const order = await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef }, include: { items: true } });
    expect(order).toMatchObject({ status: "CREATED", totalPaise: 249_900, currency: "INR", gatewayOrderId: r.gatewayOrderId, userId: u.id });
    expect(order.items[0]).toMatchObject({ courseId: c.id, unitPricePaise: 249_900, titleSnapshot: "ML Basics" });
    expect(order.items[0]!.termsSnapshot).toHaveProperty("refundPolicy");
  });

  it("adds exclusive GST on the server", async () => {
    const u = await student();
    await course({ pricePaise: 100_000 });
    const r = await checkout(u.id, "ml-basics", { tax: { mode: "exclusive", rateBps: 1800 } });
    expect(r.kind === "pay" && r.amountPaise).toBe(118_000);
  });

  it("refuses drafts, unknown courses and courses the student already owns", async () => {
    const u = await student();
    await course({ slug: "draft", status: "DRAFT" });
    expect(await checkout(u.id, "draft")).toEqual({ kind: "error", code: "NOT_FOUND" });
    expect(await checkout(u.id, "nope")).toEqual({ kind: "error", code: "NOT_FOUND" });
    const c = await course();
    await db.enrollment.create({ data: { userId: u.id, courseId: c.id, source: "COMPLIMENTARY" } });
    expect(await checkout(u.id)).toEqual({ kind: "error", code: "ALREADY_OWNED" });
    expect(rzp.orders.size).toBe(0);
  });

  it("refuses an amount below Razorpay's ₹1 minimum", async () => {
    const u = await student();
    await course({ pricePaise: 50 });
    expect(await checkout(u.id)).toEqual({ kind: "error", code: "AMOUNT_TOO_LOW" });
  });

  it("reuses the open order on a double click instead of creating another", async () => {
    const u = await student();
    await course();
    const [a, b] = await Promise.all([payable(u.id), payable(u.id)]);
    expect(a.publicRef).toBe(b.publicRef);
    expect(a.gatewayOrderId).toBe(b.gatewayOrderId);
    expect(await db.order.count()).toBe(1);
    // If the clicks overlap, the second may create a Razorpay order that never gets attached:
    // it's unpaid and never shown to the student, and Razorpay expires it.
    expect(rzp.orders.size).toBeLessThanOrEqual(2);
  });

  it("a price change closes the open order and creates a new one at the new price", async () => {
    const u = await student();
    const c = await course({ pricePaise: 149_900 });
    const first = await payable(u.id);
    await db.course.update({ where: { id: c.id }, data: { pricePaise: 199_900 } });
    const second = await payable(u.id);
    expect(second.amountPaise).toBe(199_900);
    expect(second.publicRef).not.toBe(first.publicRef);
    const old = await db.order.findUniqueOrThrow({ where: { publicRef: first.publicRef } });
    expect(old).toMatchObject({ status: "EXPIRED", totalPaise: 149_900 });
  });

  it("an expired order is replaced, not reused", async () => {
    const u = await student();
    await course();
    const t0 = new Date();
    const first = await checkout(u.id, "ml-basics", { now: t0 });
    const later = await checkout(u.id, "ml-basics", { now: new Date(t0.getTime() + 31 * 60_000) });
    expect(first.kind === "pay" && later.kind === "pay" && first.publicRef !== later.publicRef).toBe(true);
  });

  it("a gateway failure leaves no half-created order", async () => {
    const u = await student();
    await course();
    rzp.failNextOrder = 500;
    expect(await checkout(u.id)).toEqual({ kind: "error", code: "GATEWAY_ERROR" });
    expect(await db.order.count()).toBe(0);
  });

  it("free courses enroll immediately without the gateway", async () => {
    const u = await student();
    const c = await course({ pricePaise: 0 });
    const r = await checkout(u.id);
    expect(r.kind).toBe("enrolled");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
    expect(rzp.calls).toHaveLength(0);
  });
});

describe("checkout callback verification", () => {
  it("a valid signature and a captured payment grant the course", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    const res = await confirmCheckoutPayment(u.id, rzp.checkoutResponse(payment), rzp.gateway);
    expect(res).toEqual({ ok: true, publicRef: r.publicRef, status: "paid" });
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
    const order = await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef }, include: { transactions: true } });
    expect(order.status).toBe("PAID");
    expect(order.transactions[0]).toMatchObject({ status: "CAPTURED", amountPaise: 149_900, gatewayPaymentId: payment.id });
  });

  it("rejects an invalid signature and grants nothing", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    const forged = rzp.checkoutResponse(payment, "a".repeat(64));
    expect(await confirmCheckoutPayment(u.id, forged, rzp.gateway)).toEqual({ ok: false, reason: "bad_signature" });
    expect(await enrollmentOf(u.id, c.id)).toBeNull();
  });

  it("a signature for a different order can't be replayed", async () => {
    const u = await student();
    await course({ slug: "a" });
    await course({ slug: "b" });
    const ra = await payable(u.id, "a");
    const rb = await payable(u.id, "b");
    const paymentA = rzp.pay(ra.gatewayOrderId);
    const replay = { ...rzp.checkoutResponse(paymentA), razorpay_order_id: rb.gatewayOrderId };
    expect(await confirmCheckoutPayment(u.id, replay, rzp.gateway)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("one student can't confirm another student's order", async () => {
    const a = await student("a@example.com");
    const b = await student("b@example.com");
    await course();
    const r = await payable(a.id);
    const payment = rzp.pay(r.gatewayOrderId);
    expect(await confirmCheckoutPayment(b.id, rzp.checkoutResponse(payment), rzp.gateway)).toEqual({ ok: false, reason: "order_not_found" });
  });

  it("a failed payment grants nothing", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId, { status: "failed" });
    expect(await confirmCheckoutPayment(u.id, rzp.checkoutResponse(payment), rzp.gateway)).toEqual({ ok: false, reason: "payment_failed" });
    expect(await enrollmentOf(u.id, c.id)).toBeNull();
    expect((await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef } })).status).toBe("ATTEMPTED");
  });

  it("an authorized-only payment is captured before access is granted", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId, { status: "authorized" });
    const res = await confirmCheckoutPayment(u.id, rzp.checkoutResponse(payment), rzp.gateway);
    expect(res).toMatchObject({ ok: true, status: "paid" });
    expect(rzp.calls).toContain(`POST /payments/${payment.id}/capture`);
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
  });

  it("an amount that doesn't match the order grants nothing and is audited", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId, { amount: 100 });
    expect(await confirmCheckoutPayment(u.id, rzp.checkoutResponse(payment), rzp.gateway)).toEqual({ ok: false, reason: "payment_mismatch" });
    expect(await enrollmentOf(u.id, c.id)).toBeNull();
    expect(await db.auditLog.count({ where: { action: "payment.mismatch" } })).toBe(1);
  });

  it("rejects malformed callback data", async () => {
    const u = await student();
    expect(await confirmCheckoutPayment(u.id, { razorpay_order_id: "x" }, rzp.gateway)).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("webhooks", () => {
  it("reject an invalid signature without storing anything", async () => {
    const hook = rzp.webhook("payment.captured", { payment: { id: "pay_x" } });
    expect((await deliver({ ...hook, signature: "0".repeat(64) })).status).toBe(400);
    expect((await deliver({ ...hook, signature: null })).status).toBe(400);
    // Re-serialising the JSON changes the bytes, so the original signature no longer matches.
    expect((await deliver({ ...hook, rawBody: JSON.stringify(JSON.parse(hook.rawBody), null, 2) })).status).toBe(400);
    expect(await db.webhookEvent.count()).toBe(0);
  });

  it("enroll the student when the browser never came back", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    const res = await deliver(rzp.webhook("payment.captured", { payment }));
    expect(res.status).toBe(200);
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
    expect((await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef } })).status).toBe("PAID");
  });

  it("repeated deliveries of the same event create one enrollment and one transaction", async () => {
    const u = await student();
    await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    const hook = rzp.webhook("payment.captured", { payment });
    const first = await deliver(hook);
    const again = await deliver(hook);
    expect(first.body).toMatchObject({ ok: true, status: "PROCESSED" });
    expect(again.body).toMatchObject({ ok: true, duplicate: true });
    expect(await db.enrollment.count()).toBe(1);
    expect(await db.paymentTransaction.count()).toBe(1);
    expect(await db.webhookEvent.count()).toBe(1);
  });

  it("concurrent deliveries and the checkout callback together still grant exactly once", async () => {
    const u = await student();
    await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    const captured = rzp.webhook("payment.captured", { payment });
    const orderPaid = rzp.webhook("order.paid", { payment, order: rzp.orders.get(r.gatewayOrderId)! });
    await Promise.all([
      deliver(captured),
      deliver(captured),
      deliver(orderPaid),
      confirmCheckoutPayment(u.id, rzp.checkoutResponse(payment), rzp.gateway),
    ]);
    expect(await db.enrollment.count()).toBe(1);
    expect(await db.paymentTransaction.count()).toBe(1);
    expect(await db.auditLog.count({ where: { action: "order.paid" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { template: "purchase_confirmation" } })).toBe(1);
  });

  it("a second captured payment on a paid order alerts staff once; replays of the first don't", async () => {
    const u = await student();
    await course();
    const r = await payable(u.id);
    const first = rzp.pay(r.gatewayOrderId);
    await deliver(rzp.webhook("payment.captured", { payment: first }));
    await deliver(rzp.webhook("payment.captured", { payment: first })); // replay under a new event id
    expect(await db.auditLog.count({ where: { action: "payment.duplicate" } })).toBe(0);

    const second = rzp.pay(r.gatewayOrderId);
    const hook = rzp.webhook("payment.captured", { payment: second });
    await deliver(hook);
    await deliver(rzp.webhook("payment.captured", { payment: second }));
    expect(await db.enrollment.count()).toBe(1);
    expect(await db.auditLog.count({ where: { action: "payment.duplicate" } })).toBe(2);
    expect(await db.emailOutbox.count({ where: { template: "admin_alert", dedupeKey: `alert:duplicate:${String(second.id)}` } })).toBe(1);
  });

  it("the checkout callback doesn't capture a second payment for a paid order", async () => {
    const u = await student();
    await course();
    const r = await payable(u.id);
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(r.gatewayOrderId) }));
    const late = rzp.pay(r.gatewayOrderId, { status: "authorized" });
    expect(await confirmCheckoutPayment(u.id, rzp.checkoutResponse(late), rzp.gateway)).toMatchObject({ ok: true, status: "paid" });
    expect(rzp.payments.get(String(late.id))!.status).toBe("authorized");
  });

  it("tolerate out-of-order events: a late 'authorized' doesn't downgrade a capture", async () => {
    const u = await student();
    await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    await deliver(rzp.webhook("payment.captured", { payment }));
    await deliver(rzp.webhook("payment.authorized", { payment: { ...payment, status: "authorized" } }));
    expect((await db.paymentTransaction.findFirstOrThrow()).status).toBe("CAPTURED");
    expect((await db.order.findFirstOrThrow()).status).toBe("PAID");
  });

  it("a payment.failed event grants nothing", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId, { status: "failed" });
    await deliver(rzp.webhook("payment.failed", { payment }));
    expect(await enrollmentOf(u.id, c.id)).toBeNull();
    expect((await db.paymentTransaction.findFirstOrThrow()).status).toBe("FAILED");
  });

  it("ignore events for orders that aren't ours", async () => {
    const res = await deliver(rzp.webhook("payment.captured", { payment: { id: "pay_other", order_id: "order_other", status: "captured", amount: 500, currency: "INR" } }));
    expect(res.body).toMatchObject({ ok: true, status: "IGNORED" });
  });

  it("a processing failure is acknowledged and later retried by reconciliation", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    // A payload our parser rejects simulates a processing bug.
    const bad = rzp.webhook("payment.captured", { payment: { ...payment, status: "weird" } });
    const res = await deliver(bad);
    expect(res.status).toBe(200);
    expect((await db.webhookEvent.findFirstOrThrow()).status).toBe("FAILED");

    // Fix the stored payload (as a deploy would fix the bug), then let reconciliation retry it.
    await db.webhookEvent.updateMany({ data: { payload: JSON.parse(rzp.webhook("payment.captured", { payment }).rawBody), receivedAt: new Date(Date.now() - 120_000) } });
    expect(await retryWebhookEvents()).toEqual({ processed: 1, ignored: 0, failed: 0 });
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
  });

  it("a purchase survives the email provider being down", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(r.gatewayOrderId) }));
    const receipt = await db.emailOutbox.findFirstOrThrow({ where: { template: "purchase_confirmation" } });
    const failing = { name: "down", send: async () => { throw new Error("provider down"); } };
    expect(await deliverEmail(receipt.id, failing)).toBe("retry");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
    expect((await db.order.findFirstOrThrow()).status).toBe("PAID");
  });
});

describe("reconciliation", () => {
  const later = () => new Date(Date.now() + 10 * 60_000);

  it("completes an order whose webhook never arrived", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    rzp.pay(r.gatewayOrderId);
    expect(await reconcilePendingOrders(rzp.gateway, later())).toEqual({ paid: 1 });
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
  });

  it("captures a payment that stayed authorized", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    rzp.pay(r.gatewayOrderId, { status: "authorized", createdAt: new Date(Date.now() - 6 * 60_000) });
    const order = await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef } });
    expect(await reconcileOrder(order.id, rzp.gateway)).toBe("paid");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
  });

  it("expires an unpaid order after its time is up", async () => {
    const u = await student();
    await course();
    const r = await payable(u.id);
    const order = await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef } });
    expect(await reconcileOrder(order.id, rzp.gateway, new Date(Date.now() + 31 * 60_000))).toBe("expired");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("EXPIRED");
  });

  it("honours a payment that completes after the order expired", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    await db.order.update({ where: { publicRef: r.publicRef }, data: { status: "EXPIRED" } });
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(r.gatewayOrderId) }));
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
  });

  it("a second paid order for an owned course is flagged, not double-enrolled", async () => {
    const u = await student();
    const c = await course();
    const first = await payable(u.id);
    await db.course.update({ where: { id: c.id }, data: { pricePaise: 199_900 } });
    const second = await payable(u.id); // the first order is now EXPIRED but still payable in an open tab
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(second.gatewayOrderId) }));
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(first.gatewayOrderId) }));
    expect(await db.enrollment.count()).toBe(1);
    expect(await db.order.count({ where: { status: "PAID" } })).toBe(2);
    expect(await db.auditLog.count({ where: { action: "order.duplicate_purchase" } })).toBe(1);
  });
});

describe("refunds and disputes", () => {
  async function paidOrder() {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    const payment = rzp.pay(r.gatewayOrderId);
    await deliver(rzp.webhook("payment.captured", { payment }));
    const order = await db.order.findUniqueOrThrow({ where: { publicRef: r.publicRef } });
    const admin = await db.user.create({ data: { name: "Admin", email: "admin@example.com", emailVerified: true, role: "ADMIN" } });
    return { u, c, order, payment, admin };
  }

  it("a refund request changes nothing", async () => {
    const { u, c, order } = await paidOrder();
    await recordRefundRequest({ orderId: order.id, userId: u.id, reason: "Not for me" });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PAID");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
  });

  it("a partial refund keeps access", async () => {
    const { u, c, order, payment, admin } = await paidOrder();
    rzp.refundStatus = "processed";
    const res = await issueRefund({ orderId: order.id, amountPaise: 50_000, reason: "goodwill", actorId: admin.id, gateway: rzp.gateway });
    expect(res).toMatchObject({ ok: true, status: "processed" });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PARTIALLY_REFUNDED");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
    expect(rzp.payments.get(String(payment.id))!.amount_refunded).toBe(50_000);
  });

  it("a full refund revokes access only once the gateway confirms it, and is audited", async () => {
    const { u, c, order, payment, admin } = await paidOrder();
    const res = await issueRefund({ orderId: order.id, amountPaise: order.totalPaise, reason: "within policy", actorId: admin.id, gateway: rzp.gateway });
    expect(res).toMatchObject({ ok: true, status: "pending" });
    // Still pending at the gateway: nothing has changed yet.
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");

    const refund = [...rzp.refunds.values()][0]!;
    rzp.applyRefundToPayment(String(payment.id), Number(refund.amount));
    const hook = rzp.webhook("refund.processed", { refund: { ...refund, status: "processed" }, payment: rzp.payments.get(String(payment.id))! });
    await deliver(hook);
    await deliver(hook); // duplicate delivery

    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");
    const e = await enrollmentOf(u.id, c.id);
    expect(e).toMatchObject({ status: "REVOKED", revokeReason: "refund" });
    expect(await db.auditLog.count({ where: { action: "enrollment.revoked" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { template: "refund_processed" } })).toBe(1);
  });

  it("a refund that times out stays counted, and retrying it reuses the same idempotency key", async () => {
    const { order, admin } = await paidOrder();
    const keys: string[] = [];
    const timingOut = Object.assign(Object.create(rzp.gateway) as typeof rzp.gateway, {
      refundPayment: async (input: { idempotencyKey: string }) => {
        keys.push(input.idempotencyKey);
        throw new GatewayError("Razorpay request failed: timeout", null, null);
      },
    });
    const half = order.totalPaise / 2;
    expect(await issueRefund({ orderId: order.id, amountPaise: half, reason: "goodwill", actorId: admin.id, gateway: timingOut })).toEqual({ ok: false, code: "GATEWAY_UNCERTAIN" });
    const [pending] = await db.refundRecord.findMany({ where: { orderId: order.id, kind: "CONFIRMED" } });
    expect(pending).toMatchObject({ status: "APPROVED", gatewayRefundId: null });

    // The uncertain amount still counts, so a different refund can't push past the total.
    expect(await issueRefund({ orderId: order.id, amountPaise: half + 1, reason: "goodwill", actorId: admin.id, gateway: rzp.gateway })).toEqual({ ok: false, code: "AMOUNT_INVALID" });

    const retry = await issueRefund({ orderId: order.id, amountPaise: half, reason: "goodwill", actorId: admin.id, gateway: rzp.gateway });
    expect(retry).toMatchObject({ ok: true, refundRecordId: pending!.id });
    expect(keys).toEqual([pending!.id]);
    expect(await db.refundRecord.count({ where: { orderId: order.id, kind: "CONFIRMED" } })).toBe(1);
  });

  it("a definite gateway rejection marks the refund failed", async () => {
    const { order, admin } = await paidOrder();
    const rejecting = Object.assign(Object.create(rzp.gateway) as typeof rzp.gateway, {
      refundPayment: async () => {
        throw new GatewayError("Razorpay 400: bad request", 400, "BAD_REQUEST_ERROR");
      },
    });
    expect(await issueRefund({ orderId: order.id, amountPaise: 1_000, reason: "goodwill", actorId: admin.id, gateway: rejecting })).toEqual({ ok: false, code: "GATEWAY_ERROR" });
    expect((await db.refundRecord.findFirstOrThrow({ where: { orderId: order.id, kind: "CONFIRMED" } })).status).toBe("FAILED");
  });

  it("two refunds at once can't together exceed the amount paid", async () => {
    const { order, admin } = await paidOrder();
    const amount = Math.ceil(order.totalPaise * 0.6);
    // A slow gateway makes the two submits overlap every time.
    const real = rzp.gateway;
    const slow = Object.assign(Object.create(real) as typeof real, {
      refundPayment: async (input: Parameters<typeof real.refundPayment>[0]) => {
        await new Promise((r) => setTimeout(r, 300));
        return real.refundPayment(input);
      },
    });
    const results = await Promise.all([
      issueRefund({ orderId: order.id, amountPaise: amount, reason: "double submit", actorId: admin.id, gateway: slow }),
      issueRefund({ orderId: order.id, amountPaise: amount, reason: "double submit", actorId: admin.id, gateway: slow }),
    ]);
    // Either the second is refused, or it reuses the first's record and idempotency key.
    // Both ways, only one refund exists at the gateway and in the database.
    for (const r of results) expect(r.ok || r.code === "AMOUNT_INVALID").toBe(true);
    expect(await db.refundRecord.count({ where: { orderId: order.id, kind: "CONFIRMED" } })).toBe(1);
    expect(rzp.refunds.size).toBe(1);
  });

  it("refuses to refund more than was paid", async () => {
    const { order, admin } = await paidOrder();
    expect(await issueRefund({ orderId: order.id, amountPaise: order.totalPaise + 1, reason: "x", actorId: admin.id, gateway: rzp.gateway })).toEqual({ ok: false, code: "AMOUNT_INVALID" });
  });

  it("a refund made in the Razorpay dashboard is picked up from the webhook", async () => {
    const { u, c, order, payment } = await paidOrder();
    rzp.applyRefundToPayment(String(payment.id), order.totalPaise);
    const refund = { id: "rfnd_dashboard", entity: "refund", amount: order.totalPaise, payment_id: payment.id, status: "processed" };
    await deliver(rzp.webhook("refund.processed", { refund, payment: rzp.payments.get(String(payment.id))! }));
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("REVOKED");
  });

  it("a dispute keeps access while open; losing it is treated as a full refund", async () => {
    const { u, c, order, payment } = await paidOrder();
    const dispute = { id: "disp_1", entity: "dispute", amount: order.totalPaise, status: "open", payment_id: payment.id };
    await deliver(rzp.webhook("payment.dispute.created", { dispute, payment }));
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");

    await deliver(rzp.webhook("payment.dispute.lost", { dispute: { ...dispute, status: "lost" }, payment }));
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");
    expect((await enrollmentOf(u.id, c.id))?.revokeReason).toBe("chargeback");
  });

  it("a won dispute returns the order to PAID", async () => {
    const { order, payment } = await paidOrder();
    const dispute = { id: "disp_2", entity: "dispute", amount: order.totalPaise, status: "open", payment_id: payment.id };
    await deliver(rzp.webhook("payment.dispute.created", { dispute, payment }));
    await deliver(rzp.webhook("payment.dispute.won", { dispute: { ...dispute, status: "won" }, payment }));
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PAID");
  });

  it("a won dispute after a partial refund returns the order to PARTIALLY_REFUNDED", async () => {
    const { order, payment, admin } = await paidOrder();
    rzp.refundStatus = "processed";
    await issueRefund({ orderId: order.id, amountPaise: 10_000, reason: "goodwill", actorId: admin.id, gateway: rzp.gateway });
    const dispute = { id: "disp_3", entity: "dispute", amount: order.totalPaise, status: "open", payment_id: payment.id };
    await deliver(rzp.webhook("payment.dispute.created", { dispute, payment }));
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
    await deliver(rzp.webhook("payment.dispute.won", { dispute: { ...dispute, status: "won" }, payment }));
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PARTIALLY_REFUNDED");
  });

  it("a refund processed during an open dispute keeps the order DISPUTED", async () => {
    const { order, payment } = await paidOrder();
    const dispute = { id: "disp_4", entity: "dispute", amount: order.totalPaise, status: "open", payment_id: payment.id };
    await deliver(rzp.webhook("payment.dispute.created", { dispute, payment }));
    rzp.applyRefundToPayment(String(payment.id), 20_000);
    await deliver(rzp.webhook("refund.processed", { refund: { id: "rfnd_d", amount: 20_000, payment_id: payment.id, status: "processed" }, payment: rzp.payments.get(String(payment.id))! }));
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
  });

  it("a lost dispute without an amount is treated as a full chargeback", async () => {
    const { u, c, order, payment } = await paidOrder();
    const dispute = { id: "disp_5", entity: "dispute", amount: 0, status: "lost", payment_id: payment.id };
    const res = await deliver(rzp.webhook("payment.dispute.lost", { dispute, payment }));
    expect(res.body).toMatchObject({ ok: true, status: "PROCESSED" });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("REVOKED");
  });

  it("a dashboard refund never binds to an admin refund that's still in flight", async () => {
    const { order, payment, admin } = await paidOrder();
    // An admin refund whose outcome is unknown (record APPROVED, no gateway id yet).
    const pending = await db.refundRecord.create({ data: { orderId: order.id, kind: "CONFIRMED", status: "APPROVED", amountPaise: 30_000, reason: "admin" } });
    rzp.applyRefundToPayment(String(payment.id), 30_000);
    await deliver(rzp.webhook("refund.processed", { refund: { id: "rfnd_dash", amount: 30_000, payment_id: payment.id, status: "processed" }, payment: rzp.payments.get(String(payment.id))! }));
    expect((await db.refundRecord.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("APPROVED");
    expect(await db.refundRecord.count({ where: { orderId: order.id, kind: "CONFIRMED", status: "PROCESSED" } })).toBe(1);

    // The admin refund's own webhook carries its record id in the notes, and matches it.
    await deliver(rzp.webhook("refund.processed", { refund: { id: "rfnd_admin", amount: 30_000, payment_id: payment.id, status: "processed", notes: { refund_record: pending.id } }, payment: rzp.payments.get(String(payment.id))! }));
    expect(await db.refundRecord.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "PROCESSED", gatewayRefundId: "rfnd_admin" });
    void admin;
  });

  it("the daily check applies a refund whose webhook never arrived", async () => {
    const { u, c, order, payment } = await paidOrder();
    rzp.applyRefundToPayment(String(payment.id), order.totalPaise);
    rzp.refunds.set("rfnd_lost", { id: "rfnd_lost", entity: "refund", amount: order.totalPaise, payment_id: payment.id, status: "processed" });
    expect(await reconcilePaidRefunds(rzp.gateway)).toMatchObject({ applied: 1, errors: 0 });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("REVOKED");
    // Running it again changes nothing.
    expect(await reconcilePaidRefunds(rzp.gateway)).toMatchObject({ applied: 0 });
  });

  it("refund requests are refused for free orders and can't be opened twice at once", async () => {
    const { u, order } = await paidOrder();
    const results = await Promise.all([requestRefund(u.id, order.publicRef, ""), requestRefund(u.id, order.publicRef, "")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.refundRecord.count({ where: { kind: "REQUEST" } })).toBe(1);

    await course({ slug: "free", pricePaise: 0 });
    const free = await checkout(u.id, "free");
    expect(free.kind).toBe("enrolled");
    const freeRef = (free as { publicRef: string }).publicRef;
    expect(await requestRefund(u.id, freeRef, "")).toMatchObject({ ok: false });
    const freeOrder = await db.order.findUniqueOrThrow({ where: { publicRef: freeRef } });
    expect(await recordRefundRequest({ orderId: freeOrder.id, userId: u.id, reason: "x" })).toBeNull();
  });

  it("buying again after a refund restores access through the new order", async () => {
    const { u, c, order, payment } = await paidOrder();
    rzp.applyRefundToPayment(String(payment.id), order.totalPaise);
    await deliver(rzp.webhook("refund.processed", { refund: { id: "rfnd_x", amount: order.totalPaise, payment_id: payment.id, status: "processed" }, payment: rzp.payments.get(String(payment.id))! }));
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("REVOKED");

    const again = await payable(u.id);
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(again.gatewayOrderId) }));
    const e = await enrollmentOf(u.id, c.id);
    expect(e?.status).toBe("ACTIVE");
    expect(await db.auditLog.count({ where: { action: "enrollment.restored" } })).toBe(1);
  });

  it("access an admin revoked can't be bought back, even for a free course", async () => {
    const { u, c, admin } = await paidOrder();
    const e = (await enrollmentOf(u.id, c.id))!;
    expect(await revokeEnrollment(admin.id, { enrollmentId: e.id, reason: "Shared login with others" })).toMatchObject({ ok: true });
    expect((await enrollmentOf(u.id, c.id))?.revokeKind).toBe("ADMIN");
    expect(await checkout(u.id)).toEqual({ kind: "error", code: "ACCESS_REVOKED" });

    await db.course.update({ where: { id: c.id }, data: { pricePaise: 0 } });
    expect(await checkout(u.id)).toEqual({ kind: "error", code: "ACCESS_REVOKED" });
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("REVOKED");
  });

  it("a payment that slips through after an admin revoke grants nothing and alerts staff", async () => {
    const u = await student();
    const c = await course();
    const admin = await db.user.create({ data: { name: "Admin", email: "admin@example.com", emailVerified: true, role: "ADMIN" } });
    // The student opens checkout; before they pay, an admin revokes access they had been given.
    const before = await payable(u.id);
    await db.enrollment.create({ data: { userId: u.id, courseId: c.id, source: "COMPLIMENTARY", status: "REVOKED", revokedAt: new Date(), revokedById: admin.id, revokeReason: "abuse", revokeKind: "ADMIN" } });
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(before.gatewayOrderId) }));

    expect((await enrollmentOf(u.id, c.id))?.status).toBe("REVOKED");
    expect((await db.order.findUniqueOrThrow({ where: { publicRef: before.publicRef } })).status).toBe("PAID");
    expect(await db.auditLog.count({ where: { action: "order.purchase_after_revoke" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { template: "admin_alert", dedupeKey: { startsWith: "alert:purchase-after-revoke:" } } })).toBe(1);
  });

  it("an admin can still restore access they revoked", async () => {
    const { u, c, admin } = await paidOrder();
    const e = (await enrollmentOf(u.id, c.id))!;
    await revokeEnrollment(admin.id, { enrollmentId: e.id, reason: "Shared login with others" });
    expect(await grantComplimentary(admin.id, { userId: u.id, courseId: c.id, reason: "Appeal accepted" })).toMatchObject({ ok: true });
    expect(await enrollmentOf(u.id, c.id)).toMatchObject({ status: "ACTIVE", revokeKind: null });
  });
});

describe("lifetime access", () => {
  it("survives price changes, edits and unpublishing after purchase", async () => {
    const u = await student();
    const c = await course();
    const r = await payable(u.id);
    await deliver(rzp.webhook("payment.captured", { payment: rzp.pay(r.gatewayOrderId) }));
    await db.course.update({ where: { id: c.id }, data: { pricePaise: 999_900, title: "ML Basics v2", status: "UNPUBLISHED" } });
    expect((await enrollmentOf(u.id, c.id))?.status).toBe("ACTIVE");
    const item = await db.orderItem.findFirstOrThrow();
    expect(item).toMatchObject({ unitPricePaise: 149_900, titleSnapshot: "ML Basics" });
  });
});
