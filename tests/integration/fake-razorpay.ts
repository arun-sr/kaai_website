import { createHmac, randomBytes } from "node:crypto";
import { razorpayGateway } from "@/lib/payments/razorpay";

/**
 * An in-memory stand-in for the Razorpay API, plugged into the real adapter via
 * its injectable fetch. Lets tests drive orders, payments, captures, refunds and
 * signed webhooks without network access or real keys.
 */

type Json = Record<string, unknown>;

const id = (prefix: string) => `${prefix}_${randomBytes(7).toString("hex")}`;

export class FakeRazorpay {
  readonly keyId = "rzp_test_fakekey";
  readonly keySecret = "fake_key_secret_for_tests";
  readonly webhookSecret = "fake_webhook_secret_for_tests";

  orders = new Map<string, Json>();
  payments = new Map<string, Json>();
  refunds = new Map<string, Json>();
  private refundsByKey = new Map<string, Json>();
  calls: string[] = [];
  /** Next POST /orders fails with this HTTP status. */
  failNextOrder: number | null = null;
  /** Refunds come back as this status from the API. */
  refundStatus: "pending" | "processed" = "pending";

  readonly gateway = razorpayGateway({
    keyId: this.keyId,
    keySecret: this.keySecret,
    webhookSecret: this.webhookSecret,
    fetch: (input, init) => this.handle(String(input), init),
  });

  private json(status: number, body: Json): Response {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }

  private error(status: number, description: string): Response {
    return this.json(status, { error: { code: "BAD_REQUEST_ERROR", description } });
  }

  private async handle(url: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const path = url.replace("https://api.razorpay.com/v1", "");
    this.calls.push(`${method} ${path}`);
    const auth = new Headers(init?.headers).get("authorization");
    if (auth !== `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`) return this.error(401, "auth failed");
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : {};

    if (method === "POST" && path === "/orders") {
      if (this.failNextOrder) {
        const status = this.failNextOrder;
        this.failNextOrder = null;
        return this.error(status, "simulated failure");
      }
      if (typeof body.amount !== "number" || body.amount < 100) return this.error(400, "Order amount less than minimum amount allowed");
      const order = { id: id("order"), entity: "order", amount: body.amount, amount_paid: 0, currency: body.currency, receipt: body.receipt, notes: body.notes, status: "created", created_at: Math.floor(Date.now() / 1000) };
      this.orders.set(order.id, order);
      return this.json(200, order);
    }

    let m = path.match(/^\/payments\/([^/]+)$/);
    if (method === "GET" && m) {
      const p = this.payments.get(decodeURIComponent(m[1]!));
      return p ? this.json(200, p) : this.error(400, "The id provided does not exist");
    }

    m = path.match(/^\/orders\/([^/]+)\/payments$/);
    if (method === "GET" && m) {
      const items = [...this.payments.values()].filter((p) => p.order_id === decodeURIComponent(m![1]!));
      return this.json(200, { entity: "collection", count: items.length, items });
    }

    m = path.match(/^\/payments\/([^/]+)\/refunds$/);
    if (method === "GET" && m) {
      const items = [...this.refunds.values()].filter((r) => r.payment_id === decodeURIComponent(m![1]!));
      return this.json(200, { entity: "collection", count: items.length, items });
    }

    m = path.match(/^\/payments\/([^/]+)\/capture$/);
    if (method === "POST" && m) {
      const p = this.payments.get(decodeURIComponent(m[1]!));
      if (!p) return this.error(400, "The id provided does not exist");
      if (p.status !== "authorized") return this.error(400, "This payment has already been captured");
      if (body.amount !== p.amount) return this.error(400, "Capture amount must be equal to the amount authorized");
      Object.assign(p, { status: "captured", captured: true, fee: Math.round(Number(p.amount) * 0.02), tax: Math.round(Number(p.amount) * 0.0036) });
      this.markOrderPaid(String(p.order_id));
      return this.json(200, p);
    }

    m = path.match(/^\/payments\/([^/]+)\/refund$/);
    if (method === "POST" && m) {
      // Like Razorpay: a repeated X-Refund-Idempotency key returns the same refund.
      const key = new Headers(init?.headers).get("x-refund-idempotency");
      const earlier = key ? this.refundsByKey.get(key) : undefined;
      if (earlier) return this.json(200, earlier);
      const p = this.payments.get(decodeURIComponent(m[1]!));
      if (!p || p.status !== "captured") return this.error(400, "The payment has not been captured");
      const amount = Number(body.amount ?? p.amount);
      const refunded = Number(p.amount_refunded ?? 0) + amount;
      if (refunded > Number(p.amount)) return this.error(400, "The refund amount is greater than the refundable amount");
      const refund = { id: id("rfnd"), entity: "refund", amount, payment_id: p.id, status: this.refundStatus, notes: body.notes };
      this.refunds.set(refund.id, refund);
      if (key) this.refundsByKey.set(key, refund);
      if (this.refundStatus === "processed") this.applyRefundToPayment(String(p.id), amount);
      return this.json(200, refund);
    }

    return this.error(404, `no fake route for ${method} ${path}`);
  }

