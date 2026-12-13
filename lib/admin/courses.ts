import { z } from "zod";
import type { CourseStatus, Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { MIN_CHARGE_PAISE } from "@/lib/payments/config";
import { fail, invalid, ok, withKnownDbErrors, type AdminResult } from "./result";

/**
 * Course administration (PRD §9, §16). Every function takes the acting admin's id
 * and writes an audit record. Editing a course never touches enrollments: owners
 * keep access whatever happens to price, content or status (PRD §13).
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(["new", "success", "preview", "admin", "api"]);

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Use at least 3 characters.")
  .max(80, "Use at most 80 characters.")
  .regex(SLUG, "Use lowercase letters, numbers and single hyphens, e.g. python-for-ai.")
  .refine((s) => !RESERVED_SLUGS.has(s), "That address is reserved.");

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);
const optionalText = (max: number) => text(max).transform((v) => (v === "" ? null : v));
/** One item per line in a textarea. */
const lines = (maxItems: number, maxLen: number) =>
  z
    .string()
    .transform((v) => v.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.string().max(maxLen, `Each line can be at most ${maxLen} characters.`)).max(maxItems, `Use at most ${maxItems} lines.`));
const url = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || /^https:\/\/[^\s"'<>]+$/.test(v) || /^\/(?![/\\])[^\s"'<>]*$/.test(v), "Use an https:// address or a site path.")
  .transform((v) => (v === "" ? null : v));
/** Rupees in the form, integer paise in the database. */
export const rupees = z
  .string()
  .trim()
  .regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter an amount in rupees, e.g. 1499 or 1499.50.")
  .transform((v) => Math.round(Number(v) * 100));
const optionalRupees = z.union([z.literal("").transform(() => null), rupees]);

export const createCourseSchema = z.object({ title: text(160).min(3, "Enter a title."), slug });

export const courseDetailsSchema = z.object({
  title: text(160).min(3, "Enter a title."),
  slug,
  subtitle: optionalText(240),
  description: text(20_000).min(20, "Write at least a couple of sentences."),
  thumbnailUrl: url,
  categoryId: z.string().trim().max(40).transform((v) => (v === "" ? null : v)),
  instructorId: z.string().trim().max(40).transform((v) => (v === "" ? null : v)),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED", "ALL_LEVELS"]),
  targetAudience: optionalText(4000),
  prerequisites: lines(20, 300),
  outcomes: lines(30, 300),
  skills: z
    .string()
    .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.string().max(60)).max(30)),
  estimatedMinutes: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1).max(100_000)]),
});

export const coursePricingSchema = z
  .object({ price: rupees, compareAt: optionalRupees })
  .refine((v) => v.price === 0 || v.price >= MIN_CHARGE_PAISE, { message: "Paid courses must cost at least ₹1.", path: ["price"] })
  .refine((v) => v.compareAt === null || v.compareAt > v.price, { message: "The 'was' price must be higher than the price.", path: ["compareAt"] });

export const courseTermsSchema = z.object({
  accessTerms: optionalText(2000),
  updatePolicy: optionalText(2000),
  certificateInfo: optionalText(1000),
  seoTitle: optionalText(70),
  seoDescription: optionalText(170),
  faqs: z
    .string()
    .transform((raw, ctx) => {
      // "Q: …" / "A: …" pairs separated by blank lines.
      const blocks = raw.split(/\r?\n\s*\r?\n/).map((b) => b.trim()).filter(Boolean);
      const out: { question: string; answer: string }[] = [];
      for (const b of blocks) {
        const m = b.match(/^Q:\s*([\s\S]+?)\r?\nA:\s*([\s\S]+)$/);
        if (!m) {
          ctx.addIssue({ code: "custom", message: "Write each FAQ as 'Q: question' then 'A: answer', with a blank line between FAQs." });
          return z.NEVER;
        }
        out.push({ question: m[1]!.trim().slice(0, 300), answer: m[2]!.trim().slice(0, 2000) });
      }
      return out;
    })
    .pipe(z.array(z.object({ question: z.string(), answer: z.string() })).max(30)),
});

