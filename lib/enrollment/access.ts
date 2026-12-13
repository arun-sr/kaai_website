import type { CourseStatus, EnrollmentStatus, LessonStatus } from "@/generated/prisma/client";

export interface LessonAccessInput {
  course: { status: CourseStatus };
  lesson: { status: LessonStatus; isPreview: boolean };
  /** The viewer's enrollment for this course, or null for visitors and non-owners. */
  enrollment: { status: EnrollmentStatus } | null;
  isAdmin?: boolean;
  /** The course opens lessons in order and an earlier lesson isn't finished yet. */
  lockedInOrder?: boolean;
}

export type LessonAccess =
  | { allowed: true; reason: "admin" | "owner" | "preview" }
  | { allowed: false; reason: "lesson_unpublished" | "not_enrolled" | "revoked" | "locked" };

/**
 * The single rule deciding who may watch a lesson.
 *
 * - Owners keep access when the course is unpublished or archived (PRD §13.9):
 *   ownership is never revoked as a side effect of editing the course.
 * - Free previews only work while the course is publicly published.
 * - Draft lessons are visible to admins only (for previewing unpublished content).
 */
export function canAccessLesson({ course, lesson, enrollment, isAdmin = false, lockedInOrder = false }: LessonAccessInput): LessonAccess {
  if (isAdmin) return { allowed: true, reason: "admin" };
  if (lesson.status !== "PUBLISHED") return { allowed: false, reason: "lesson_unpublished" };
  if (enrollment?.status === "ACTIVE") return lockedInOrder ? { allowed: false, reason: "locked" } : { allowed: true, reason: "owner" };
  if (lesson.isPreview && course.status === "PUBLISHED") return { allowed: true, reason: "preview" };
  if (enrollment?.status === "REVOKED") return { allowed: false, reason: "revoked" };
  return { allowed: false, reason: "not_enrolled" };
}

/** Whether a course can be bought right now by this viewer. */
export function canPurchase(course: { status: CourseStatus }, enrollment: { status: EnrollmentStatus } | null): boolean {
  return course.status === "PUBLISHED" && enrollment?.status !== "ACTIVE";
}
