"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  changePasswordAction,
  deleteAccountAction,
  requestPasswordResetAction,
  resendVerificationAction,
  resetPasswordAction,
  signInAction,
  signUpAction,
  updateProfileAction,
  type FormState,
} from "@/lib/auth/actions";
import { PASSWORD_MIN } from "@/lib/auth/constants";
import { legalFacts } from "@/lib/policies";
import { Field, FormMessage, SubmitButton } from "./Form";

const idle: FormState = { status: "idle" };
const passwordHint = `At least ${PASSWORD_MIN} characters. A short phrase is easier to remember.`;

export function SignInForm({ next }: { next: string }) {
  const [state, action] = useActionState(signInAction, idle);
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required error={state.fieldErrors?.password} />
      <p className="form-aside">
        <Link href="/forgot-password">Forgot your password?</Link>
      </p>
      <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
    </form>
  );
}

export function SignUpForm({ next }: { next: string }) {
  const [state, action] = useActionState(signUpAction, idle);
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next} />
      <Field label="Full name" name="name" autoComplete="name" required maxLength={80} defaultValue={state.values?.name} error={state.fieldErrors?.name} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} hint={passwordHint} error={state.fieldErrors?.password} />
      <Field label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirmPassword} />
      <div className="field checkbox">
        <label>
          <input
            type="checkbox"
            name="acceptTerms"
            required
            aria-invalid={state.fieldErrors?.acceptTerms ? true : undefined}
            aria-describedby={state.fieldErrors?.acceptTerms ? "acceptTerms-error" : undefined}
          />{" "}
          <span>
            I agree to the{" "}
            <Link href="/terms" target="_blank">
              Terms and Conditions
            </Link>{" "}
            and{" "}
            <Link href="/privacy" target="_blank">
              Privacy Policy
            </Link>
            . I am {legalFacts.minimumAge} or older, or my parent or guardian is creating this account for me.
          </span>
        </label>
        {state.fieldErrors?.acceptTerms && (
          <small id="acceptTerms-error" className="field-error">
            {state.fieldErrors.acceptTerms}
          </small>
        )}
      </div>
      <SubmitButton pendingText="Creating account…">Create account</SubmitButton>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action] = useActionState(requestPasswordResetAction, idle);
  if (state.status === "success") return <FormMessage state={state} />;
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.fieldErrors?.email} />
      <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, idle);
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} hint={passwordHint} error={state.fieldErrors?.password} />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingText="Saving…">Save new password</SubmitButton>
      {state.status === "error" && (
        <p className="form-aside">
          <Link href="/forgot-password">Request a new reset link</Link>
        </p>
      )}
    </form>
  );
}

export function ResendVerificationForm({ email, next }: { email?: string; next: string }) {
  const [state, action] = useActionState(resendVerificationAction, idle);
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email ?? email} error={state.fieldErrors?.email} />
      <SubmitButton pendingText="Sending…">Send a new link</SubmitButton>
    </form>
  );
}

export function ProfileForm({ name, phone }: { name: string; phone: string | null }) {
  const [state, action] = useActionState(updateProfileAction, idle);
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <Field label="Full name" name="name" autoComplete="name" required maxLength={80} defaultValue={state.values?.name ?? name} error={state.fieldErrors?.name} />
      <Field
        label="Phone (optional)"
        name="phone"
        type="tel"
        autoComplete="tel"
        maxLength={20}
        defaultValue={state.values?.phone ?? phone ?? ""}
        hint="Only used to contact you about your courses or orders."
        error={state.fieldErrors?.phone}
      />
      <SubmitButton pendingText="Saving…">Save details</SubmitButton>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action] = useActionState(changePasswordAction, idle);
  return (
    <form action={action} className="auth-form" noValidate>
      <FormMessage state={state} />
      <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required error={state.fieldErrors?.currentPassword} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} hint={passwordHint} error={state.fieldErrors?.password} />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required error={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingText="Changing…">Change password</SubmitButton>
    </form>
  );
}

export function DeleteAccountForm() {
  const [state, action] = useActionState(deleteAccountAction, idle);
  return (
    <form
      action={action}
      className="auth-form"
      noValidate
      onSubmit={(e) => {
        if (!window.confirm("Permanently delete your account? Your courses and progress will be removed. This can't be undone.")) e.preventDefault();
      }}
    >
      <FormMessage state={state} />
      <Field id="delete-password" label="Your password" name="password" type="password" autoComplete="current-password" required error={state.fieldErrors?.password} />
      <Field id="delete-confirm" label="Type DELETE to confirm" name="confirm" autoComplete="off" required error={state.fieldErrors?.confirm} />
      <button className="btn danger" type="submit">
        Delete my account
      </button>
    </form>
  );
}
