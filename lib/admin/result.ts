import type { z } from "zod";
import { fieldErrors, type FieldErrors } from "@/lib/auth/schemas";

/** Result of an admin operation, shown back in the form that triggered it. */
export type AdminResult<T = undefined> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; message: string; fieldErrors?: FieldErrors };

export const ok = <T = undefined>(message?: string, data?: T): AdminResult<T> => ({ ok: true, message, data });
export const fail = (message: string, errors?: FieldErrors): AdminResult<never> => ({ ok: false, message, fieldErrors: errors });
export const invalid = (error: z.ZodError): AdminResult<never> => fail("Please fix the highlighted fields.", fieldErrors(error));

/** Form state for useActionState in admin forms. */
export type AdminFormState = { status: "idle" } | ({ status: "done" } & AdminResult<unknown>);

type KnownDbError = "P2002" | "P2003" | "P2025";

/**
 * Run an admin write, turning the database errors a concurrent change can cause into a
 * normal form error instead of a 500: P2002 (unique value taken), P2003 (still referenced)
 * and P2025 (record no longer exists). Anything else is rethrown.
 */
export async function withKnownDbErrors<T>(
  run: () => Promise<AdminResult<T>>,
  messages: Partial<Record<KnownDbError, AdminResult<never>>>,
): Promise<AdminResult<T>> {
  try {
    return await run();
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? (err as { code: unknown }).code : null;
    const known = typeof code === "string" ? messages[code as KnownDbError] : undefined;
    if (known) return known;
    throw err;
  }
}
