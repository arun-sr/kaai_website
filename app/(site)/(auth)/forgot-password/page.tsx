import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/forms/AuthForms";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1>Reset your password</h1>
      <p className="muted">Enter the email you signed up with and we&apos;ll send you a link to choose a new password.</p>
      <ForgotPasswordForm />
      <p className="auth-switch">
        Remembered it? <Link href="/login">Sign in</Link>
      </p>
    </>
  );
}
