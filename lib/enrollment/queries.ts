import { cardSelect, toCard, type CourseCard } from "@/lib/catalog/queries";
import { db } from "@/lib/db";

/** The viewer's enrollment for one course, if any (any status). */
export async function getEnrollment(userId: string, courseId: string) {
  return db.enrollment.findUnique({
    where: { userId_courseId: { userId, courseId } },
    select: { id: true, status: true, grantedAt: true, revokeKind: true },
  });
}

export interface OwnedCourse extends CourseCard {
  grantedAt: Date;
}

/**
 * Courses the user can learn. Unlike the public catalog this ignores the course's
 * own status: owners keep access when a course is unpublished or archived (PRD §13.9).
 * Only published lessons are counted.
 */
export async function getOwnedCourses(userId: string): Promise<OwnedCourse[]> {
  const rows = await db.enrollment.findMany({
    where: { userId, status: "ACTIVE" },
    orderBy: { grantedAt: "desc" },
    select: { grantedAt: true, course: { select: cardSelect } },
  });
  return rows.map((r) => ({ ...toCard(r.course), grantedAt: r.grantedAt }));
}
