import Image from "next/image";
import Link from "next/link";
import { getCurrentUser, isAdminRole } from "@/lib/auth/session";
import { site } from "@/lib/site";
import { NavLinks } from "./NavLinks";

export async function SiteHeader() {
  const user = await getCurrentUser();
  const account = user ? { name: user.name, isAdmin: isAdminRole(user.role) } : null;
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link href="/" className="brand">
          <Image src="/assets/kaai_logo.png" alt="" width={52} height={50} sizes="52px" className="logo" priority />
          <span className="brand-text">
            <span className="brand-name">
              <span className="full">
                KERALA ACADEMY FOR ARTIFICIAL INTELLIGENCE<span className="k-acronym gradient-text">(KAAI)</span>
              </span>
              <span className="short gradient-text">KAAI</span>
            </span>
            <span className="tagline">{site.tagline}</span>
          </span>
        </Link>
        <NavLinks account={account} />
      </div>
    </header>
  );
}
