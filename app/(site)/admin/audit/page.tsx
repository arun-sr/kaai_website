import { Pager } from "@/components/admin/AdminNav";
import { listAuditLog } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/session";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const ENTITY_TYPES = ["Order", "Enrollment", "Course", "Module", "Lesson", "Resource", "User", "Category", "Instructor", "Report"];

export default async function AdminAuditPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const sp = await searchParams;
  const entityType = typeof sp.entity === "string" && ENTITY_TYPES.includes(sp.entity) ? sp.entity : undefined;
  const action = typeof sp.action === "string" && /^[a-z_.]{1,60}$/.test(sp.action) ? sp.action : undefined;
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(sp.page)) || 1));
  const { rows, total, pageCount } = await listAuditLog({ entityType, action, page });

  return (
    <>
      <div className="admin-head">
        <h1>Audit log</h1>
      </div>
      <form className="admin-filters catalog-filters" method="get">
        <div className="field">
          <label htmlFor="entity">Type</label>
          <select id="entity" name="entity" defaultValue={entityType ?? ""}>
            <option value="">All</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="action">Action starts with</label>
          <input id="action" name="action" defaultValue={action} placeholder="enrollment.revoked" />
        </div>
        <button className="btn primary" type="submit">
          Filter
        </button>
      </form>
      <p className="muted" role="status">
        {total} entr{total === 1 ? "y" : "ies"}
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Action</th>
              <th scope="col">By</th>
              <th scope="col">Record</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.createdAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}</td>
                <td>{r.action}</td>
                <td>{r.actor?.email ?? "system"}</td>
                <td>
                  {r.entityType} <code>{r.entityId.slice(0, 10)}</code>
                </td>
                <td className="audit-details">
                  <code>{JSON.stringify({ before: r.before ?? undefined, after: r.after ?? undefined })}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageCount={pageCount} params={{ entity: entityType, action }} base="/admin/audit" />
    </>
  );
}
