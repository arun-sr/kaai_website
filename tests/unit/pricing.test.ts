import { describe, expect, it } from "vitest";
import { divRoundHalfUp, formatInr } from "@/lib/money";
import { calculateTotals, taxConfigFromEnv } from "@/lib/pricing/tax";

describe("money", () => {
  it("formats paise as INR", () => {
    expect(formatInr(149_900)).toBe("₹1,499.00");
    expect(formatInr(1_00_000_00)).toBe("₹1,00,000.00");
  });

  it("rejects fractional or negative paise", () => {
    expect(() => formatInr(10.5)).toThrow(RangeError);
    expect(() => formatInr(-1)).toThrow(RangeError);
  });

  it("rounds half up with integers only", () => {
    expect(divRoundHalfUp(5, 10)).toBe(1);
    expect(divRoundHalfUp(4, 10)).toBe(0);
    expect(divRoundHalfUp(15, 10)).toBe(2);
  });
});

describe("calculateTotals", () => {
  it("none: price is final", () => {
    expect(calculateTotals(149_900, { mode: "none", rateBps: 0 })).toEqual({
      subtotalPaise: 149_900,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 149_900,
    });
  });

  it("exclusive: adds 18% on top", () => {
    const t = calculateTotals(100_000, { mode: "exclusive", rateBps: 1800 });
    expect(t).toEqual({ subtotalPaise: 100_000, discountPaise: 0, taxPaise: 18_000, totalPaise: 118_000 });
  });

  it("inclusive: carves tax out and the customer pays the listed price", () => {
    const t = calculateTotals(118_000, { mode: "inclusive", rateBps: 1800 });
    expect(t.totalPaise).toBe(118_000);
    expect(t.subtotalPaise).toBe(100_000);
    expect(t.taxPaise).toBe(18_000);
  });

  it("inclusive: parts always add back up to the total, even with awkward prices", () => {
    for (const price of [1, 99, 149_900, 999_999]) {
      const t = calculateTotals(price, { mode: "inclusive", rateBps: 1800 });
      expect(t.subtotalPaise + t.taxPaise).toBe(t.totalPaise);
      expect(Number.isInteger(t.taxPaise)).toBe(true);
    }
  });

  it("applies a validated discount before tax", () => {
    const t = calculateTotals(100_000, { mode: "exclusive", rateBps: 1800 }, 10_000);
    expect(t).toEqual({ subtotalPaise: 90_000, discountPaise: 10_000, taxPaise: 16_200, totalPaise: 106_200 });
  });

  it("rejects bad inputs", () => {
    expect(() => calculateTotals(99.5, { mode: "none", rateBps: 0 })).toThrow(RangeError);
    expect(() => calculateTotals(100, { mode: "none", rateBps: 0 }, 101)).toThrow(RangeError);
  });
});

describe("taxConfigFromEnv", () => {
  it("defaults to no tax (decision D4)", () => {
    expect(taxConfigFromEnv({})).toEqual({ mode: "none", rateBps: 0 });
  });

  it("reads an exclusive rate", () => {
    expect(taxConfigFromEnv({ TAX_MODE: "exclusive", TAX_RATE_BPS: "1800" })).toEqual({
      mode: "exclusive",
      rateBps: 1800,
    });
  });

  it("refuses a tax mode without a rate", () => {
    expect(() => taxConfigFromEnv({ TAX_MODE: "inclusive" })).toThrow(/TAX_RATE_BPS/);
  });

  it("rejects unknown modes and out-of-range rates", () => {
    expect(() => taxConfigFromEnv({ TAX_MODE: "gst" })).toThrow();
    expect(() => taxConfigFromEnv({ TAX_MODE: "exclusive", TAX_RATE_BPS: "20000" })).toThrow();
  });
});
