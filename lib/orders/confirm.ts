import { z } from "zod";
import { db } from "@/lib/db";
import type { PaymentGateway } from "@/lib/payments/gateway";
import { PAID_LIKE, applyPayment, ensureCaptured } from "./fulfil";

export const checkoutResponseSchema = z.object({
  razorpay_order_id: z.string().min(1).max(64),
  razorpay_payment_id: z.string().min(1).max(64),
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i),
});

export type ConfirmResult =
  | { ok: true; publicRef: string; status: "paid" | "pending" }
  | { ok: false; reason: "invalid_input" | "order_not_found" | "bad_signature" | "payment_mismatch" | "payment_failed" };

/**
 * Handle the browser's "payment succeeded" callback. It is never trusted on its own:
 *  - the order must belong to the signed-in student,
 *  - the signature is checked against OUR stored gateway order id,
 *  - the payment is then fetched from the gateway, and only a captured payment with the
 *    right amount grants access (via applyPayment).
 * If this call never happens (browser closed), the webhook or reconciliation completes it.
 */
export async function confirmCheckoutPayment(userId: string, input: unknown, gateway: PaymentGateway): Promise<ConfirmResult> {
  const parsed = checkoutResponseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid_input" };

  const order = await db.order.findFirst({
    where: { gatewayOrderId: parsed.data.razorpay_order_id, userId },
    select: { publicRef: true, gatewayOrderId: true, totalPaise: true, currency: true, status: true },
  });
  if (!order?.gatewayOrderId) return { ok: false, reason: "order_not_found" };

  const signatureOk = gateway.verifyCheckoutSignature({
    orderId: order.gatewayOrderId,
    paymentId: parsed.data.razorpay_payment_id,
    signature: parsed.data.razorpay_signature,
  });
  if (!signatureOk) {
    console.warn(`checkout: invalid payment signature for order ${order.publicRef}`);
    return { ok: false, reason: "bad_signature" };
  }

  let payment = await gateway.fetchPayment(parsed.data.razorpay_payment_id);
  if (payment.orderId !== order.gatewayOrderId) return { ok: false, reason: "payment_mismatch" };
  // Never capture a second payment for an order that's already paid: left uncaptured,
  // Razorpay releases the authorization back to the customer automatically.
  if (!(PAID_LIKE as readonly string[]).includes(order.status)) {
    payment = await ensureCaptured(gateway, payment, order.totalPaise, order.currency);
  }

  const result = await applyPayment(payment, "checkout");
  if (result.outcome === "paid" || result.outcome === "already_paid") return { ok: true, publicRef: order.publicRef, status: "paid" };
  if (result.outcome === "not_captured") return { ok: true, publicRef: order.publicRef, status: "pending" };
  if (result.outcome === "mismatch") return { ok: false, reason: "payment_mismatch" };
  return { ok: false, reason: "payment_failed" };
}
