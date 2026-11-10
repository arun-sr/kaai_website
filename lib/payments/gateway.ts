/**
 * Payment-provider boundary. Enrollment and order logic depend only on this
 * interface, so another provider can be added without touching them (PRD §14).
 * Amounts are always integer minor units (paise).
 */

export type GatewayPaymentStatus = "created" | "authorized" | "captured" | "refunded" | "failed";

export interface GatewayOrder {
  id: string;
  amountPaise: number;
  currency: string;
  status: "created" | "attempted" | "paid";
}

export interface GatewayPayment {
  id: string;
  orderId: string | null;
  status: GatewayPaymentStatus;
  amountPaise: number;
  currency: string;
  amountRefundedPaise: number;
  method: string | null;
  /** Gateway fee and the GST on it, once known (captured payments). */
  feePaise: number | null;
  taxOnFeePaise: number | null;
  errorCode: string | null;
  errorDescription: string | null;
  createdAt: Date;
}

export interface GatewayRefund {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
  /** Our RefundRecord id, sent in the refund's notes when we issued it (null for dashboard refunds). */
  recordId: string | null;
}

export interface CreateOrderInput {
  amountPaise: number;
  currency: string;
  /** Our order reference, shown in the provider dashboard. */
  receipt: string;
  notes: Record<string, string>;
}

export interface PaymentGateway {
  readonly name: string;
  /** Public key the browser checkout needs. Never the secret. */
  readonly publicKey: string;
  createOrder(input: CreateOrderInput): Promise<GatewayOrder>;
  /** Checkout handler signature. `orderId` must be OUR stored gateway order id. */
  verifyCheckoutSignature(input: { orderId: string; paymentId: string; signature: string }): boolean;
  /** Webhook signature over the exact raw request body. */
  verifyWebhookSignature(rawBody: string, signature: string | null): boolean;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  fetchOrderPayments(orderId: string): Promise<GatewayPayment[]>;
  capturePayment(paymentId: string, amountPaise: number, currency: string): Promise<GatewayPayment>;
  /** Every refund made against a payment, including ones made in the provider's dashboard. */
  fetchPaymentRefunds(paymentId: string): Promise<GatewayRefund[]>;
  /** `idempotencyKey` makes retries of the same refund safe. */
  refundPayment(input: { paymentId: string; amountPaise: number; idempotencyKey: string; notes?: Record<string, string> }): Promise<GatewayRefund>;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}
