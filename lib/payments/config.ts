/**
 * Whether online checkout is switched on. Until Razorpay keys are configured
 * (Phase 5), course pages say enrollment is opening soon instead of offering a
 * Buy button that can't work.
 */
export function paymentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}
