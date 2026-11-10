import type { NextConfig } from "next";

/**
 * Content Security Policy (docs/Security_Review.md).
 * ENFORCED: directives that can't break Razorpay Checkout or the Bunny player.
 * REPORT-ONLY: the full source allow-list. Browsers log violations without blocking;
 * switch it to enforced after a real Razorpay test-mode payment shows no violations.
 */
// (No upgrade-insecure-requests: it would break http://localhost; Caddy redirects to HTTPS and HSTS covers production.)
const cspEnforced = ["frame-ancestors 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"].join("; ");

const cspReportOnly = [
  "default-src 'self'",
  // Next.js inlines its bootstrap scripts; nonces would require per-request rendering of every page.
  "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.b-cdn.net https://*.razorpay.com",
  "font-src 'self' data:",
  "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com",
  "frame-src https://api.razorpay.com https://checkout.razorpay.com https://player.mediadelivery.net",
  "media-src 'self' blob: https://*.b-cdn.net",
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // Violations are logged server-side (app/api/csp-report), so there's data before enforcing.
  "report-uri /api/csp-report",
].join("; ");

/**
 * The one Bunny pull-zone host next/image may optimise, e.g. "kaai.b-cdn.net". A wildcard
 * would let anyone use our optimiser to proxy images from any Bunny customer. Read at build time.
 */
const imageCdnHost = process.env.IMAGE_CDN_HOST?.trim() || null;

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self \"https://api.razorpay.com\")" },
  // Browsers ignore HSTS on plain-http localhost, so this is safe in development.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Content-Security-Policy", value: cspEnforced },
  { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  // Lets components/CourseThumb.tsx know which host next/image accepts.
  env: { IMAGE_CDN_HOST: imageCdnHost ?? "" },
  images: {
    // Course thumbnails are served from Bunny's CDN (Phase 6).
    remotePatterns: imageCdnHost ? [{ protocol: "https", hostname: imageCdnHost }] : [],
  },
  experimental: {
    // Admins upload lesson downloads (max 50 MB, checked again in lib/admin/curriculum.ts).
    serverActions: { bodySizeLimit: "52mb" },
  },
  async headers() {
    // Private and auth pages must never be indexed, even if linked from elsewhere.
    const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    const privatePaths = [
      "admin", "dashboard", "my-courses", "learn", "account", "orders", "checkout",
      "login", "register", "verify-email", "verified", "forgot-password", "reset-password",
    ];
    return [
      { source: "/:path*", headers: securityHeaders },
      ...privatePaths.flatMap((p) => [
        { source: `/${p}`, headers: noindex },
        { source: `/${p}/:path*`, headers: noindex },
      ]),
      // Auth responses and session data should never be cached by shared caches.
      { source: "/api/:path*", headers: [...noindex, { key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
