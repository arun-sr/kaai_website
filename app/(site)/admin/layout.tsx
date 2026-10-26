import type { Metadata } from "next";
import { AdminNav } from "@/components/admin/AdminNav";
import { requireAdmin } from "@/lib/auth/session";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Every admin page is behind this check; non-admins get a 404. Pages re-check, and
 * every admin server action re-checks the role on its own (lib/admin/actions.ts).
 */
export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireAdmin();
  return (
    <div className="container admin-wrap">
      <AdminNav />
      <div className="admin-body">{children}</div>
    </div>
  );
}
