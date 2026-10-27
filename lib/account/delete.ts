import { audit } from "@/lib/audit";
import { db } from "@/lib/db";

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
    await tx.enrollment.updateMany({
      where: { userId: user.id, status: "ACTIVE" },
      data: { status: "REVOKED", revokedAt: now, revokeReason: "Account deleted by the student" },
    });
    await tx.lessonProgress.deleteMany({ where: { userId: user.id } });
    await tx.courseProgress.deleteMany({ where: { userId: user.id } });

    // Stored emails: stop anything unsent, and strip addresses and content from the rest.
    const emailWhere = { OR: [{ toUserId: user.id }, { toEmail: original }] };
    await tx.emailOutbox.updateMany({ where: { ...emailWhere, status: "PENDING" }, data: { status: "FAILED", lastError: "Recipient deleted their account" } });
    await tx.emailOutbox.updateMany({ where: emailWhere, data: { toEmail: placeholder, payload: { redacted: true } } });

    // Razorpay notifications carry the customer's email and phone.
    const patterns = [original, user.phone].filter((v): v is string => Boolean(v)).map((v) => `%${v}%`);
    for (const pattern of patterns) {
      await tx.$executeRaw`UPDATE "WebhookEvent" SET "payload" = '{"pruned":true}'::jsonb WHERE "payload"::text ILIKE ${pattern}`;
    }
    await tx.rateLimitBucket.deleteMany({ where: { key: { contains: original } } });

    // No personal data in the audit record.
    await audit({ actorId: user.id, action: "user.deleted", entityType: "User", entityId: user.id, after: { by: "self" } }, tx);
  });
  return { ok: true };
}
