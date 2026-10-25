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

export function NavLinks() {
  const pathname = usePathname();
  const menuRef = useRef<HTMLDetailsElement>(null);

  // Close the mobile menu after client-side navigation.
  useEffect(() => {
    if (menuRef.current) menuRef.current.open = false;
  }, [pathname]);

  const links = NAV_ITEMS.map((item) => (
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
