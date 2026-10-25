import { z } from "zod";
import { assertPaise, divRoundHalfUp } from "@/lib/money";

/**
 * Tax behaviour is configuration, not an assumption (PRD §18, decision D4).
 * - none:      price is final, no tax line.
 * - inclusive: the listed price already includes tax; tax is carved out of it.
 * - exclusive: tax is added on top of the listed price.
 */
export type TaxMode = "none" | "inclusive" | "exclusive";

export interface TaxConfig {
  mode: TaxMode;
  /** Basis points: 1800 = 18%. */
  rateBps: number;
}

const taxEnvSchema = z.object({
  TAX_MODE: z.enum(["none", "inclusive", "exclusive"]).default("none"),
  TAX_RATE_BPS: z.coerce.number().int().min(0).max(10_000).default(0),
});

export function taxConfigFromEnv(env: Record<string, string | undefined> = process.env): TaxConfig {
  const parsed = taxEnvSchema.parse({
    TAX_MODE: env.TAX_MODE || undefined,
    TAX_RATE_BPS: env.TAX_RATE_BPS || undefined,
  });
  if (parsed.TAX_MODE !== "none" && parsed.TAX_RATE_BPS === 0) {
    throw new Error(`TAX_MODE=${parsed.TAX_MODE} requires a non-zero TAX_RATE_BPS`);
  }
  return { mode: parsed.TAX_MODE, rateBps: parsed.TAX_MODE === "none" ? 0 : parsed.TAX_RATE_BPS };
}

export interface OrderTotals {
  /** Pre-tax amount. */
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  /** Amount the customer pays; this is what is sent to the gateway. */
  totalPaise: number;
}

/**
 * Compute order totals from a server-loaded price. `discountPaise` must already be
 * validated by the caller (coupons are not in the first release, so it is usually 0).
 */
export function calculateTotals(listPricePaise: number, tax: TaxConfig, discountPaise = 0): OrderTotals {
  assertPaise(listPricePaise, "listPricePaise");
  assertPaise(discountPaise, "discountPaise");
  if (discountPaise > listPricePaise) throw new RangeError("discount exceeds price");

  const discounted = listPricePaise - discountPaise;

  switch (tax.mode) {
    case "none":
      return { subtotalPaise: discounted, discountPaise, taxPaise: 0, totalPaise: discounted };
    case "exclusive": {
      const taxPaise = divRoundHalfUp(discounted * tax.rateBps, 10_000);
      return { subtotalPaise: discounted, discountPaise, taxPaise, totalPaise: discounted + taxPaise };
    }
    case "inclusive": {
      const subtotalPaise = divRoundHalfUp(discounted * 10_000, 10_000 + tax.rateBps);
      return { subtotalPaise, discountPaise, taxPaise: discounted - subtotalPaise, totalPaise: discounted };
    }
  }
}
