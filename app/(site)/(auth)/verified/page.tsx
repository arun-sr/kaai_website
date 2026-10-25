import type { Metadata } from "next";
import Link from "next/link";
import { ResendVerificationForm } from "@/components/forms/AuthForms";
import { callbackErrorMessage } from "@/lib/auth/errors";
import { safeNext } from "@/lib/auth/redirect";
import { getCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Email verification" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Better Auth sends people here after they click the verification link (with ?error=… if it failed). */
export default async function VerifiedPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const errorMessage = callbackErrorMessage(typeof sp.error === "string" ? sp.error : undefined);

  if (errorMessage) {
    return (
      <>
        <h1>We couldn&apos;t verify your email</h1>
        <p className="form-message error" role="alert">
          {errorMessage}
        </p>
        <ResendVerificationForm next={next} />
      </>
    );
  }

  const user = await getCurrentUser();
  return (
    <>
      <h1>Email verified</h1>
      <p className="form-message success" role="status">
        Thanks{user ? `, ${user.name}` : ""}. Your account is ready.
      </p>
      <Link className="btn primary large block" href={user ? next : `/login?next=${encodeURIComponent(next)}`}>
        {user ? "Continue" : "Sign in"}
      </Link>
    </>
  );
}
