import { z } from "zod";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { alertAdmins } from "@/lib/email/alerts";
import { deliverSoon, enqueueEmail } from "@/lib/email/outbox";
import { refundPolicyGaps } from "@/lib/enrollment/refund-policy";
import { progressForCourses } from "@/lib/learning/progress-store";

/**
 * A student asking for a refund from their order page (PRD §14, Refund policy page).
 * Asking never changes access; staff review the request and issue the refund from
 * the admin dashboard, which applies the policy once Razorpay confirms it.
 */

export const refundReasonSchema = z.string().trim().max(1000);

export type RefundRequestResult = { ok: true; withinPolicy: boolean } | { ok: false; message: string };

/** Course progress used for the "watched less than X%" rule: the highest across the order's courses. */
async function watchedPercent(userId: string, courseIds: string[]): Promise<number> {
  const progress = await progressForCourses(userId, courseIds);
  return Math.max(0, ...[...progress.values()].map((p) => p.percent));
}

export async function refundEligibility(userId: string, orderRef: string, now = new Date()) {
  const order = await db.order.findFirst({
    where: { publicRef: orderRef, userId },
    select: { id: true, status: true, paidAt: true, totalPaise: true, items: { select: { courseId: true } }, refunds: { where: { kind: "REQUEST", status: "OPEN" }, select: { createdAt: true } } },
  });
  if (!order || !order.paidAt || order.totalPaise <= 0 || !["PAID", "PARTIALLY_REFUNDED"].includes(order.status)) return null;
  const courseIds = order.items.map((i) => i.courseId);
  const [percent, certificates, earlierRefunds] = await Promise.all([
    watchedPercent(userId, courseIds),
    db.certificate.count({ where: { userId, courseId: { in: courseIds }, revokedAt: null } }),
    // A confirmed refund on another order for the same course.
    db.refundRecord.count({
      where: { kind: "CONFIRMED", status: "PROCESSED", order: { userId, id: { not: order.id }, items: { some: { courseId: { in: courseIds } } } } },
    }),
  ]);
  const gaps = refundPolicyGaps({ paidAt: order.paidAt, watchedPercent: percent, certificateIssued: certificates > 0, refundedBefore: earlierRefunds > 0, now });
  return {
    orderId: order.id,
    watchedPercent: percent,
    withinPolicy: gaps.length === 0,
    /** Why it's outside the standard rule, for the student and for staff. */
    policyGaps: gaps,
    openRequestSince: order.refunds[0]?.createdAt ?? null,
  };
}

export async function requestRefund(userId: string, orderRef: string, reasonInput: unknown, now = new Date()): Promise<RefundRequestResult> {
  const reason = refundReasonSchema.safeParse(reasonInput ?? "");
  if (!reason.success) return { ok: false, message: "Please keep the reason under 1000 characters." };

  const eligibility = await refundEligibility(userId, orderRef, now);
  if (!eligibility) return { ok: false, message: "This order can't be refunded." };
  if (eligibility.openRequestSince) return { ok: false, message: "You've already asked for a refund on this order. We'll be in touch." };

  const order = await db.order.findUniqueOrThrow({ where: { id: eligibility.orderId }, include: { user: { select: { name: true, email: true } } } });
  let ackId: string | null = null;
  const created = await db.$transaction(async (tx) => {
    // Lock the order and re-check, so a double submit can't open two requests.
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
    if (await tx.refundRecord.findFirst({ where: { orderId: order.id, kind: "REQUEST", status: "OPEN" }, select: { id: true } })) return false;
    const record = await tx.refundRecord.create({
      data: { orderId: order.id, kind: "REQUEST", status: "OPEN", amountPaise: order.totalPaise, reason: reason.data || null, accessAction: "NONE" },
    });
    await audit({ actorId: userId, action: "refund.requested", entityType: "Order", entityId: order.id, after: { refundRecordId: record.id, withinPolicy: eligibility.withinPolicy, watchedPercent: eligibility.watchedPercent } }, tx);
    const ack = await enqueueEmail(
      {
        template: "refund_request_received",
        to: order.user.email,
        toUserId: userId,
        dedupeKey: `refund-request:${record.id}`,
        payload: { name: order.user.name, orderRef: order.publicRef, withinPolicy: eligibility.withinPolicy },
      },
      tx,
    );
    ackId = ack?.id ?? null;
    await alertAdmins(
      {
        title: `Refund requested: ${order.publicRef}`,
        lines: [
          `${order.user.email} asked for a refund of ${order.totalPaise / 100} INR.`,
          eligibility.withinPolicy
            ? `Within the standard policy (completed ${eligibility.watchedPercent}%).`
            : `Outside the standard policy: ${eligibility.policyGaps.join("; ")} (paid ${order.paidAt?.toISOString().slice(0, 10)}).`,
          reason.data ? `Reason: ${reason.data}` : "No reason given.",
          "Reply within 2 working days, as the refund policy promises.",
        ],
        path: `/admin/orders/${order.id}`,
        dedupeKey: `refund-request:${record.id}`,
      },
      tx,
    );
    return true;
  });
  if (!created) return { ok: false, message: "You've already asked for a refund on this order. We'll be in touch." };
  if (ackId) deliverSoon(ackId);
  return { ok: true, withinPolicy: eligibility.withinPolicy };
}
