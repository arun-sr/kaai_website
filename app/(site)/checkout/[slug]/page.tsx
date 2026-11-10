import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CheckoutButton } from "@/components/CheckoutButton";
import { requireUser } from "@/lib/auth/session";
import { getPublicCourse } from "@/lib/catalog/queries";
import { DEFAULT_ACCESS_TERMS, DEFAULT_UPDATE_POLICY, NO_CERTIFICATE, REFUND_SUMMARY } from "@/lib/course-terms";
import { getEnrollment } from "@/lib/enrollment/queries";
import { formatInr } from "@/lib/money";
import { paymentsEnabled } from "@/lib/payments/config";
import { calculateTotals, taxConfigFromEnv } from "@/lib/pricing/tax";
import { site } from "@/lib/site";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

type Params = Promise<{ slug: string }>;

export default async function CheckoutPage({ params }: { params: Params }) {
  const { slug } = await params;
  const user = await requireUser(`/checkout/${slug}`);
  const course = await getPublicCourse(slug);
  if (!course) notFound();

  const enrollment = await getEnrollment(user.id, course.id);
  if (enrollment?.status === "ACTIVE") redirect("/dashboard");
  // Access removed by staff can't be bought back; the course page explains why.
  if (enrollment?.status === "REVOKED" && enrollment.revokeKind === "ADMIN") redirect(`/courses/${course.slug}`);

  const tax = taxConfigFromEnv();
  const totals = calculateTotals(course.pricePaise, tax);
  const enabled = paymentsEnabled();

  return (
    <div className="container checkout-wrap">
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <ol>
          <li>
            <Link href="/courses">Courses</Link>
          </li>
          <li>
            <Link href={`/courses/${course.slug}`}>{course.title}</Link>
          </li>
          <li aria-current="page">Checkout</li>
        </ol>
      </nav>
      <h1 className="gradient-text" style={{ fontSize: 34, margin: "12px 0 24px" }}>
        Checkout
      </h1>

      <div className="checkout-grid">
        <section className="card" aria-labelledby="summary-heading">
          <h2 id="summary-heading">Order summary</h2>
          <table className="summary-table">
            <tbody>
              <tr>
                <th scope="row">{course.title}</th>
                <td>{formatInr(course.pricePaise)}</td>
              </tr>
              {tax.mode === "exclusive" && (
                <tr>
                  <th scope="row">GST ({tax.rateBps / 100}%)</th>
                  <td>{formatInr(totals.taxPaise)}</td>
                </tr>
              )}
              <tr className="total">
                <th scope="row">Total (one-time payment)</th>
                <td>{totals.totalPaise === 0 ? "Free" : formatInr(totals.totalPaise)}</td>
              </tr>
            </tbody>
          </table>
          {tax.mode === "inclusive" && (
            <p className="purchase-note">
              Includes GST ({tax.rateBps / 100}%) of {formatInr(totals.taxPaise)}.
            </p>
          )}
          {tax.mode === "none" && <p className="purchase-note">No additional taxes or fees.</p>}

          <h3 style={{ fontSize: 16, margin: "20px 0 8px" }}>What you&apos;re buying</h3>
          <ul className="check-list">
            <li>{course.accessTerms ?? DEFAULT_ACCESS_TERMS}</li>
            <li>{course.updatePolicy ?? DEFAULT_UPDATE_POLICY}</li>
            <li>{course.certificateInfo ?? NO_CERTIFICATE}</li>
            <li>
              <strong>Refunds:</strong> {REFUND_SUMMARY}
            </li>
          </ul>
        </section>

        <section className="card" aria-labelledby="pay-heading">
          <h2 id="pay-heading">Payment</h2>
          <p className="muted" style={{ marginBottom: 16 }}>
            Buying as <strong>{user.email}</strong>. The course will be added to this account.
          </p>
          {enabled ? (
            <>
              <CheckoutButton
                courseSlug={course.slug}
                label={totals.totalPaise === 0 ? "Enroll for free" : `Pay ${formatInr(totals.totalPaise)} securely`}
              />
              <p className="purchase-note" style={{ marginTop: 12 }}>
                By paying you agree to our <Link href="/terms">Terms</Link>, <Link href="/refund-policy">Refund Policy</Link> and{" "}
                <Link href="/course-access-policy">Course Access</Link> terms. Payments are processed by Razorpay (cards, UPI, net banking and
                wallets). KAAI never sees or stores your card details.
              </p>
            </>
          ) : (
            <p className="notice">
              Online payment is opening soon. To enroll now,{" "}
              <a href={site.whatsapp.url} target="_blank" rel="noopener noreferrer">
                message us on WhatsApp
              </a>{" "}
              or <a href={`mailto:${site.email}?subject=${encodeURIComponent(`Enrolling in ${course.title}`)}`}>email us</a>.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
