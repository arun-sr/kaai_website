import { assertPaise } from "@/lib/money";

/**
 * What happens to access when a refund is CONFIRMED (never on a mere request).
 * Policy (decision D5, approved 2026-12-13):
 *   - full refund    → revoke access
 *   - partial refund → keep access
 */
export function accessActionForRefund(orderTotalPaise: number, totalRefundedPaise: number): "REVOKE" | "NONE" {
  assertPaise(orderTotalPaise, "orderTotalPaise");
  assertPaise(totalRefundedPaise, "totalRefundedPaise");
  if (totalRefundedPaise > orderTotalPaise) throw new RangeError("refunded more than the order total");
  return totalRefundedPaise === orderTotalPaise && orderTotalPaise > 0 ? "REVOKE" : "NONE";
}

/**
 * Standard refund rule (D5), in line with common online-course platforms:
 *   - asked within 7 days of payment;
 *   - less than 20% of the course completed;
 *   - no certificate issued for it;
 *   - not a course the student was refunded for before (one refund per course).
 * Requests outside the rule can still be made; staff review them case by case.
 */
export const REFUND_WINDOW_DAYS = 7;
export const REFUND_MAX_WATCHED_PERCENT = 20;

export interface RefundCheck {
  paidAt: Date;
  watchedPercent: number;
  certificateIssued?: boolean;
  refundedBefore?: boolean;
  now?: Date;
}

/** Why a request falls outside the standard rule; empty when it's within it. */
export function refundPolicyGaps({ paidAt, watchedPercent, certificateIssued = false, refundedBefore = false, now = new Date() }: RefundCheck): string[] {
  const gaps: string[] = [];
  const ageMs = now.getTime() - paidAt.getTime();
  if (ageMs < 0 || ageMs > REFUND_WINDOW_DAYS * 86_400_000) gaps.push(`more than ${REFUND_WINDOW_DAYS} days since payment`);
  if (watchedPercent >= REFUND_MAX_WATCHED_PERCENT) gaps.push(`${watchedPercent}% of the course completed`);
  if (certificateIssued) gaps.push("a certificate has been issued");
  if (refundedBefore) gaps.push("this course was refunded before");
  return gaps;
}

export function isRefundEligible(check: RefundCheck): boolean {
  return refundPolicyGaps(check).length === 0;
}
