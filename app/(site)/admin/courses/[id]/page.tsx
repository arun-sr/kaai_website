import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminForm } from "@/components/admin/AdminForm";
import { Checkbox, Select, TextArea, TextField, rupeesValue } from "@/components/admin/Fields";
import type { CourseStatus } from "@/generated/prisma/client";
import {
  addLessonAction,
  addModuleAction,
  addResourceAction,
  deleteCourseAction,
  deleteModuleAction,
  moveLessonAction,
  moveModuleAction,
  removeResourceAction,
  setCourseStatusAction,
  updateCourseDetailsAction,
  updateCoursePricingAction,
  updateCourseLearningAction,
  updateCourseTermsAction,
  updateModuleAction,
} from "@/lib/admin/actions";
import { faqsToText, publishProblems } from "@/lib/admin/courses";
import { requireAdmin } from "@/lib/auth/session";
import { LEVEL_LABELS, LEVELS } from "@/lib/catalog/params";
import { DEFAULT_ACCESS_TERMS, DEFAULT_CERTIFICATE, DEFAULT_UPDATE_POLICY } from "@/lib/course-terms";
import { db } from "@/lib/db";
import { formatDuration } from "@/lib/format";
import { storageConfigFromEnv } from "@/lib/storage/bunny-storage";

type Params = Promise<{ id: string }>;

const NEXT_STATUS: Record<CourseStatus, { status: CourseStatus; label: string; confirm?: string }[]> = {
  DRAFT: [
    { status: "PUBLISHED", label: "Publish" },
    { status: "ARCHIVED", label: "Archive" },
  ],
  PUBLISHED: [
    { status: "UNPUBLISHED", label: "Unpublish", confirm: "Hide this course from the catalog? Students who own it keep full access." },
    { status: "ARCHIVED", label: "Archive", confirm: "Archive this course? It leaves the catalog; owners keep access." },
  ],
  UNPUBLISHED: [
    { status: "PUBLISHED", label: "Publish again" },
    { status: "ARCHIVED", label: "Archive" },
  ],
  ARCHIVED: [{ status: "UNPUBLISHED", label: "Restore (unpublished)" }],
};

