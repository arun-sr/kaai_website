import Link from "next/link";
import { requireAdmin } from "@/lib/auth/session";
import { renderEmail, type TemplateName, type TemplatePayload } from "@/lib/email/templates";
import { absoluteUrl } from "@/lib/site";

/** Sample data for every transactional email, so staff can review wording without sending anything. */
const SAMPLES: { [T in TemplateName]: { label: string; payload: TemplatePayload<T> } } = {
  verify_email: { label: "Verify email (sign-up)", payload: { name: "Asha", url: absoluteUrl("/api/auth/verify-email?token=SAMPLE") } },
  existing_account_signup: {
    label: "Someone tried to sign up with an existing email",
    payload: { name: "Asha", loginUrl: absoluteUrl("/login"), resetUrl: absoluteUrl("/forgot-password") },
  },
  reset_password: { label: "Password reset", payload: { name: "Asha", url: absoluteUrl("/api/auth/reset-password/SAMPLE") } },
  password_changed: { label: "Password changed (security notice)", payload: { name: "Asha" } },
  purchase_confirmation: {
    label: "Purchase receipt and course access",
    payload: { name: "Asha", orderRef: "KAAI-2026-000123", items: ["Python for AI — Foundations"], total: "₹1,499.00", dashboardUrl: absoluteUrl("/dashboard") },
  },
  enrollment_granted: {
    label: "Access granted by an admin",
    payload: { name: "Asha", courseTitle: "Python for AI — Foundations", learnUrl: absoluteUrl("/learn/python-for-ai") },
  },
  refund_request_received: { label: "Refund request received", payload: { name: "Asha", orderRef: "KAAI-2026-000123", withinPolicy: true } },
  refund_processed: { label: "Refund processed", payload: { name: "Asha", orderRef: "KAAI-2026-000123", amount: "₹1,499.00", accessRemoved: true } },
  admin_alert: {
    label: "Staff alert (example: dispute)",
    payload: { title: "Payment disputed: KAAI-2026-000123", lines: ["asha@example.com disputed 1499 INR.", "Respond in the Razorpay dashboard."], url: absoluteUrl("/admin/orders") },
  },
  certificate_issued: {
    label: "Certificate issued",
    payload: { name: "Asha", courseTitle: "Python for AI", url: absoluteUrl("/certificates/example") },
  },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AdminEmailsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const names = Object.keys(SAMPLES) as TemplateName[];
  const raw = (await searchParams).t;
  const current = names.includes(raw as TemplateName) ? (raw as TemplateName) : names[0]!;
  const rendered = renderEmail(current, SAMPLES[current].payload as never);

  return (
    <>
      <div className="admin-head">
        <h1>Email previews</h1>
      </div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Every email the platform sends, with sample data. Nothing is sent from this page.
      </p>
      <nav className="category-chips" aria-label="Templates">
        {names.map((n) => (
          <Link key={n} className="chip" href={`/admin/emails?t=${n}`} aria-current={n === current ? "true" : undefined}>
            {SAMPLES[n].label}
          </Link>
        ))}
      </nav>
      <section className="card admin-section">
        <p>
          <strong>Subject:</strong> {rendered.subject}
        </p>
        <iframe className="email-preview" title={`Preview: ${SAMPLES[current].label}`} srcDoc={rendered.html} sandbox="" />
        <details style={{ marginTop: 12 }}>
          <summary>Plain-text version</summary>
          <pre className="email-text">{rendered.text}</pre>
        </details>
      </section>
    </>
  );
}
