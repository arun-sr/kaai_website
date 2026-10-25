import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({ status: "ok", db: "ok" });
  } catch {
    // Don't leak connection details.
    return Response.json({ status: "degraded", db: "unreachable" }, { status: 503 });
  }
}