export default async function AdminCoursePage({ params }: { params: Params }) {
  await requireAdmin();
  const { id } = await params;
  const course = await db.course.findUnique({
    where: { id },
    include: {
      modules: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          lessons: {
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
            select: { id: true, title: true, status: true, isPreview: true, durationSec: true, videoAsset: { select: { status: true } } },
          },
        },
      },
      resources: { orderBy: { sortOrder: "asc" } },
      _count: { select: { enrollments: { where: { status: "ACTIVE" } }, orderItems: true } },
    },
  });
  if (!course) notFound();

  const [categories, instructors, problems] = await Promise.all([
    db.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.instructor.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    course.status === "PUBLISHED" ? Promise.resolve([]) : publishProblems(course.id),
  ]);
  const firstLesson = course.modules.flatMap((m) => m.lessons)[0];
  const canDelete = course.status === "DRAFT" && !course.publishedAt && course._count.orderItems === 0 && course._count.enrollments === 0;
  const storageReady = Boolean(storageConfigFromEnv());
  const faqs = Array.isArray(course.faqs) ? (course.faqs as { question: string; answer: string }[]) : [];

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          <li>
            <Link href="/admin/courses">Courses</Link>
          </li>
          <li aria-current="page">{course.title}</li>
        </ol>
      </nav>
      <div className="admin-head">
        <h1>{course.title}</h1>
        <span className={course.status === "PUBLISHED" ? "badge green" : course.status === "DRAFT" ? "badge yellow" : "badge"}>{course.status.toLowerCase()}</span>
      </div>

      <section className="card admin-status" aria-label="Status">
        <p>
          {course._count.enrollments} student{course._count.enrollments === 1 ? "" : "s"} own this course.{" "}
          <Link href={`/courses/${course.slug}${course.status === "PUBLISHED" ? "" : "?preview=1"}`}>{course.status === "PUBLISHED" ? "View sales page" : "Preview sales page"}</Link>
          {firstLesson && (
            <>
              {" · "}
              <Link href={`/learn/${course.slug}/${firstLesson.id}`}>Open in player</Link>
            </>
          )}
        </p>
        {problems.length > 0 && (
          <ul className="notice">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <div className="admin-actions-row">
          {NEXT_STATUS[course.status].map((s) => (
            <AdminForm key={s.status} action={setCourseStatusAction} submitLabel={s.label} hidden={{ courseId: course.id, status: s.status }} variant="outline" confirm={s.confirm} inline />
          ))}
        </div>
      </section>

      <section className="card admin-section" aria-labelledby="details-h">
        <h2 id="details-h" className="admin-h2">
          Details
        </h2>
        <AdminForm action={updateCourseDetailsAction} submitLabel="Save details" hidden={{ courseId: course.id }} guardUnsaved>
          <div className="admin-row">
            <TextField label="Title" name="title" defaultValue={course.title} required maxLength={160} />
            <TextField
              label="Address (slug)"
              name="slug"
              defaultValue={course.slug}
              required
              readOnly={Boolean(course.publishedAt)}
              hint={course.publishedAt ? "Fixed after publishing, so links keep working." : "Used in /courses/…"}
            />
          </div>
          <TextField label="Subtitle" name="subtitle" defaultValue={course.subtitle ?? ""} maxLength={240} />
          <TextArea label="Description" name="description" defaultValue={course.description} rows={8} hint="Blank lines separate paragraphs." />
          <div className="admin-row">
            <Select label="Category" name="categoryId" defaultValue={course.categoryId ?? ""} options={[{ value: "", label: "None" }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
            <Select label="Level" name="level" defaultValue={course.level} options={LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] }))} />
            <Select label="Instructor" name="instructorId" defaultValue={course.instructorId ?? ""} options={[{ value: "", label: "None shown" }, ...instructors.map((i) => ({ value: i.id, label: i.name }))]} />
          </div>
          <TextField label="Thumbnail URL" name="thumbnailUrl" defaultValue={course.thumbnailUrl ?? ""} placeholder="https://….b-cdn.net/thumb.jpg" hint="16:9 image on Bunny CDN or a site path." />
          <TextArea label="Who this course is for" name="targetAudience" defaultValue={course.targetAudience ?? ""} rows={3} />
          <div className="admin-row">
            <TextArea label="Prerequisites (one per line)" name="prerequisites" defaultValue={course.prerequisites.join("\n")} rows={4} />
            <TextArea label="What you'll learn (one per line)" name="outcomes" defaultValue={course.outcomes.join("\n")} rows={4} />
          </div>
          <div className="admin-row">
            <TextField label="Skills and tools (comma-separated)" name="skills" defaultValue={course.skills.join(", ")} />
            <TextField label="Estimated time (minutes, optional)" name="estimatedMinutes" type="number" min={1} defaultValue={course.estimatedMinutes ?? ""} hint="Leave empty to add up lesson durations." />
          </div>
        </AdminForm>
      </section>

      <section className="card admin-section" aria-labelledby="price-h">
        <h2 id="price-h" className="admin-h2">
          Price
        </h2>
        <AdminForm action={updateCoursePricingAction} submitLabel="Save price" hidden={{ courseId: course.id }} guardUnsaved confirm="Change the price? Open checkouts at the old price are closed; existing owners and past orders are unaffected.">
          <div className="admin-row">
            <TextField label="Price (₹)" name="price" defaultValue={rupeesValue(course.pricePaise)} inputMode="decimal" hint="0 makes the course free." />
            <TextField label="Was price (₹, optional)" name="compareAt" defaultValue={rupeesValue(course.compareAtPaise)} inputMode="decimal" hint="Only for a genuine earlier price." />
          </div>
        </AdminForm>
      </section>

      <section className="card admin-section" aria-labelledby="learning-h">
        <h2 id="learning-h" className="admin-h2">
          Learning and certificate
        </h2>
        <AdminForm action={updateCourseLearningAction} submitLabel="Save settings" hidden={{ courseId: course.id }} guardUnsaved>
          <Checkbox
            label="Lessons unlock in order"
            name="lessonsInOrder"
            defaultChecked={course.lessonsInOrder}
            hint="Students must finish each lesson before the next one opens. Video lessons complete when watched to the end (90%); lessons without video have a “Mark as complete” button. Free previews stay open."
          />
          <Checkbox
            label="Certificate of completion"
            name="offersCertificate"
            defaultChecked={course.offersCertificate}
            hint="When a student finishes every published lesson, they get a certificate they can print or save as PDF, with a public link anyone can use to verify it."
          />
        </AdminForm>
      </section>

      <section className="card admin-section" aria-labelledby="terms-h">
        <h2 id="terms-h" className="admin-h2">
          Terms, FAQs and SEO
        </h2>
        <AdminForm action={updateCourseTermsAction} submitLabel="Save terms" hidden={{ courseId: course.id }} guardUnsaved>
          <TextArea label="Access terms" name="accessTerms" defaultValue={course.accessTerms ?? ""} rows={2} placeholder={DEFAULT_ACCESS_TERMS} hint="Leave empty to use the standard wording shown." />
          <TextArea label="Future updates policy" name="updatePolicy" defaultValue={course.updatePolicy ?? ""} rows={2} placeholder={DEFAULT_UPDATE_POLICY} />
          <TextField label="Certificate wording (optional)" name="certificateInfo" defaultValue={course.certificateInfo ?? ""} placeholder={DEFAULT_CERTIFICATE} hint="Shown on the course page when the course offers a certificate. Leave empty for the standard wording." />
          <TextArea label="Course FAQs" name="faqs" defaultValue={faqsToText(faqs)} rows={6} placeholder={"Q: Do I need a GPU?\nA: No, everything runs in a browser notebook."} hint="'Q:' line then 'A:' line; blank line between FAQs." />
          <div className="admin-row">
            <TextField label="SEO title (optional)" name="seoTitle" defaultValue={course.seoTitle ?? ""} maxLength={70} />
            <TextField label="SEO description (optional)" name="seoDescription" defaultValue={course.seoDescription ?? ""} maxLength={170} />
          </div>
        </AdminForm>
      </section>

      <section className="card admin-section" aria-labelledby="curriculum-h">
        <h2 id="curriculum-h" className="admin-h2">
          Curriculum
        </h2>
        {course.modules.length === 0 && <p className="muted">No modules yet. Add one below.</p>}
        {course.modules.map((m, mi) => (
          <div key={m.id} className="admin-module">
            <div className="admin-module-head">
              <AdminForm action={updateModuleAction} submitLabel="Save" hidden={{ moduleId: m.id, courseId: course.id }} inline>
                <TextField label={`Module ${mi + 1}`} name="title" defaultValue={m.title} required />
                <TextField label="Description" name="description" defaultValue={m.description ?? ""} />
              </AdminForm>
              <div className="admin-actions-row">
                <AdminForm action={moveModuleAction} submitLabel="↑" hidden={{ moduleId: m.id, courseId: course.id, direction: "up" }} variant="outline" inline />
                <AdminForm action={moveModuleAction} submitLabel="↓" hidden={{ moduleId: m.id, courseId: course.id, direction: "down" }} variant="outline" inline />
                <AdminForm action={deleteModuleAction} submitLabel="Delete" hidden={{ moduleId: m.id, courseId: course.id }} variant="danger" confirm="Delete this module and its draft lessons?" inline />
              </div>
            </div>
            <ol className="admin-lessons">
              {m.lessons.map((l) => (
                <li key={l.id}>
                  <Link href={`/admin/courses/${course.id}/lessons/${l.id}`}>{l.title}</Link>
                  <span className="badges">
                    <span className={l.status === "PUBLISHED" ? "badge green" : "badge yellow"}>{l.status.toLowerCase()}</span>
                    {l.isPreview && <span className="badge">preview</span>}
                    {l.videoAsset ? <span className={l.videoAsset.status === "READY" ? "badge" : "badge yellow"}>video {l.videoAsset.status.toLowerCase()}</span> : <span className="badge">no video</span>}
                    {formatDuration(l.durationSec) && <span className="muted">{formatDuration(l.durationSec)}</span>}
                  </span>
                  <span className="admin-actions-row">
                    <AdminForm action={moveLessonAction} submitLabel="↑" hidden={{ lessonId: l.id, direction: "up" }} variant="outline" inline />
                    <AdminForm action={moveLessonAction} submitLabel="↓" hidden={{ lessonId: l.id, direction: "down" }} variant="outline" inline />
                  </span>
                </li>
              ))}
            </ol>
            <AdminForm action={addLessonAction} submitLabel="Add lesson" hidden={{ moduleId: m.id, courseId: course.id }} variant="outline" inline>
              <TextField label="New lesson title" name="title" required />
            </AdminForm>
          </div>
        ))}
        <AdminForm action={addModuleAction} submitLabel="Add module" hidden={{ courseId: course.id }} variant="outline" inline>
          <TextField label="New module title" name="title" required />
          <input type="hidden" name="description" value="" />
        </AdminForm>
      </section>

      <section className="card admin-section" aria-labelledby="course-res-h">
        <h2 id="course-res-h" className="admin-h2">
          Course-wide downloads
        </h2>
        <ul className="resource-list">
          {course.resources.map((r) => (
            <li key={r.id} className="admin-inline-item">
              {r.title} <small className="muted">({r.mimeType ?? "file"})</small>
              <AdminForm action={removeResourceAction} submitLabel="Remove" hidden={{ resourceId: r.id, courseId: course.id }} variant="danger" confirm="Remove this download for all students?" inline />
            </li>
          ))}
        </ul>
        {storageReady ? (
          <AdminForm action={addResourceAction} submitLabel="Upload" hidden={{ courseId: course.id }} encType="multipart/form-data" inline>
            <TextField label="Title" name="title" required />
            <TextField label="File (max 50 MB)" name="file" type="file" required />
          </AdminForm>
        ) : (
          <p className="muted">File storage isn&apos;t configured (BUNNY_STORAGE_ZONE / BUNNY_STORAGE_API_KEY).</p>
        )}
      </section>

      {canDelete && (
        <section className="card admin-section danger-zone" aria-labelledby="danger-h">
          <h2 id="danger-h" className="admin-h2">
            Delete draft
          </h2>
          <p>This draft has never been published or sold, so it can be deleted with its lessons.</p>
          <AdminForm action={deleteCourseAction} submitLabel="Delete course" hidden={{ courseId: course.id }} variant="danger" confirm="Permanently delete this draft course and its lessons?" />
        </section>
      )}
    </>
  );
}
