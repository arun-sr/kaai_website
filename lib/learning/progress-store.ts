import { db } from "@/lib/db";
import { courseProgressPercent, reachedCompletion } from "./progress";
import { ensureCertificate } from "./certificates";
import { isLessonLocked } from "./sequence";

/**
 * Learning progress persistence (PRD §12 "Learning progress").
 *  - One LessonProgress row per student and lesson (unique), so repeated requests
 *    never create duplicates.
 *  - Opening a lesson records "last viewed" only; it never marks completion.
 *  - A lesson completes when the student marks it, or when the reported position
 *    reaches 90% of the lesson's duration as stored on the server.
 */

/**
 * A published lesson the user is entitled to (active enrollment) and has unlocked, or null.
 * Locked lessons in an ordered course are refused, so progress can't be recorded on them.
 */
export async function ownedLesson(userId: string, lessonId: string) {
  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, status: "PUBLISHED", module: { course: { enrollments: { some: { userId, status: "ACTIVE" } } } } },
    select: {
      id: true,
      durationSec: true,
      videoAsset: { select: { durationSec: true, status: true } },
      module: { select: { courseId: true, course: { select: { lessonsInOrder: true } } } },
    },
  });
  if (!lesson) return null;
  const courseId = lesson.module.courseId;
  const lessonsInOrder = lesson.module.course.lessonsInOrder;
  if (lessonsInOrder && (await isLessonLocked(userId, courseId, lesson.id))) return null;
  const durationSec = lesson.durationSec ?? lesson.videoAsset?.durationSec ?? null;
  return {
    id: lesson.id,
    courseId,
    durationSec,
    lessonsInOrder,
    /** A ready video of known length: in ordered courses it completes by watching, not by a click. */
    timedVideo: lesson.videoAsset?.status === "READY" && Boolean(durationSec && durationSec > 0),
  };
}

/** Record that the student opened a lesson (for "Resume learning"). */
export async function touchLesson(userId: string, courseId: string, lessonId: string, now = new Date()) {
  await db.$transaction([
    db.lessonProgress.upsert({
      where: { userId_lessonId: { userId, lessonId } },
      create: { userId, lessonId, lastViewedAt: now },
      update: { lastViewedAt: now },
    }),
    db.courseProgress.upsert({
      where: { userId_courseId: { userId, courseId } },
      create: { userId, courseId, lastLessonId: lessonId, lastAccessedAt: now },
      update: { lastLessonId: lessonId, lastAccessedAt: now },
    }),
  ]);
}

