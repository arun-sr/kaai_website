import { describe, expect, it } from "vitest";
import { accessActionForRefund, isRefundEligible, refundPolicyGaps } from "@/lib/enrollment/refund-policy";
import { courseProgressPercent, reachedCompletion } from "@/lib/learning/progress";
import { formatOrderRef } from "@/lib/orders/ref";

describe("courseProgressPercent", () => {
  it("is 0 for a course with no published lessons", () => {
    expect(courseProgressPercent([], ["a"])).toBe(0);
  });

  it("counts only completions of currently published lessons", () => {
    expect(courseProgressPercent(["a", "b", "c", "d"], ["a", "b", "old-unpublished"])).toBe(50);
  });

  it("drops (without losing records) when new lessons are published", () => {
    const completed = ["a", "b"];
    expect(courseProgressPercent(["a", "b"], completed)).toBe(100);
    expect(courseProgressPercent(["a", "b", "c"], completed)).toBe(66);
  });
});

describe("reachedCompletion", () => {
  it("requires 90% of a known duration", () => {
    expect(reachedCompletion(539, 600)).toBe(false);
    expect(reachedCompletion(540, 600)).toBe(true);
  });

  it("never auto-completes when duration is unknown", () => {
    expect(reachedCompletion(9999, null)).toBe(false);
    expect(reachedCompletion(10, 0)).toBe(false);
  });
});

describe("refund policy (D5 default)", () => {
  it("full refund revokes, partial keeps access", () => {
    expect(accessActionForRefund(149_900, 149_900)).toBe("REVOKE");
    expect(accessActionForRefund(149_900, 50_000)).toBe("NONE");
    expect(accessActionForRefund(149_900, 0)).toBe("NONE");
  });

  it("rejects refunds above the order total", () => {
    expect(() => accessActionForRefund(100, 101)).toThrow(RangeError);
  });

  it("eligibility: within 7 days, under 20% completed, no certificate, first refund", () => {
    const paidAt = new Date("2026-10-01T00:00:00Z");
    const now = new Date("2026-10-02T00:00:00Z");
    expect(isRefundEligible({ paidAt, watchedPercent: 10, now: new Date("2026-10-07T23:00:00Z") })).toBe(true);
    expect(isRefundEligible({ paidAt, watchedPercent: 10, now: new Date("2026-10-08T00:00:01Z") })).toBe(false);
    expect(isRefundEligible({ paidAt, watchedPercent: 20, now })).toBe(false);
    expect(isRefundEligible({ paidAt, watchedPercent: 0, certificateIssued: true, now })).toBe(false);
    expect(isRefundEligible({ paidAt, watchedPercent: 0, refundedBefore: true, now })).toBe(false);
    expect(refundPolicyGaps({ paidAt, watchedPercent: 50, certificateIssued: true, now: new Date("2026-11-01T00:00:00Z") })).toEqual([
      "more than 7 days since payment",
      "50% of the course completed",
      "a certificate has been issued",
    ]);
  });
});

describe("formatOrderRef", () => {
  it("zero-pads the sequence", () => {
    expect(formatOrderRef(2026, 123)).toBe("KAAI-2026-000123");
  });

  it("rejects non-positive sequences", () => {
    expect(() => formatOrderRef(2026, 0)).toThrow(RangeError);
  });
});
