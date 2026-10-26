import Link from "next/link";
import { getMetrics, type MetricsPeriod } from "@/lib/admin/metrics";
import { STATUS_LABELS } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/session";
import { formatInr } from "@/lib/money";

// No page title: a non-admin gets the generic 404, which must not hint that this page exists.

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PERIODS: { value: MetricsPeriod; label: string }[] = [
  { value: "30d", label: "Last 30 days" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

export default async function AdminHomePage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const raw = (await searchParams).period;
  const period: MetricsPeriod = raw === "month" || raw === "all" ? raw : "30d";
  const m = await getMetrics(period);

  const tiles = [
    { label: "Successful orders", value: String(m.successfulOrders) },
    { label: "Gross sales", value: formatInr(m.grossPaise), note: "What customers paid, incl. tax" },
    { label: "Tax collected", value: formatInr(m.taxPaise) },
    { label: "Refunds", value: formatInr(m.refundsPaise), note: "Confirmed refunds and chargebacks" },
    { label: "Gateway fees", value: formatInr(m.gatewayFeesPaise), note: "Razorpay fee + GST on fee" },
    { label: "Net proceeds", value: formatInr(m.netPaise), note: "Gross − tax − refunds − fees" },
    { label: "New enrollments", value: String(m.newEnrollments) },
    { label: "New students", value: String(m.newStudents) },
  ];

  return (
    <>
      <div className="admin-head">
        <h1>Overview</h1>
        <nav className="category-chips" aria-label="Period">
          {PERIODS.map((p) => (
            <Link key={p.value} className="chip" href={p.value === "30d" ? "/admin" : `/admin?period=${p.value}`} aria-current={p.value === period ? "true" : undefined}>
              {p.label}
            </Link>
          ))}
        </nav>
      </div>

      <div className="metric-grid">
        {tiles.map((t) => (
          <div key={t.label} className="card metric">
            <h2>{t.label}</h2>
            <p className="stat">{t.value}</p>
            {t.note && <small className="muted">{t.note}</small>}
          </div>
        ))}
      </div>
      <p className="muted" style={{ margin: "12px 0 32px" }}>
        Pending checkouts (not revenue): {m.pendingCheckouts.count} worth {formatInr(m.pendingCheckouts.totalPaise)}.
      </p>

      <div className="grid cols-2">
        <section className="card">
          <h2 className="admin-h2">Best-selling courses</h2>
          {m.bestSellers.length === 0 ? (
            <p>No sales in this period.</p>
          ) : (
            <table className="data-table compact">
              <thead>
                <tr>
                  <th scope="col">Course</th>
                  <th scope="col">Sales</th>
                </tr>
              </thead>
              <tbody>
                {m.bestSellers.map((b) => (
                  <tr key={b.courseId}>
                    <td>
                      <Link href={`/admin/courses/${b.courseId}`}>{b.title}</Link>
                    </td>
                    <td>{b.sales}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="card">
          <h2 className="admin-h2">Recent orders</h2>
          {m.recentOrders.length === 0 ? (
            <p>No paid orders yet.</p>
          ) : (
            <table className="data-table compact">
              <tbody>
                {m.recentOrders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <Link href={`/admin/orders/${o.id}`}>{o.publicRef}</Link>
                      <br />
                      <small className="muted">{o.user.email}</small>
                    </td>
                    <td>{formatInr(o.totalPaise)}</td>
                    <td>{STATUS_LABELS[o.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
