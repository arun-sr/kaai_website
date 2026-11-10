import { createHash } from "node:crypto";
import type { Prisma, WebhookEvent } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { alertAdmins } from "@/lib/email/alerts";
import { applyPayment } from "@/lib/orders/fulfil";
import { applyDispute, applyRefund } from "@/lib/orders/refunds";
import type { PaymentGateway } from "./gateway";
import { toGatewayPayment, toGatewayRefund } from "./razorpay";

/**
 * Razorpay webhook handling (PRD §14 "Payment verification", "Idempotency and recovery").
 *
 *  1. Verify X-Razorpay-Signature over the exact raw body. Invalid → 400, nothing stored.
 *  2. Record the event under its x-razorpay-event-id. A repeat of an already processed
 *     event is acknowledged without doing anything.
 *  3. Process it. Whatever happens, a correctly signed event gets a 2xx reply: Razorpay
 *     disables webhooks that keep failing, so processing errors are stored as FAILED
 *     and retried by our own reconciliation job instead.
 */

export const MAX_WEBHOOK_BYTES = 1_000_000;
export const MAX_EVENT_ATTEMPTS = 10;

type Json = Record<string, unknown>;

function entity(payload: Json, key: string): Json | null {
  const box = payload[key] as Json | undefined;
  const e = box?.entity;
  return e && typeof e === "object" ? (e as Json) : null;
}

export type ProcessOutcome = "processed" | "ignored";

/** Dispatch one stored event. Throws on failure (caller records it). */
export async function dispatchEvent(eventType: string, body: Json): Promise<ProcessOutcome> {
  const payload = (body.payload ?? {}) as Json;
  const paymentEntity = entity(payload, "payment");

  if (eventType.startsWith("payment.dispute.")) {
    const d = entity(payload, "dispute");
    if (!d || !paymentEntity) return "ignored";
    await applyDispute(eventType, { id: String(d.id), amountPaise: Number(d.amount ?? 0), status: String(d.status ?? "") }, toGatewayPayment(paymentEntity));
    return "processed";
  }

  switch (eventType) {
    case "payment.authorized":
    case "payment.captured":
    case "payment.failed":
    case "order.paid": {
      if (!paymentEntity) return "ignored";
      const r = await applyPayment(toGatewayPayment(paymentEntity), "webhook");
      return r.outcome === "unknown_order" ? "ignored" : "processed";
    }
    case "refund.created":
    case "refund.processed":
    case "refund.failed": {
      const refundEntity = entity(payload, "refund");
      if (!refundEntity || !paymentEntity) return "ignored";
      const r = await applyRefund(toGatewayRefund(refundEntity), toGatewayPayment(paymentEntity));
      return r === "unknown_order" ? "ignored" : "processed";
    }
    default:
      return "ignored";
  }
}

/** Process (or re-process) a stored event and record the result. */
export async function processStoredEvent(event: WebhookEvent): Promise<WebhookEvent["status"]> {
  try {
    const outcome = await dispatchEvent(event.eventType, event.payload as Json);
    const status = outcome === "processed" ? "PROCESSED" : "IGNORED";
    await db.webhookEvent.update({ where: { id: event.id }, data: { status, processedAt: new Date(), attempts: { increment: 1 }, error: null } });
    return status;
  } catch (err) {
    console.error(`webhook: processing ${event.eventType} (${event.eventId}) failed`, err);
    await db.webhookEvent.update({
      where: { id: event.id },
      data: { status: "FAILED", attempts: { increment: 1 }, error: (err instanceof Error ? err.message : String(err)).slice(0, 1000) },
    });
    if (event.attempts + 1 >= MAX_EVENT_ATTEMPTS) {
      // No more automatic retries: a person has to look, or a payment or refund is lost.
      await alertAdmins({
        title: `Razorpay event failed permanently: ${event.eventType}`,
        lines: [
          `Event ${event.eventId} failed ${event.attempts + 1} times and won't be retried.`,
          `Last error: ${(err instanceof Error ? err.message : String(err)).slice(0, 300)}`,
          "Check the order in Razorpay and reconcile it from the admin dashboard.",
        ],
        path: "/admin/orders",
        dedupeKey: `webhook-exhausted:${event.id}`,
      }).catch((e) => console.error("webhook: could not queue the alert", e));
    }
    return "FAILED";
  }
}

export interface WebhookRequest {
  rawBody: string;
  signature: string | null;
  eventId: string | null;
}

export async function handleRazorpayWebhook(req: WebhookRequest, gateway: PaymentGateway): Promise<{ status: number; body: Json }> {
  if (Buffer.byteLength(req.rawBody, "utf8") > MAX_WEBHOOK_BYTES) return { status: 413, body: { error: "too large" } };
  if (!gateway.verifyWebhookSignature(req.rawBody, req.signature)) return { status: 400, body: { error: "invalid signature" } };

  let body: Json;
  try {
    body = JSON.parse(req.rawBody) as Json;
  } catch {
    return { status: 400, body: { error: "invalid json" } };
  }
  const eventType = typeof body.event === "string" ? body.event : "unknown";
  const payloadHash = createHash("sha256").update(req.rawBody).digest("hex");
  // Razorpay sends a unique event id header; fall back to the body hash if it's ever missing.
  const eventId = req.eventId?.slice(0, 200) || `sha256:${payloadHash}`;

  let event: WebhookEvent;
  try {
    event = await db.webhookEvent.create({
      data: { gateway: "razorpay", eventId, eventType, payloadHash, payload: body as Prisma.InputJsonValue },
    });
  } catch {
    const existing = await db.webhookEvent.findUnique({ where: { gateway_eventId: { gateway: "razorpay", eventId } } });
    if (!existing) throw new Error("webhook: could not record event");
    if (existing.status === "PROCESSED" || existing.status === "IGNORED") return { status: 200, body: { ok: true, duplicate: true } };
    event = existing;
  }

  const status = await processStoredEvent(event);
  return { status: 200, body: { ok: true, status } };
}

/** Reconciliation: retry events that failed or were left mid-way. */
export async function retryWebhookEvents(limit = 25, now = new Date()) {
  const due = await db.webhookEvent.findMany({
    where: { status: { in: ["FAILED", "RECEIVED"] }, attempts: { lt: MAX_EVENT_ATTEMPTS }, receivedAt: { lt: new Date(now.getTime() - 60_000) } },
    orderBy: { receivedAt: "asc" },
    take: limit,
  });
  const results = { processed: 0, ignored: 0, failed: 0 };
  for (const e of due) {
    const s = await processStoredEvent(e);
    if (s === "PROCESSED") results.processed++;
    else if (s === "IGNORED") results.ignored++;
    else results.failed++;
  }
  return results;
}
