import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  deleteStoredFile,
  isSafeStorageKey,
  MAX_RESOURCE_BYTES,
  putStoredFile,
  RESOURCE_TYPES,
  safeUploadName,
  type StorageConfig,
} from "@/lib/storage/bunny-storage";
import { isValidVideoId } from "@/lib/video/bunny";
import { fetchVideoInfo, type StreamApiConfig } from "@/lib/video/bunny-api";
import { fail, invalid, ok, withKnownDbErrors, type AdminResult } from "./result";

/**
 * Curriculum administration: Course → Modules → Lessons → Video and resources (PRD §9).
 * Published content students may have progress on is never deleted, only
 * unpublished, so progress and history stay intact (PRD §13.7).
 */

const title = z.string().trim().min(2, "Enter a title.").max(200, "Use at most 200 characters.");
const optional = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v));

export const moduleSchema = z.object({ title, description: optional(2000) });

export const lessonSchema = z.object({
  title,
  description: optional(10_000),
  notes: optional(50_000),
  isPreview: z.union([z.literal("on"), z.literal("true"), z.literal(""), z.undefined()]).transform((v) => v === "on" || v === "true"),
  durationMinutes: z.union([z.literal("").transform(() => null), z.coerce.number().min(0.1).max(1000)]),
});

/** New sort order for a list after moving one item up or down. Pure, for testing. */
export function reorder(ids: string[], id: string, direction: "up" | "down"): string[] {
  const i = ids.indexOf(id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const out = [...ids];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

async function writeOrder(tx: Prisma.TransactionClient, model: "module" | "lesson", ids: string[]) {
  for (const [i, id] of ids.entries()) {
    if (model === "module") await tx.module.update({ where: { id }, data: { sortOrder: i + 1 } });
    else await tx.lesson.update({ where: { id }, data: { sortOrder: i + 1 } });
  }
}

// ───────────── Modules ─────────────

export async function addModule(actorId: string, courseId: string, input: unknown): Promise<AdminResult> {
  const parsed = moduleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (!(await db.course.findUnique({ where: { id: courseId }, select: { id: true } }))) return fail("Course not found.");
  const last = await db.module.aggregate({ where: { courseId }, _max: { sortOrder: true } });
  const m = await db.module.create({ data: { courseId, ...parsed.data, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
  await audit({ actorId, action: "module.created", entityType: "Module", entityId: m.id, after: { courseId, title: m.title } });
  return ok("Module added.");
}

export async function updateModule(actorId: string, moduleId: string, input: unknown): Promise<AdminResult> {
  const parsed = moduleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (!(await db.module.findUnique({ where: { id: moduleId }, select: { id: true } }))) return fail("Module not found.");
  await db.module.update({ where: { id: moduleId }, data: parsed.data });
  await audit({ actorId, action: "module.updated", entityType: "Module", entityId: moduleId, after: parsed.data });
  return ok("Module saved.");
}

export async function moveModule(actorId: string, moduleId: string, direction: "up" | "down"): Promise<AdminResult> {
  const m = await db.module.findUnique({ where: { id: moduleId }, select: { courseId: true } });
  if (!m) return fail("Module not found.");
  await db.$transaction(async (tx) => {
    const siblings = await tx.module.findMany({ where: { courseId: m.courseId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true } });
    await writeOrder(tx, "module", reorder(siblings.map((s) => s.id), moduleId, direction));
    await audit({ actorId, action: "module.reordered", entityType: "Module", entityId: moduleId, after: { direction } }, tx);
  });
  return ok();
}

export async function deleteModule(actorId: string, moduleId: string): Promise<AdminResult> {
  // Checks and delete in one transaction; the foreign keys (onDelete: Restrict) still refuse
  // the delete if a student records progress in the gap, which becomes a form error below.
  return withKnownDbErrors(
    () =>
      db.$transaction(async (tx): Promise<AdminResult> => {
        const lessons = await tx.lesson.findMany({
          where: { moduleId },
          select: { id: true, status: true, _count: { select: { progress: true, resources: true } } },
        });
        if (lessons.some((l) => l.status === "PUBLISHED")) return fail("Unpublish or move the module's published lessons first.");
        if (lessons.some((l) => l._count.progress > 0)) return fail("Students have progress in this module's lessons. Unpublish them instead of deleting.");
        if (lessons.some((l) => l._count.resources > 0)) return fail("Remove the lessons' downloads first.");
        await tx.courseProgress.updateMany({ where: { lastLessonId: { in: lessons.map((l) => l.id) } }, data: { lastLessonId: null } });
        await tx.lesson.deleteMany({ where: { moduleId } });
        await tx.module.delete({ where: { id: moduleId } });
        await audit({ actorId, action: "module.deleted", entityType: "Module", entityId: moduleId, after: { lessonsDeleted: lessons.length } }, tx);
        return ok("Module deleted.");
      }),
    {
      P2003: fail("A student just opened one of these lessons. Unpublish them instead of deleting."),
      P2025: fail("Module not found. It may already be deleted."),
    },
  );
}

// ───────────── Lessons ─────────────

export async function addLesson(actorId: string, moduleId: string, input: unknown): Promise<AdminResult<{ id: string }>> {
  const parsed = z.object({ title }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (!(await db.module.findUnique({ where: { id: moduleId }, select: { id: true } }))) return fail("Module not found.");
  const last = await db.lesson.aggregate({ where: { moduleId }, _max: { sortOrder: true } });
  const lesson = await db.lesson.create({ data: { moduleId, title: parsed.data.title, sortOrder: (last._max.sortOrder ?? 0) + 1, status: "DRAFT" } });
  await audit({ actorId, action: "lesson.created", entityType: "Lesson", entityId: lesson.id, after: { moduleId, title: lesson.title } });
  return ok("Lesson added as a draft.", { id: lesson.id });
}

export async function updateLesson(actorId: string, lessonId: string, input: unknown): Promise<AdminResult> {
  const parsed = lessonSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (!(await db.lesson.findUnique({ where: { id: lessonId }, select: { id: true } }))) return fail("Lesson not found.");
  const { durationMinutes, ...rest } = parsed.data;
  await db.lesson.update({ where: { id: lessonId }, data: { ...rest, durationSec: durationMinutes === null ? null : Math.round(durationMinutes * 60) } });
  await audit({ actorId, action: "lesson.updated", entityType: "Lesson", entityId: lessonId, after: { isPreview: rest.isPreview } });
  return ok("Lesson saved.");
}

export async function setLessonStatus(actorId: string, lessonId: string, status: "PUBLISHED" | "DRAFT"): Promise<AdminResult> {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId }, select: { status: true, title: true, module: { select: { courseId: true } } } });
  if (!lesson) return fail("Lesson not found.");
  if (lesson.status === status) return ok();
  const courseId = lesson.module.courseId;
  const blocked = await db.$transaction(async (tx) => {
    // Lock the course so two admins can't each unpublish one of its last two lessons.
    const [course] = await tx.$queryRaw<{ status: string }[]>`SELECT "status" FROM "Course" WHERE "id" = ${courseId} FOR UPDATE`;
    if (status === "DRAFT" && course?.status === "PUBLISHED") {
      const others = await tx.lesson.count({ where: { status: "PUBLISHED", id: { not: lessonId }, module: { courseId } } });
      // Buyers of a live course must get something: keep at least one lesson published.
      if (others === 0) return true;
    }
    await tx.lesson.update({ where: { id: lessonId }, data: { status } });
    await audit({ actorId, action: status === "PUBLISHED" ? "lesson.published" : "lesson.unpublished", entityType: "Lesson", entityId: lessonId }, tx);
    return false;
  });
  if (blocked) return fail("This is the course's only published lesson. Unpublish the course first, or publish another lesson.");
  return ok(
    status === "PUBLISHED"
      ? "Lesson published. Students who own the course can watch it now."
      : "Lesson unpublished. Students' progress on it is kept and returns if you publish it again.",
  );
}

export async function moveLesson(actorId: string, lessonId: string, direction: "up" | "down"): Promise<AdminResult> {
  const l = await db.lesson.findUnique({ where: { id: lessonId }, select: { moduleId: true } });
  if (!l) return fail("Lesson not found.");
  await db.$transaction(async (tx) => {
    const siblings = await tx.lesson.findMany({ where: { moduleId: l.moduleId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true } });
    await writeOrder(tx, "lesson", reorder(siblings.map((s) => s.id), lessonId, direction));
    await audit({ actorId, action: "lesson.reordered", entityType: "Lesson", entityId: lessonId, after: { direction } }, tx);
  });
  return ok();
}

export async function deleteLesson(actorId: string, lessonId: string): Promise<AdminResult> {
  return withKnownDbErrors(
    () =>
      db.$transaction(async (tx): Promise<AdminResult> => {
        const lesson = await tx.lesson.findUnique({ where: { id: lessonId }, select: { status: true, _count: { select: { progress: true, resources: true } } } });
        if (!lesson) return fail("Lesson not found.");
        if (lesson.status === "PUBLISHED") return fail("Unpublish the lesson before deleting it.");
        if (lesson._count.progress > 0) return fail("Students have progress on this lesson. Keep it unpublished instead of deleting it.");
        if (lesson._count.resources > 0) return fail("Remove the lesson's downloads first.");
        await tx.courseProgress.updateMany({ where: { lastLessonId: lessonId }, data: { lastLessonId: null } });
        await tx.lesson.delete({ where: { id: lessonId } });
        await audit({ actorId, action: "lesson.deleted", entityType: "Lesson", entityId: lessonId }, tx);
        return ok("Lesson deleted.");
      }),
    {
      P2003: fail("A student just opened this lesson. Keep it unpublished instead of deleting it."),
      P2025: fail("Lesson not found. It may already be deleted."),
    },
  );
}

// ───────────── Video references ─────────────

/**
 * Link a Bunny video to a lesson (or unlink with an empty id). With API access the
 * video's real status, length and captions are read from Bunny; without it the
 * video is assumed ready and can be re-checked later.
 */
export async function setLessonVideo(
  actorId: string,
  lessonId: string,
  rawVideoId: string,
  api: StreamApiConfig | null,
  doFetch: typeof fetch = fetch,
): Promise<AdminResult> {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId }, select: { durationSec: true, videoAssetId: true } });
  if (!lesson) return fail("Lesson not found.");
  const videoId = rawVideoId.trim().toLowerCase();

  if (videoId === "") {
    await db.lesson.update({ where: { id: lessonId }, data: { videoAssetId: null } });
    await audit({ actorId, action: "lesson.video_removed", entityType: "Lesson", entityId: lessonId });
    return ok("Video removed from the lesson.");
  }
  if (!isValidVideoId(videoId)) return fail("Please fix the highlighted fields.", { videoId: "Paste the video's GUID from Bunny, e.g. 3f2a1c4e-…" });

  let info: Awaited<ReturnType<typeof fetchVideoInfo>> | null = null;
  if (api) {
    try {
      info = await fetchVideoInfo(api, videoId, doFetch);
    } catch (err) {
      return fail("Please fix the highlighted fields.", { videoId: err instanceof Error ? err.message : "Couldn't reach Bunny." });
    }
  }
  const data = {
    status: info?.status ?? "READY",
    durationSec: info?.lengthSec ?? null,
    captionsAvailable: info?.captionsAvailable ?? false,
  } as const;
  const asset = await db.videoAsset.upsert({
    where: { provider_providerVideoId: { provider: "bunny", providerVideoId: videoId } },
    create: { provider: "bunny", providerVideoId: videoId, ...data },
    update: data,
  });
  await db.lesson.update({
    where: { id: lessonId },
    data: { videoAssetId: asset.id, ...(lesson.durationSec == null && data.durationSec ? { durationSec: data.durationSec } : {}) },
  });
  await audit({ actorId, action: "lesson.video_set", entityType: "Lesson", entityId: lessonId, after: { videoId, status: data.status, verified: Boolean(info) } });
  const note = !info
    ? " Bunny API access isn't configured, so the status couldn't be checked."
    : data.status === "READY"
      ? ""
      : data.status === "PROCESSING"
        ? " Bunny is still processing it; use “Re-check” later."
        : " Bunny reports this video failed to process.";
  return ok(`Video linked.${note}`);
}

