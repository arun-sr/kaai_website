import { db } from "@/lib/db";

/**
 * A student's order history, newest first. Always scoped to the student.
 * Unpaid checkouts older than a day are left out as noise; paid, refunded and
 * disputed orders are always shown.
 */
export async function getOrderHistory(userId: string, now = new Date()) {
  return db.order.findMany({
    where: {
      userId,
      OR: [{ status: { notIn: ["CREATED", "ATTEMPTED", "EXPIRED", "FAILED"] } }, { createdAt: { gt: new Date(now.getTime() - 86_400_000) } }],
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { publicRef: true, status: true, totalPaise: true, createdAt: true, paidAt: true, items: { select: { titleSnapshot: true } } },
  });
}
