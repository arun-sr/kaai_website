import { formatInr } from "@/lib/money";
import { calculateTotals, taxConfigFromEnv, type TaxConfig } from "./tax";

export interface PriceDisplay {
  /** Amount the customer will pay at checkout. */
  payablePaise: number;
  /** One line explaining tax, matching the configured mode. */
  taxNote: string;
}

/** What the purchase panel shows for a list price under the current tax settings. */
export function priceDisplay(listPricePaise: number, tax: TaxConfig = taxConfigFromEnv()): PriceDisplay {
  const totals = calculateTotals(listPricePaise, tax);
  const rate = `${tax.rateBps / 100}%`;
  switch (tax.mode) {
    case "none":
      return { payablePaise: totals.totalPaise, taxNote: "No additional taxes or fees at checkout." };
    case "inclusive":
      return { payablePaise: totals.totalPaise, taxNote: `Inclusive of GST (${rate}).` };
    case "exclusive":
      return {
        payablePaise: totals.totalPaise,
        taxNote: `Plus GST (${rate}): ${formatInr(totals.taxPaise)}. Total ${formatInr(totals.totalPaise)}.`,
      };
  }
}
