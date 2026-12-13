import type { Metadata } from "next";
import { AdminForm } from "@/components/admin/AdminForm";
import { checkIntegrationAction } from "@/lib/admin/actions";
import { integrationStatus } from "@/lib/admin/integrations";
import { requireAdmin } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Integrations" };
export const dynamic = "force-dynamic";

const BADGE = {
  ready: { label: "Ready", className: "badge green" },
  partial: { label: "Works with limits", className: "badge yellow" },
  missing: { label: "Not set up", className: "badge red" },
} as const;

const TEST_LABEL: Record<string, string> = {
  razorpay: "Test connection",
  bunny_stream: "Test connection",
  bunny_storage: "Test connection",
  email: "Send me a test email",
};

export default async function IntegrationsPage() {
  await requireAdmin();
  const items = integrationStatus();

  return (
    <>
      <div className="admin-head">
        <h1>Integrations</h1>
      </div>
      <p className="muted" style={{ marginBottom: 16 }}>
        Third-party services the site uses. Keys live in <code>deploy/.env.production</code> on the server, never in the admin. After
        changing them, run <code>bash deploy/deploy.sh --no-pull</code>, then test here. Secret values are never shown.
      </p>
      {items.map((i) => (
        <section key={i.id} className="card admin-section" aria-labelledby={`int-${i.id}`}>
          <div className="admin-head" style={{ marginBottom: 8 }}>
            <h2 id={`int-${i.id}`} className="admin-h2" style={{ margin: 0 }}>
              {i.name}
            </h2>
            <span className={BADGE[i.state].className}>{BADGE[i.state].label}</span>
          </div>
          <p>{i.purpose}</p>
          {i.missing.length > 0 && (
            <p>
              <strong>Still to set:</strong>{" "}
              {i.missing.map((m, n) => (
                <span key={m}>
                  {n > 0 && ", "}
                  <code>{m}</code>
                </span>
              ))}
            </p>
          )}
          {i.notes.length > 0 && (
            <ul className="muted">
              {i.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {i.testable && <AdminForm action={checkIntegrationAction} submitLabel={TEST_LABEL[i.id] ?? "Test"} hidden={{ service: i.id }} variant="outline" />}
        </section>
      ))}
    </>
  );
}
