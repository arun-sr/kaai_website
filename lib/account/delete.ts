import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { MAX_EVENT_ATTEMPTS } from "@/lib/payments/webhook";

/**
 * Self-service account deletion (Privacy Policy, DPDP Act right to erasure).
 *
 * Personal details are removed: name, email, phone, password, sessions, learning
 * history, and personal data in stored emails and payment notifications. Orders and
 * payment records stay, anonymised, because accounting and tax law require them
 * (RETENTION.financialRecordsYears). The row itself remains so those records keep a
 * valid owner.
 */

export type DeleteAccountResult = { ok: true } | { ok: false; message: string };

export const DELETED_NAME = "Deleted user";
export const deletedEmail = (userId: string) => `deleted-${userId.toLowerCase()}@deleted.invalid`;

export async function deleteAccount(userId: string, now = new Date()): Promise<DeleteAccountResult> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, phone: true, role: true, deletedAt: true } });
  if (!user || user.deletedAt) return { ok: false, message: "Account not found." };
  // An admin deleting themselves could lock KAAI out of its own dashboard.
  if (user.role !== "STUDENT") return { ok: false, message: "Administrator accounts can't be deleted here. Ask another admin to change your role first." };

  const original = user.email;
  const placeholder = deletedEmail(user.id);

  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { name: DELETED_NAME, email: placeholder, phone: null, image: null, emailVerified: false, deletedAt: now },
    });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.account.deleteMany({ where: { userId: user.id } });
    // Outstanding password-reset links store the user id as their value; a link used after
    // deletion would otherwise put a password back on the anonymised account.
    await tx.verification.deleteMany({ where: { value: user.id } });
    // Unpaid orders can't be completed any more. A payment that still lands on one is
    // caught in applyPayment and flagged for a refund instead of granting access.
    await tx.order.updateMany({ where: { userId: user.id, status: { in: ["CREATED", "ATTEMPTED"] } }, data: { status: "EXPIRED" } });
    await tx.enrollment.updateMany({
      where: { userId: user.id, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt: now, revokeReason: "Account deleted by the student", revokeKind: "ACCOUNT_DELETED" },
    });
    await tx.lessonProgress.deleteMany({ where: { userId: user.id } });
    // Certificates carry the student's name and are publicly verifiable, so they go too.
    await tx.certificate.deleteMany({ where: { userId: user.id } });
    await tx.courseProgress.deleteMany({ where: { userId: user.id } });

    // Stored emails: stop anything unsent, and strip addresses and content from the rest.
    const emailWhere = { OR: [{ toUserId: user.id }, { toEmail: original }] };
    await tx.emailOutbox.updateMany({ where: { ...emailWhere, status: "PENDING" }, data: { status: "FAILED", lastError: "Recipient deleted their account" } });
    await tx.emailOutbox.updateMany({ where: emailWhere, data: { toEmail: placeholder, payload: { redacted: true } } });

    // Razorpay notifications carry the customer's email and phone. Only scrub events that are
    // finished (or have given up retrying): an event still waiting to be processed needs its
    // payload, and retention prunes it once it's done.
    for (const pattern of webhookPatterns(original, user.phone)) {
      await tx.$executeRaw`
        UPDATE "WebhookEvent" SET "payload" = '{"pruned":true}'::jsonb
        WHERE "payload"::text ILIKE ${pattern} ESCAPE '!'
          AND ("status" IN ('PROCESSED', 'IGNORED') OR ("status" = 'FAILED' AND "attempts" >= ${MAX_EVENT_ATTEMPTS}))`;
    }
    await tx.rateLimitBucket.deleteMany({ where: { key: { contains: original } } });

    // No personal data in the audit record.
    await audit({ actorId: user.id, action: "user.deleted", entityType: "User", entityId: user.id, after: { by: "self" } }, tx);
  });
  return { ok: true };
}

/** Escape LIKE wildcards so "a_b@x.com" can't match "axb@x.com". */
export const likeEscape = (v: string) => v.replace(/[!%_]/g, (c) => `!${c}`);

/**
 * ILIKE patterns for one person's details inside a JSON payload. The email must be a whole
 * JSON string value ("…"), so it can't match a longer address. The phone matches on its
 * last 10 digits at the end of a value, so "+919876543210" and "9876543210" both match
 * but a short number can't hit unrelated digit runs.
 */
export function webhookPatterns(email: string, phone: string | null): string[] {
  const patterns = [`%"${likeEscape(email)}"%`];
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length >= 8) patterns.push(`%${likeEscape(digits.slice(-10))}"%`);
  return patterns;
}
