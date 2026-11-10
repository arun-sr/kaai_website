/**
 * Validate a post-login redirect target taken from the URL. Only same-site paths
 * are allowed, so a crafted link can't send someone to another website after login.
 */
export function safeNext(raw: unknown, fallback = "/dashboard"): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return fallback;
  // Must be a path: "/x", not "//evil.com", "/\evil.com", "https://…" or "javascript:…".
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  try {
    const url = new URL(raw, "https://placeholder.invalid");
    if (url.origin !== "https://placeholder.invalid") return fallback;
    // Normalising can turn "/.//evil.com" or "/%2e//evil.com" into "//evil.com", which a
    // browser treats as another site, so check the result again, not just the input.
    if (url.pathname.startsWith("//") || url.pathname.startsWith("/\\")) return fallback;
    // Never bounce back into the auth pages themselves.
    if (/^\/(login|register|forgot-password|reset-password|verify-email)(\/|$)/.test(url.pathname)) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

/** "/login?next=…" for a protected path. */
export function loginHref(next: string): string {
  return `/login?next=${encodeURIComponent(next)}`;
}
