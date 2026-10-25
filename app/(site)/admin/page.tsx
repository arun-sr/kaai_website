import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";

// No page title: a non-admin gets the generic 404, which must not hint that this page exists.

/** Admin home. The full dashboard (courses, orders, students, metrics) is built in Phase 7. */
export default async function AdminHomePage() {
  const admin = await requireAdmin();
  const [published, drafts, students] = await Promise.all([
    db.course.count({ where: { status: "PUBLISHED" } }),
    db.course.count({ where: { status: "DRAFT" } }),
    db.user.count({ where: { role: "STUDENT", deletedAt: null } }),
  ]);

  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">Admin</h1>
        <p>Signed in as {admin.email} ({admin.role.toLowerCase().replace("_", " ")}).</p>
      </div>
      <div className="container" style={{ paddingBottom: 64 }}>
        <div className="grid cols-3">
          <div className="card">
            <h2 style={{ fontSize: 16 }}>Published courses</h2>
            <p className="stat">{published}</p>
          </div>
          <div className="card">
            <h2 style={{ fontSize: 16 }}>Draft courses</h2>
            <p className="stat">{drafts}</p>
          </div>
          <div className="card">
            <h2 style={{ fontSize: 16 }}>Registered students</h2>
            <p className="stat">{students}</p>
          </div>
        </div>
      </div>
    </>
  );
}
