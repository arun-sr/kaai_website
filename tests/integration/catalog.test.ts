import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { CourseStatus } from "@/generated/prisma/client";
import { parseCatalogParams } from "@/lib/catalog/params";
import {
  getCatalogCategories,
  getFeaturedCourses,
  getPublicCourse,
  getRelatedCourses,
  getSitemapCourses,
  listCourses,
} from "@/lib/catalog/queries";
import { db } from "@/lib/db";
import { truncateAll } from "./helpers";

let seq = 0;
async function course(
  overrides: Partial<{
    slug: string;
    title: string;
    subtitle: string;
    description: string;
    status: CourseStatus;
    pricePaise: number;
    level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
    categoryId: string;
    skills: string[];
    publishedAt: Date;
  }> = {},
) {
  seq += 1;
  const status = overrides.status ?? "PUBLISHED";
  return db.course.create({
    data: {
      slug: `course-${seq}`,
      title: `Course ${seq}`,
      description: "A course description.",
      pricePaise: 100_000,
      publishedAt: status === "PUBLISHED" ? new Date(2026, 0, seq) : null,
      ...overrides,
      status,
    },
  });
}

beforeEach(async () => {
  await truncateAll();
  seq = 0;
});
afterAll(() => db.$disconnect());

describe("drafts stay private", () => {
  it("only PUBLISHED courses appear in the catalog, featured list and sitemap", async () => {
    const pub = await course({ title: "Visible" });
    await course({ title: "Draft", status: "DRAFT" });
    await course({ title: "Unpublished", status: "UNPUBLISHED" });
    await course({ title: "Archived", status: "ARCHIVED" });

    const page = await listCourses(parseCatalogParams({}));
    expect(page.items.map((c) => c.title)).toEqual(["Visible"]);
    expect(page.total).toBe(1);
    expect((await getFeaturedCourses()).map((c) => c.id)).toEqual([pub.id]);
    expect((await getSitemapCourses()).map((c) => c.slug)).toEqual([pub.slug]);
  });

  it("course pages for unpublished courses return nothing", async () => {
    for (const status of ["DRAFT", "UNPUBLISHED", "ARCHIVED"] as const) {
      const c = await course({ status });
      expect(await getPublicCourse(c.slug)).toBeNull();
    }
  });

  it("searching can't surface a draft", async () => {
    await course({ title: "Secret draft about Python", status: "DRAFT" });
    expect((await listCourses(parseCatalogParams({ q: "python" }))).items).toHaveLength(0);
  });

  it("categories only list published courses", async () => {
    const ml = await db.category.create({ data: { name: "ML", slug: "ml" } });
    const empty = await db.category.create({ data: { name: "Empty", slug: "empty" } });
    await course({ categoryId: ml.id });
    await course({ categoryId: ml.id, status: "DRAFT" });
    await course({ categoryId: empty.id, status: "DRAFT" });
    expect(await getCatalogCategories()).toEqual([{ name: "ML", slug: "ml", courseCount: 1 }]);
  });
});

describe("course detail", () => {
  it("shows published lessons only, hides empty modules, and exposes no video IDs", async () => {
    const c = await course({ pricePaise: 149_900 });
    const video = await db.videoAsset.create({ data: { providerVideoId: "secret-video-guid", status: "READY" } });
    await db.module.create({
      data: {
        courseId: c.id,
        title: "Module 1",
        sortOrder: 1,
        lessons: {
          create: [
            { title: "Intro", sortOrder: 1, status: "PUBLISHED", isPreview: true, durationSec: 120, videoAssetId: video.id },
            { title: "Hidden draft", sortOrder: 2, status: "DRAFT", durationSec: 999 },
            { title: "Basics", sortOrder: 3, status: "PUBLISHED", durationSec: 600 },
          ],
        },
      },
    });
    await db.module.create({
      data: { courseId: c.id, title: "Drafts only", sortOrder: 2, lessons: { create: [{ title: "WIP", sortOrder: 1 }] } },
    });

    const detail = await getPublicCourse(c.slug);
    expect(detail).not.toBeNull();
    expect(detail!.pricePaise).toBe(149_900);
    expect(detail!.modules.map((m) => m.title)).toEqual(["Module 1"]);
    expect(detail!.modules[0]!.lessons.map((l) => l.title)).toEqual(["Intro", "Basics"]);
    expect(detail!.lessonCount).toBe(2);
    expect(detail!.totalDurationSec).toBe(720);
    expect(detail!.previewLessonCount).toBe(1);
    expect(JSON.stringify(detail)).not.toContain("secret-video-guid");
  });

  it("orders modules and lessons by sortOrder", async () => {
    const c = await course();
    await db.module.create({ data: { courseId: c.id, title: "B", sortOrder: 2, lessons: { create: [{ title: "b1", sortOrder: 1, status: "PUBLISHED" }] } } });
    await db.module.create({
      data: {
        courseId: c.id,
        title: "A",
        sortOrder: 1,
        lessons: { create: [{ title: "a2", sortOrder: 2, status: "PUBLISHED" }, { title: "a1", sortOrder: 1, status: "PUBLISHED" }] },
      },
    });
    const detail = await getPublicCourse(c.slug);
    expect(detail!.modules.map((m) => m.lessons.map((l) => l.title))).toEqual([["a1", "a2"], ["b1"]]);
  });

  it("related courses share the category and exclude the course itself and drafts", async () => {
    const ml = await db.category.create({ data: { name: "ML", slug: "ml" } });
    const other = await db.category.create({ data: { name: "Web", slug: "web" } });
    const main = await course({ categoryId: ml.id });
    const sibling = await course({ categoryId: ml.id });
    await course({ categoryId: ml.id, status: "DRAFT" });
    await course({ categoryId: other.id });
    const related = await getRelatedCourses({ id: main.id, categoryId: ml.id });
    expect(related.map((c) => c.id)).toEqual([sibling.id]);
  });
});

