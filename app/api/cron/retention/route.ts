import { isAuthorizedCron } from "@/lib/cron";
import { runRetention } from "@/lib/retention";

export const dynamic = "force-dynamic";

/** Daily clean-up enforcing the Privacy Policy's retention periods. POST with Authorization: Bearer <CRON_SECRET>. */
export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) return new Response("Unauthorized", { status: 401 });
  return Response.json(await runRetention());
}
