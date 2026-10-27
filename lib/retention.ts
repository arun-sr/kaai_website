import { db } from "@/lib/db";
import { RETENTION } from "@/lib/policies";
import { pruneRateLimits } from "@/lib/rate-limit";

/**
 * Enforces the retention periods stated in the Privacy Policy (lib/policies.ts).
 * Run daily from /api/cron/retention. Orders, payments, refunds and the audit log
 * are kept (financial and accountability records).
 */
export async function runRetention(now = new Date()) {
  const day = 86_400_000;
  const emails = await db.emailOutbox.deleteMany({
    where: { status: { in: ["SENT", "FAILED"] }, createdAt: { lt: new Date(now.getTime() - RETENTION.sentEmailsDays * day) } },
  });
  // Keep the event row (id, type, hash) for reconciliation history; drop the personal payload.
  const webhookCutoff = new Date(now.getTime() - RETENTION.webhookPayloadDays * day);
  const webhooks = await db.$executeRaw`
    UPDATE "WebhookEvent" SET "payload" = '{"pruned":true}'::jsonb
    WHERE "receivedAt" < ${webhookCutoff} AND "status" IN ('PROCESSED', 'IGNORED') AND NOT ("payload" ? 'pruned')`;
  const rateLimits = await pruneRateLimits(RETENTION.rateLimitHours * 3600, now);
  const sessions = await db.session.deleteMany({ where: { expiresAt: { lt: now } } });
  const verifications = await db.verification.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - day) } } });
  return {
    emailsDeleted: emails.count,
    webhookPayloadsPruned: Number(webhooks),
    rateLimitsDeleted: rateLimits.count,
    expiredSessionsDeleted: sessions.count,
    expiredVerificationsDeleted: verifications.count,
  };
}
