import { cache } from "react";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { PAGE_SIZE, type CatalogParams } from "./params";

/**
 * Public catalog reads. Every query here is restricted to PUBLISHED courses and
 * PUBLISHED lessons, and selects only fields safe to show anonymous visitors
 * (no video provider IDs, no storage keys).
 */

const PUBLISHED = { status: "PUBLISHED" } as const satisfies Prisma.CourseWhereInput;
const PUBLISHED_LESSONS = { where: { status: "PUBLISHED" }, orderBy: { sortOrder: "asc" } } as const;

export const cardSelect = {
  id: true,
  slug: true,
  title: true,
  subtitle: true,
  description: true,
  thumbnailUrl: true,
  level: true,
  pricePaise: true,
  compareAtPaise: true,
  currency: true,
  estimatedMinutes: true,
  publishedAt: true,
  skills: true,
  category: { select: { name: true, slug: true } },
  instructor: { select: { name: true } },
  modules: { select: { lessons: { ...PUBLISHED_LESSONS, select: { durationSec: true } } } },
} as const satisfies Prisma.CourseSelect;

type CardRow = Prisma.CourseGetPayload<{ select: typeof cardSelect }>;

export interface CourseCard {
  id: string;
  slug: string;
  title: string;
  summary: string;
  thumbnailUrl: string | null;
  level: CardRow["level"];
  pricePaise: number;
  compareAtPaise: number | null;
  category: { name: string; slug: string } | null;
  instructorName: string | null;
  lessonCount: number;
  /** Admin-set estimate, else the sum of published lesson durations. */
  estimatedMinutes: number | null;
  publishedAt: Date | null;
  /** Published within the last NEW_DAYS days — derived from real data, so always verifiable. */
  isNew: boolean;
}

const NEW_DAYS = 30;

export function toCard(row: CardRow): CourseCard {
  const lessons = row.modules.flatMap((m) => m.lessons);
  const totalSec = lessons.reduce((s, l) => s + (l.durationSec ?? 0), 0);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.subtitle ?? truncate(row.description, 160),
    thumbnailUrl: row.thumbnailUrl,
    level: row.level,
    pricePaise: row.pricePaise,
    compareAtPaise: row.compareAtPaise,
    category: row.category,
    instructorName: row.instructor?.name ?? null,
    lessonCount: lessons.length,
    estimatedMinutes: row.estimatedMinutes ?? (totalSec > 0 ? Math.round(totalSec / 60) : null),
    publishedAt: row.publishedAt,
    isNew: row.publishedAt !== null && Date.now() - row.publishedAt.getTime() < NEW_DAYS * 86_400_000,
  };
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trimEnd()}…`;
}

/**
 * Published courses with a skill containing the search text, any case. Prisma's `has` on a
 * text[] column is exact and case-sensitive, so "python" would miss "Python".
 */
async function courseIdsWithSkill(q: string): Promise<string[]> {
  const pattern = `%${q.replace(/[!%_]/g, (c) => `!${c}`)}%`;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Course"
    WHERE "status" = 'PUBLISHED' AND EXISTS (SELECT 1 FROM unnest("skills") AS s WHERE s ILIKE ${pattern} ESCAPE '!')`;
  return rows.map((r) => r.id);
}

async function filterWhere(p: CatalogParams): Promise<Prisma.CourseWhereInput> {
  const and: Prisma.CourseWhereInput[] = [PUBLISHED];
  if (p.category) and.push({ category: { slug: p.category } });
  if (p.level) and.push({ level: p.level });
  if (p.maxPricePaise !== undefined) and.push({ pricePaise: { lte: p.maxPricePaise } });
  if (p.q) {
    and.push({
      OR: [
        { title: { contains: p.q, mode: "insensitive" } },
        { subtitle: { contains: p.q, mode: "insensitive" } },
        { description: { contains: p.q, mode: "insensitive" } },
        { id: { in: await courseIdsWithSkill(p.q) } },
        { category: { name: { contains: p.q, mode: "insensitive" } } },
      ],
    });
  }
  return { AND: and };
}

/** Rank search matches: title > subtitle/skills > description. */
function relevanceScore(row: CardRow, q: string): number {
  const needle = q.toLowerCase();
  let score = 0;
  if (row.title.toLowerCase().includes(needle)) score += 10;
  if (row.title.toLowerCase().startsWith(needle)) score += 5;
  if (row.subtitle?.toLowerCase().includes(needle)) score += 4;
  if (row.skills.some((s) => s.toLowerCase().includes(needle))) score += 4;
  if (row.description.toLowerCase().includes(needle)) score += 1;
  return score;
}

export interface CatalogPage {
  items: CourseCard[];
  total: number;
  page: number;
  pageCount: number;
}

/** Most academy catalogs are small; relevance ranking is done in memory up to this many matches. */
const RELEVANCE_CAP = 500;

export async function listCourses(p: CatalogParams): Promise<CatalogPage> {
  const where = await filterWhere(p);
  const total = await db.course.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(p.page, pageCount);
  const skip = (page - 1) * PAGE_SIZE;

  // Relevance is ranked in memory, so only while every match fits; past that, newest first,
  // which keeps every page reachable instead of leaving the later ones empty.
  if (p.sort === "relevance" && p.q && total <= RELEVANCE_CAP) {
    const q = p.q;
    const rows = await db.course.findMany({ where, select: cardSelect, take: RELEVANCE_CAP });
    rows.sort(
      (a, b) =>
        relevanceScore(b, q) - relevanceScore(a, q) ||
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
    );
    return { items: rows.slice(skip, skip + PAGE_SIZE).map(toCard), total, page, pageCount };
  }

  const orderBy: Prisma.CourseOrderByWithRelationInput[] =
    p.sort === "price_asc"
      ? [{ pricePaise: "asc" }, { publishedAt: "desc" }]
      : p.sort === "price_desc"
        ? [{ pricePaise: "desc" }, { publishedAt: "desc" }]
        : [{ publishedAt: "desc" }, { createdAt: "desc" }];

  const rows = await db.course.findMany({ where, select: cardSelect, orderBy, skip, take: PAGE_SIZE });
  return { items: rows.map(toCard), total, page, pageCount };
}