/** Re-read a linked video's status from Bunny. */
export async function refreshLessonVideo(actorId: string, lessonId: string, api: StreamApiConfig | null, doFetch: typeof fetch = fetch): Promise<AdminResult> {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId }, select: { videoAsset: { select: { providerVideoId: true } } } });
  if (!lesson?.videoAsset) return fail("This lesson has no video.");
  if (!api) return fail("Bunny API access isn't configured (BUNNY_STREAM_API_KEY).");
  return setLessonVideo(actorId, lessonId, lesson.videoAsset.providerVideoId, api, doFetch);
}

// ───────────── Resources ─────────────

export interface UploadedFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export async function addResource(
  actorId: string,
  target: { lessonId: string } | { courseId: string },
  input: { title: string; file: UploadedFile | null },
  storage: StorageConfig | null,
  doFetch: typeof fetch = fetch,
): Promise<AdminResult> {
  if (!storage) return fail("File storage isn't configured (BUNNY_STORAGE_ZONE / BUNNY_STORAGE_API_KEY).");
  const t = z.string().trim().min(2, "Enter a title.").max(160).safeParse(input.title);
  if (!t.success) return invalid(t.error);
  const file = input.file;
  if (!file || file.size === 0) return fail("Choose a file to upload.");
  if (file.size > MAX_RESOURCE_BYTES) return fail(`Files can be at most ${MAX_RESOURCE_BYTES / 1024 / 1024} MB.`);
  const name = safeUploadName(file.name);
  if (!name) return fail(`Allowed file types: ${Object.keys(RESOURCE_TYPES).join(", ")}.`);

  const course =
    "lessonId" in target
      ? await db.course.findFirst({ where: { modules: { some: { lessons: { some: { id: target.lessonId } } } } }, select: { id: true, slug: true } })
      : await db.course.findUnique({ where: { id: target.courseId }, select: { id: true, slug: true } });
  if (!course) return fail("Lesson or course not found.");

  const key = `courses/${course.slug}/${"lessonId" in target ? target.lessonId : "course"}/${randomBytes(6).toString("hex")}-${name.base}.${name.ext}`;
  if (!isSafeStorageKey(key)) return fail("That file name can't be stored.");
  try {
    await putStoredFile(storage, key, await file.arrayBuffer(), doFetch);
  } catch (err) {
    console.error("admin: resource upload failed", err);
    return fail("Upload to storage failed. Please try again.");
  }
  const last = await db.resource.aggregate({ where: target, _max: { sortOrder: true } });
  const resource = await db.resource.create({
    data: { ...target, title: t.data, storageKey: key, sizeBytes: file.size, mimeType: RESOURCE_TYPES[name.ext]!, sortOrder: (last._max.sortOrder ?? 0) + 1 },
  });
  await audit({ actorId, action: "resource.added", entityType: "Resource", entityId: resource.id, after: { ...target, title: t.data, sizeBytes: file.size } });
  return ok("File uploaded.");
}

export async function removeResource(actorId: string, resourceId: string, storage: StorageConfig | null, doFetch: typeof fetch = fetch): Promise<AdminResult> {
  const r = await db.resource.findUnique({ where: { id: resourceId } });
  if (!r) return fail("File not found.");
  await db.resource.delete({ where: { id: resourceId } });
  await audit({ actorId, action: "resource.removed", entityType: "Resource", entityId: resourceId, before: { title: r.title, storageKey: r.storageKey } });
  if (storage) {
    try {
      await deleteStoredFile(storage, r.storageKey, doFetch);
    } catch (err) {
      // The record is gone (students can no longer download it); the stored file can be cleaned up later.
      console.error("admin: storage delete failed", err);
      return ok("File removed from the lesson. It couldn't be deleted from storage; remove it there manually.");
    }
  }
  return ok("File removed.");
}
