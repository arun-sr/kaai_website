import type { CourseStatus, LessonStatus } from "@/generated/prisma/client";
import { isAdminRole, type CurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { canAccessLesson, type LessonAccess } from "@/lib/enrollment/access";
import { signedEmbedUrl, streamConfigFromEnv, type StreamConfig } from "@/lib/video/bunny";
import { courseProgressPercent } from "./progress";
import { lockedLessons, nextRequiredLesson } from "./sequence";

/**
 * Everything the course player needs for one lesson, decided on the server for
 * the current viewer. The lesson must belong to the course in the URL, so
 * changing an id can never reach another course's content (PRD §12).
 */

export type Playback =
  | { kind: "ready"; embedUrl: string }
  | { kind: "none" } // a reading/notes-only lesson
  | { kind: "processing" }
  | { kind: "unavailable" }
  | { kind: "not_configured" };

export interface SidebarLesson {
  id: string;
  title: string;
  durationSec: number | null;
  isPreview: boolean;
  isDraft: boolean;
  completed: boolean;
  /** Whether this viewer may open it. */
  open: boolean;
}

export interface LessonView {
  course: { id: string; slug: string; title: string; status: CourseStatus };
  lesson: {
    id: string;
    title: string;
    description: string | null;
    notes: string | null;
    durationSec: number | null;
    isPreview: boolean;
    status: LessonStatus;
    captionsAvailable: boolean;
  };
  access: LessonAccess;
  isOwner: boolean;
  modules: { id: string; title: string; lessons: SidebarLesson[] }[];
  prev: SidebarLesson | null;
  next: SidebarLesson | null;
  /** Only for owners. */
  progress: { percent: number; completed: boolean; positionSec: number } | null;
  /** Lessons open in order: students finish each one before the next unlocks. */
  lessonsInOrder: boolean;
  /** For a lesson locked by the order rule: the lesson to finish first. */
  nextRequired: { id: string; title: string } | null;
  /** Whether the owner may mark this lesson complete by hand (video lessons in ordered courses complete by watching). */
  manualCompletion: boolean;
  playback: Playback;
  resources: { id: string; title: string; sizeBytes: number | null; mimeType: string | null }[];
}

export async function getLessonView(
  courseSlug: string,
  lessonId: string,
  viewer: CurrentUser | null,
  opts: { stream?: StreamConfig | null; now?: Date } = {},
): Promise<LessonView | null> {
  const isAdmin = viewer ? isAdminRole(viewer.role) : false;
  const course = await db.course.findUnique({
    where: { slug: courseSlug },
    select: {
      id: true,
      slug: true,
      title: true,
      status: true,
      lessonsInOrder: true,
      modules: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          title: true,
          lessons: {
            ...(isAdmin ? {} : { where: { status: "PUBLISHED" } }),
            orderBy: { sortOrder: "asc" },
            select: { id: true, title: true, durationSec: true, isPreview: true, status: true },
          },
        },
      },
    },
  });
  if (!course) return null;

  const enrollment = viewer
    ? await db.enrollment.findUnique({ where: { userId_courseId: { userId: viewer.id, courseId: course.id } }, select: { status: true } })
    : null;
  const isOwner = enrollment?.status === "ACTIVE";

  // Only published courses are open to visitors. Draft, unpublished and archived ones are
  // visible only to admins and to students who own them (owners keep access by policy).
  if (course.status !== "PUBLISHED" && !isAdmin && !isOwner) return null;

  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, module: { courseId: course.id } },
    select: {
      id: true,
      title: true,
      description: true,
      notes: true,
      durationSec: true,
      isPreview: true,
      status: true,
      videoAsset: { select: { provider: true, providerVideoId: true, status: true, durationSec: true, captionsAvailable: true } },
    },
  });
  if (!lesson) return null;
  if (lesson.status !== "PUBLISHED" && !isAdmin) return null;

  const allLessonIds = course.modules.flatMap((m) => m.lessons.map((l) => l.id));
  const done = isOwner
    ? await db.lessonProgress.findMany({ where: { userId: viewer!.id, lessonId: { in: allLessonIds } }, select: { lessonId: true, completedAt: true, positionSec: true } })
    : [];
  const completedIds = new Set(done.filter((d) => d.completedAt).map((d) => d.lessonId));

  // The order rule applies to students who own the course; admins see everything.
  const orderedLessons = course.modules.flatMap((m) => m.lessons.filter((l) => l.status === "PUBLISHED"));
  const locked = isOwner && !isAdmin ? lockedLessons(orderedLessons, completedIds, course.lessonsInOrder) : new Set<string>();
  const access = canAccessLesson({ course, lesson, enrollment, isAdmin, lockedInOrder: locked.has(lesson.id) });
  const requiredId = locked.has(lesson.id) ? nextRequiredLesson(orderedLessons, completedIds) : null;
  const required = requiredId ? orderedLessons.find((l) => l.id === requiredId) : undefined;

  const modules = course.modules
    .map((m) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        durationSec: l.durationSec,
        isPreview: l.isPreview,
        isDraft: l.status !== "PUBLISHED",
        completed: completedIds.has(l.id),
        open: canAccessLesson({ course, lesson: l, enrollment, isAdmin, lockedInOrder: locked.has(l.id) }).allowed,
      })),
    }))
    .filter((m) => m.lessons.length > 0);

  const flat = modules.flatMap((m) => m.lessons);
  const index = flat.findIndex((l) => l.id === lesson.id);
  const publishedIds = flat.filter((l) => !l.isDraft).map((l) => l.id);
  const mine = done.find((d) => d.lessonId === lesson.id);

  let playback: Playback = { kind: "none" };
  let resources: LessonView["resources"] = [];
  if (access.allowed) {
    const v = lesson.videoAsset;
    const stream = opts.stream === undefined ? streamConfigFromEnv() : opts.stream;
    if (v) {
      if (v.status === "PROCESSING") playback = { kind: "processing" };
      else if (v.status !== "READY" || v.provider !== "bunny") playback = { kind: "unavailable" };
      else if (!stream) playback = { kind: "not_configured" };
      else {
        try {
          playback = { kind: "ready", embedUrl: signedEmbedUrl(stream, v.providerVideoId, opts.now) };
        } catch {
          playback = { kind: "unavailable" };
        }
      }
    }
    // Downloads are for owners (and admins); previews show the video only.
    if (isOwner || isAdmin) {
      resources = await db.resource.findMany({ where: { lessonId: lesson.id }, orderBy: { sortOrder: "asc" }, select: { id: true, title: true, sizeBytes: true, mimeType: true } });
    }
  }

  return {
    course: { id: course.id, slug: course.slug, title: course.title, status: course.status },
    lesson: {
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      notes: access.allowed ? lesson.notes : null,
      durationSec: lesson.durationSec ?? lesson.videoAsset?.durationSec ?? null,
      isPreview: lesson.isPreview,
      status: lesson.status,
      captionsAvailable: lesson.videoAsset?.captionsAvailable ?? false,
    },
    access,
    isOwner,
    modules,
    prev: index > 0 ? flat[index - 1]! : null,
    next: index >= 0 && index < flat.length - 1 ? flat[index + 1]! : null,
    progress: isOwner
      ? { percent: courseProgressPercent(publishedIds, completedIds), completed: completedIds.has(lesson.id), positionSec: mine?.positionSec ?? 0 }
      : null,
    lessonsInOrder: course.lessonsInOrder,
    nextRequired: required ? { id: required.id, title: required.title } : null,
    manualCompletion: !course.lessonsInOrder || !hasTimedVideo(lesson),
    playback,
    resources,
  };
}

