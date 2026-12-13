import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { RefundRequestForm } from "@/components/RefundRequestForm";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatInr } from "@/lib/money";
import { reconcileOrder } from "@/lib/orders/reconcile";
import { refundEligibility } from "@/lib/orders/refund-requests";
import { getGateway, paymentsEnabled } from "@/lib/payments/config";
import { hitRateLimit } from "@/lib/rate-limit";
import { site } from "@/lib/site";

export const metadata: Metadata = { title: "Order" };

type Params = Promise<{ ref: string }>;

async function loadOrder(ref: string, userId: string) {
  // Scoped to the signed-in student: another student's reference is simply "not found".
  return db.order.findFirst({
    where: { publicRef: ref, userId },
    include: { items: { select: { titleSnapshot: true, course: { select: { slug: true } } } } },
  });
}

export default async function OrderPage({ params }: { params: Params }) {
  const { ref } = await params;
  const user = await requireUser(`/orders/${ref}`);
  if (!/^KAAI-\d{4}-\d{6}$/.test(ref)) notFound();
  let order = await loadOrder(ref, user.id);
  if (!order) notFound();

  // Not confirmed yet? Ask the gateway directly (at most every 10 seconds per order).
  if (["CREATED", "ATTEMPTED", "EXPIRED"].includes(order.status) && order.gatewayOrderId && paymentsEnabled()) {
    const check = await hitRateLimit(`order-check:${order.id}`, { limit: 1, windowSec: 10 });
    if (check.allowed) {
      try {
        await reconcileOrder(order.id, getGateway());
        order = (await loadOrder(ref, user.id)) ?? order;
      } catch (err) {
        console.error("order page: reconcile failed", err);
      }
    }
  }

  const courseSlug = order.items[0]?.course.slug;
  const pending = order.status === "CREATED" || order.status === "ATTEMPTED";
  const hasAccess = order.status === "PAID" || order.status === "PARTIALLY_REFUNDED" || order.status === "DISPUTED";
  const refund = order.totalPaise > 0 ? await refundEligibility(user.id, order.publicRef) : null;

  return (
    <div className="container auth-wrap">
      <div className="auth-card" style={{ maxWidth: 560 }}>
        {order.status === "PAID" && (
          <>
            <h1>You&apos;re enrolled</h1>
            <p className="form-message success" role="status">
              Payment confirmed. A receipt has been emailed to {user.email}.
            </p>
          </>
        )}
        {pending && (
          <>
            <AutoRefresh />
            <h1>Confirming your payment…</h1>
            <p className="muted" role="status">
              This usually takes a few seconds. You can safely close this page: if the payment went through, the course will appear in My
              Learning and we&apos;ll email you.
            </p>
          </>
        )}
        {(order.status === "EXPIRED" || order.status === "FAILED") && (
          <>
            <h1>This order wasn&apos;t paid</h1>
            <p className="muted">
              No payment was completed for this order. If money did leave your account, it will be confirmed here automatically, or returned
              by your bank.
            </p>
          </>
        )}
        {(order.status === "REFUNDED" || order.status === "PARTIALLY_REFUNDED") && (
          <>
            <h1>{order.status === "REFUNDED" ? "Order refunded" : "Order partly refunded"}</h1>
            <p className="muted">A refund has been processed for this order.</p>
          </>
        )}
        {order.status === "DISPUTED" && (
          <>
            <h1>Payment under review</h1>
            <p className="muted">This payment is being reviewed with your bank. Your access is unchanged in the meantime.</p>
          </>
        )}

        <table className="summary-table" style={{ margin: "20px 0" }}>
          <tbody>
            <tr>
              <th scope="row">Order</th>
              <td>{order.publicRef}</td>
            </tr>
            {order.items.map((i) => (
              <tr key={i.titleSnapshot}>
                <th scope="row">Course</th>
                <td>{i.titleSnapshot}</td>
              </tr>
            ))}
            <tr className="total">
              <th scope="row">Total</th>
              <td>{order.totalPaise === 0 ? "Free" : formatInr(order.totalPaise)}</td>
            </tr>
            {order.paidAt && (
              <tr>
                <th scope="row">Paid</th>
                <td>{order.paidAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}</td>
              </tr>
            )}
          </tbody>
        </table>

        {hasAccess ? (
          <Link className="btn primary large block" href="/dashboard">
            Go to My Learning
          </Link>
        ) : courseSlug && !pending && order.status !== "REFUNDED" ? (
          <Link className="btn primary large block" href={`/checkout/${courseSlug}`}>
            Try again
          </Link>
        ) : null}

        {refund && (
          <section className="refund-request" aria-labelledby="refund-heading">
            <h2 id="refund-heading">Refunds</h2>
            {refund.openRequestSince ? (
              <p className="muted" role="status">
                You asked for a refund on {refund.openRequestSince.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}. We&apos;ll
                reply by email within 2 working days. Your access is unchanged meanwhile.
              </p>
            ) : (
              <>
                <p className="muted">
                  {refund.withinPolicy
                    ? `This order is within our refund policy (you've completed ${refund.watchedPercent}% of the course).`
                    : `This order is outside the standard refund policy (${refund.policyGaps.join("; ")}), but you can still ask and we'll review it.`}{" "}
                  <Link href="/refund-policy">Refund policy</Link>
                </p>
                <RefundRequestForm orderRef={order.publicRef} />
              </>
            )}
          </section>
        )}

        <p className="auth-switch">
          Questions about this order? Email{" "}
          <a href={`mailto:${site.email}?subject=${encodeURIComponent(`Order ${order.publicRef}`)}`}>{site.email}</a> with your order
          reference.
        </p>
      </div>
    </div>
  );
}
