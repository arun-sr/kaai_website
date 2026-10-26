import Link from "next/link";
import { AdminForm } from "@/components/admin/AdminForm";
import { TextField } from "@/components/admin/Fields";
import { createCourseAction } from "@/lib/admin/actions";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatInr } from "@/lib/money";

const STATUS_BADGE = { DRAFT: "badge yellow", PUBLISHED: "badge green", UNPUBLISHED: "badge", ARCHIVED: "badge" } as const;

export default async function AdminCoursesPage() {
  await requireAdmin();
  const courses = await db.course.findMany({
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    select: {
      id: true,
      title: true,
      slug: true,
      status: true,
      pricePaise: true,
      updatedAt: true,
      _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
    },
  });

  return (
    <>
      <div className="admin-head">
        <h1>Courses</h1>
      </div>

      <section className="card" style={{ marginBottom: 24 }}>
        <h2 className="admin-h2">New course</h2>
        <AdminForm action={createCourseAction} submitLabel="Create draft">
          <div className="admin-row">
            <TextField label="Title" name="title" required maxLength={160} />
            <TextField label="Address (slug)" name="slug" required maxLength={80} placeholder="python-for-ai" hint="Used in /courses/… Can't change after publishing." />
          </div>
        </AdminForm>
      </section>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Course</th>
              <th scope="col">Status</th>
              <th scope="col">Price</th>
              <th scope="col">Students</th>
              <th scope="col">Updated</th>
            </tr>
          </thead>
          <tbody>
            {courses.length === 0 && (
              <tr>
                <td colSpan={5}>No courses yet.</td>
              </tr>
            )}
            {courses.map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  <Link href={`/admin/courses/${c.id}`}>{c.title}</Link>
                  <br />
                  <small className="muted">/courses/{c.slug}</small>
                </th>
                <td>
                  <span className={STATUS_BADGE[c.status]}>{c.status.toLowerCase()}</span>
                </td>
                <td>{c.pricePaise === 0 ? "Free" : formatInr(c.pricePaise)}</td>
                <td>{c._count.enrollments}</td>
                <td>{c.updatedAt.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
