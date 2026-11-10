"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { deleteAccount } from "@/lib/account/delete";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email/outbox";
import { clientIp } from "@/lib/http";
import { AUTH_LIMITS, hitRateLimits } from "@/lib/rate-limit";
import { auth } from "./index";
import { authErrorMessage, GENERIC_ERROR, rateLimitedMessage } from "./errors";
import { safeNext } from "./redirect";
import {
  changePasswordSchema,
  emailOnlySchema,
  fieldErrors,
  formFields,
  profileSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  type FieldErrors,
} from "./schemas";
import { POLICY_VERSION } from "@/lib/policies";
import { getCurrentUser, userFromHeaders } from "./session";

/**
 * Server actions behind the auth forms. Every action validates its input on the
 * server, applies its own rate limit, and returns a message rather than throwing.
 * Passwords are never echoed back to the form.
 */

export interface FormState {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: FieldErrors;
  /** Non-secret values to refill the form after an error. */
  values?: Record<string, string>;
}

const error = (message: string, extra: Partial<FormState> = {}): FormState => ({ status: "error", message, ...extra });

/** Where the verification link sends people: a confirmation page that then continues to `next`. */
function verifiedCallback(next: string) {
  return `/verified?next=${encodeURIComponent(next)}`;
}

export async function signUpAction(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = formFields(form, ["name", "email", "password", "confirmPassword", "next", "acceptTerms"] as const);
  const next = safeNext(raw.next);
  const values = { name: raw.name, email: raw.email };
  const parsed = signUpSchema.safeParse(raw);
  if (!parsed.success) return error("Please fix the highlighted fields.", { fieldErrors: fieldErrors(parsed.error), values });

  const h = await headers();
  const limit = await hitRateLimits([{ key: `sign-up:ip:${clientIp(h)}`, rule: AUTH_LIMITS.signUpPerIp }]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec), { values });

  try {
    // For an email that already has an account, Better Auth returns the same response
    // as a new sign-up and emails the owner instead, so this can't reveal who is registered.
    await auth.api.signUpEmail({
      body: {
        name: parsed.data.name,
        email: parsed.data.email,
        password: parsed.data.password,
        callbackURL: verifiedCallback(next),
        termsVersion: POLICY_VERSION,
      },
      headers: h,
    });
  } catch (err) {
    return error(authErrorMessage(err), { values });
  }
  redirect(`/verify-email?email=${encodeURIComponent(parsed.data.email)}&next=${encodeURIComponent(next)}`);
}

export async function signInAction(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = formFields(form, ["email", "password", "next"] as const);
  const next = safeNext(raw.next);
  const values = { email: raw.email };
  const parsed = signInSchema.safeParse(raw);
  if (!parsed.success) return error("Please fix the highlighted fields.", { fieldErrors: fieldErrors(parsed.error), values });

  const h = await headers();
  const limit = await hitRateLimits([
    { key: `sign-in:ip:${clientIp(h)}`, rule: AUTH_LIMITS.signInPerIp },
    { key: `sign-in:email-ip:${parsed.data.email}:${clientIp(h)}`, rule: AUTH_LIMITS.signInPerEmailAndIp },
    { key: `sign-in:email:${parsed.data.email}`, rule: AUTH_LIMITS.signInPerEmail },
  ]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec), { values });

  try {
    await auth.api.signInEmail({
      body: { email: parsed.data.email, password: parsed.data.password, callbackURL: verifiedCallback(next) },
      headers: h,
    });
  } catch (err) {
    return error(authErrorMessage(err), { values });
  }
  redirect(next);
}

export async function signOutAction(): Promise<void> {
  try {
    await auth.api.signOut({ headers: await headers() });
  } catch (err) {
    console.error("auth: sign-out failed", err);
  }
  redirect("/");
}

export async function requestPasswordResetAction(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = formFields(form, ["email"] as const);
  const parsed = emailOnlySchema.safeParse(raw);
  if (!parsed.success) return error("Enter a valid email address.", { fieldErrors: fieldErrors(parsed.error), values: raw });

  const h = await headers();
  const limit = await hitRateLimits([
    { key: `recovery:ip:${clientIp(h)}`, rule: AUTH_LIMITS.recoveryPerIp },
    { key: `recovery:email:${parsed.data.email}`, rule: AUTH_LIMITS.recoveryPerEmail },
  ]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec), { values: raw });

  try {
    await auth.api.requestPasswordReset({ body: { email: parsed.data.email, redirectTo: "/reset-password" }, headers: h });
  } catch (err) {
    console.error("auth: password reset request failed", err);
  }
  // Same answer whether or not the account exists.
  return {
    status: "success",
    message: `If an account exists for ${parsed.data.email}, we've sent a link to reset the password. It expires in 1 hour.`,
  };
}