  private markOrderPaid(orderId: string) {
    const o = this.orders.get(orderId);
    if (o) Object.assign(o, { status: "paid", amount_paid: o.amount });
  }

  applyRefundToPayment(paymentId: string, amount: number) {
    const p = this.payments.get(paymentId)!;
    const refunded = Number(p.amount_refunded ?? 0) + amount;
    Object.assign(p, { amount_refunded: refunded, refund_status: refunded >= Number(p.amount) ? "full" : "partial", status: refunded >= Number(p.amount) ? "refunded" : "captured" });
  }

  /** Simulate the customer completing (or failing) a payment in Checkout. */
  pay(orderId: string, opts: { status?: "captured" | "authorized" | "failed"; amount?: number; currency?: string; createdAt?: Date } = {}): Json {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`fake: unknown order ${orderId}`);
    const status = opts.status ?? "captured";
    const amount = opts.amount ?? Number(order.amount);
    const payment: Json = {
      id: id("pay"),
      entity: "payment",
      amount,
      currency: opts.currency ?? order.currency,
      status,
      order_id: orderId,
      method: "upi",
      captured: status === "captured",
      amount_refunded: 0,
      refund_status: null,
      fee: status === "captured" ? Math.round(amount * 0.02) : null,
      tax: status === "captured" ? Math.round(amount * 0.0036) : null,
      error_code: status === "failed" ? "BAD_REQUEST_ERROR" : null,
      error_description: status === "failed" ? "Payment was declined by the bank" : null,
      created_at: Math.floor((opts.createdAt ?? new Date()).getTime() / 1000),
    };
    this.payments.set(String(payment.id), payment);
    if (status === "captured") this.markOrderPaid(orderId);
    else if (order.status === "created") order.status = "attempted";
    return payment;
  }

  /** What Checkout hands the browser's success handler. */
  checkoutResponse(payment: Json, signatureOverride?: string) {
    const signature = signatureOverride ?? createHmac("sha256", this.keySecret).update(`${payment.order_id}|${payment.id}`).digest("hex");
    return { razorpay_order_id: String(payment.order_id), razorpay_payment_id: String(payment.id), razorpay_signature: signature };
  }

  /** A signed webhook delivery, exactly as Razorpay would POST it. */
  webhook(event: string, entities: Record<string, Json>, eventId = id("evt")) {
    const payload: Json = {};
    for (const [k, v] of Object.entries(entities)) payload[k] = { entity: v };
    const rawBody = JSON.stringify({ entity: "event", account_id: "acc_fake", event, contains: Object.keys(entities), payload, created_at: Math.floor(Date.now() / 1000) });
    const signature = createHmac("sha256", this.webhookSecret).update(rawBody).digest("hex");
    return { rawBody, signature, eventId };
  }
}
