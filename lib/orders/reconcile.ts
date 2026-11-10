import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { PaymentGateway } from "@/lib/payments/gateway";
import { applyPayment, ensureCaptured, type ApplyOutcome } from "./fulfil";
import { applyRefund } from "./refunds";

/**
 * Reconciliation (PRD §14 "Reconciliation of uncertain payment states").
 * Asks the gateway — the authority — what happened to orders we haven't seen
 * complete, so a missed webhook or a closed browser never loses a purchase.
 */

/** Give the checkout and webhook a head start before polling an order. */
const MIN_AGE_MS = 2 * 60_000;
/** Razorpay refunds uncaptured payments after a few days; no point polling beyond that. */
const MAX_AGE_MS = 3 * 24 * 3600_000;
/** Capture an authorized payment ourselves if auto-capture hasn't after this long. */
const CAPTURE_AFTER_MS = 5 * 60_000;

export type ReconcileOutcome = ApplyOutcome | "expired" | "skipped" | "no_payment";

export async function reconcileOrder(orderId: string, gateway: PaymentGateway, now = new Date()): Promise<ReconcileOutcome> {
  const order = await db.order.findUnique({ where: { id: orderId } });
  if (!order || !["CREATED", "ATTEMPTED", "EXPIRED", "FAILED"].includes(order.status)) return "skipped";

  if (order.gatewayOrderId) {
    const payments = await gateway.fetchOrderPayments(order.gatewayOrderId);
    // Prefer a captured payment; otherwise one that can still be captured.
    const ranked = [...payments].sort((a, b) => score(b.status) - score(a.status));
    for (const p of ranked) {
      let payment = p;
      if (payment.status === "authorized" && now.getTime() - payment.createdAt.getTime() >= CAPTURE_AFTER_MS) {
        payment = await ensureCaptured(gateway, payment, order.totalPaise, order.currency);
      }
      const r = await applyPayment(payment, "reconcile");
      if (r.outcome === "paid" || r.outcome === "already_paid" || r.outcome === "mismatch") return r.outcome;
    }
  }

  if ((order.status === "CREATED" || order.status === "ATTEMPTED") && order.expiresAt <= now) {
    // The status above was read before the gateway calls; a webhook may have marked the
    // order paid since, so only expire it if it is still open.
    const expired = await db.order.updateMany({ where: { id: order.id, status: { in: ["CREATED", "ATTEMPTED"] } }, data: { status: "EXPIRED" } });
    if (expired.count === 0) return "skipped";
    await audit({ action: "order.expired", entityType: "Order", entityId: order.id, after: { reason: "timeout", via: "reconcile" } });
    return "expired";
  }
  return "no_payment";
}

function score(status: string): number {
  return status === "captured" ? 3 : status === "authorized" ? 2 : status === "refunded" ? 1 : 0;
}

/** How far back paid orders are re-checked for refunds Razorpay never told us about. */
const REFUND_CHECK_DAYS = 180;

/**
 * Daily: find refunds made at Razorpay (usually in its dashboard) whose webhook never
 * reached us, and apply them, so a full refund still removes access. Only orders where
 * Razorpay's refunded total is ahead of ours need the extra refund lookup.
 */
export async function reconcilePaidRefunds(gateway: PaymentGateway, now = new Date(), limit = 300) {
  const orders = await db.order.findMany({
    where: { status: { in: ["PAID", "PARTIALLY_REFUNDED", "DISPUTED"] }, gateway: { not: "none" }, totalPaise: { gt: 0 }, paidAt: { gt: new Date(now.getTime() - REFUND_CHECK_DAYS * 86_400_000) } },
    orderBy: { paidAt: "desc" },
    take: limit,
    select: {
      id: true,
      transactions: { where: { status: { in: ["CAPTURED", "REFUNDED"] } }, orderBy: { createdAt: "asc" }, select: { gatewayPaymentId: true } },
      refunds: { where: { kind: "CONFIRMED", status: "PROCESSED" }, select: { amountPaise: true, gatewayRefundId: true } },
    },
  });
  const results = { checked: 0, applied: 0, errors: 0 };
  for (const o of orders) {
    for (const t of o.transactions) {
      try {
        results.checked++;
        const payment = await gateway.fetchPayment(t.gatewayPaymentId);
        const known = o.refunds.reduce((s, r) => s + r.amountPaise, 0);
        if (payment.amountRefundedPaise <= known) continue;
        const seen = new Set(o.refunds.map((r) => r.gatewayRefundId));
        for (const refund of await gateway.fetchPaymentRefunds(t.gatewayPaymentId)) {
          if (refund.status !== "processed" || seen.has(refund.id)) continue;
          if ((await applyRefund(refund, payment, null)) === "applied") results.applied++;
        }
      } catch (err) {
        console.error(`reconcile: refund check for order ${o.id} failed`, err);
        results.errors++;
      }
    }
  }
  return results;
}

/** Cron entry point: reconcile recent orders that never completed. */
export async function reconcilePendingOrders(gateway: PaymentGateway, now = new Date(), limit = 50) {
  const orders = await db.order.findMany({
    where: {
      status: { in: ["CREATED", "ATTEMPTED", "EXPIRED"] },
      gatewayOrderId: { not: null },
      createdAt: { lt: new Date(now.getTime() - MIN_AGE_MS), gt: new Date(now.getTime() - MAX_AGE_MS) },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  const results: Record<string, number> = {};
  for (const o of orders) {
    try {
      const outcome = await reconcileOrder(o.id, gateway, now);
      results[outcome] = (results[outcome] ?? 0) + 1;
    } catch (err) {
      console.error(`reconcile: order ${o.id} failed`, err);
      results.error = (results.error ?? 0) + 1;
    }
  }
  return results;
}
