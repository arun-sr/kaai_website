import type { MetadataRoute } from "next";
import { getSitemapCourses } from "@/lib/catalog/queries";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

const STATIC_PAGES = [
  { path: "/", priority: 1.0, changeFrequency: "weekly" },
  { path: "/courses", priority: 0.9, changeFrequency: "daily" },
  { path: "/programs", priority: 0.7, changeFrequency: "monthly" },
  { path: "/about", priority: 0.6, changeFrequency: "monthly" },
  { path: "/contact", priority: 0.7, changeFrequency: "monthly" },
  { path: "/terms", priority: 0.3, changeFrequency: "yearly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" },
  { path: "/refund-policy", priority: 0.4, changeFrequency: "yearly" },
  { path: "/course-access-policy", priority: 0.4, changeFrequency: "yearly" },
] as const;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = STATIC_PAGES.map((p) => ({
    url: absoluteUrl(p.path),
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));

  try {
    const courses = await getSitemapCourses();
    return [
      ...staticEntries,
      ...courses.map((c) => ({
        url: absoluteUrl(`/courses/${c.slug}`),
        lastModified: c.updatedAt,
        changeFrequency: "weekly" as const,
        priority: 0.8,
      })),
    ];
  } catch (err) {
    // A sitemap without courses is better than a failed sitemap.
    console.error("sitemap: catalog unavailable", err);
    return staticEntries;
  }
}
