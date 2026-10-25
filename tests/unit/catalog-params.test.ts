import { describe, expect, it } from "vitest";
import { catalogHref, parseCatalogParams } from "@/lib/catalog/params";
import { discountPercent, formatDuration, formatMinutes } from "@/lib/format";
import { priceDisplay } from "@/lib/pricing/display";
import { paymentsEnabled } from "@/lib/payments/config";

describe("parseCatalogParams", () => {
  it("defaults to newest, page 1", () => {
    expect(parseCatalogParams({})).toEqual({ sort: "newest", page: 1 });
  });

  it("keeps relevance only when there is a search term", () => {
    expect(parseCatalogParams({ q: "python" }).sort).toBe("relevance");
    expect(parseCatalogParams({ sort: "relevance" }).sort).toBe("newest");
  });

  it("parses filters and converts max price from rupees to paise", () => {
    expect(
      parseCatalogParams({ q: " python ", category: "machine-learning", level: "BEGINNER", maxPrice: "2000", sort: "price_asc", page: "2" }),
    ).toEqual({ q: "python", category: "machine-learning", level: "BEGINNER", maxPricePaise: 200_000, sort: "price_asc", page: 2 });
  });

  it("drops invalid values instead of failing", () => {
    expect(
      parseCatalogParams({ level: "EXPERT", category: "Bad Slug!", maxPrice: "-5", sort: "random", page: "0" }),
    ).toEqual({ sort: "newest", page: 1 });
  });

  it("takes the first value when a param is repeated", () => {
    expect(parseCatalogParams({ page: ["3", "9"] }).page).toBe(3);
  });

  it("caps search length", () => {
    expect(parseCatalogParams({ q: "x".repeat(101) }).q).toBeUndefined();
  });
});

describe("catalogHref", () => {
  it("omits defaults", () => {
    expect(catalogHref({ sort: "newest", page: 1 })).toBe("/courses");
  });

  it("round-trips filters", () => {
    const params = parseCatalogParams({ q: "ml", level: "ADVANCED", maxPrice: "1500", sort: "price_desc" });
    expect(catalogHref(params, { page: 2 })).toBe("/courses?q=ml&level=ADVANCED&maxPrice=1500&sort=price_desc&page=2");
  });
});

describe("format helpers", () => {
  it("formats minutes", () => {
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(120)).toBe("2h");
    expect(formatMinutes(75)).toBe("1h 15m");
    expect(formatMinutes(0)).toBeNull();
  });

  it("formats durations", () => {
    expect(formatDuration(125)).toBe("2:05");
    expect(formatDuration(3725)).toBe("1:02:05");
    expect(formatDuration(null)).toBeNull();
  });

  it("only reports genuine discounts", () => {
    expect(discountPercent(149_900, 299_900)).toBe(50);
    expect(discountPercent(149_900, 149_900)).toBeNull();
    expect(discountPercent(149_900, null)).toBeNull();
  });
});

describe("priceDisplay", () => {
  it("says no extra charges when tax is off", () => {
    expect(priceDisplay(149_900, { mode: "none", rateBps: 0 })).toEqual({
      payablePaise: 149_900,
      taxNote: "No additional taxes or fees at checkout.",
    });
  });

  it("shows the GST line and total for exclusive tax", () => {
    const d = priceDisplay(100_000, { mode: "exclusive", rateBps: 1800 });
    expect(d.payablePaise).toBe(118_000);
    expect(d.taxNote).toBe("Plus GST (18%): ₹180.00. Total ₹1,180.00.");
  });
});

describe("paymentsEnabled", () => {
  it("needs both key id and secret", () => {
    expect(paymentsEnabled({})).toBe(false);
    expect(paymentsEnabled({ RAZORPAY_KEY_ID: "rzp_test_x" })).toBe(false);
    expect(paymentsEnabled({ RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "s" })).toBe(true);
  });
});
