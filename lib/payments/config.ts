import type { PaymentGateway } from "./gateway";
import { razorpayGateway } from "./razorpay";

/**
 * Whether online checkout is switched on. Until Razorpay keys are configured,
 * course pages say enrollment is opening soon instead of offering a Buy button.
 */
export function paymentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

/** True for Razorpay live keys. Live mode must be switched on deliberately (PRD §14). */
export function isLiveKey(keyId: string | undefined): boolean {
  return Boolean(keyId?.startsWith("rzp_live_"));
}

let cached: PaymentGateway | null = null;

/** The configured gateway. Throws if payments aren't configured. */
export function getGateway(env: Record<string, string | undefined> = process.env): PaymentGateway {
  if (cached && env === process.env) return cached;
  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error("Razorpay is not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)");
  if (isLiveKey(keyId) && env.PAYMENTS_LIVE_ENABLED !== "true") {
    throw new Error("Live Razorpay keys are set but PAYMENTS_LIVE_ENABLED is not 'true'. See docs/Phase5_Payments_Setup.md.");
  }
  const gateway = razorpayGateway({ keyId, keySecret, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET ?? "" });
  if (env === process.env) cached = gateway;
  return gateway;
}

/** Minutes an unpaid order stays open before a new checkout re-reads the price. */
export function orderExpiryMinutes(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.ORDER_EXPIRY_MINUTES ?? 30);
  return Number.isInteger(n) && n >= 5 && n <= 24 * 60 ? n : 30;
}

/** Razorpay's minimum charge is ₹1. */
export const MIN_CHARGE_PAISE = 100;