export async function getFeaturedCourses(limit = 3): Promise<CourseCard[]> {
  const rows = await db.course.findMany({
    where: PUBLISHED,
    select: cardSelect,
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
  });
  return rows.map(toCard);
}

/** Categories that have at least one published course. */
export async function getCatalogCategories() {
  const rows = await db.category.findMany({
    where: { courses: { some: PUBLISHED } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { name: true, slug: true, _count: { select: { courses: { where: PUBLISHED } } } },
  });
  return rows.map((c) => ({ name: c.name, slug: c.slug, courseCount: c._count.courses }));
}

const detailSelect = {
  ...cardSelect,
  targetAudience: true,
  prerequisites: true,
  outcomes: true,
  accessTerms: true,
  updatePolicy: true,
  certificateInfo: true,
  offersCertificate: true,
  faqs: true,
  seoTitle: true,
  seoDescription: true,
  updatedAt: true,
  categoryId: true,
  instructor: { select: { name: true, bio: true, photoUrl: true, credentials: true } },
  resources: { orderBy: { sortOrder: "asc" }, select: { title: true, mimeType: true } },
  modules: {
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      title: true,
      description: true,
      lessons: {
        ...PUBLISHED_LESSONS,
        select: { id: true, title: true, durationSec: true, isPreview: true, _count: { select: { resources: true } } },
      },
    },
  },
} as const satisfies Prisma.CourseSelect;

export type CourseDetailRow = Prisma.CourseGetPayload<{ select: typeof detailSelect }>;

export interface CourseFaq {
  question: string;
  answer: string;
}

function parseFaqs(value: Prisma.JsonValue): CourseFaq[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((f) =>
    f && typeof f === "object" && !Array.isArray(f) && typeof f.question === "string" && typeof f.answer === "string"
      ? [{ question: f.question, answer: f.answer }]
      : [],
  );
}

export interface CourseDetail extends CourseCard {
  subtitle: string | null;
  description: string;
  skills: string[];
  targetAudience: string | null;
  prerequisites: string[];
  outcomes: string[];
  accessTerms: string | null;
  updatePolicy: string | null;
  certificateInfo: string | null;
  offersCertificate: boolean;
  faqs: CourseFaq[];
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: Date;
  categoryId: string | null;
  instructor: CourseDetailRow["instructor"];
  resources: CourseDetailRow["resources"];
  /** Modules with no published lessons are hidden. */
  modules: { id: string; title: string; description: string | null; lessons: CourseDetailRow["modules"][number]["lessons"] }[];
  totalDurationSec: number;
  previewLessonCount: number;
}

/** A published course by slug, or null. Wrapped in React cache so metadata and page share one query. */
export const getPublicCourse = cache(async (slug: string): Promise<CourseDetail | null> => {
  const row = await db.course.findFirst({ where: { slug, ...PUBLISHED }, select: detailSelect });
  return row ? toDetail(row) : null;
});

/**
 * A course in any status, for an admin's "preview sales page". Only call this after
 * checking the viewer is an admin; it bypasses the published-only rule.
 */
export const getCourseForAdminPreview = cache(async (slug: string): Promise<(CourseDetail & { status: string }) | null> => {
  const row = await db.course.findUnique({ where: { slug }, select: { ...detailSelect, status: true } });
  return row ? { ...toDetail(row), status: row.status } : null;
});

function toDetail(row: CourseDetailRow): CourseDetail {
  const card = toCard(row);
  const modules = row.modules.filter((m) => m.lessons.length > 0);
  const lessons = modules.flatMap((m) => m.lessons);
  return {
    ...card,
    subtitle: row.subtitle,
    description: row.description,
    skills: row.skills,
    targetAudience: row.targetAudience,
    prerequisites: row.prerequisites,
    outcomes: row.outcomes,
    accessTerms: row.accessTerms,
    updatePolicy: row.updatePolicy,
    certificateInfo: row.certificateInfo,
    offersCertificate: row.offersCertificate,
    faqs: parseFaqs(row.faqs),
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    updatedAt: row.updatedAt,
    categoryId: row.categoryId,
    instructor: row.instructor,
    resources: row.resources,
    modules,
    totalDurationSec: lessons.reduce((s, l) => s + (l.durationSec ?? 0), 0),
    previewLessonCount: lessons.filter((l) => l.isPreview).length,
  };
}

export async function getRelatedCourses(course: { id: string; categoryId: string | null }, limit = 3) {
  const rows = await db.course.findMany({
    where: { ...PUBLISHED, id: { not: course.id }, ...(course.categoryId ? { categoryId: course.categoryId } : {}) },
    select: cardSelect,
    orderBy: [{ publishedAt: "desc" }],
    take: limit,
  });
  return rows.map(toCard);
}

/** Slugs and timestamps for the sitemap. */
export async function getSitemapCourses() {
  return db.course.findMany({ where: PUBLISHED, select: { slug: true, updatedAt: true } });
}
