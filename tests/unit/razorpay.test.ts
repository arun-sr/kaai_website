import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getGateway, isLiveKey, orderExpiryMinutes } from "@/lib/payments/config";
import { checkoutSignature, razorpayGateway, signaturesMatch, toGatewayPayment, webhookSignature } from "@/lib/payments/razorpay";

const gw = razorpayGateway({ keyId: "rzp_test_k", keySecret: "key_secret", webhookSecret: "hook_secret" });

describe("checkout signature", () => {
  it("is HMAC-SHA256 of 'order_id|payment_id' with the key secret, as documented", () => {
    const expected = createHmac("sha256", "key_secret").update("order_123|pay_456").digest("hex");
    expect(checkoutSignature("key_secret", "order_123", "pay_456")).toBe(expected);
    expect(gw.verifyCheckoutSignature({ orderId: "order_123", paymentId: "pay_456", signature: expected })).toBe(true);
  });

  it("rejects a signature for a different order, payment or secret", () => {
    const sig = checkoutSignature("key_secret", "order_123", "pay_456");
    expect(gw.verifyCheckoutSignature({ orderId: "order_999", paymentId: "pay_456", signature: sig })).toBe(false);
    expect(gw.verifyCheckoutSignature({ orderId: "order_123", paymentId: "pay_999", signature: sig })).toBe(false);
    expect(gw.verifyCheckoutSignature({ orderId: "order_123", paymentId: "pay_456", signature: checkoutSignature("other", "order_123", "pay_456") })).toBe(false);
  });
});

describe("webhook signature", () => {
  const body = '{"event":"payment.captured","payload":{}}';

  it("is HMAC-SHA256 of the raw body with the webhook secret", () => {
    expect(gw.verifyWebhookSignature(body, webhookSignature("hook_secret", body))).toBe(true);
  });

  it("fails if a single byte of the body changes", () => {
    expect(gw.verifyWebhookSignature(body.replace("captured", "Captured"), webhookSignature("hook_secret", body))).toBe(false);
  });

  it("fails closed without a webhook secret", () => {
    const noSecret = razorpayGateway({ keyId: "k", keySecret: "s", webhookSecret: "" });
    expect(noSecret.verifyWebhookSignature(body, webhookSignature("", body))).toBe(false);
  });
});

describe("signaturesMatch", () => {
  it.each([[null], [undefined], [""], ["zz"], ["abc"], ["a".repeat(63)]])("rejects %j", (received) => {
    expect(signaturesMatch("a".repeat(64), received as string | null)).toBe(false);
  });
});

describe("payment entity mapping", () => {
  it("maps Razorpay fields to integers in paise", () => {
    const p = toGatewayPayment({ id: "pay_1", order_id: "order_1", status: "captured", amount: 149900, currency: "INR", amount_refunded: 0, method: "upi", fee: 2998, tax: 540, created_at: 1700000000 });
    expect(p).toMatchObject({ id: "pay_1", orderId: "order_1", status: "captured", amountPaise: 149900, feePaise: 2998, taxOnFeePaise: 540, method: "upi" });
    expect(p.createdAt.toISOString()).toBe("2023-11-14T22:13:20.000Z");
  });

  it("refuses unknown statuses rather than guessing", () => {
    expect(() => toGatewayPayment({ id: "pay_1", status: "mystery" })).toThrow(/Unknown Razorpay payment status/);
  });
});

describe("payment configuration", () => {
  it("recognises live keys", () => {
    expect(isLiveKey("rzp_live_abc")).toBe(true);
    expect(isLiveKey("rzp_test_abc")).toBe(false);
  });

  it("won't use live keys unless live payments are explicitly enabled", () => {
    expect(() => getGateway({ RAZORPAY_KEY_ID: "rzp_live_x", RAZORPAY_KEY_SECRET: "s" })).toThrow(/PAYMENTS_LIVE_ENABLED/);
    expect(getGateway({ RAZORPAY_KEY_ID: "rzp_live_x", RAZORPAY_KEY_SECRET: "s", PAYMENTS_LIVE_ENABLED: "true" }).name).toBe("razorpay");
    expect(getGateway({ RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "s" }).publicKey).toBe("rzp_test_x");
  });

  it("refuses to run without keys", () => {
    expect(() => getGateway({})).toThrow(/not configured/);
  });

  it("keeps order expiry within sane bounds", () => {
    expect(orderExpiryMinutes({})).toBe(30);
    expect(orderExpiryMinutes({ ORDER_EXPIRY_MINUTES: "60" })).toBe(60);
    expect(orderExpiryMinutes({ ORDER_EXPIRY_MINUTES: "1" })).toBe(30);
    expect(orderExpiryMinutes({ ORDER_EXPIRY_MINUTES: "abc" })).toBe(30);
  });

  it("never exposes the key secret as the public key", () => {
    expect(gw.publicKey).toBe("rzp_test_k");
    expect(JSON.stringify(gw)).not.toContain("key_secret");
  });
});
