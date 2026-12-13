import type { Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { revokeCertificates } from "@/lib/learning/certificates";
import { db } from "@/lib/db";
import { alertAdmins } from "@/lib/email/alerts";
import { deliverSoon, enqueueEmail } from "@/lib/email/outbox";
import { accessActionForRefund } from "@/lib/enrollment/refund-policy";
import { formatInr } from "@/lib/money";
import { GatewayError, type GatewayPayment, type GatewayRefund, type PaymentGateway } from "@/lib/payments/gateway";
import { lockOrderByGatewayId, recordTransaction } from "./fulfil";

/**
 * Refunds and disputes (PRD §14 "Refunds and chargebacks").
 *
 *  - A refund REQUEST (from a student or support) is only recorded. Access never changes.
 *  - A refund is CONFIRMED when the gateway reports it processed. Only then is the
 *    published policy applied (lib/enrollment/refund-policy.ts): full refund → access
 *    revoked; partial refund → access kept. Every revocation is audited.
 *  - Disputes put the order in DISPUTED without touching access. A lost dispute
 *    (chargeback) is treated as a confirmed full refund. A won or closed dispute
 *    returns the order to PAID.
 */

const REFUNDABLE = ["PAID", "PARTIALLY_REFUNDED"] as const;

function statusForRefunded(totalPaise: number, refundedPaise: number) {
  if (refundedPaise <= 0) return "PAID" as const;
  return refundedPaise >= totalPaise ? ("REFUNDED" as const) : ("PARTIALLY_REFUNDED" as const);
}

/** Record a customer's refund request. No access change. */
export async function recordRefundRequest(input: { orderId: string; userId: string; reason: string }) {
  const order = await db.order.findFirst({ where: { id: input.orderId, userId: input.userId }, select: { id: true, totalPaise: true, status: true } });
  // Free orders have nothing to refund (and a zero-amount record would break the amount check).
  if (!order || order.totalPaise <= 0 || !(REFUNDABLE as readonly string[]).includes(order.status)) return null;
  const record = await db.refundRecord.create({
    data: { orderId: order.id, kind: "REQUEST", status: "OPEN", amountPaise: order.totalPaise, reason: input.reason.slice(0, 1000), accessAction: "NONE" },
  });
  await audit({ actorId: input.userId, action: "refund.requested", entityType: "Order", entityId: order.id, after: { refundRecordId: record.id } });
  return record;
}

export type IssueRefundResult =
  | { ok: true; refundRecordId: string; status: "pending" | "processed" | "failed" }
  | { ok: false; code: "NOT_REFUNDABLE" | "AMOUNT_INVALID" | "NO_CAPTURED_PAYMENT" | "GATEWAY_ERROR" | "GATEWAY_UNCERTAIN" };

/**
 * Issue a refund through the gateway (used by the admin dashboard in Phase 7).
 *
 * The record is created first, under a lock on the order, so two admins (or a double
 * submit) can't both pass the refundable-amount check. Its id is the gateway's
 * idempotency key. If the gateway call fails without a clear answer (a timeout, a 5xx),
 * the refund may still have gone through, so the record stays APPROVED and keeps
 * counting against the refundable amount. Retrying the same amount reuses that record
 * and its key, so Razorpay won't pay it out twice.
 */
export async function issueRefund(input: {
  orderId: string;
  amountPaise: number;
  reason: string;
  actorId: string;
  gateway: PaymentGateway;
}): Promise<IssueRefundResult> {
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) return { ok: false, code: "AMOUNT_INVALID" };

  const prepared = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${input.orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: {
        transactions: { where: { status: { in: ["CAPTURED", "REFUNDED"] } }, orderBy: { createdAt: "asc" } },
        refunds: { where: { kind: "CONFIRMED", status: { in: ["APPROVED", "PROCESSED"] } } },
      },
    });
    if (!order || !(REFUNDABLE as readonly string[]).includes(order.status)) return { ok: false as const, code: "NOT_REFUNDABLE" as const };

    // An earlier attempt for this amount whose outcome we never learned: retry it with the same key.
    const unresolved = order.refunds.find((r) => r.status === "APPROVED" && r.gatewayRefundId === null && r.amountPaise === input.amountPaise);
    const committed = order.refunds.filter((r) => r !== unresolved).reduce((s, r) => s + r.amountPaise, 0);
    if (committed + input.amountPaise > order.totalPaise) return { ok: false as const, code: "AMOUNT_INVALID" as const };
    const payment = order.transactions[0];
    if (!payment) return { ok: false as const, code: "NO_CAPTURED_PAYMENT" as const };

    const record =
      unresolved ??
      (await tx.refundRecord.create({
        data: { orderId: order.id, kind: "CONFIRMED", status: "APPROVED", amountPaise: input.amountPaise, reason: input.reason.slice(0, 1000) },
      }));
    await audit(
      { actorId: input.actorId, action: unresolved ? "refund.retried" : "refund.issued", entityType: "Order", entityId: order.id, after: { refundRecordId: record.id, amountPaise: input.amountPaise } },
      tx,
    );
    return { ok: true as const, order, payment, record };
  });
  if (!prepared.ok) return { ok: false, code: prepared.code };
  const { order, payment, record } = prepared;

  let refund: GatewayRefund;
  try {
    refund = await input.gateway.refundPayment({
      paymentId: payment.gatewayPaymentId,
      amountPaise: input.amountPaise,
      idempotencyKey: record.id,
      notes: { order_ref: order.publicRef, refund_record: record.id },
    });
  } catch (err) {
    console.error("refund: gateway call failed", err);
    // Only a clear rejection means no money moved. Anything else might have been processed.
    const rejected = err instanceof GatewayError && err.status !== null && err.status >= 400 && err.status < 500 && err.status !== 409;
    if (rejected) {
      await db.refundRecord.update({ where: { id: record.id }, data: { status: "FAILED" } });
      return { ok: false, code: "GATEWAY_ERROR" };
    }
    return { ok: false, code: "GATEWAY_UNCERTAIN" };
  }

  // The refund exists at Razorpay from here on, so never mark the record FAILED.
  // If anything below fails, the refund webhook finishes the job.
  try {
    await db.refundRecord.update({ where: { id: record.id }, data: { gatewayRefundId: refund.id } });
    if (refund.status !== "pending") {
      const fresh = await input.gateway.fetchPayment(payment.gatewayPaymentId);
      await applyRefund(refund, fresh, input.actorId);
    }
  } catch (err) {
    console.error("refund: issued but follow-up failed; the webhook will reconcile it", err);
  }
  return { ok: true, refundRecordId: record.id, status: refund.status };
}

