"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export const NAV_ITEMS = [
  { href: "/", label: "Home" },
  { href: "/courses", label: "Courses" },
  { href: "/programs", label: "Programs" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
] as const;

function isCurrent(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

interface Props {
  /** Signed-in viewer, or null. Only display data — every protected page checks access on the server. */
  account: { name: string; isAdmin: boolean } | null;
}

export function NavLinks({ account }: Props) {
  const pathname = usePathname();
  const menuRef = useRef<HTMLDetailsElement>(null);

  // Close the mobile menu after client-side navigation.
  useEffect(() => {
    if (menuRef.current) menuRef.current.open = false;
  }, [pathname]);

  const items: { href: string; label: string }[] = [...NAV_ITEMS];
  if (account) {
    items.push({ href: "/dashboard", label: "My Learning" }, { href: "/account", label: "Account" });
    if (account.isAdmin) items.push({ href: "/admin", label: "Admin" });
  } else {
    items.push({ href: "/login", label: "Login" });
  }

  const links = items.map((item) => (
    <Link key={item.href} href={item.href} aria-current={isCurrent(pathname, item.href) ? "page" : undefined}>
      {item.label}
    </Link>
  ));

  return (
    <>
      <nav className="main-nav" aria-label="Primary">
        {links}
        <Link className="btn primary small" href="/courses">
          Explore Courses
        </Link>
      </nav>
      <details className="mobile-nav" ref={menuRef}>
        <summary aria-label="Open menu">Menu</summary>
        <nav className="mobile-nav-panel" aria-label="Primary">
          {links}
          <Link className="btn primary" href="/courses">
            Explore Courses
          </Link>
        </nav>
      </details>
    </>
  );
}
