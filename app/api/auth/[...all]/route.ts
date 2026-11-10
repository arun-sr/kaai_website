import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

// Better Auth's HTTP endpoints: email verification links, password-reset links, session lookups.
const handler = toNextJsHandler(auth);

export const GET = handler.GET;

/**
 * The site's forms call Better Auth from server actions (lib/auth/actions.ts), where the
 * per-email and per-IP limits in Postgres apply and inputs are validated. Calling the same
 * endpoints over HTTP would skip all of that (e.g. flooding someone with reset emails from
 * many IPs, or updating a profile without validation), so POST is closed except sign-out.
 */
const OPEN_POST_PATHS = new Set(["/api/auth/sign-out"]);

export async function POST(request: Request) {
  if (!OPEN_POST_PATHS.has(new URL(request.url).pathname)) {
    return Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return handler.POST(request);
}
