import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Role } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { auth } from "./index";
import { loginHref } from "./redirect";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  emailVerified: boolean;
}

export const isAdminRole = (role: Role) => role === "ADMIN" || role === "SUPER_ADMIN";

/**
 * Resolve the signed-in user from request headers. The role is always read from
 * the database (never from the session or the client), so promotions and
 * demotions take effect on the next request. Deleted accounts resolve to null.
 */
export async function userFromHeaders(requestHeaders: Headers): Promise<CurrentUser | null> {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, phone: true, role: true, emailVerified: true, deletedAt: true },
  });
  if (!user || user.deletedAt || !user.emailVerified) return null;
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, emailVerified: user.emailVerified };
}

/** The signed-in user for this request, or null. Cached per request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => userFromHeaders(await headers()));

/** For protected pages: redirect to login (returning here afterwards) if signed out. */
export async function requireUser(returnTo: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(loginHref(returnTo));
  return user;
}

/**
 * For admin pages and actions. Non-admins get a 404 rather than a 403 so the
 * admin area isn't advertised. Hiding links is never the only protection.
 */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !isAdminRole(user.role)) notFound();
  return user;
}

/** For API route handlers: a user or a ready-made 401/403 response. */
export async function authorizeApi(
  request: Request,
  opts: { admin?: boolean } = {},
): Promise<{ user: CurrentUser; response?: undefined } | { user?: undefined; response: Response }> {
  const user = await userFromHeaders(request.headers);
  if (!user) return { response: Response.json({ error: "unauthorized" }, { status: 401 }) };
  if (opts.admin && !isAdminRole(user.role)) return { response: Response.json({ error: "forbidden" }, { status: 403 }) };
  return { user };
}
