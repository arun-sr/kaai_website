import { createHmac, timingSafeEqual } from "node:crypto";
import { GatewayError, type GatewayOrder, type GatewayPayment, type GatewayRefund, type PaymentGateway } from "./gateway";

/**
 * Razorpay adapter (Orders API + Standard Checkout + webhooks).
 * Docs: https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/build-integration/
 *       https://razorpay.com/docs/webhooks/validate-test/
 */

const API = "https://api.razorpay.com/v1";

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  /** Injected in tests; defaults to global fetch. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function hmacHex(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message, "utf8").digest("hex");
}

/** Constant-time comparison of two hex signatures. */
export function signaturesMatch(expectedHex: string, receivedHex: string | null | undefined): boolean {
  if (!receivedHex || !/^[0-9a-f]+$/i.test(receivedHex)) return false;
  const a = Buffer.from(expectedHex, "hex");
  const b = Buffer.from(receivedHex, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** Exposed for tests and tools: the signature Razorpay sends to the checkout handler. */
export function checkoutSignature(keySecret: string, orderId: string, paymentId: string): string {
  return hmacHex(keySecret, `${orderId}|${paymentId}`);
}

export function webhookSignature(webhookSecret: string, rawBody: string): string {
  return hmacHex(webhookSecret, rawBody);
}

type Json = Record<string, unknown>;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** Convert a Razorpay payment entity into our gateway-neutral shape. */
export function toGatewayPayment(e: Json): GatewayPayment {
  const status = String(e.status);
  if (!["created", "authorized", "captured", "refunded", "failed"].includes(status)) {
    throw new GatewayError(`Unknown Razorpay payment status: ${status}`, null, null);
  }
  return {
    id: String(e.id),
    orderId: str(e.order_id),
    status: status as GatewayPayment["status"],
    amountPaise: num(e.amount) ?? 0,
    currency: String(e.currency ?? "INR"),
    amountRefundedPaise: num(e.amount_refunded) ?? 0,
    method: str(e.method),
    feePaise: num(e.fee),
    taxOnFeePaise: num(e.tax),
    errorCode: str(e.error_code),
    errorDescription: str(e.error_description),
    createdAt: new Date((num(e.created_at) ?? 0) * 1000),
  };
}

export function toGatewayRefund(e: Json): GatewayRefund {
  const status = String(e.status);
  return {
    id: String(e.id),
    paymentId: String(e.payment_id),
    amountPaise: num(e.amount) ?? 0,
    status: status === "processed" || status === "failed" ? status : "pending",
    recordId: typeof e.notes === "object" && e.notes !== null && !Array.isArray(e.notes) ? (str((e.notes as Json).refund_record) ?? null) : null,
  };
}

export function razorpayGateway(config: RazorpayConfig): PaymentGateway {
  const doFetch = config.fetch ?? fetch;
  const auth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;

  async function call(method: "GET" | "POST", path: string, body?: Json, headers: Record<string, string> = {}): Promise<Json> {
    let res: Response;
    try {
      res = await doFetch(`${API}${path}`, {
        method,
        headers: { Authorization: auth, "Content-Type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(config.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new GatewayError(`Razorpay request failed: ${err instanceof Error ? err.message : String(err)}`, null, null);
    }
    const data = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) {
      const error = (data.error ?? {}) as Json;
      // Error descriptions are safe to log; they never contain card data.
      throw new GatewayError(`Razorpay ${res.status}: ${str(error.description) ?? "request failed"}`, res.status, str(error.code));
    }
    return data;
  }

  return {
    name: "razorpay",
    publicKey: config.keyId,

    async createOrder({ amountPaise, currency, receipt, notes }): Promise<GatewayOrder> {
      const o = await call("POST", "/orders", { amount: amountPaise, currency, receipt: receipt.slice(0, 40), notes, partial_payment: false });
      return { id: String(o.id), amountPaise: num(o.amount) ?? 0, currency: String(o.currency), status: o.status as GatewayOrder["status"] };
    },

    verifyCheckoutSignature({ orderId, paymentId, signature }) {
      return signaturesMatch(checkoutSignature(config.keySecret, orderId, paymentId), signature);
    },

    verifyWebhookSignature(rawBody, signature) {
      if (!config.webhookSecret) return false;
      return signaturesMatch(webhookSignature(config.webhookSecret, rawBody), signature);
    },

    async fetchPayment(paymentId) {
      return toGatewayPayment(await call("GET", `/payments/${encodeURIComponent(paymentId)}`));
    },

    async fetchOrderPayments(orderId) {
      const res = await call("GET", `/orders/${encodeURIComponent(orderId)}/payments`);
      const items = Array.isArray(res.items) ? (res.items as Json[]) : [];
      return items.map(toGatewayPayment);
    },

    async fetchPaymentRefunds(paymentId) {
      const res = await call("GET", `/payments/${encodeURIComponent(paymentId)}/refunds`);
      const items = Array.isArray(res.items) ? (res.items as Json[]) : [];
      return items.map(toGatewayRefund);
    },

    async capturePayment(paymentId, amountPaise, currency) {
      return toGatewayPayment(await call("POST", `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency }));
    },

    async refundPayment({ paymentId, amountPaise, idempotencyKey, notes }) {
      const r = await call(
        "POST",
        `/payments/${encodeURIComponent(paymentId)}/refund`,
        { amount: amountPaise, speed: "normal", notes: notes ?? {} },
        { "X-Refund-Idempotency": idempotencyKey },
      );
      return toGatewayRefund(r);
    },
  };
}
