import { isAuthorizedCron } from "@/lib/cron";
import { reconcilePaidRefunds, reconcilePendingOrders } from "@/lib/orders/reconcile";
import { getGateway, paymentsEnabled } from "@/lib/payments/config";
import { retryWebhookEvents } from "@/lib/payments/webhook";
import { pruneRateLimits } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Payment reconciliation. Schedule every 10 minutes:
 *   POST /api/cron/reconcile  with  Authorization: Bearer <CRON_SECRET>
 * And once a day, the slower check for refunds whose webhook never arrived:
 *   POST /api/cron/reconcile?scope=refunds
 */
export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  if (new URL(request.url).searchParams.get("scope") === "refunds") {
    const refunds = paymentsEnabled() ? await reconcilePaidRefunds(getGateway()) : { skipped: "payments not configured" };
    return Response.json({ refunds });
  }
  const webhooks = await retryWebhookEvents();
  const orders = paymentsEnabled() ? await reconcilePendingOrders(getGateway()) : { skipped: "payments not configured" };
  const pruned = await pruneRateLimits();
  return Response.json({ webhooks, orders, rateLimitsPruned: pruned.count });
}
