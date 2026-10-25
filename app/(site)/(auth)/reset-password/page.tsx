import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/components/forms/AuthForms";
import { callbackErrorMessage } from "@/lib/auth/errors";

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Reached from the reset email via Better Auth, which adds ?token=… or ?error=…. */
export default async function ResetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const errorMessage = callbackErrorMessage(typeof sp.error === "string" ? sp.error : undefined);

  if (errorMessage || !token) {
    return (
      <>
        <h1>Reset link not valid</h1>
        <p className="form-message error" role="alert">
          {errorMessage ?? "This reset link is incomplete. Request a new one below."}
        </p>
        <Link className="btn primary large block" href="/forgot-password">
          Request a new link
        </Link>
      </>
    );
  }

  return (
    <>
      <h1>Choose a new password</h1>
      <p className="muted">You&apos;ll be signed out on all devices and can then sign in with the new password.</p>
      <ResetPasswordForm token={token} />
    </>
  );
}
