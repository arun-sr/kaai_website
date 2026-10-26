import { audit } from "@/lib/audit";
import { isAdminRole, userFromHeaders } from "@/lib/auth/session";
import { ordersCsv, parseOrderFilter } from "@/lib/admin/queries";

export const dynamic = "force-dynamic";

/** Orders report for accounting (admins only). Uses the same filters as /admin/orders. */
export async function GET(request: Request) {
  const user = await userFromHeaders(request.headers);
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!isAdminRole(user.role)) return Response.json({ error: "forbidden" }, { status: 403 });
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const filter = parseOrderFilter(params);
  const csv = await ordersCsv(filter);
  // Exports contain personal data, so who downloaded what is recorded.
  await audit({ actorId: user.id, action: "report.orders_exported", entityType: "Report", entityId: "orders", after: { ...filter } });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kaai-orders-${stamp}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
