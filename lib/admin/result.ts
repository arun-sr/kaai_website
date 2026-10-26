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