/** FAQ list back into the textarea format. */
export function faqsToText(faqs: { question: string; answer: string }[]): string {
  return faqs.map((f) => `Q: ${f.question}\nA: ${f.answer}`).join("\n\n");
}

export async function createCourse(actorId: string, input: unknown): Promise<AdminResult<{ id: string }>> {
  const parsed = createCourseSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (await db.course.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } })) {
    return fail("Please fix the highlighted fields.", { slug: "Another course already uses this address." });
  }
  // The check above is friendlier; the unique index still decides if two admins race.
  return withKnownDbErrors(
    async () => {
      const course = await db.course.create({
        data: { title: parsed.data.title, slug: parsed.data.slug, description: "", pricePaise: 0, status: "DRAFT" },
      });
      await audit({ actorId, action: "course.created", entityType: "Course", entityId: course.id, after: { slug: course.slug, title: course.title } });
      return ok("Course created as a draft.", { id: course.id });
    },
    { P2002: fail("Please fix the highlighted fields.", { slug: "Another course already uses this address." }) },
  );
}

export async function updateCourseDetails(actorId: string, courseId: string, input: unknown): Promise<AdminResult> {
  const parsed = courseDetailsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const course = await db.course.findUnique({ where: { id: courseId } });
  if (!course) return fail("Course not found.");
  const d = parsed.data;

  if (d.slug !== course.slug) {
    // Public URLs are permanent once a course has been published (SEO, shared links, receipts).
    if (course.publishedAt) return fail("Please fix the highlighted fields.", { slug: "The address can't change after a course has been published." });
    if (await db.course.findUnique({ where: { slug: d.slug }, select: { id: true } })) {
      return fail("Please fix the highlighted fields.", { slug: "Another course already uses this address." });
    }
  }
  if (d.categoryId && !(await db.category.findUnique({ where: { id: d.categoryId }, select: { id: true } }))) return fail("Unknown category.");
  if (d.instructorId && !(await db.instructor.findUnique({ where: { id: d.instructorId }, select: { id: true } }))) return fail("Unknown instructor.");

  const data = {
    title: d.title,
    slug: d.slug,
    subtitle: d.subtitle,
    description: d.description,
    thumbnailUrl: d.thumbnailUrl,
    categoryId: d.categoryId,
    instructorId: d.instructorId,
    level: d.level,
    targetAudience: d.targetAudience,
    prerequisites: d.prerequisites,
    outcomes: d.outcomes,
    skills: d.skills,
    estimatedMinutes: d.estimatedMinutes,
  } satisfies Prisma.CourseUncheckedUpdateInput;
  return withKnownDbErrors(
    async () => {
      await db.course.update({ where: { id: courseId }, data });
      await audit({ actorId, action: "course.updated", entityType: "Course", entityId: courseId, after: { fields: Object.keys(data) } });
      return ok("Course details saved.");
    },
    {
      P2002: fail("Please fix the highlighted fields.", { slug: "Another course already uses this address." }),
      P2003: fail("The category or instructor was just deleted. Choose another."),
      P2025: fail("Course not found."),
    },
  );
}

export async function updateCoursePricing(actorId: string, courseId: string, input: unknown): Promise<AdminResult> {
  const parsed = coursePricingSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const course = await db.course.findUnique({ where: { id: courseId }, select: { pricePaise: true, compareAtPaise: true } });
  if (!course) return fail("Course not found.");
  await db.course.update({ where: { id: courseId }, data: { pricePaise: parsed.data.price, compareAtPaise: parsed.data.compareAt } });
  await audit({
    actorId,
    action: "course.price_changed",
    entityType: "Course",
    entityId: courseId,
    before: { pricePaise: course.pricePaise, compareAtPaise: course.compareAtPaise },
    after: { pricePaise: parsed.data.price, compareAtPaise: parsed.data.compareAt },
  });
  return ok("Price saved. Existing orders and owners are unaffected.");
}

