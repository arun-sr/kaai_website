import { isAdminRole, userFromHeaders } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { isLessonLocked } from "@/lib/learning/sequence";
import { downloadFilename, fetchStoredFile, storageConfigFromEnv } from "@/lib/storage/bunny-storage";

export const dynamic = "force-dynamic";

/**
 * Download a lesson or course resource. Only students who own the course (and admins)
 * may download; the file is streamed from private storage, never exposed by URL.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await userFromHeaders(request.headers);
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });

  const resource = await db.resource.findUnique({
    where: { id },
    select: {
      title: true,
      storageKey: true,
      mimeType: true,
      courseId: true,
      lessonId: true,
      lesson: { select: { status: true, module: { select: { courseId: true } } } },
    },
  });
  const courseId = resource?.courseId ?? resource?.lesson?.module.courseId;
  if (!resource || !courseId) return Response.json({ error: "not found" }, { status: 404 });

  if (!isAdminRole(user.role)) {
    const enrollment = await db.enrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId } }, select: { status: true } });
    // Same answer for "doesn't exist" and "not yours", so ids can't be probed.
    if (enrollment?.status !== "ACTIVE" || (resource.lesson && resource.lesson.status !== "PUBLISHED")) {
      return Response.json({ error: "not found" }, { status: 404 });
    }
    // A lesson's downloads open with the lesson itself in courses taken in order.
    if (resource.lessonId && (await isLessonLocked(user.id, courseId, resource.lessonId))) {
      return Response.json({ error: "not found" }, { status: 404 });
    }
  }

  const storage = storageConfigFromEnv();
  if (!storage) return Response.json({ error: "downloads are not configured" }, { status: 503 });

  let upstream: Response;
  try {
    upstream = await fetchStoredFile(storage, resource.storageKey);
  } catch (err) {
    console.error("resource download: storage request failed", err);
    return Response.json({ error: "download unavailable" }, { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    console.error(`resource download: storage returned ${upstream.status} for resource ${id}`);
    return Response.json({ error: "download unavailable" }, { status: 502 });
  }

  const filename = downloadFilename(resource.title, resource.storageKey);
  const headers = new Headers({
    "Content-Type": resource.mimeType ?? upstream.headers.get("content-type") ?? "application/octet-stream",
    "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const length = upstream.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(upstream.body, { status: 200, headers });
}
