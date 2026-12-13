import type { Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { deliverSoon, enqueueEmail } from "@/lib/email/outbox";
import { absoluteUrl } from "@/lib/site";

/**
 * Certificates of completion (decision D6: offered).
 *
 * A student earns one when they own a course that offers certificates and have finished
 * every published lesson (CourseProgress.completedAt). It's issued once per student and
 * course. The recipient name and course title are snapshots, so later renames don't
 * change an issued certificate. Removing access (refund, chargeback, admin) revokes it;
 * restoring access brings it back.
 */

/** KAAI-C-2026-000001 */
export function formatCertificateSerial(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError("sequence must be a positive integer");
  return `KAAI-C-${year}-${String(sequence).padStart(6, "0")}`;
}

export const certificateUrl = (id: string) => absoluteUrl(`/certificates/${id}`);

async function nextSerial(tx: Prisma.TransactionClient, now: Date): Promise<string> {
  const year = now.getUTCFullYear();
  const seq = await tx.sequence.upsert({
    where: { name: `certificate:${year}` },
    create: { name: `certificate:${year}`, value: 1 },
    update: { value: { increment: 1 } },
  });
  return formatCertificateSerial(year, seq.value);
}

export interface IssuedCertificate {
  id: string;
  serial: string;
  issuedAt: Date;
}

/**
 * Issue the certificate if the student has earned it, or return the one they have.
 * Safe to call repeatedly and concurrently. Returns null when it isn't earned.
 */
export async function ensureCertificate(userId: string, courseId: string, now = new Date()): Promise<IssuedCertificate | null> {
  const [course, enrollment, progress, user, existing] = await Promise.all([
    db.course.findUnique({ where: { id: courseId }, select: { title: true, offersCertificate: true } }),
    db.enrollment.findUnique({ where: { userId_courseId: { userId, courseId } }, select: { status: true } }),
    db.courseProgress.findUnique({ where: { userId_courseId: { userId, courseId } }, select: { completedAt: true } }),
    db.user.findUnique({ where: { id: userId }, select: { name: true, email: true, deletedAt: true } }),
    db.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } }),
  ]);
  const earned = Boolean(course?.offersCertificate && enrollment?.status === "ACTIVE" && progress?.completedAt && user && !user.deletedAt);
  if (!earned) return existing && !existing.revokedAt ? existing : null;

  if (existing) {
    if (existing.revokedAt) {
      await db.$transaction(async (tx) => {
        await tx.certificate.update({ where: { id: existing.id }, data: { revokedAt: null, revokeReason: null } });
        await audit({ actorId: null, action: "certificate.restored", entityType: "Certificate", entityId: existing.id }, tx);
      });
    }
    return existing;
  }

  let emailId: string | null = null;
  try {
    const created = await db.$transaction(async (tx) => {
      const cert = await tx.certificate.create({
        data: { serial: await nextSerial(tx, now), userId, courseId, recipientName: user!.name, courseTitle: course!.title, issuedAt: now },
      });
      await audit({ actorId: null, action: "certificate.issued", entityType: "Certificate", entityId: cert.id, after: { userId, courseId, serial: cert.serial } }, tx);
      const email = await enqueueEmail(
        {
          template: "certificate_issued",
          to: user!.email,
          toUserId: userId,
          dedupeKey: `certificate:${cert.id}`,
          payload: { name: user!.name, courseTitle: course!.title, url: certificateUrl(cert.id) },
        },
        tx,
      );
      emailId = email?.id ?? null;
      return cert;
    });
    if (emailId) deliverSoon(emailId);
    return created;
  } catch (err) {
    // Two requests finished the course at once; the other one issued it.
    if (typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "P2002") {
      return db.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } });
    }
    throw err;
  }
}

/** Revoke certificates for courses whose access was removed. Runs inside the caller's transaction. */
export async function revokeCertificates(tx: Prisma.TransactionClient, userId: string, courseIds: string[], reason: string, actorId: string | null) {
  if (courseIds.length === 0) return;
  const certs = await tx.certificate.findMany({ where: { userId, courseId: { in: courseIds }, revokedAt: null }, select: { id: true } });
  for (const c of certs) {
    await tx.certificate.update({ where: { id: c.id }, data: { revokedAt: new Date(), revokeReason: reason } });
    await audit({ actorId, action: "certificate.revoked", entityType: "Certificate", entityId: c.id, after: { reason } }, tx);
  }
}

/** Certificates for the dashboard; issues any that are earned but missing (e.g. access restored). */
export async function certificatesForCourses(userId: string, completedCourseIds: string[]): Promise<Map<string, IssuedCertificate>> {
  const out = new Map<string, IssuedCertificate>();
  for (const courseId of completedCourseIds) {
    const cert = await ensureCertificate(userId, courseId);
    if (cert) out.set(courseId, cert);
  }
  return out;
}

/** Public view of a certificate for its verification page. */
export async function getCertificate(id: string) {
  if (!/^[a-z0-9]{20,40}$/i.test(id)) return null;
  return db.certificate.findUnique({
    where: { id },
    select: { id: true, serial: true, recipientName: true, courseTitle: true, issuedAt: true, revokedAt: true, course: { select: { slug: true, status: true } } },
  });
}
