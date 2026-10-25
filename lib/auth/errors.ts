/**
 * Turn Better Auth errors into messages for people. Unknown errors get a generic
 * message; internal details are logged, never shown (PRD §20).
 */

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match an account.",
  EMAIL_NOT_VERIFIED: "Please verify your email first. We've sent a new verification link to your inbox.",
  INVALID_PASSWORD: "Your current password is incorrect.",
  INVALID_TOKEN: "This link is invalid or has expired. Request a new one below.",
  TOKEN_EXPIRED: "This link has expired. Request a new one below.",
  PASSWORD_TOO_SHORT: "That password is too short.",
  PASSWORD_TOO_LONG: "That password is too long.",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "That email and password don't match an account.",
};

export const GENERIC_ERROR = "Something went wrong. Please try again in a moment.";

export function authErrorCode(err: unknown): string | null {
  if (err && typeof err === "object" && "body" in err) {
    const body = (err as { body?: { code?: unknown } }).body;
    if (body && typeof body.code === "string") return body.code;
  }
  return null;
}

export function authErrorMessage(err: unknown): string {
  const code = authErrorCode(err);
  if (code && MESSAGES[code]) return MESSAGES[code];
  console.error("auth: unexpected error", err);
  return GENERIC_ERROR;
}

/** Message for ?error= codes Better Auth appends to verification/reset redirects. */
export function callbackErrorMessage(code: string | undefined): string | null {
  if (!code) return null;
  return MESSAGES[code] ?? "This link is invalid or has expired. Request a new one below.";
}

export function rateLimitedMessage(retryAfterSec: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  return `Too many attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;
}