describe("search, filters, sorting, pagination", () => {
  it("searches title, subtitle, description and skills case-insensitively", async () => {
    await course({ title: "Deep Learning with PyTorch" });
    await course({ title: "Data basics", subtitle: "Intro to pytorch tensors" });
    await course({ title: "Web dev", skills: ["PyTorch"] });
    await course({ title: "Unrelated" });
    const titles = (await listCourses(parseCatalogParams({ q: "PyTorch" }))).items.map((c) => c.title);
    expect(titles).toHaveLength(3);
    // Title matches rank first under relevance.
    expect(titles[0]).toBe("Deep Learning with PyTorch");
    // Skills match in any case and by part of the word.
    expect((await listCourses(parseCatalogParams({ q: "pytor" }))).items.map((c) => c.title)).toContain("Web dev");
    expect((await listCourses(parseCatalogParams({ q: "100%" }))).items).toHaveLength(0);
  });

  it("filters by category, level and max price", async () => {
    const ml = await db.category.create({ data: { name: "ML", slug: "ml" } });
    await course({ title: "Match", categoryId: ml.id, level: "BEGINNER", pricePaise: 150_000 });
    await course({ title: "Too pricey", categoryId: ml.id, level: "BEGINNER", pricePaise: 250_000 });
    await course({ title: "Wrong level", categoryId: ml.id, level: "ADVANCED", pricePaise: 100_000 });
    await course({ title: "No category", level: "BEGINNER", pricePaise: 100_000 });
    const page = await listCourses(parseCatalogParams({ category: "ml", level: "BEGINNER", maxPrice: "2000" }));
    expect(page.items.map((c) => c.title)).toEqual(["Match"]);
  });

  it("sorts by newest and by price", async () => {
    await course({ title: "Old cheap", pricePaise: 50_000, publishedAt: new Date("2026-01-01") });
    await course({ title: "New mid", pricePaise: 100_000, publishedAt: new Date("2026-06-01") });
    await course({ title: "Mid pricey", pricePaise: 200_000, publishedAt: new Date("2026-03-01") });
    const titles = async (sort: string) =>
      (await listCourses(parseCatalogParams({ sort }))).items.map((c) => c.title);
    expect(await titles("newest")).toEqual(["New mid", "Mid pricey", "Old cheap"]);
    expect(await titles("price_asc")).toEqual(["Old cheap", "New mid", "Mid pricey"]);
    expect(await titles("price_desc")).toEqual(["Mid pricey", "New mid", "Old cheap"]);
  });

  it("paginates 12 per page and clamps out-of-range pages", async () => {
    for (let i = 0; i < 14; i++) await course();
    const p1 = await listCourses(parseCatalogParams({}));
    const p2 = await listCourses(parseCatalogParams({ page: "2" }));
    const p9 = await listCourses(parseCatalogParams({ page: "9" }));
    expect(p1.items).toHaveLength(12);
    expect(p2.items).toHaveLength(2);
    expect(p1.pageCount).toBe(2);
    expect(p9.page).toBe(2);
    expect(new Set([...p1.items, ...p2.items].map((c) => c.id)).size).toBe(14);
  });

  it("estimates time from published lesson durations when no estimate is set", async () => {
    const c = await course();
    await db.module.create({
      data: {
        courseId: c.id,
        title: "M",
        sortOrder: 1,
        lessons: {
          create: [
            { title: "a", sortOrder: 1, status: "PUBLISHED", durationSec: 1800 },
            { title: "b", sortOrder: 2, status: "PUBLISHED", durationSec: 1800 },
            { title: "draft", sortOrder: 3, status: "DRAFT", durationSec: 9000 },
          ],
        },
      },
    });
    const [card] = (await listCourses(parseCatalogParams({}))).items;
    expect(card!.estimatedMinutes).toBe(60);
    expect(card!.lessonCount).toBe(2);
  });
});