/** A lesson whose video has a known length, so watching it can be measured. */
function hasTimedVideo(lesson: { durationSec: number | null; videoAsset: { status: string; durationSec: number | null } | null }): boolean {
  if (!lesson.videoAsset || lesson.videoAsset.status !== "READY") return false;
  const duration = lesson.durationSec ?? lesson.videoAsset.durationSec;
  return Boolean(duration && duration > 0);
}

/** Where "/learn/<course>" should send an owner: the last lesson they opened, or the first. */
export async function resumeLessonId(userId: string, courseSlug: string): Promise<{ courseId: string; lessonId: string | null } | null> {
  const course = await db.course.findUnique({ where: { slug: courseSlug }, select: { id: true } });
  if (!course) return null;
  const owned = await db.enrollment.findUnique({ where: { userId_courseId: { userId, courseId: course.id } }, select: { status: true } });
  if (owned?.status !== "ACTIVE") return null;
  const cp = await db.courseProgress.findUnique({ where: { userId_courseId: { userId, courseId: course.id } }, select: { lastLessonId: true } });
  if (cp?.lastLessonId) {
    const stillVisible = await db.lesson.count({ where: { id: cp.lastLessonId, status: "PUBLISHED", module: { courseId: course.id } } });
    if (stillVisible) return { courseId: course.id, lessonId: cp.lastLessonId };
  }
  const first = await db.lesson.findFirst({
    where: { status: "PUBLISHED", module: { courseId: course.id } },
    orderBy: [{ module: { sortOrder: "asc" } }, { sortOrder: "asc" }],
    select: { id: true },
  });
  return { courseId: course.id, lessonId: first?.id ?? null };
}
