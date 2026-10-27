import type { Metadata } from "next";
import Link from "next/link";
import { ChangePasswordForm, DeleteAccountForm, ProfileForm } from "@/components/forms/AuthForms";
import { signOutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { site } from "@/lib/site";

export const metadata: Metadata = { title: "Account" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AccountPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser("/account");
  const passwordChanged = (await searchParams).password === "changed";
  const acceptedAt = (await db.user.findUnique({ where: { id: user.id }, select: { termsAcceptedAt: true } }))?.termsAcceptedAt ?? null;

  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">Account</h1>
        <p>Signed in as {user.email}</p>
      </div>
      <div className="container account-grid">
        <section className="card" aria-labelledby="profile-heading">
          <h2 id="profile-heading">Your details</h2>
          <ProfileForm name={user.name} phone={user.phone} />
        </section>
        <section className="card" aria-labelledby="password-heading">
          <h2 id="password-heading">Change password</h2>
          {passwordChanged && (
            <p className="form-message success" role="status">
              Password changed. You&apos;ve been signed out on your other devices.
            </p>
          )}
          <ChangePasswordForm />
        </section>
        <section className="card" aria-labelledby="signout-heading">
          <h2 id="signout-heading">Sign out</h2>
          <p>Sign out of KAAI on this device.</p>
          <form action={signOutAction}>
            <button className="btn outline" type="submit" style={{ marginTop: 16 }}>
              Sign out
            </button>
          </form>
        </section>
        <section className="card" aria-labelledby="privacy-heading">
          <h2 id="privacy-heading">Your data</h2>
          <p>
            You accepted our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>
            {acceptedAt ? ` on ${acceptedAt.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}` : ""}. To get a copy of
            the personal data we hold about you, email <a href={`mailto:${site.email}?subject=Data%20request`}>{site.email}</a>.
          </p>
        </section>
        {user.role === "STUDENT" && (
          <section className="card danger-zone" aria-labelledby="delete-heading">
            <h2 id="delete-heading">Delete account</h2>
            <p>
              This removes your name, email, phone, password and learning progress, and ends access to your courses. Purchase records are kept
              in anonymised form for accounting. This can&apos;t be undone.
            </p>
            <DeleteAccountForm />
          </section>
        )}
      </div>
    </>
  );
}
