import Link from "next/link";
import { Pager } from "@/components/admin/AdminNav";
import { listOrders, parseOrderFilter, STATUS_LABELS } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/session";
import { formatInr } from "@/lib/money";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AdminOrdersPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const f = parseOrderFilter(await searchParams);
  const { rows, total, pageCount } = await listOrders(f);
  const params = { q: f.q, status: f.status, from: f.from, to: f.to };
  const csv = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])));

  return (
    <>
      <div className="admin-head">
        <h1>Orders</h1>
        <a className="btn outline small" href={`/api/admin/orders.csv${csv.size ? `?${csv}` : ""}`}>
          Export CSV
        </a>
      </div>
      <form className="catalog-filters admin-filters" method="get" role="search">
        <div className="field search">
          <label htmlFor="q">Search</label>
          <input id="q" name="q" defaultValue={f.q} placeholder="Order ref, email, name, course, Razorpay id" />
        </div>
        <div className="field">
          <label htmlFor="status">Status</label>
          <select id="status" name="status" defaultValue={f.status ?? ""}>
            <option value="">Any</option>
            {Object.entries(STATUS_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="from">From</label>
          <input id="from" name="from" type="date" defaultValue={f.from} />
        </div>
        <div className="field">
          <label htmlFor="to">To</label>
          <input id="to" name="to" type="date" defaultValue={f.to} />
        </div>
        <button className="btn primary" type="submit">
          Filter
        </button>
      </form>
      <p className="muted" role="status">
        {total} order{total === 1 ? "" : "s"}
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Created</th>
              <th scope="col">Student</th>
              <th scope="col">Course</th>
              <th scope="col">Total</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <th scope="row">
                  <Link href={`/admin/orders/${o.id}`}>{o.publicRef}</Link>
                </th>
                <td>{o.createdAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}</td>
                <td>
                  <Link href={`/admin/students/${o.user.id}`}>{o.user.email}</Link>
                </td>
                <td>{o.items.map((i) => i.titleSnapshot).join(", ")}</td>
                <td>{formatInr(o.totalPaise)}</td>
                <td>{STATUS_LABELS[o.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={f.page} pageCount={pageCount} params={params} base="/admin/orders" />
    </>
  );
}