async function revokeForOrder(tx: Prisma.TransactionClient, orderId: string, reason: "refund" | "chargeback", actorId: string | null) {
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { id: true, enrollment: true } });
  const revoked: { userId: string; courseId: string }[] = [];
  for (const item of items) {
    const e = item.enrollment;
    if (!e || e.status !== "ACTIVE") continue;
    await tx.enrollment.update({
      where: { id: e.id },
      data: { status: "REVOKED", revokedAt: new Date(), revokedById: actorId, revokeReason: reason, revokeKind: reason === "refund" ? "REFUND" : "CHARGEBACK" },
    });
    await audit({ actorId, action: "enrollment.revoked", entityType: "Enrollment", entityId: e.id, before: { status: "ACTIVE" }, after: { reason, orderId } }, tx);
    revoked.push({ userId: e.userId, courseId: e.courseId });
  }
  for (const r of revoked) await revokeCertificates(tx, r.userId, [r.courseId], reason === "refund" ? "Course refunded" : "Payment disputed", actorId);
}

/** Apply a gateway refund (from a webhook or an immediate API response). Idempotent per refund id. */
export async function applyRefund(refund: GatewayRefund, payment: GatewayPayment, actorId: string | null = null): Promise<"applied" | "duplicate" | "unknown_order" | "pending"> {
  if (!payment.orderId) return "unknown_order";
  let emailId: string | null = null;

  const outcome = await db.$transaction(async (tx) => {
    const order = await lockOrderByGatewayId(tx, payment.orderId!);
    if (!order) return "unknown_order" as const;
    await recordTransaction(tx, order.id, payment);

    // Match the record we created when issuing (by gateway id, or by the record id we put in
    // the refund's notes), or create one for refunds made in the Razorpay dashboard. Never
    // match by amount: that could bind a dashboard refund to an admin refund still in flight.
    let record =
      (await tx.refundRecord.findUnique({ where: { gatewayRefundId: refund.id } })) ??
      (refund.recordId ? await tx.refundRecord.findFirst({ where: { id: refund.recordId, orderId: order.id, kind: "CONFIRMED" } }) : null);
    if (record?.status === "PROCESSED" || (record?.status === "FAILED" && refund.status === "failed")) return "duplicate" as const;
    if (!record) {
      record = await tx.refundRecord.create({
        data: { orderId: order.id, kind: "CONFIRMED", status: "APPROVED", amountPaise: refund.amountPaise, gatewayRefundId: refund.id, reason: "Refund issued at the payment gateway" },
      });
    }

    if (refund.status === "pending") {
      await tx.refundRecord.update({ where: { id: record.id }, data: { gatewayRefundId: refund.id } });
      return "pending" as const;
    }
    if (refund.status === "failed") {
      await tx.refundRecord.update({ where: { id: record.id }, data: { status: "FAILED", gatewayRefundId: refund.id } });
      await audit({ actorId, action: "refund.failed", entityType: "Order", entityId: order.id, after: { gatewayRefundId: refund.id } }, tx);
      return "applied" as const;
    }

    await tx.refundRecord.update({ where: { id: record.id }, data: { status: "PROCESSED", gatewayRefundId: refund.id, processedAt: new Date() } });
    const processed = await tx.refundRecord.aggregate({ where: { orderId: order.id, kind: "CONFIRMED", status: "PROCESSED" }, _sum: { amountPaise: true } });
    const refundedTotal = Math.min(processed._sum.amountPaise ?? 0, order.totalPaise);
    const action = accessActionForRefund(order.totalPaise, refundedTotal);

    // An open dispute keeps the order DISPUTED; its outcome recomputes the status from the refunds.
    if (order.status !== "DISPUTED") await tx.order.update({ where: { id: order.id }, data: { status: statusForRefunded(order.totalPaise, refundedTotal) } });
    await tx.refundRecord.update({ where: { id: record.id }, data: { accessAction: action } });
    await audit(
      { actorId, action: "refund.processed", entityType: "Order", entityId: order.id, before: { status: order.status }, after: { gatewayRefundId: refund.id, amountPaise: refund.amountPaise, refundedTotal, accessAction: action } },
      tx,
    );
    if (action === "REVOKE") await revokeForOrder(tx, order.id, "refund", actorId);

    const email = await enqueueEmail(
      {
        template: "refund_processed",
        to: order.user.email,
        toUserId: order.user.id,
        dedupeKey: `refund:${refund.id}`,
        payload: { name: order.user.name, orderRef: order.publicRef, amount: formatInr(refund.amountPaise), accessRemoved: action === "REVOKE" },
      },
      tx,
    );
    emailId = email?.id ?? null;
    return "applied" as const;
  });

  if (emailId) deliverSoon(emailId);
  return outcome;
}

