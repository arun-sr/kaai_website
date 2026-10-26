import { getGateway, paymentsEnabled } from "@/lib/payments/config";
import { handleRazorpayWebhook, MAX_WEBHOOK_BYTES } from "@/lib/payments/webhook";

export const dynamic = "force-dynamic";

/** Razorpay webhook endpoint. Configure in the Razorpay dashboard; see docs/Phase5_Payments_Setup.md. */
export async function POST(request: Request) {
  if (!paymentsEnabled()) return Response.json({ error: "payments not configured" }, { status: 503 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_WEBHOOK_BYTES) return Response.json({ error: "too large" }, { status: 413 });

  // The signature covers the exact bytes Razorpay sent, so read the body as raw text.
  const rawBody = await request.text();
  const result = await handleRazorpayWebhook(
    { rawBody, signature: request.headers.get("x-razorpay-signature"), eventId: request.headers.get("x-razorpay-event-id") },
    getGateway(),
  );
  return Response.json(result.body, { status: result.status });
}
