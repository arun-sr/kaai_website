import { isAuthorizedCron } from "@/lib/cron";
import { processOutbox } from "@/lib/email/outbox";

export const dynamic = "force-dynamic";

/** Retry pending transactional emails. Call every few minutes from the host's scheduler. */
export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  const results = await processOutbox();
  return Response.json(results);
}
