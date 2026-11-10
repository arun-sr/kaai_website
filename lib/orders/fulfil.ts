import type { PaymentStatus, Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { alertAdmins } from "@/lib/email/alerts";
import { deliverSoon, enqueueEmail } from "@/lib/email/outbox";
import { formatInr } from "@/lib/money";
import { GatewayError, type GatewayPayment, type PaymentGateway } from "@/lib/payments/gateway";
import { absoluteUrl } from "@/lib/site";

/**
 * Turning a confirmed payment into course access (PRD §14 steps 7–12, §13).
 *
 * applyPayment() is the single entry point used by the checkout handler, the
 * webhook and reconciliation, so whichever arrives first completes the purchase
 * and the others are no-ops. Inside one transaction it:
 *   1. locks the order row (so concurrent deliveries serialise),
 *   2. records the payment transaction (never downgrading its status),
 *   3. grants access only for a CAPTURED payment whose amount and currency match
 *      the order's stored snapshot,
 *   4. creates or restores the course-level entitlement exactly once,
 *   5. writes audit records and queues the receipt email.
 * The receipt is delivered after commit; if email fails, access is unaffected.
 */

export type ApplyOutcome = "paid" | "already_paid" | "not_captured" | "failed" | "mismatch" | "unknown_order";

export interface ApplyResult {
  outcome: ApplyOutcome;
  orderId?: string;
  publicRef?: string;
}

const STATUS_MAP: Record<GatewayPayment["status"], PaymentStatus> = {
  created: "CREATED",
  authorized: "AUTHORIZED",
  captured: "CAPTURED",
  refunded: "REFUNDED",
  failed: "FAILED",
};

// Webhooks can arrive out of order; a payment's recorded status only moves forward.
const RANK: Record<PaymentStatus, number> = { CREATED: 0, FAILED: 1, AUTHORIZED: 1, CAPTURED: 2, REFUNDED: 3 };

export const PAID_LIKE = ["PAID", "REFUNDED", "PARTIALLY_REFUNDED", "DISPUTED"] as const;

/** Lock and return an order by the gateway's order id. */
export async function lockOrderByGatewayId(tx: Prisma.TransactionClient, gatewayOrderId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Order" WHERE "gatewayOrderId" = ${gatewayOrderId} FOR UPDATE`;
  if (!rows[0]) return null;
  return tx.order.findUniqueOrThrow({ where: { id: rows[0].id }, include: { items: true, user: { select: { id: true, name: true, email: true, deletedAt: true } } } });
}

export async function recordTransaction(tx: Prisma.TransactionClient, orderId: string, payment: GatewayPayment) {
  const status = STATUS_MAP[payment.status];
  const summary = {
    method: payment.method,
    errorCode: payment.errorCode,
    errorDescription: payment.errorDescription,
    amountRefundedPaise: payment.amountRefundedPaise,
  } satisfies Prisma.InputJsonValue;
  const existing = await tx.paymentTransaction.findUnique({ where: { gatewayPaymentId: payment.id } });
  if (!existing) {
    return tx.paymentTransaction.create({
      data: {
        orderId,
        gatewayPaymentId: payment.id,
        status,
        amountPaise: payment.amountPaise,
        feePaise: payment.feePaise,
        taxOnFeePaise: payment.taxOnFeePaise,
        method: payment.method,
        summary,
      },
    });
  }
  if (RANK[status] < RANK[existing.status]) return existing;
  return tx.paymentTransaction.update({
    where: { id: existing.id },
    data: {
      status,
      feePaise: payment.feePaise ?? existing.feePaise,
      taxOnFeePaise: payment.taxOnFeePaise ?? existing.taxOnFeePaise,
      method: payment.method ?? existing.method,
      summary,
    },
  });
}

/**
 * Create or restore entitlements for every item of a PAID order, exactly once.
 * Returns the queued receipt email id (null if it was already queued).
 */
export async function grantForPaidOrder(tx: Prisma.TransactionClient, orderId: string, via: string): Promise<{ emailId: string | null }> {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { items: true, user: { select: { id: true, name: true, email: true } } },
  });

  for (const item of order.items) {
    const existing = await tx.enrollment.findUnique({ where: { userId_courseId: { userId: order.userId, courseId: item.courseId } } });
    if (!existing) {
      const created = await tx.enrollment.create({
        data: { userId: order.userId, courseId: item.courseId, source: "PURCHASE", orderItemId: item.id },
      });
      await audit({ action: "enrollment.granted", entityType: "Enrollment", entityId: created.id, after: { orderId, orderItemId: item.id, via } }, tx);
    } else if (existing.orderItemId === item.id) {
      // Already granted by this order (a repeated delivery).
    } else if (existing.status === "REVOKED" && existing.revokeKind === "ADMIN") {
      // Staff removed this access on purpose; paying again doesn't undo that. Checkout refuses
      // these, so this is a payment that slipped through (e.g. an order opened before the revoke).
      await audit({ action: "order.purchase_after_revoke", entityType: "Order", entityId: orderId, after: { courseId: item.courseId, enrollmentId: existing.id } }, tx);
      await alertAdmins(
        {
          title: `Payment for revoked access: ${order.publicRef}`,
          lines: [
            `${order.user.email} paid for “${item.titleSnapshot}”, but an admin had revoked their access (“${existing.revokeReason ?? ""}”).`,
            "Access was not restored. Refund this order, or restore access from the student's page.",
          ],
          path: `/admin/orders/${orderId}`,
          dedupeKey: `purchase-after-revoke:${orderId}:${item.courseId}`,
        },
        tx,
      );
    } else if (existing.status === "REVOKED") {
      // Revoked by a refund or chargeback: a new purchase restores it.
      await tx.enrollment.update({
        where: { id: existing.id },
        data: { status: "ACTIVE", source: "PURCHASE", orderItemId: item.id, revokedAt: null, revokedById: null, revokeReason: null, revokeKind: null, grantedAt: new Date() },
      });
      await audit(
        { action: "enrollment.restored", entityType: "Enrollment", entityId: existing.id, before: { status: "REVOKED", revokeReason: existing.revokeReason }, after: { orderId, orderItemId: item.id, via } },
        tx,
      );
    } else {
      // The student already owns this course (e.g. paid two orders in two tabs).
      // Money was taken, so the order stays PAID; flag it for a refund review.
      await audit({ action: "order.duplicate_purchase", entityType: "Order", entityId: orderId, after: { courseId: item.courseId, existingEnrollmentId: existing.id } }, tx);
      await alertAdmins(
        {
          title: `Duplicate purchase: ${order.publicRef}`,
          lines: [`${order.user.email} paid again for “${item.titleSnapshot}”, which they already own.`, "The payment was captured; consider refunding this order."],
          path: `/admin/orders/${orderId}`,
          dedupeKey: `duplicate:${orderId}:${item.courseId}`,
        },
        tx,
      );
    }
  }

  const email = await enqueueEmail(
    {
      template: "purchase_confirmation",
      to: order.user.email,
      toUserId: order.user.id,
      dedupeKey: `receipt:${order.id}`,
      payload: {
        name: order.user.name,
        orderRef: order.publicRef,
        items: order.items.map((i) => i.titleSnapshot),
        total: order.totalPaise === 0 ? "Free" : formatInr(order.totalPaise),
        dashboardUrl: absoluteUrl("/dashboard"),
      },
    },
    tx,
  );
  return { emailId: email?.id ?? null };
}

