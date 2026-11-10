import Link from "next/link";
import { Pager } from "@/components/admin/AdminNav";
import { listStudents } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/session";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AdminStudentsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const sp = await searchParams;
  const q = typeof sp.q === "string" && sp.q.trim() ? sp.q.trim().slice(0, 120) : undefined;
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(sp.page)) || 1));
  const { rows, total, pageCount } = await listStudents(q, page);

  return (
    <>
      <div className="admin-head">
        <h1>Students</h1>
      </div>
      <form className="admin-filters catalog-filters" method="get" role="search">
        <div className="field search">
          <label htmlFor="q">Search</label>
          <input id="q" name="q" defaultValue={q} placeholder="Name, email or phone" />
        </div>
        <button className="btn primary" type="submit">
          Search
        </button>
      </form>
      <p className="muted" role="status">
        {total} account{total === 1 ? "" : "s"}
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Courses</th>
              <th scope="col">Paid orders</th>
              <th scope="col">Joined</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <th scope="row">
                  <Link href={`/admin/students/${u.id}`}>{u.name}</Link>
                  {u.role !== "STUDENT" && <span className="badge yellow"> {u.role.toLowerCase()}</span>}
                </th>
                <td>
                  {u.email}
                  {!u.emailVerified && <small className="muted"> (unverified)</small>}
                </td>
                <td>{u._count.enrollments}</td>
                <td>{u._count.orders}</td>
                <td>{u.createdAt.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageCount={pageCount} params={{ q }} base="/admin/students" />
    </>
  );
}
