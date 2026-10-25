import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

/** Private areas (built in later phases) are excluded from crawling and also send noindex themselves. */
const PRIVATE_PATHS = ["/admin", "/dashboard", "/my-courses", "/learn", "/account", "/orders", "/checkout", "/api"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: PRIVATE_PATHS.map((p) => `${p}/`).concat(PRIVATE_PATHS) }],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
