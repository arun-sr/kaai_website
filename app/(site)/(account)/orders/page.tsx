import type { Metadata } from "next";
import Link from "next/link";
import type { OrderStatus } from "@/generated/prisma/client";
import { requireUser } from "@/lib/auth/session";
import { formatInr } from "@/lib/money";
import { getOrderHistory } from "@/lib/orders/history";

export const metadata: Metadata = { title: "Order history" };

const STATUS_LABEL: Record<OrderStatus, string> = {
  CREATED: "Awaiting payment",
  ATTEMPTED: "Awaiting payment",
  PAID: "Paid",
  FAILED: "Not paid",
  EXPIRED: "Not paid",
  REFUNDED: "Refunded",
  PARTIALLY_REFUNDED: "Partly refunded",
  DISPUTED: "Under review",
};

export default async function OrdersPage() {
  const user = await requireUser("/orders");
  const orders = await getOrderHistory(user.id);

  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">Order history</h1>
        <p>Your purchases and receipts. Quote the order reference if you contact us about a payment.</p>
      </div>
      <div className="container" style={{ paddingBottom: 64 }}>
        {orders.length === 0 ? (
          <div className="empty-state">
            <h2>No orders yet</h2>
            <p>When you buy a course, its order appears here.</p>
            <Link className="btn primary" href="/courses">
              Explore Courses
            </Link>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">Your orders, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Date</th>
                  <th scope="col">Course</th>
                  <th scope="col">Total</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.publicRef}>
                    <th scope="row">
                      <Link href={`/orders/${o.publicRef}`}>{o.publicRef}</Link>
                    </th>
                    <td>{(o.paidAt ?? o.createdAt).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}</td>
                    <td>{o.items.map((i) => i.titleSnapshot).join(", ")}</td>
                    <td>{o.totalPaise === 0 ? "Free" : formatInr(o.totalPaise)}</td>
                    <td>
                      <span className={o.status === "PAID" ? "badge green" : o.status.includes("REFUND") || o.status === "DISPUTED" ? "badge yellow" : "badge"}>
                        {STATUS_LABEL[o.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
