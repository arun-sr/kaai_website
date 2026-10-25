import type { Metadata } from "next";
import Link from "next/link";
import { ResendVerificationForm } from "@/components/forms/AuthForms";
import { safeNext } from "@/lib/auth/redirect";
import { emailOnlySchema } from "@/lib/auth/schemas";

export const metadata: Metadata = { title: "Check your email" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function VerifyEmailPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const parsed = emailOnlySchema.safeParse({ email: sp.email });
  const email = parsed.success ? parsed.data.email : undefined;

  return (
    <>
      <h1>Check your email</h1>
      <p className="muted">
        {email ? (
          <>
            We&apos;ve sent a verification link to <strong>{email}</strong>.
          </>
        ) : (
          "We've sent you a verification link."
        )}{" "}
        Open it to finish creating your account. The link expires in 1 hour.
      </p>
      <p className="muted">Can&apos;t find it? Check your spam folder, or send a new link:</p>
      <ResendVerificationForm email={email} next={next} />
      <p className="auth-switch">
        Already verified? <Link href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
      </p>
    </>
  );
}
