import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminForm } from "@/components/admin/AdminForm";
import { Checkbox, TextArea, TextField } from "@/components/admin/Fields";
import {
  addResourceAction,
  deleteLessonAction,
  removeResourceAction,
  setLessonStatusAction,
  setLessonVideoAction,
  updateLessonAction,
} from "@/lib/admin/actions";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatDuration } from "@/lib/format";
import { storageConfigFromEnv } from "@/lib/storage/bunny-storage";
import { streamApiConfigFromEnv } from "@/lib/video/bunny-api";

type Params = Promise<{ id: string; lessonId: string }>;

export default async function AdminLessonPage({ params }: { params: Params }) {
  await requireAdmin();
  const { id, lessonId } = await params;
  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, module: { courseId: id } },
    include: {
      module: { select: { title: true, course: { select: { id: true, title: true, slug: true } } } },
      videoAsset: true,
      resources: { orderBy: { sortOrder: "asc" } },
      _count: { select: { progress: true } },
    },
  });
  if (!lesson) notFound();
  const course = lesson.module.course;
  const apiReady = Boolean(streamApiConfigFromEnv());
  const storageReady = Boolean(storageConfigFromEnv());

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          <li>
            <Link href="/admin/courses">Courses</Link>
          </li>
          <li>
            <Link href={`/admin/courses/${course.id}`}>{course.title}</Link>
          </li>
          <li aria-current="page">{lesson.title}</li>
        </ol>
      </nav>
      <div className="admin-head">
        <h1>{lesson.title}</h1>
        <span className={lesson.status === "PUBLISHED" ? "badge green" : "badge yellow"}>{lesson.status.toLowerCase()}</span>
      </div>

      <section className="card admin-status">
        <p>
          Module: {lesson.module.title} · {lesson._count.progress} student{lesson._count.progress === 1 ? " has" : "s have"} progress on this lesson ·{" "}
          <Link href={`/learn/${course.slug}/${lesson.id}`}>Open in player</Link>
        </p>
        <div className="admin-actions-row">
          {lesson.status === "PUBLISHED" ? (
            <AdminForm action={setLessonStatusAction} submitLabel="Unpublish" hidden={{ lessonId: lesson.id, status: "DRAFT" }} variant="outline" confirm="Hide this lesson from students? Their progress is kept." inline />
          ) : (
            <AdminForm action={setLessonStatusAction} submitLabel="Publish lesson" hidden={{ lessonId: lesson.id, status: "PUBLISHED" }} inline />
          )}
        </div>
      </section>

      <section className="card admin-section" aria-labelledby="lesson-h">
        <h2 id="lesson-h" className="admin-h2">
          Lesson
        </h2>
        <AdminForm action={updateLessonAction} submitLabel="Save lesson" hidden={{ lessonId: lesson.id }} guardUnsaved>
          <TextField label="Title" name="title" defaultValue={lesson.title} required maxLength={200} />
          <TextArea label="Description" name="description" defaultValue={lesson.description ?? ""} rows={4} />
          <TextArea label="Lesson notes (owners only)" name="notes" defaultValue={lesson.notes ?? ""} rows={8} hint="Blank lines separate paragraphs." />
          <div className="admin-row">
            <TextField
              label="Duration (minutes)"
              name="durationMinutes"
              type="number"
              step="0.1"
              min={0}
              defaultValue={lesson.durationSec ? Math.round((lesson.durationSec / 60) * 10) / 10 : ""}
              hint="Filled from Bunny when the video is linked."
            />
            <Checkbox label="Free preview (anyone can watch this lesson)" name="isPreview" defaultChecked={lesson.isPreview} />
          </div>
        </AdminForm>
      </section>

      <section className="card admin-section" aria-labelledby="video-h">
        <h2 id="video-h" className="admin-h2">
          Video
        </h2>
        {lesson.videoAsset ? (
          <p>
            Linked: <code>{lesson.videoAsset.providerVideoId}</code> · status <strong>{lesson.videoAsset.status.toLowerCase()}</strong>
            {lesson.videoAsset.durationSec ? ` · ${formatDuration(lesson.videoAsset.durationSec)}` : ""}
            {lesson.videoAsset.captionsAvailable ? " · captions" : ""}
          </p>
        ) : (
          <p className="muted">No video linked. Upload the video in the Bunny Stream library, then paste its video ID here.</p>
        )}
        <AdminForm action={setLessonVideoAction} submitLabel={lesson.videoAsset ? "Change video" : "Link video"} hidden={{ lessonId: lesson.id }} inline>
          <TextField label="Bunny video ID" name="videoId" defaultValue={lesson.videoAsset?.providerVideoId ?? ""} placeholder="3f2a1c4e-0000-0000-0000-000000000000" hint="Leave empty and save to remove the video." />
        </AdminForm>
        {lesson.videoAsset && apiReady && (
          <AdminForm action={setLessonVideoAction} submitLabel="Re-check with Bunny" hidden={{ lessonId: lesson.id, intent: "refresh" }} variant="outline" inline />
        )}
        {!apiReady && <p className="muted">Bunny API access isn&apos;t configured, so video status and length can&apos;t be checked automatically.</p>}
      </section>

      <section className="card admin-section" aria-labelledby="res-h">
        <h2 id="res-h" className="admin-h2">
          Downloads
        </h2>
        <ul className="resource-list">
          {lesson.resources.map((r) => (
            <li key={r.id} className="admin-inline-item">
              {r.title} <small className="muted">({r.mimeType ?? "file"})</small>
              <AdminForm action={removeResourceAction} submitLabel="Remove" hidden={{ resourceId: r.id, courseId: course.id }} variant="danger" confirm="Remove this download for all students?" inline />
            </li>
          ))}
        </ul>
        {storageReady ? (
          <AdminForm action={addResourceAction} submitLabel="Upload" hidden={{ lessonId: lesson.id }} encType="multipart/form-data" inline>
            <TextField label="Title" name="title" required />
            <TextField label="File (max 50 MB)" name="file" type="file" required />
          </AdminForm>
        ) : (
          <p className="muted">File storage isn&apos;t configured (BUNNY_STORAGE_ZONE / BUNNY_STORAGE_API_KEY).</p>
        )}
      </section>

      {lesson.status !== "PUBLISHED" && lesson._count.progress === 0 && lesson.resources.length === 0 && (
        <section className="card admin-section danger-zone">
          <h2 className="admin-h2">Delete lesson</h2>
          <AdminForm action={deleteLessonAction} submitLabel="Delete lesson" hidden={{ lessonId: lesson.id }} variant="danger" confirm="Permanently delete this draft lesson?" />
        </section>
      )}
    </>
  );
}