export interface GatewayDispute {
  id: string;
  amountPaise: number;
  status: string;
}

/** Apply a dispute webhook (payment.dispute.*). */
export async function applyDispute(event: string, dispute: GatewayDispute, payment: GatewayPayment): Promise<"applied" | "unknown_order" | "ignored"> {
  if (!payment.orderId) return "unknown_order";
  return db.$transaction(async (tx) => {
    const order = await lockOrderByGatewayId(tx, payment.orderId!);
    if (!order) return "unknown_order" as const;
    const kind = event.replace("payment.dispute.", "");

    if (kind === "created" || kind === "under_review" || kind === "action_required") {
      if (order.status === "PAID" || order.status === "PARTIALLY_REFUNDED") {
        await tx.order.update({ where: { id: order.id }, data: { status: "DISPUTED" } });
      }
      // Access is unchanged while a dispute is open; staff are alerted to respond in Razorpay.
      await audit({ action: `dispute.${kind}`, entityType: "Order", entityId: order.id, before: { status: order.status }, after: { disputeId: dispute.id, amountPaise: dispute.amountPaise } }, tx);
      await alertAdmins(
        {
          title: kind === "action_required" ? `Dispute needs a response: ${order.publicRef}` : `Payment disputed: ${order.publicRef}`,
          lines: [
            `${order.user.email} disputed ${dispute.amountPaise / 100} INR (Razorpay dispute ${dispute.id}).`,
            "Respond with evidence in the Razorpay dashboard before the deadline. The student's access is unchanged for now.",
          ],
          path: `/admin/orders/${order.id}`,
          dedupeKey: `dispute:${dispute.id}:${kind}`,
        },
        tx,
      );
      return "applied" as const;
    }

    if (kind === "won" || kind === "closed") {
      if (order.status === "DISPUTED") {
        // Back to what the refunds say, not always PAID: the order may have been partly refunded first.
        const processed = await tx.refundRecord.aggregate({ where: { orderId: order.id, kind: "CONFIRMED", status: "PROCESSED" }, _sum: { amountPaise: true } });
        await tx.order.update({ where: { id: order.id }, data: { status: statusForRefunded(order.totalPaise, processed._sum.amountPaise ?? 0) } });
      }
      await audit({ action: `dispute.${kind}`, entityType: "Order", entityId: order.id, after: { disputeId: dispute.id } }, tx);
      return "applied" as const;
    }

    if (kind === "lost") {
      const key = `dispute:${dispute.id}`;
      const existing = await tx.refundRecord.findUnique({ where: { gatewayRefundId: key } });
      if (!existing) {
        await tx.refundRecord.create({
          // A chargeback without a usable amount is treated as the full order amount.
          data: { orderId: order.id, kind: "CONFIRMED", status: "PROCESSED", processedAt: new Date(), amountPaise: dispute.amountPaise > 0 ? Math.min(dispute.amountPaise, order.totalPaise) : order.totalPaise, gatewayRefundId: key, reason: "Chargeback (dispute lost)" },
        });
      }
      const processed = await tx.refundRecord.aggregate({ where: { orderId: order.id, kind: "CONFIRMED", status: "PROCESSED" }, _sum: { amountPaise: true } });
      const refundedTotal = Math.min(processed._sum.amountPaise ?? 0, order.totalPaise);
      const action = accessActionForRefund(order.totalPaise, refundedTotal);
      await tx.order.update({ where: { id: order.id }, data: { status: statusForRefunded(order.totalPaise, refundedTotal) } });
      await audit({ action: "dispute.lost", entityType: "Order", entityId: order.id, after: { disputeId: dispute.id, refundedTotal, accessAction: action } }, tx);
      if (action === "REVOKE") await revokeForOrder(tx, order.id, "chargeback", null);
      return "applied" as const;
    }

    return "ignored" as const;
  });
}
