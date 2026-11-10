"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getGateway, paymentsEnabled } from "@/lib/payments/config";
import { hitRateLimit } from "@/lib/rate-limit";
import { startCheckout, type CheckoutErrorCode } from "./checkout";
import { checkoutResponseSchema, confirmCheckoutPayment } from "./confirm";
import { requestRefund } from "./refund-requests";

/** What the browser needs to open Razorpay Checkout. Contains no secrets. */
export type StartCheckoutResponse =
  | {
      kind: "pay";
      publicRef: string;
      keyId: string;
      gatewayOrderId: string;
      amountPaise: number;
      currency: string;
      courseTitle: string;
      prefill: { name: string; email: string; contact?: string };
    }
  | { kind: "enrolled"; publicRef: string }
  | { kind: "error"; message: string; code: CheckoutErrorCode | "SIGNED_OUT" | "RATE_LIMITED" | "DISABLED" };

const MESSAGES: Record<CheckoutErrorCode, string> = {
  NOT_FOUND: "This course isn't available for purchase right now.",
  ALREADY_OWNED: "You already own this course. Find it in My Learning.",
  ACCESS_REVOKED: "Your access to this course was removed by KAAI, so it can't be bought again. Please contact us if you think this is a mistake.",
  AMOUNT_TOO_LOW: "This course can't be bought online right now. Please contact us.",
  GATEWAY_ERROR: "We couldn't start the payment. Please try again in a moment.",
};

export async function startCheckoutAction(courseSlug: string): Promise<StartCheckoutResponse> {
  const user = await getCurrentUser();
  if (!user) return { kind: "error", code: "SIGNED_OUT", message: "Please sign in to continue." };
  if (!paymentsEnabled()) return { kind: "error", code: "DISABLED", message: "Online payments aren't open yet." };
  if (typeof courseSlug !== "string" || !/^[a-z0-9-]{1,120}$/.test(courseSlug)) {
    return { kind: "error", code: "NOT_FOUND", message: MESSAGES.NOT_FOUND };
  }
  const limit = await hitRateLimit(`checkout:user:${user.id}`, { limit: 20, windowSec: 600 });
  if (!limit.allowed) return { kind: "error", code: "RATE_LIMITED", message: "Too many attempts. Please wait a few minutes." };

  const gateway = getGateway();
  const result = await startCheckout({ userId: user.id, courseSlug, gateway });
  if (result.kind === "error") return { kind: "error", code: result.code, message: MESSAGES[result.code] };
  if (result.kind === "enrolled") return result;
  return {
    kind: "pay",
    publicRef: result.publicRef,
    keyId: gateway.publicKey,
    gatewayOrderId: result.gatewayOrderId,
    amountPaise: result.amountPaise,
    currency: result.currency,
    courseTitle: result.courseTitle,
    prefill: { name: user.name, email: user.email, ...(user.phone ? { contact: user.phone } : {}) },
  };
}

export type VerifyResponse =
  | { ok: true; publicRef: string; status: "paid" | "pending" }
  | { ok: false; message: string };

const CONFIRM_MESSAGES = {
  invalid_input: "We couldn't confirm this payment.",
  order_not_found: "We couldn't find this order.",
  bad_signature: "We couldn't confirm this payment. If you were charged, contact us with your order reference.",
  payment_mismatch: "We couldn't confirm this payment. If you were charged, contact us with your order reference.",
  payment_failed: "This payment didn't go through. You haven't been charged for a failed payment.",
} as const;

/** Called by the Checkout success handler; see lib/orders/confirm.ts for the checks. */
export async function verifyPaymentAction(input: unknown): Promise<VerifyResponse> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Please sign in again. If you were charged, your course will still appear in My Learning." };
  try {
    const result = await confirmCheckoutPayment(user.id, input, getGateway());
    return result.ok ? result : { ok: false, message: CONFIRM_MESSAGES[result.reason] };
  } catch (err) {
    console.error("checkout: verification failed", err);
    // The order page keeps checking with the gateway, so the student isn't stuck.
    const parsed = checkoutResponseSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: CONFIRM_MESSAGES.invalid_input };
    const order = await db.order.findFirst({ where: { gatewayOrderId: parsed.data.razorpay_order_id, userId: user.id }, select: { publicRef: true } });
    return order ? { ok: true, publicRef: order.publicRef, status: "pending" } : { ok: false, message: CONFIRM_MESSAGES.order_not_found };
  }
}

export type RefundRequestState = { status: "idle" } | { status: "done"; ok: boolean; message: string };

/** Student-facing "Request a refund" on the order page. */
export async function requestRefundAction(_: RefundRequestState, form: FormData): Promise<RefundRequestState> {
  const user = await getCurrentUser();
  if (!user) return { status: "done", ok: false, message: "Please sign in again." };
  const limit = await hitRateLimit(`refund-request:user:${user.id}`, { limit: 5, windowSec: 3600 });
  if (!limit.allowed) return { status: "done", ok: false, message: "Too many attempts. Please wait a while or email us." };
  const orderRef = String(form.get("orderRef") ?? "");
  if (!/^KAAI-\d{4}-\d{6}$/.test(orderRef)) return { status: "done", ok: false, message: "Order not found." };
  const r = await requestRefund(user.id, orderRef, form.get("reason"));
  if (!r.ok) return { status: "done", ok: false, message: r.message };
  revalidatePath(`/orders/${orderRef}`);
  return {
    status: "done",
    ok: true,
    message: r.withinPolicy
      ? "Request received. It looks within our refund policy; we'll confirm within 2 working days."
      : "Request received. It's outside the standard window, so we'll review it and reply within 2 working days.",
  };
}
