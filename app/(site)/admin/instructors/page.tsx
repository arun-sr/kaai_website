import { AdminForm } from "@/components/admin/AdminForm";
import { TextArea, TextField } from "@/components/admin/Fields";
import { saveInstructorAction } from "@/lib/admin/actions";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";

export default async function AdminInstructorsPage() {
  await requireAdmin();
  const instructors = await db.instructor.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { courses: true } } } });
  const fields = (i?: (typeof instructors)[number]) => (
    <>
      <TextField label="Name" name="name" defaultValue={i?.name ?? ""} required />
      <TextField label="Verified credentials" name="credentials" defaultValue={i?.credentials ?? ""} hint="Only qualifications KAAI has checked." />
      <TextArea label="Bio" name="bio" defaultValue={i?.bio ?? ""} rows={3} />
      <TextField label="Photo URL" name="photoUrl" defaultValue={i?.photoUrl ?? ""} />
    </>
  );
  return (
    <>
      <div className="admin-head">
        <h1>Instructors</h1>
      </div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Instructors appear on course pages. Don&apos;t list claims that haven&apos;t been verified (PRD: no invented qualifications).
      </p>
      {instructors.map((i) => (
        <section key={i.id} className="card admin-section">
          <AdminForm action={saveInstructorAction} submitLabel="Save" hidden={{ id: i.id }} guardUnsaved>
            {fields(i)}
          </AdminForm>
          <p className="muted">
            Teaches {i._count.courses} course{i._count.courses === 1 ? "" : "s"}
          </p>
        </section>
      ))}
      <section className="card admin-section">
        <h2 className="admin-h2">New instructor</h2>
        <AdminForm action={saveInstructorAction} submitLabel="Add instructor">
          {fields()}
        </AdminForm>
      </section>
    </>
  );
}
