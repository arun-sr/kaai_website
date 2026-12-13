import { db } from "@/lib/db";

/**
 * "Lessons unlock in order" (Course.lessonsInOrder).
 *
 * In an ordered course, a student can open every lesson up to and including the first one
 * they haven't completed; everything after it stays locked. Free previews are never locked,
 * because anyone may watch them anyway. Admins are never locked out.
 */

export interface OrderedLesson {
  id: string;
  isPreview: boolean;
}

/** Ids of the lessons that are locked, given lessons in course order and the completed ids. */
export function lockedLessons(ordered: readonly OrderedLesson[], completed: ReadonlySet<string>, lessonsInOrder: boolean): Set<string> {
  const locked = new Set<string>();
  if (!lessonsInOrder) return locked;
  const firstOpen = ordered.findIndex((l) => !completed.has(l.id));
  if (firstOpen < 0) return locked;
  for (const l of ordered.slice(firstOpen + 1)) {
    if (!l.isPreview) locked.add(l.id);
  }
  return locked;
}

/** The lesson the student has to finish next, or null when nothing is locked. */
export function nextRequiredLesson(ordered: readonly OrderedLesson[], completed: ReadonlySet<string>): string | null {
  return ordered.find((l) => !completed.has(l.id))?.id ?? null;
}

/** Published lessons of a course in the order students take them. */
export async function orderedPublishedLessons(courseId: string): Promise<OrderedLesson[]> {
  return db.lesson.findMany({
    where: { status: "PUBLISHED", module: { courseId } },
    orderBy: [{ module: { sortOrder: "asc" } }, { sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, isPreview: true },
  });
}

/** Whether this lesson is locked for this student by the course's order rule. */
export async function isLessonLocked(userId: string, courseId: string, lessonId: string): Promise<boolean> {
  const course = await db.course.findUnique({ where: { id: courseId }, select: { lessonsInOrder: true } });
  if (!course?.lessonsInOrder) return false;
  const ordered = await orderedPublishedLessons(courseId);
  const done = await db.lessonProgress.findMany({
    where: { userId, lessonId: { in: ordered.map((l) => l.id) }, completedAt: { not: null } },
    select: { lessonId: true },
  });
  return lockedLessons(ordered, new Set(done.map((d) => d.lessonId)), true).has(lessonId);
}
