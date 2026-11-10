import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminForm } from "@/components/admin/AdminForm";
import { Select, TextField } from "@/components/admin/Fields";
import { grantEnrollmentAction, revokeEnrollmentAction } from "@/lib/admin/actions";
import { getStudentDetail, STATUS_LABELS } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/session";
import { formatInr } from "@/lib/money";

type Params = Promise<{ id: string }>;
const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—");

export default async function AdminStudentPage({ params }: { params: Params }) {
  await requireAdmin();
  const detail = await getStudentDetail((await params).id);
  if (!detail) notFound();
  const { user, progress, history, courses } = detail;
  const owned = new Set(user.enrollments.filter((e) => e.status === "ACTIVE").map((e) => e.course.id));

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          <li>
            <Link href="/admin/students">Students</Link>
          </li>
          <li aria-current="page">{user.name}</li>
        </ol>
      </nav>
      <div className="admin-head">
        <h1>{user.name}</h1>
        {user.role !== "STUDENT" && <span className="badge yellow">{user.role.toLowerCase()}</span>}
      </div>
      <p className="muted" style={{ marginBottom: 16 }}>
        {user.email} {user.emailVerified ? "(verified)" : "(not verified)"} · {user.phone ?? "no phone"} · joined {when(user.createdAt)}
        {user.deletedAt ? ` · deleted ${when(user.deletedAt)}` : ""}
      </p>

      <section className="card admin-section">
        <h2 className="admin-h2">Courses</h2>
        {user.enrollments.length === 0 && <p className="muted">No courses.</p>}
        {user.enrollments.map((e) => {
          const p = progress.get(e.course.id);
          return (
            <div key={e.id} className="admin-enrollment">
              <div>
                <Link href={`/admin/courses/${e.course.id}`}>
                  <strong>{e.course.title}</strong>
                </Link>{" "}
                <span className={e.status === "ACTIVE" ? "badge green" : "badge"}>{e.status.toLowerCase()}</span> <span className="badge">{e.source.toLowerCase().replace("_", " ")}</span>
                <p className="muted">
                  Granted {when(e.grantedAt)}
                  {e.grantedBy ? ` by ${e.grantedBy.email}` : ""}
                  {e.note ? ` — “${e.note}”` : ""}
                  {e.status === "REVOKED" ? ` · Revoked ${when(e.revokedAt)}${e.revokedBy ? ` by ${e.revokedBy.email}` : ""}: “${e.revokeReason ?? ""}”` : ""}
                  {e.status === "REVOKED" && e.revokeKind === "ADMIN" ? " · Can't be bought back; restore it here to give access again." : ""}
                </p>
                {p && (
                  <p className="muted">
                    Progress: {p.completedLessons}/{p.totalLessons} lessons ({p.percent}%){p.lastAccessedAt ? ` · last active ${when(p.lastAccessedAt)}` : ""}
                  </p>
                )}
              </div>
              {e.status === "ACTIVE" && (
                <AdminForm
                  action={revokeEnrollmentAction}
                  submitLabel="Revoke access"
                  hidden={{ enrollmentId: e.id, userId: user.id }}
                  variant="danger"
                  confirm="Revoke this student's access? This is recorded in the audit log."
                  inline
                >
                  <TextField label="Reason" name="reason" required placeholder="e.g. chargeback confirmed by bank" />
                </AdminForm>
              )}
            </div>
          );
        })}
      </section>

      <section className="card admin-section">
        <h2 className="admin-h2">Grant access</h2>
        <p className="muted">For scholarships, partner programs or support cases. Recorded with your name and the reason. For paid courses bought elsewhere, prefer a real order.</p>
        <AdminForm action={grantEnrollmentAction} submitLabel="Grant access" hidden={{ userId: user.id }} confirm="Give this student free access to the course?">
          <div className="admin-row">
            <Select
              label="Course"
              name="courseId"
              defaultValue=""
              options={[{ value: "", label: "Choose…" }, ...courses.filter((c) => !owned.has(c.id)).map((c) => ({ value: c.id, label: c.title }))]}
            />
            <TextField label="Reason" name="reason" required placeholder="e.g. AI@School scholarship 2026" />
          </div>
        </AdminForm>
      </section>

      <section className="card admin-section">
        <h2 className="admin-h2">Orders</h2>
        {user.orders.length === 0 ? (
          <p className="muted">No orders.</p>
        ) : (
          <ul className="check-list">
            {user.orders.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/orders/${o.id}`}>{o.publicRef}</Link> · {formatInr(o.totalPaise)} · {STATUS_LABELS[o.status]} · {when(o.createdAt)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card admin-section">
        <h2 className="admin-h2">Admin history</h2>
        {history.length === 0 ? (
          <p className="muted">No admin actions recorded.</p>
        ) : (
          <ul className="audit-list">
            {history.map((h) => (
              <li key={h.id}>
                <time>{when(h.createdAt)}</time> <strong>{h.action}</strong> by {h.actor?.email ?? "system"}
                {h.after ? <code>{JSON.stringify(h.after)}</code> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
