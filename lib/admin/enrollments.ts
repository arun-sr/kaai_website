import { z } from "zod";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { deliverSoon, enqueueEmail } from "@/lib/email/outbox";
import { absoluteUrl } from "@/lib/site";
import { revokeCertificates } from "@/lib/learning/certificates";
import { fail, ok, withKnownDbErrors, type AdminResult } from "./result";

/**
 * Manual entitlement changes (PRD §16 "Student administration"). Every change needs a
 * written reason and is audited with who did it. Purchases are never edited here:
 * paid access comes only from verified payments.
 */

const reason = z.string().trim().min(5, "Give a short reason (at least 5 characters).").max(500);

export async function grantComplimentary(actorId: string, input: { userId: string; courseId: string; reason: string }): Promise<AdminResult> {
  const r = reason.safeParse(input.reason);
  if (!r.success) return fail("Please fix the highlighted fields.", { reason: r.error.issues[0]!.message });
  const [user, course] = await Promise.all([
    db.user.findUnique({ where: { id: input.userId }, select: { id: true, name: true, email: true, deletedAt: true } }),
    db.course.findUnique({ where: { id: input.courseId }, select: { id: true, title: true, slug: true, status: true } }),
  ]);
  if (!user || user.deletedAt) return fail("Student not found.");
  if (!course) return fail("Please fix the highlighted fields.", { courseId: "Choose a course." });
  // The form hides archived courses; check here too so a crafted request can't grant one.
  if (course.status === "ARCHIVED") return fail("Please fix the highlighted fields.", { courseId: "This course is archived. Restore it before granting access." });

  const existing = await db.enrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId: course.id } } });
  if (existing?.status === "ACTIVE") return fail("This student already has access to that course.");

  let emailId: string | null = null;
  const result = await withKnownDbErrors(async () => {
    await db.$transaction(async (tx) => {
      const e = existing
        ? await tx.enrollment.update({
            where: { id: existing.id },
            data: { status: "ACTIVE", source: "ADMIN_RESTORE", grantedById: actorId, grantedAt: new Date(), note: r.data, revokedAt: null, revokedById: null, revokeReason: null, revokeKind: null },
          })
        : await tx.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "COMPLIMENTARY", grantedById: actorId, note: r.data } });
      await audit(
        {
          actorId,
          action: existing ? "enrollment.restored" : "enrollment.complimentary",
          entityType: "Enrollment",
          entityId: e.id,
          before: existing ? { status: existing.status, revokeReason: existing.revokeReason, revokeKind: existing.revokeKind } : undefined,
          after: { userId: user.id, courseId: course.id, reason: r.data },
        },
        tx,
      );
      const email = await enqueueEmail(
        {
          template: "enrollment_granted",
          to: user.email,
          toUserId: user.id,
          payload: { name: user.name, courseTitle: course.title, learnUrl: absoluteUrl(`/learn/${course.slug}`) },
        },
        tx,
      );
      emailId = email?.id ?? null;
    });
    return ok();
  }, { P2002: fail("This student was just given access to that course by someone else.") });
  if (!result.ok) return result;
  if (emailId) deliverSoon(emailId);
  return ok(existing ? `Access to “${course.title}” restored.` : `Free access to “${course.title}” granted.`);
}

export async function revokeEnrollment(actorId: string, input: { enrollmentId: string; reason: string }): Promise<AdminResult> {
  const r = reason.safeParse(input.reason);
  if (!r.success) return fail("Please fix the highlighted fields.", { reason: r.error.issues[0]!.message });
  const e = await db.enrollment.findUnique({ where: { id: input.enrollmentId }, include: { course: { select: { title: true } } } });
  if (!e) return fail("Enrollment not found.");
  if (e.status === "REVOKED") return fail("Access was already revoked.");
  await db.$transaction(async (tx) => {
    await tx.enrollment.update({ where: { id: e.id }, data: { status: "REVOKED", revokedAt: new Date(), revokedById: actorId, revokeReason: r.data, revokeKind: "ADMIN" } });
    await audit({ actorId, action: "enrollment.revoked", entityType: "Enrollment", entityId: e.id, before: { status: "ACTIVE", source: e.source }, after: { reason: r.data } }, tx);
    await revokeCertificates(tx, e.userId, [e.courseId], "Access revoked by KAAI", actorId);
  });
  return ok(`Access to “${e.course.title}” revoked. The student can't buy it back; only an admin can restore it. Progress is kept.`);
}

