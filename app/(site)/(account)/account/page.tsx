import type { Metadata } from "next";
import { ChangePasswordForm, ProfileForm } from "@/components/forms/AuthForms";
import { signOutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Account" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AccountPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser("/account");
  const passwordChanged = (await searchParams).password === "changed";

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
      </div>
    </>
  );
}
