import Link from "next/link";
import { POLICIES_REVIEWED, POLICY_LAST_UPDATED, POLICY_PAGES } from "@/lib/policies";

/** Shared frame for the policy pages: title, date, draft banner and links to the others. */
export function PolicyPage({ title, path, children }: { title: string; path: string; children: React.ReactNode }) {
  return (
    <div className="container policy-wrap">
      <article className="policy">
        <h1 className="gradient-text">{title}</h1>
        <p className="muted">Last updated: {POLICY_LAST_UPDATED}</p>
        {!POLICIES_REVIEWED && (
          <p className="notice" role="note">
            Draft: this policy is awaiting review by KAAI. Items marked “to be confirmed” will be completed before online sales open.
          </p>
        )}
        <div className="prose policy-body">{children}</div>
      </article>
      <nav className="policy-nav" aria-label="Policies">
        <h2>Policies</h2>
        <ul>
          {POLICY_PAGES.map((p) => (
            <li key={p.href}>
              <Link href={p.href} aria-current={p.href === path ? "page" : undefined}>
                {p.title}
              </Link>
            </li>
          ))}
          <li>
            <Link href="/contact">Contact and support</Link>
          </li>
        </ul>
      </nav>
    </div>
  );
}

/** Inline placeholder for a fact KAAI hasn't confirmed yet. */
export function Tbc({ children }: { children?: React.ReactNode }) {
  return <mark className="tbc">{children ?? "to be confirmed"}</mark>;
}