export async function updateCourseTerms(actorId: string, courseId: string, input: unknown): Promise<AdminResult> {
  const parsed = courseTermsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (!(await db.course.findUnique({ where: { id: courseId }, select: { id: true } }))) return fail("Course not found.");
  await db.course.update({ where: { id: courseId }, data: { ...parsed.data, faqs: parsed.data.faqs } });
  await audit({ actorId, action: "course.terms_updated", entityType: "Course", entityId: courseId });
  return ok("Terms, FAQs and SEO saved.");
}

const checkbox = z.union([z.literal("on"), z.literal("true"), z.literal(""), z.undefined()]).transform((v) => v === "on" || v === "true");

export const courseLearningSchema = z.object({ lessonsInOrder: checkbox, offersCertificate: checkbox });

/** How students move through the course, and whether finishing it earns a certificate. */
export async function updateCourseLearning(actorId: string, courseId: string, input: unknown): Promise<AdminResult> {
  const parsed = courseLearningSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const before = await db.course.findUnique({ where: { id: courseId }, select: { lessonsInOrder: true, offersCertificate: true } });
  if (!before) return fail("Course not found.");
  await db.course.update({ where: { id: courseId }, data: parsed.data });
  await audit({ actorId, action: "course.learning_updated", entityType: "Course", entityId: courseId, before, after: parsed.data });
  return ok("Learning settings saved.");
}

/** Allowed status changes. Archiving retires a course without ever deleting history. */
const TRANSITIONS: Record<CourseStatus, CourseStatus[]> = {
  DRAFT: ["PUBLISHED", "ARCHIVED"],
  PUBLISHED: ["UNPUBLISHED", "ARCHIVED"],
  UNPUBLISHED: ["PUBLISHED", "ARCHIVED"],
  ARCHIVED: ["UNPUBLISHED"],
};

/** Reasons a course isn't ready to go live (empty when it is). */
export async function publishProblems(courseId: string): Promise<string[]> {
  const c = await db.course.findUnique({
    where: { id: courseId },
    select: { title: true, description: true, pricePaise: true, _count: { select: { modules: true } } },
  });
  if (!c) return ["Course not found."];
  const problems: string[] = [];
  if (c.description.trim().length < 20) problems.push("Add a course description.");
  if (c.pricePaise > 0 && c.pricePaise < MIN_CHARGE_PAISE) problems.push("Set a price of at least ₹1, or ₹0 for a free course.");
  const published = await db.lesson.count({ where: { status: "PUBLISHED", module: { courseId } } });
  if (published === 0) problems.push("Publish at least one lesson.");
  return problems;
}

export async function setCourseStatus(actorId: string, courseId: string, next: CourseStatus): Promise<AdminResult> {
  const course = await db.course.findUnique({ where: { id: courseId }, select: { status: true, publishedAt: true } });
  if (!course) return fail("Course not found.");
  if (!TRANSITIONS[course.status].includes(next)) return fail(`A ${course.status.toLowerCase()} course can't be changed to ${next.toLowerCase()}.`);
  if (next === "PUBLISHED") {
    const problems = await publishProblems(courseId);
    if (problems.length) return fail(`Not ready to publish: ${problems.join(" ")}`);
  }
  await db.course.update({
    where: { id: courseId },
    data: { status: next, ...(next === "PUBLISHED" && !course.publishedAt ? { publishedAt: new Date() } : {}) },
  });
  await audit({ actorId, action: "course.status_changed", entityType: "Course", entityId: courseId, before: { status: course.status }, after: { status: next } });
  const owners = await db.enrollment.count({ where: { courseId, status: "ACTIVE" } });
  const note = next !== "PUBLISHED" && owners > 0 ? ` The ${owners} student${owners === 1 ? "" : "s"} who own it keep full access.` : "";
  return ok(`Course is now ${next.toLowerCase()}.${note}`);
}

