import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="container" style={{ padding: "64px 16px" }}>
        <div className="empty-state">
          <h1 style={{ fontSize: 28 }}>Page not found</h1>
          <p>The page you&apos;re looking for doesn&apos;t exist or is no longer available.</p>
          <div className="cta-row" style={{ justifyContent: "center" }}>
            <Link className="btn primary" href="/courses">
              Explore Courses
            </Link>
            <Link className="btn outline" href="/">
              Go to homepage
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