async function publishedLessonIds(courseId: string): Promise<string[]> {
  const rows = await db.lesson.findMany({ where: { status: "PUBLISHED", module: { courseId } }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Stamp the course as completed the first time every published lesson is done. */
async function refreshCourseCompletion(userId: string, courseId: string, now: Date) {
  const ids = await publishedLessonIds(courseId);
  const done = await db.lessonProgress.findMany({ where: { userId, lessonId: { in: ids }, completedAt: { not: null } }, select: { lessonId: true } });
  if (ids.length > 0 && courseProgressPercent(ids, done.map((d) => d.lessonId)) === 100) {
    // Create the row if the course was never "opened"; keep the first completion time otherwise.
    await db.courseProgress.upsert({
      where: { userId_courseId: { userId, courseId } },
      create: { userId, courseId, completedAt: now, lastAccessedAt: now },
      update: {},
    });
    await db.courseProgress.updateMany({ where: { userId, courseId, completedAt: null }, data: { completedAt: now } });
    // A failed certificate must not fail saving progress; the dashboard issues it later.
    await ensureCertificate(userId, courseId, now).catch((err) => console.error("certificate: issue failed", err));
  }
}

/**
 * Save the playback position reported by the player. The duration used for
 * auto-completion comes from the database, never from the browser.
 */
export async function recordPosition(userId: string, lesson: { id: string; courseId: string; durationSec: number | null }, positionSec: number, now = new Date()) {
  const max = lesson.durationSec && lesson.durationSec > 0 ? lesson.durationSec : 24 * 3600;
  const position = Math.max(0, Math.min(Math.floor(positionSec), max));
  const completeNow = reachedCompletion(position, lesson.durationSec);
  const existing = await db.lessonProgress.findUnique({ where: { userId_lessonId: { userId, lessonId: lesson.id } }, select: { completedAt: true } });
  const completedAt = existing?.completedAt ?? (completeNow ? now : null);

  await db.lessonProgress.upsert({
    where: { userId_lessonId: { userId, lessonId: lesson.id } },
    create: { userId, lessonId: lesson.id, positionSec: position, lastViewedAt: now, completedAt },
    update: { positionSec: position, lastViewedAt: now, completedAt },
  });
  if (completedAt && !existing?.completedAt) await refreshCourseCompletion(userId, lesson.courseId, now);
  return { positionSec: position, completed: Boolean(completedAt) };
}

/** Mark a lesson complete or not complete. Idempotent: the first completion time is kept. */
export async function setLessonCompleted(userId: string, lesson: { id: string; courseId: string }, completed: boolean, now = new Date()) {
  const existing = await db.lessonProgress.findUnique({ where: { userId_lessonId: { userId, lessonId: lesson.id } }, select: { completedAt: true } });
  const completedAt = completed ? (existing?.completedAt ?? now) : null;
  await db.lessonProgress.upsert({
    where: { userId_lessonId: { userId, lessonId: lesson.id } },
    create: { userId, lessonId: lesson.id, completedAt, lastViewedAt: now },
    update: { completedAt },
  });
  if (completed) await refreshCourseCompletion(userId, lesson.courseId, now);
  return { completed };
}

export interface CourseProgressSummary {
  percent: number;
  completedLessons: number;
  totalLessons: number;
  lastLessonId: string | null;
  lastLessonTitle: string | null;
  lastAccessedAt: Date | null;
  completedAt: Date | null;
  firstLessonId: string | null;
}

/** Progress for several courses at once (dashboard). */
export async function progressForCourses(userId: string, courseIds: string[]): Promise<Map<string, CourseProgressSummary>> {
  if (courseIds.length === 0) return new Map();
  const [lessons, done, course] = await Promise.all([
    db.lesson.findMany({
      where: { status: "PUBLISHED", module: { courseId: { in: courseIds } } },
      select: { id: true, title: true, module: { select: { courseId: true, sortOrder: true } }, sortOrder: true },
      orderBy: [{ module: { sortOrder: "asc" } }, { sortOrder: "asc" }],
    }),
    db.lessonProgress.findMany({ where: { userId, completedAt: { not: null }, lesson: { module: { courseId: { in: courseIds } } } }, select: { lessonId: true } }),
    db.courseProgress.findMany({ where: { userId, courseId: { in: courseIds } } }),
  ]);
  const doneIds = new Set(done.map((d) => d.lessonId));
  const out = new Map<string, CourseProgressSummary>();
  for (const courseId of courseIds) {
    const own = lessons.filter((l) => l.module.courseId === courseId);
    const ids = own.map((l) => l.id);
    const cp = course.find((c) => c.courseId === courseId);
    const last = cp?.lastLessonId ? own.find((l) => l.id === cp.lastLessonId) : undefined;
    out.set(courseId, {
      percent: courseProgressPercent(ids, doneIds),
      completedLessons: ids.filter((id) => doneIds.has(id)).length,
      totalLessons: ids.length,
      lastLessonId: last?.id ?? null,
      lastLessonTitle: last?.title ?? null,
      lastAccessedAt: cp?.lastAccessedAt ?? null,
      completedAt: cp?.completedAt ?? null,
      firstLessonId: own[0]?.id ?? null,
    });
  }
  return out;
}