/** Apply a payment's current state to its order. Idempotent and safe under concurrency. */
export async function applyPayment(payment: GatewayPayment, source: "checkout" | "webhook" | "reconcile"): Promise<ApplyResult> {
  if (!payment.orderId) return { outcome: "unknown_order" };
  let emailId: string | null = null;

  const result = await db.$transaction(async (tx): Promise<ApplyResult> => {
    const order = await lockOrderByGatewayId(tx, payment.orderId!);
    if (!order) return { outcome: "unknown_order" };
    const ref = { orderId: order.id, publicRef: order.publicRef };

    await recordTransaction(tx, order.id, payment);

    if (payment.status === "captured" || payment.status === "refunded") {
      if (payment.amountPaise !== order.totalPaise || payment.currency !== order.currency) {
        await audit(
          {
            action: "payment.mismatch",
            entityType: "Order",
            entityId: order.id,
            after: { paymentId: payment.id, paidPaise: payment.amountPaise, paidCurrency: payment.currency, expectedPaise: order.totalPaise, expectedCurrency: order.currency, source },
          },
          tx,
        );
        await alertAdmins(
          {
            title: `Payment amount mismatch: ${order.publicRef}`,
            lines: [
              `Razorpay payment ${payment.id} is ${payment.amountPaise / 100} ${payment.currency}; the order expects ${order.totalPaise / 100} ${order.currency}.`,
              "No access was granted. Check the payment in Razorpay.",
            ],
            path: `/admin/orders/${order.id}`,
            dedupeKey: `mismatch:${payment.id}`,
          },
          tx,
        );
        return { outcome: "mismatch", ...ref };
      }
      if ((PAID_LIKE as readonly string[]).includes(order.status)) {
        // A different payment already completed this order, so this one is a duplicate charge
        // (e.g. a late UPI success after a card retry). Staff must refund it in Razorpay.
        if (payment.status === "captured") {
          // The earliest captured payment is the one that paid; replays of it aren't duplicates.
          const other = await tx.paymentTransaction.findFirst({
            where: { orderId: order.id, status: { in: ["CAPTURED", "REFUNDED"] } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: { gatewayPaymentId: true },
          });
          if (other && other.gatewayPaymentId !== payment.id) {
            await audit({ action: "payment.duplicate", entityType: "Order", entityId: order.id, after: { paymentId: payment.id, paidBy: other.gatewayPaymentId, source } }, tx);
            await alertAdmins(
              {
                title: `Duplicate payment on ${order.publicRef}`,
                lines: [
                  `Razorpay payment ${payment.id} (${payment.amountPaise / 100} ${payment.currency}) was captured, but the order was already paid by ${other.gatewayPaymentId}.`,
                  "The student has been charged twice. Refund the duplicate payment in the Razorpay dashboard.",
                ],
                path: `/admin/orders/${order.id}`,
                dedupeKey: `duplicate:${payment.id}`,
              },
              tx,
            );
          }
        }
        return { outcome: "already_paid", ...ref };
      }
      if (payment.status === "refunded") {
        // Refunded before we ever saw the capture: record it, but don't grant access.
        return { outcome: "failed", ...ref };
      }

      // The student deleted their account before this payment landed: keep the money record,
      // grant nothing, and ask staff to refund it.
      if (order.user.deletedAt) {
        await tx.order.update({ where: { id: order.id }, data: { status: "PAID", paidAt: new Date() } });
        await audit({ action: "payment.after_deletion", entityType: "Order", entityId: order.id, after: { paymentId: payment.id, source } }, tx);
        await alertAdmins(
          {
            title: `Payment from a deleted account: ${order.publicRef}`,
            lines: [`Razorpay payment ${payment.id} was captured after the student deleted their account. No access was granted.`, "Refund it from the order page."],
            path: `/admin/orders/${order.id}`,
            dedupeKey: `after-deletion:${payment.id}`,
          },
          tx,
        );
        return { outcome: "paid", ...ref };
      }

      // CREATED, ATTEMPTED, EXPIRED or FAILED orders are all completed by a real capture.
      await tx.order.update({ where: { id: order.id }, data: { status: "PAID", paidAt: new Date() } });
      await audit({ action: "order.paid", entityType: "Order", entityId: order.id, before: { status: order.status }, after: { paymentId: payment.id, source } }, tx);
      emailId = (await grantForPaidOrder(tx, order.id, source)).emailId;
      return { outcome: "paid", ...ref };
    }

    // An extra, uncaptured attempt on an order another payment already completed.
    if ((PAID_LIKE as readonly string[]).includes(order.status)) return { outcome: "already_paid", ...ref };
    if (order.status === "CREATED") await tx.order.update({ where: { id: order.id }, data: { status: "ATTEMPTED" } });
    return { outcome: payment.status === "failed" ? "failed" : "not_captured", ...ref };
  });

  if (emailId) deliverSoon(emailId);
  return result;
}

/**
 * If a payment is only authorized, capture it (when auto-capture hasn't yet).
 * A capture race with Razorpay's own auto-capture is resolved by re-fetching.
 */
export async function ensureCaptured(gateway: PaymentGateway, payment: GatewayPayment, expectedPaise: number, currency: string): Promise<GatewayPayment> {
  if (payment.status !== "authorized") return payment;
  if (payment.amountPaise !== expectedPaise || payment.currency !== currency) return payment;
  try {
    return await gateway.capturePayment(payment.id, payment.amountPaise, payment.currency);
  } catch (err) {
    if (err instanceof GatewayError) return gateway.fetchPayment(payment.id);
    throw err;
  }
}