export async function resetPasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = formFields(form, ["token", "password", "confirmPassword"] as const);
  const parsed = resetPasswordSchema.safeParse(raw);
  if (!parsed.success) return error("Please fix the highlighted fields.", { fieldErrors: fieldErrors(parsed.error) });

  const h = await headers();
  const limit = await hitRateLimits([{ key: `reset:ip:${clientIp(h)}`, rule: AUTH_LIMITS.resetPerIp }]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec));

  try {
    // Also signs the account out everywhere (revokeSessionsOnPasswordReset) and emails a security notice.
    await auth.api.resetPassword({ body: { token: parsed.data.token, newPassword: parsed.data.password }, headers: h });
  } catch (err) {
    return error(authErrorMessage(err));
  }
  redirect("/login?reset=1");
}

export async function resendVerificationAction(_prev: FormState, form: FormData): Promise<FormState> {
  const raw = formFields(form, ["email", "next"] as const);
  const next = safeNext(raw.next);
  const parsed = emailOnlySchema.safeParse(raw);
  if (!parsed.success) return error("Enter a valid email address.", { fieldErrors: fieldErrors(parsed.error), values: raw });

  const h = await headers();
  const limit = await hitRateLimits([
    { key: `recovery:ip:${clientIp(h)}`, rule: AUTH_LIMITS.recoveryPerIp },
    { key: `verify:email:${parsed.data.email}`, rule: AUTH_LIMITS.recoveryPerEmail },
  ]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec), { values: raw });

  try {
    await auth.api.sendVerificationEmail({ body: { email: parsed.data.email, callbackURL: verifiedCallback(next) }, headers: h });
  } catch (err) {
    console.error("auth: resend verification failed", err);
  }
  return {
    status: "success",
    message: `If ${parsed.data.email} has an unverified account, we've sent a new verification link.`,
    values: raw,
  };
}

export async function updateProfileAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/account");
  const raw = formFields(form, ["name", "phone"] as const);
  const parsed = profileSchema.safeParse(raw);
  if (!parsed.success) return error("Please fix the highlighted fields.", { fieldErrors: fieldErrors(parsed.error), values: raw });
  try {
    await db.user.update({ where: { id: user.id }, data: { name: parsed.data.name, phone: parsed.data.phone } });
  } catch (err) {
    console.error("account: profile update failed", err);
    return error(GENERIC_ERROR, { values: raw });
  }
  return { status: "success", message: "Your details have been saved.", values: { name: parsed.data.name, phone: parsed.data.phone ?? "" } };
}

export async function changePasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/account");
  const raw = formFields(form, ["currentPassword", "password", "confirmPassword"] as const);
  const parsed = changePasswordSchema.safeParse(raw);
  if (!parsed.success) return error("Please fix the highlighted fields.", { fieldErrors: fieldErrors(parsed.error) });

  const limit = await hitRateLimits([{ key: `password-change:user:${user.id}`, rule: AUTH_LIMITS.passwordChangePerUser }]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec));

  try {
    await auth.api.changePassword({
      body: { currentPassword: parsed.data.currentPassword, newPassword: parsed.data.password, revokeOtherSessions: true },
      headers: await headers(),
    });
  } catch (err) {
    return error(authErrorMessage(err));
  }
  await sendEmail({ template: "password_changed", to: user.email, toUserId: user.id, payload: { name: user.name } });
  // Better Auth rotates the session cookie here, which refreshes the page and would drop
  // in-form state, so the confirmation travels in the URL instead.
  redirect("/account?password=changed");
}

/**
 * Delete the signed-in student's account (Privacy Policy, right to erasure).
 * Requires the current password and typing DELETE, then anonymises the account.
 */
export async function deleteAccountAction(_prev: FormState, form: FormData): Promise<FormState> {
  // Uncached lookup: the page rendered after the redirect must not reuse a cached signed-in user.
  const user = await userFromHeaders(await headers());
  if (!user) redirect("/login?next=/account");
  const raw = formFields(form, ["password", "confirm"] as const);
  if (raw.confirm.trim() !== "DELETE") return error("Type DELETE to confirm.", { fieldErrors: { confirm: "Type DELETE in capitals." } });
  if (!raw.password) return error("Enter your password.", { fieldErrors: { password: "Enter your password." } });

  const limit = await hitRateLimits([{ key: `delete-account:user:${user.id}`, rule: AUTH_LIMITS.passwordChangePerUser }]);
  if (!limit.allowed) return error(rateLimitedMessage(limit.retryAfterSec));

  const h = await headers();
  try {
    await auth.api.verifyPassword({ body: { password: raw.password }, headers: h });
  } catch {
    return error("That password is incorrect.", { fieldErrors: { password: "That password is incorrect." } });
  }
  const r = await deleteAccount(user.id);
  if (!r.ok) return error(r.message);
  // Sessions are already gone; this also expires the cookie in the browser.
  await auth.api.signOut({ headers: h }).catch(() => undefined);
  redirect("/account-deleted");
}
