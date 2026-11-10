import { clientIp } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Receives Content-Security-Policy-Report-Only violations (report-uri in next.config.ts)
 * and logs a short summary, so the policy can be enforced once real traffic shows it's clean.
 * Reports are untrusted input: size-capped, rate-limited per IP, and never stored.
 */
export async function POST(request: Request) {
  const limit = await hitRateLimit(`csp-report:ip:${clientIp(request.headers)}`, { limit: 30, windowSec: 60 });
  if (!limit.allowed) return new Response(null, { status: 204 });

  const raw = (await request.text().catch(() => "")).slice(0, 8_000);
  try {
    const body = JSON.parse(raw) as { "csp-report"?: Record<string, unknown> };
    const r = body["csp-report"] ?? {};
    const field = (k: string) => String(r[k] ?? "").slice(0, 200);
    // Only the page path, never its query string (it can hold emails or tokens).
    const page = field("document-uri").split("?")[0];
    console.warn(`csp-report: ${field("violated-directive") || field("effective-directive")} blocked ${field("blocked-uri")} on ${page}`);
  } catch {
    // Not JSON: ignore.
  }
  return new Response(null, { status: 204 });
}
