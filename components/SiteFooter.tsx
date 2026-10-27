import Link from "next/link";
import { POLICY_PAGES } from "@/lib/policies";
import { site, telHref } from "@/lib/site";

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <h2>
              {site.name} ({site.shortName})
            </h2>
            <p>{site.address.display}</p>
            <p>
              <a href={`mailto:${site.email}`}>{site.email}</a>
            </p>
            <p>
              {site.phones.map((p, i) => (
                <span key={p}>
                  {i > 0 && ", "}
                  <a href={telHref(p)}>{p}</a>
                </span>
              ))}
            </p>
          </div>
          <nav aria-label="Footer">
            <h2>Explore</h2>
            <ul>
              <li>
                <Link href="/courses">Courses</Link>
              </li>
              <li>
                <Link href="/programs">Programs &amp; workshops</Link>
              </li>
              <li>
                <Link href="/about">About KAAI</Link>
              </li>
              <li>
                <Link href="/contact">Contact &amp; support</Link>
              </li>
            </ul>
          </nav>
          <nav aria-label="Legal">
            <h2>Policies</h2>
            <ul>
              {POLICY_PAGES.map((p) => (
                <li key={p.href}>
                  <Link href={p.href}>{p.title}</Link>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <h2>Follow</h2>
            <ul>
              {site.social.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                    {s.label}: {s.handle}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="footer-bottom">
          <p>
            © {year} {site.name} ({site.shortName}). All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}
