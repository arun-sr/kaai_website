/** Money is handled as integer paise everywhere. Never use floats for amounts. */

export function assertPaise(value: number, label = "amount"): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer number of paise, got ${value}`);
  }
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** 149900 → "₹1,499.00" */
export function formatInr(paise: number): string {
  assertPaise(paise);
  return inr.format(paise / 100);
}

/** Integer division rounding half away from zero (inputs are non-negative). */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((numerator * 2 + denominator) / (denominator * 2));
}
