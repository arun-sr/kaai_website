import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/forms/AuthForms";
import { safeNext } from "@/lib/auth/redirect";
import { getCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sign in" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getCurrentUser()) redirect(next);

  return (
    <>
      <h1>Sign in</h1>
      <p className="muted">Welcome back. Sign in to continue learning.</p>
      {sp.reset === "1" && (
        <p className="form-message success" role="status">
          Your password has been changed. Sign in with your new password.
        </p>
      )}
      <SignInForm next={next} />
      <p className="auth-switch">
        New to KAAI? <Link href={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link>
      </p>
    </>
  );
}
