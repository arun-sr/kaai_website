import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { absoluteUrl, site } from "@/lib/site";
import { enqueueEmail } from "./outbox";

/**
 * Operational alerts to KAAI staff (disputes, refund requests, payment problems).
 * Sent to ADMIN_ALERT_EMAIL (default: the academy's main address). Queued in the
 * caller's transaction and delivered by the outbox processor, so an alert is never
 * lost and never blocks the business operation that raised it.
 */
export async function alertAdmins(
  input: { title: string; lines: string[]; path: string; dedupeKey: string },
  tx: Prisma.TransactionClient = db,
): Promise<void> {
  await enqueueEmail(
    {
      template: "admin_alert",
      to: process.env.ADMIN_ALERT_EMAIL || site.email,
      dedupeKey: `alert:${input.dedupeKey}`,
      payload: { title: input.title, lines: input.lines, url: absoluteUrl(input.path) },
    },
    tx,
  );
}
