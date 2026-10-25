"use client";

import Link from "next/link";
import { useEffect } from "react";

/** Shown when a public page fails to load. Internal error details are never displayed. */
export default function SiteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="container" style={{ padding: "64px 16px" }}>
      <div className="empty-state" role="alert">
        <h1 style={{ fontSize: 28 }}>Something went wrong</h1>
        <p>We couldn&apos;t load this page. Please try again in a moment.</p>
        <div className="cta-row" style={{ justifyContent: "center" }}>
          <button className="btn primary" type="button" onClick={reset}>
            Try again
          </button>
          <Link className="btn outline" href="/">
            Go to homepage
          </Link>
        </div>
        {error.digest && <p style={{ marginTop: 16, fontSize: 12 }}>Reference: {error.digest}</p>}
      </div>
    </div>
  );
}
