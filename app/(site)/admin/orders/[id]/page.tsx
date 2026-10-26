import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminForm } from "@/components/admin/AdminForm";
import { TextField, rupeesValue } from "@/components/admin/Fields";
import { issueRefundAction, reconcileOrderAction } from "@/lib/admin/actions";
import { getOrderDetail, STATUS_LABELS } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/auth/session";
import { formatInr } from "@/lib/money";
import { paymentsEnabled } from "@/lib/payments/config";

type Params = Promise<{ id: string }>;
const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—");

export default async function AdminOrderPage({ params }: { params: Params }) {
  await requireAdmin();
  const detail = await getOrderDetail((await params).id);
  if (!detail) notFound();
  const { order, history, refundedPaise, refundablePaise } = detail;
  const payments = paymentsEnabled();
  const canReconcile = payments && order.gatewayOrderId && ["CREATED", "ATTEMPTED", "EXPIRED", "FAILED"].includes(order.status);
  const canRefund = payments && ["PAID", "PARTIALLY_REFUNDED"].includes(order.status) && refundablePaise > 0;

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          <li>
            <Link href="/admin/orders">Orders</Link>
          </li>
          <li aria-current="page">{order.publicRef}</li>
        </ol>
      </nav>
      <div className="admin-head">
        <h1>{order.publicRef}</h1>
        <span className="badge">{STATUS_LABELS[order.status]}</span>
      </div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Payment status comes only from Razorpay (checkout, webhooks, reconciliation). It can&apos;t be edited by hand.
      </p>

      <div className="grid cols-2">
        <section className="card">
          <h2 className="admin-h2">Order</h2>
          <table className="summary-table">
            <tbody>
              <tr>
                <th scope="row">Student</th>
                <td>
                  <Link href={`/admin/students/${order.user.id}`}>{order.user.email}</Link>
                </td>
              </tr>
              <tr>
                <th scope="row">Created</th>
                <td>{when(order.createdAt)}</td>
              </tr>
              <tr>
                <th scope="row">Paid</th>
                <td>{when(order.paidAt)}</td>
              </tr>
              <tr>
                <th scope="row">Subtotal</th>
                <td>{formatInr(order.subtotalPaise)}</td>
              </tr>
              <tr>
                <th scope="row">Tax ({order.taxMode})</th>
                <td>{formatInr(order.taxPaise)}</td>
              </tr>
              <tr className="total">
                <th scope="row">Total</th>
                <td>{formatInr(order.totalPaise)}</td>
              </tr>
              <tr>
                <th scope="row">Refunded</th>
                <td>{formatInr(refundedPaise)}</td>
              </tr>
              <tr>
                <th scope="row">Razorpay order</th>
                <td>
                  <code>{order.gatewayOrderId ?? "—"}</code>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2 className="admin-h2">Items and access</h2>
          <ul className="check-list">
            {order.items.map((i) => (
              <li key={i.id}>
                <Link href={`/admin/courses/${i.course.id}`}>{i.titleSnapshot}</Link> at {formatInr(i.unitPricePaise)} —{" "}
                {i.enrollment ? (i.enrollment.status === "ACTIVE" ? "access active" : `access revoked (${i.enrollment.revokeReason ?? "no reason"})`) : "no access from this order"}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card admin-section">
        <h2 className="admin-h2">Payments</h2>
        {order.transactions.length === 0 ? (
          <p className="muted">No payment attempts recorded.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th scope="col">Razorpay payment</th>
                  <th scope="col">Status</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Fee + GST</th>
                  <th scope="col">Method</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {order.transactions.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <code>{t.gatewayPaymentId}</code>
                    </td>
                    <td>{t.status.toLowerCase()}</td>
                    <td>{formatInr(t.amountPaise)}</td>
                    <td>{t.feePaise != null ? formatInr(t.feePaise + (t.taxOnFeePaise ?? 0)) : "—"}</td>
                    <td>{t.method ?? "—"}</td>
                    <td>{when(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canReconcile && (
          <AdminForm action={reconcileOrderAction} submitLabel="Check with Razorpay" hidden={{ orderId: order.id }} variant="outline" />
        )}
      </section>

      <section className="card admin-section">
        <h2 className="admin-h2">Refunds</h2>
        {order.refunds.length === 0 ? (
          <p className="muted">No refunds or refund requests.</p>
        ) : (
          <ul className="check-list">
            {order.refunds.map((r) => (
              <li key={r.id}>
                {r.kind === "REQUEST" ? "Request" : "Refund"} of {formatInr(r.amountPaise)} — {r.status.toLowerCase()}
                {r.accessAction === "REVOKE" ? " (access revoked)" : ""} · {when(r.createdAt)}
                {r.reason ? ` · “${r.reason}”` : ""}
              </li>
            ))}
          </ul>
        )}
        {canRefund && (
          <AdminForm
            action={issueRefundAction}
            submitLabel="Issue refund"
            hidden={{ orderId: order.id }}
            variant="danger"
            confirm="Send this refund to Razorpay? A full refund removes the student's access once Razorpay confirms it."
          >
            <div className="admin-row">
              <TextField label={`Amount (₹, up to ${formatInr(refundablePaise)})`} name="amount" defaultValue={rupeesValue(refundablePaise)} inputMode="decimal" />
              <TextField label="Reason" name="reason" required placeholder="Requested within 7 days; under 20% watched" />
            </div>
          </AdminForm>
        )}
      </section>

      <section className="card admin-section">
        <h2 className="admin-h2">History</h2>
        <ul className="audit-list">
          {history.map((h) => (
            <li key={h.id}>
              <time>{when(h.createdAt)}</time> <strong>{h.action}</strong> by {h.actor?.email ?? "system"}
              {h.after ? <code>{JSON.stringify(h.after)}</code> : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
