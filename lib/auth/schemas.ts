import { z } from "zod";

import { PASSWORD_MAX, PASSWORD_MIN } from "./constants";

export { PASSWORD_MAX, PASSWORD_MIN };

const email = z
  .string({ error: "Enter your email address." })
  .trim()
  .toLowerCase()
  .max(254, "That email address is too long.")
  .pipe(z.email({ error: "Enter a valid email address." }));

const newPassword = z
  .string({ error: "Choose a password." })
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`);

const name = z
  .string({ error: "Enter your name." })
  .trim()
  .min(1, "Enter your name.")
  .max(80, "Use at most 80 characters.")
  .refine((v) => !/[<>]/.test(v), "Names can't contain < or >.");

// Indian and international numbers: optional +, then 8–15 digits, spaces/dashes allowed.
const phone = z
  .string()
  .trim()
  .max(20)
  .refine((v) => v === "" || /^\+?[0-9][0-9\s-]{6,18}[0-9]$/.test(v), "Enter a valid phone number.")
  .transform((v) => (v === "" ? null : v.replace(/[\s-]/g, "")));

const matching = <T extends { password: string; confirmPassword: string }>(s: z.ZodType<T>) =>
  s.refine((v) => v.password === v.confirmPassword, { message: "Passwords don't match.", path: ["confirmPassword"] });

export const signUpSchema = matching(
  z.object({
    name,
    email,
    password: newPassword,
    confirmPassword: z.string(),
    acceptTerms: z.literal("on", { error: "Please accept the Terms and Privacy Policy to create an account." }),
  }),
);

export const signInSchema = z.object({
  email,
  password: z.string({ error: "Enter your password." }).min(1, "Enter your password.").max(PASSWORD_MAX),
});

export const emailOnlySchema = z.object({ email });

export const resetPasswordSchema = matching(
  z.object({ token: z.string().min(1).max(512), password: newPassword, confirmPassword: z.string() }),
);

export const changePasswordSchema = matching(
  z.object({
    currentPassword: z.string().min(1, "Enter your current password.").max(PASSWORD_MAX),
    password: newPassword,
    confirmPassword: z.string(),
  }),
).refine((v) => v.password !== v.currentPassword, { message: "Choose a different password.", path: ["password"] });

export const profileSchema = z.object({ name, phone });

export type FieldErrors = Record<string, string>;

/** First error message per field, for showing next to inputs. */
export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}

/** Read named string fields from FormData (missing fields become ""). */
export function formFields<K extends string>(form: FormData, keys: readonly K[]): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const k of keys) {
    const v = form.get(k);
    out[k] = typeof v === "string" ? v : "";
  }
  return out;
}
