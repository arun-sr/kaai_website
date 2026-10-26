import { isAuthorizedCron } from "@/lib/cron";
import { reconcilePendingOrders } from "@/lib/orders/reconcile";
import { getGateway, paymentsEnabled } from "@/lib/payments/config";
import { retryWebhookEvents } from "@/lib/payments/webhook";
import { pruneRateLimits } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Payment reconciliation. Schedule every 10 minutes:
 *   POST /api/cron/reconcile  with  Authorization: Bearer <CRON_SECRET>
 */
export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  const webhooks = await retryWebhookEvents();
  const orders = paymentsEnabled() ? await reconcilePendingOrders(getGateway()) : { skipped: "payments not configured" };
  const pruned = await pruneRateLimits();
  return Response.json({ webhooks, orders, rateLimitsPruned: pruned.count });
}