/** Only a never-sold draft with no learners can be deleted; anything else is archived instead. */
export async function deleteDraftCourse(actorId: string, courseId: string): Promise<AdminResult> {
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { status: true, publishedAt: true, slug: true, _count: { select: { orderItems: true, enrollments: true, courseProgress: true } } },
  });
  if (!course) return fail("Course not found.");
  if (course.status !== "DRAFT" || course.publishedAt || course._count.orderItems || course._count.enrollments || course._count.courseProgress) {
    return fail("Only a draft that has never been published or sold can be deleted. Archive it instead.");
  }
  await db.$transaction(async (tx) => {
    const lessons = await tx.lesson.findMany({ where: { module: { courseId } }, select: { id: true } });
    const ids = lessons.map((l) => l.id);
    await tx.lessonProgress.deleteMany({ where: { lessonId: { in: ids } } });
    await tx.resource.deleteMany({ where: { OR: [{ courseId }, { lessonId: { in: ids } }] } });
    await tx.lesson.deleteMany({ where: { id: { in: ids } } });
    await tx.module.deleteMany({ where: { courseId } });
    await tx.course.delete({ where: { id: courseId } });
    await audit({ actorId, action: "course.deleted", entityType: "Course", entityId: courseId, before: { slug: course.slug } }, tx);
  });
  return ok("Draft course deleted.");
}

// ───────────── Categories and instructors ─────────────

export const categorySchema = z.object({
  name: text(80).min(2, "Enter a name."),
  slug,
  sortOrder: z.coerce.number().int().min(0).max(1000),
});

export async function saveCategory(actorId: string, id: string | null, input: unknown): Promise<AdminResult> {
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const clash = await db.category.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } });
  if (clash && clash.id !== id) return fail("Please fix the highlighted fields.", { slug: "Another category uses this address." });
  return withKnownDbErrors(
    async () => {
      const saved = id ? await db.category.update({ where: { id }, data: parsed.data }) : await db.category.create({ data: parsed.data });
      await audit({ actorId, action: id ? "category.updated" : "category.created", entityType: "Category", entityId: saved.id, after: parsed.data });
      return ok("Category saved.");
    },
    { P2002: fail("Please fix the highlighted fields.", { slug: "Another category uses this address." }), P2025: fail("Category not found. It may have just been deleted.") },
  );
}

export async function deleteCategory(actorId: string, id: string): Promise<AdminResult> {
  const used = await db.course.count({ where: { categoryId: id } });
  if (used) return fail(`This category is used by ${used} course${used === 1 ? "" : "s"}. Move them first.`);
  return withKnownDbErrors(
    async () => {
      await db.category.delete({ where: { id } });
      await audit({ actorId, action: "category.deleted", entityType: "Category", entityId: id });
      return ok("Category deleted.");
    },
    { P2025: fail("Category not found. It may already be deleted.") },
  );
}

export const instructorSchema = z.object({
  name: text(120).min(2, "Enter a name."),
  credentials: optionalText(500),
  bio: optionalText(5000),
  photoUrl: url,
});

export async function saveInstructor(actorId: string, id: string | null, input: unknown): Promise<AdminResult> {
  const parsed = instructorSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  return withKnownDbErrors(
    async () => {
      const saved = id ? await db.instructor.update({ where: { id }, data: parsed.data }) : await db.instructor.create({ data: parsed.data });
      await audit({ actorId, action: id ? "instructor.updated" : "instructor.created", entityType: "Instructor", entityId: saved.id });
      return ok("Instructor saved. Only list qualifications KAAI has verified.");
    },
    { P2025: fail("Instructor not found. They may have just been deleted.") },
  );
}
