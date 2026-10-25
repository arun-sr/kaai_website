import { assertPaise } from "@/lib/money";

/**
 * What happens to access when a refund is CONFIRMED (never on a mere request).
 * Default policy (decision D5, pending KAAI approval):
 *   - full refund    → revoke access
 *   - partial refund → keep access
 */
export function accessActionForRefund(orderTotalPaise: number, totalRefundedPaise: number): "REVOKE" | "NONE" {
  assertPaise(orderTotalPaise, "orderTotalPaise");
  assertPaise(totalRefundedPaise, "totalRefundedPaise");
  if (totalRefundedPaise > orderTotalPaise) throw new RangeError("refunded more than the order total");
  return totalRefundedPaise === orderTotalPaise && orderTotalPaise > 0 ? "REVOKE" : "NONE";
}

/** Draft refund eligibility window from D5: within 7 days and under 20% watched. */
export const REFUND_WINDOW_DAYS = 7;
export const REFUND_MAX_WATCHED_PERCENT = 20;

export function isRefundEligible(paidAt: Date, watchedPercent: number, now = new Date()): boolean {
  const ageMs = now.getTime() - paidAt.getTime();
  return ageMs >= 0 && ageMs <= REFUND_WINDOW_DAYS * 86_400_000 && watchedPercent < REFUND_MAX_WATCHED_PERCENT;
}
