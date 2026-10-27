import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Account deleted" };

export default function AccountDeletedPage() {
  return (
    <>
      <h1>Your account has been deleted</h1>
      <p className="form-message success" role="status">
        We&apos;ve removed your name, email address, phone number, password and learning history.
      </p>
      <p className="muted">
        Records of past purchases are kept in anonymised form for accounting, as explained in our <Link href="/privacy">Privacy Policy</Link>. If
        you change your mind, you&apos;re welcome to create a new account.
      </p>
      <Link className="btn primary large block" href="/" style={{ marginTop: 20 }}>
        Go to homepage
      </Link>
    </>
  );
}
