import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  images: {
    // Course thumbnails are served from Bunny's CDN (Phase 6).
    remotePatterns: [{ protocol: "https", hostname: "*.b-cdn.net" }],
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
