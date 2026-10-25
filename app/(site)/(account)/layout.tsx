import type { Metadata } from "next";

// Each page calls requireUser() itself so it can return the visitor to that page after login.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AccountLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
