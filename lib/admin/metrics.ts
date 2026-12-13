import { db } from "@/lib/db";

/**
 * Business metrics from real data only (PRD §16 "Business metrics").
 *
 * Definitions (all in paise, for orders PAID within the period, i.e. paidAt in range):
 *  - Gross sales: what customers paid (order totals, tax included).
 *  - Tax collected: the tax part of gross sales (0 while TAX_MODE=none).
 *  - Refunds: confirmed refunds processed in the period (including lost disputes).
 *  - Gateway fees: Razorpay fee + GST on that fee, as reported per payment.
 *  - Net proceeds = gross − tax − refunds − gateway fees.
 * Pending checkouts are counted separately and never as revenue.
 */

export type MetricsPeriod = "30d" | "month" | "all";

export function periodStart(period: MetricsPeriod, now = new Date()): Date | null {
  if (period === "all") return null;
  if (period === "30d") return new Date(now.getTime() - 30 * 86_400_000);
  // Calendar month in India time.
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600_000);
}

const PAID_LIKE = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"] as const;

export async function getMetrics(period: MetricsPeriod, now = new Date()) {
  const start = periodStart(period, now);
  const paidWhere = { status: { in: [...PAID_LIKE] }, paidAt: start ? { gte: start, lte: now } : { not: null } };

  const [sales, refunds, fees, enrollments, students, pending, best, recent] = await Promise.all([
    db.order.aggregate({ where: paidWhere, _sum: { totalPaise: true, taxPaise: true }, _count: true }),
    db.refundRecord.aggregate({
      where: { kind: "CONFIRMED", status: "PROCESSED", ...(start ? { processedAt: { gte: start, lte: now } } : {}) },
      _sum: { amountPaise: true },
    }),
    db.paymentTransaction.aggregate({
      where: { status: { in: ["CAPTURED", "REFUNDED"] }, order: paidWhere },
      _sum: { feePaise: true, taxOnFeePaise: true },
    }),
    db.enrollment.count({ where: { status: "ACTIVE", ...(start ? { grantedAt: { gte: start, lte: now } } : {}) } }),
    db.user.count({ where: { deletedAt: null, role: "STUDENT", ...(start ? { createdAt: { gte: start, lte: now } } : {}) } }),
    db.order.aggregate({ where: { status: { in: ["CREATED", "ATTEMPTED"] }, expiresAt: { gt: now } }, _count: true, _sum: { totalPaise: true } }),
    db.orderItem.groupBy({
      by: ["courseId"],
      where: { order: paidWhere },
      _count: { _all: true },
      _sum: { unitPricePaise: true },
      orderBy: { _count: { courseId: "desc" } },
      take: 5,
    }),
    db.order.findMany({
      where: { status: { in: [...PAID_LIKE] } },
      orderBy: { paidAt: "desc" },
      take: 8,
      select: { id: true, publicRef: true, totalPaise: true, paidAt: true, status: true, user: { select: { email: true } }, items: { select: { titleSnapshot: true } } },
    }),
  ]);

  const titles = await db.course.findMany({ where: { id: { in: best.map((b) => b.courseId) } }, select: { id: true, title: true } });
  const gross = sales._sum.totalPaise ?? 0;
  const tax = sales._sum.taxPaise ?? 0;
  const refunded = refunds._sum.amountPaise ?? 0;
  const gatewayFees = (fees._sum.feePaise ?? 0) + (fees._sum.taxOnFeePaise ?? 0);

  return {
    period,
    since: start,
    successfulOrders: sales._count,
    grossPaise: gross,
    taxPaise: tax,
    refundsPaise: refunded,
    gatewayFeesPaise: gatewayFees,
    netPaise: gross - tax - refunded - gatewayFees,
    newEnrollments: enrollments,
    newStudents: students,
    pendingCheckouts: { count: pending._count, totalPaise: pending._sum.totalPaise ?? 0 },
    bestSellers: best.map((b) => ({
      courseId: b.courseId,
      title: titles.find((t) => t.id === b.courseId)?.title ?? "(deleted)",
      sales: b._count._all,
      listRevenuePaise: b._sum.unitPricePaise ?? 0,
    })),
    recentOrders: recent,
  };
}
