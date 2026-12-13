import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as actions from "@/lib/admin/actions";
import * as courses from "@/lib/admin/courses";
import * as curriculum from "@/lib/admin/curriculum";
import { grantComplimentary, revokeEnrollment } from "@/lib/admin/enrollments";
import { getMetrics } from "@/lib/admin/metrics";
import { csvCell, listOrders, ordersCsv, parseOrderFilter } from "@/lib/admin/queries";
import * as session from "@/lib/auth/session";
import { db } from "@/lib/db";
import { truncateAll } from "./helpers";

const GUID = "3f2a1c4e-1111-4222-8333-944455556666";
let admin: { id: string };

beforeEach(async () => {
  await truncateAll();
  admin = await db.user.create({ data: { name: "Admin", email: "admin@example.com", emailVerified: true, role: "ADMIN" } });
});
afterAll(() => db.$disconnect());

const auditCount = (action: string) => db.auditLog.count({ where: { action, actorId: admin.id } });

async function makeCourse(opts: { status?: "DRAFT" | "PUBLISHED"; withLesson?: boolean; slug?: string } = {}) {
  const r = await courses.createCourse(admin.id, { title: "Python for AI", slug: opts.slug ?? "python-for-ai" });
  if (!r.ok) throw new Error(`createCourse failed: ${r.message}`);
  const id = r.ok ? r.data!.id : "";
  await db.course.update({ where: { id }, data: { description: "A practical introduction to Python for AI work.", pricePaise: 149_900 } });
  if (opts.withLesson !== false) {
    const m = await db.module.create({ data: { courseId: id, title: "Basics", sortOrder: 1 } });
    await db.lesson.create({ data: { moduleId: m.id, title: "Welcome", sortOrder: 1, status: "PUBLISHED" } });
  }
  if (opts.status === "PUBLISHED") await courses.setCourseStatus(admin.id, id, "PUBLISHED");
  return id;
}

const detailsInput = (o: Record<string, string> = {}) => ({
  title: "Python for AI",
  slug: "python-for-ai",
  subtitle: "",
  description: "A practical introduction to Python for AI work.",
  thumbnailUrl: "",
  categoryId: "",
  instructorId: "",
  level: "BEGINNER",
  targetAudience: "",
  prerequisites: "None\n\n",
  outcomes: "Write scripts\nUse pandas",
  skills: "Python, pandas",
  estimatedMinutes: "",
  ...o,
});

describe("courses", () => {
  it("creates drafts and validates slugs", async () => {
    expect(await courses.createCourse(admin.id, { title: "X", slug: "Bad Slug" })).toMatchObject({ ok: false });
    expect(await courses.createCourse(admin.id, { title: "Python", slug: "new" })).toMatchObject({ ok: false, fieldErrors: { slug: "That address is reserved." } });
    const r = await courses.createCourse(admin.id, { title: "Python for AI", slug: "python-for-ai" });
    expect(r.ok).toBe(true);
    expect(await courses.createCourse(admin.id, { title: "Again", slug: "python-for-ai" })).toMatchObject({ ok: false });
    expect((await db.course.findFirstOrThrow()).status).toBe("DRAFT");
    expect(await auditCount("course.created")).toBe(1);
  });

  it("turns races on unique addresses and deleted records into form errors", async () => {
    const results = await Promise.all([1, 2, 3].map((n) => courses.createCourse(admin.id, { title: `Course ${n}`, slug: "same-slug" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual(expect.arrayContaining([expect.objectContaining({ fieldErrors: { slug: "Another course already uses this address." } })]));

    const cats = await Promise.all([1, 2].map(() => courses.saveCategory(admin.id, null, { name: "ML", slug: "machine-learning", sortOrder: "0" })));
    expect(cats.filter((r) => r.ok)).toHaveLength(1);
    expect(await courses.saveCategory(admin.id, "missing-id", { name: "ML", slug: "deep-learning", sortOrder: "0" })).toMatchObject({ ok: false, message: expect.stringMatching(/not found/) });
    expect(await courses.deleteCategory(admin.id, "missing-id")).toMatchObject({ ok: false, message: expect.stringMatching(/not found/) });
    expect(await courses.saveInstructor(admin.id, "missing-id", { name: "Asha", credentials: "", bio: "", photoUrl: "" })).toMatchObject({ ok: false, message: expect.stringMatching(/not found/) });
    expect(await auditCount("course.created")).toBe(1);
  });

  it("saves details, splitting lines and skills", async () => {
    const id = await makeCourse();
    expect(await courses.updateCourseDetails(admin.id, id, detailsInput())).toMatchObject({ ok: true });
    const c = await db.course.findUniqueOrThrow({ where: { id } });
    expect(c.prerequisites).toEqual(["None"]);
    expect(c.outcomes).toEqual(["Write scripts", "Use pandas"]);
    expect(c.skills).toEqual(["Python", "pandas"]);
  });

  it("locks the address once a course has been published", async () => {
    const id = await makeCourse({ status: "PUBLISHED" });
    const r = await courses.updateCourseDetails(admin.id, id, detailsInput({ slug: "renamed" }));
    expect(r).toMatchObject({ ok: false, fieldErrors: { slug: expect.stringMatching(/can't change/) } });
  });

  it("rejects unsafe thumbnail URLs", async () => {
    const id = await makeCourse();
    expect(await courses.updateCourseDetails(admin.id, id, detailsInput({ thumbnailUrl: "javascript:alert(1)" }))).toMatchObject({ ok: false });
  });

  it("validates prices and audits the change with before and after", async () => {
    const id = await makeCourse();
    expect(await courses.updateCoursePricing(admin.id, id, { price: "0.5", compareAt: "" })).toMatchObject({ ok: false });
    expect(await courses.updateCoursePricing(admin.id, id, { price: "1999", compareAt: "1999" })).toMatchObject({ ok: false });
    expect(await courses.updateCoursePricing(admin.id, id, { price: "1999.50", compareAt: "2999" })).toMatchObject({ ok: true });
    const c = await db.course.findUniqueOrThrow({ where: { id } });
    expect([c.pricePaise, c.compareAtPaise]).toEqual([199_950, 299_900]);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "course.price_changed" } });
    expect(log.before).toEqual({ pricePaise: 149_900, compareAtPaise: null });
    expect(log.after).toEqual({ pricePaise: 199_950, compareAtPaise: 299_900 });
  });

  it("a price change doesn't affect existing owners or past orders", async () => {
    const id = await makeCourse({ status: "PUBLISHED" });
    const student = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    await db.enrollment.create({ data: { userId: student.id, courseId: id, source: "COMPLIMENTARY" } });
    await courses.updateCoursePricing(admin.id, id, { price: "4999", compareAt: "" });
    expect((await db.enrollment.findFirstOrThrow()).status).toBe("ACTIVE");
  });

  it("parses FAQs and round-trips them", async () => {
    const id = await makeCourse();
    const faqs = "Q: Do I need a GPU?\nA: No.\n\nQ: How long?\nA: About\ntwo weeks.";
    expect(await courses.updateCourseTerms(admin.id, id, { faqs, accessTerms: "", updatePolicy: "", certificateInfo: "", seoTitle: "", seoDescription: "" })).toMatchObject({ ok: true });
    const c = await db.course.findUniqueOrThrow({ where: { id } });
    expect(c.faqs).toEqual([{ question: "Do I need a GPU?", answer: "No." }, { question: "How long?", answer: "About\ntwo weeks." }]);
    expect(courses.faqsToText(c.faqs as never)).toBe(faqs);
    expect(await courses.updateCourseTerms(admin.id, id, { faqs: "just text", accessTerms: "", updatePolicy: "", certificateInfo: "", seoTitle: "", seoDescription: "" })).toMatchObject({ ok: false });
  });

  it("refuses to publish a course with no published lessons, and sets publishedAt once", async () => {
    const empty = await makeCourse({ withLesson: false, slug: "empty-course" });
    expect(await courses.setCourseStatus(admin.id, empty, "PUBLISHED")).toMatchObject({ ok: false, message: expect.stringMatching(/Publish at least one lesson/) });

    const id = await makeCourse({ status: "PUBLISHED" });
    const first = (await db.course.findUniqueOrThrow({ where: { id } })).publishedAt;
    expect(first).not.toBeNull();
    await courses.setCourseStatus(admin.id, id, "UNPUBLISHED");
    await courses.setCourseStatus(admin.id, id, "PUBLISHED");
    expect((await db.course.findUniqueOrThrow({ where: { id } })).publishedAt).toEqual(first);
  });

  it("only allows defined status transitions", async () => {
    const id = await makeCourse();
    await courses.setCourseStatus(admin.id, id, "ARCHIVED");
    expect(await courses.setCourseStatus(admin.id, id, "PUBLISHED")).toMatchObject({ ok: false });
    expect(await courses.setCourseStatus(admin.id, id, "UNPUBLISHED")).toMatchObject({ ok: true });
  });

  it("unpublishing tells the admin owners keep access, and they do", async () => {
    const id = await makeCourse({ status: "PUBLISHED" });
    const s = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    await db.enrollment.create({ data: { userId: s.id, courseId: id, source: "COMPLIMENTARY" } });
    const r = await courses.setCourseStatus(admin.id, id, "UNPUBLISHED");
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/keep full access/) });
    expect((await db.enrollment.findFirstOrThrow()).status).toBe("ACTIVE");
  });

  it("deletes only never-published, never-sold drafts", async () => {
    const published = await makeCourse({ status: "PUBLISHED" });
    await courses.setCourseStatus(admin.id, published, "UNPUBLISHED");
    expect(await courses.deleteDraftCourse(admin.id, published)).toMatchObject({ ok: false });

    await truncateAll();
    admin = await db.user.create({ data: { name: "Admin", email: "admin@example.com", emailVerified: true, role: "ADMIN" } });
    const draft = await makeCourse();
    expect(await courses.deleteDraftCourse(admin.id, draft)).toMatchObject({ ok: true });
    expect(await db.course.count()).toBe(0);
    expect(await db.lesson.count()).toBe(0);
  });

  it("categories in use can't be deleted", async () => {
    expect(await courses.saveCategory(admin.id, null, { name: "ML", slug: "ml", sortOrder: "1" })).toMatchObject({ ok: false });
    expect(await courses.saveCategory(admin.id, null, { name: "ML", slug: "machine-learning", sortOrder: "1" })).toMatchObject({ ok: true });
    const cat = await db.category.findFirstOrThrow();
    const id = await makeCourse();
    await db.course.update({ where: { id }, data: { categoryId: cat.id } });
    expect(await courses.deleteCategory(admin.id, cat.id)).toMatchObject({ ok: false });
  });
});

describe("curriculum", () => {
  it("reorder() swaps neighbours and ignores moves past the ends", () => {
    expect(curriculum.reorder(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
    expect(curriculum.reorder(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
    expect(curriculum.reorder(["a", "b"], "a", "up")).toEqual(["a", "b"]);
    expect(curriculum.reorder(["a", "b"], "x", "down")).toEqual(["a", "b"]);
  });

  it("adds modules and lessons at the end and reorders them", async () => {
    const id = await makeCourse({ withLesson: false });
    for (const t of ["One", "Two", "Three"]) await curriculum.addModule(admin.id, id, { title: t, description: "" });
    const three = await db.module.findFirstOrThrow({ where: { title: "Three" } });
    await curriculum.moveModule(admin.id, three.id, "up");
    const order = await db.module.findMany({ where: { courseId: id }, orderBy: { sortOrder: "asc" } });
    expect(order.map((m) => m.title)).toEqual(["One", "Three", "Two"]);
    expect(order.map((m) => m.sortOrder)).toEqual([1, 2, 3]);

    const r = await curriculum.addLesson(admin.id, three.id, { title: "New lesson" });
    expect(r.ok && (await db.lesson.findUniqueOrThrow({ where: { id: r.data!.id } })).status).toBe("DRAFT");
  });

  it("saves lesson fields including preview and duration", async () => {
    const id = await makeCourse();
    const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
    await curriculum.updateLesson(admin.id, lesson.id, { title: "Welcome!", description: "", notes: "Read this", isPreview: "on", durationMinutes: "12.5" });
    expect(await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).toMatchObject({ title: "Welcome!", isPreview: true, durationSec: 750, notes: "Read this" });
  });

  it("never deletes lessons students have progress on", async () => {
    const id = await makeCourse();
    const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
    expect(await curriculum.deleteLesson(admin.id, lesson.id)).toMatchObject({ ok: false, message: expect.stringMatching(/Unpublish/) });
    const s = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    await db.lessonProgress.create({ data: { userId: s.id, lessonId: lesson.id, completedAt: new Date() } });
    await curriculum.setLessonStatus(admin.id, lesson.id, "DRAFT");
    expect(await curriculum.deleteLesson(admin.id, lesson.id)).toMatchObject({ ok: false, message: expect.stringMatching(/progress/) });
    expect(await db.lessonProgress.count()).toBe(1);
    // Publishing again brings the student's completion back.
    await curriculum.setLessonStatus(admin.id, lesson.id, "PUBLISHED");
    expect((await db.lessonProgress.findFirstOrThrow()).completedAt).not.toBeNull();
  });

  it("a published course keeps at least one published lesson", async () => {
    const id = await makeCourse({ status: "PUBLISHED" });
    const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
    expect(await curriculum.setLessonStatus(admin.id, lesson.id, "DRAFT")).toMatchObject({ ok: false, message: expect.stringMatching(/only published lesson/) });
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).status).toBe("PUBLISHED");

    // Once the course is unpublished, its last lesson can be too.
    await courses.setCourseStatus(admin.id, id, "UNPUBLISHED");
    expect(await curriculum.setLessonStatus(admin.id, lesson.id, "DRAFT")).toMatchObject({ ok: true });
  });

  it("modules with published lessons can't be deleted", async () => {
    const id = await makeCourse();
    const m = await db.module.findFirstOrThrow({ where: { courseId: id } });
    expect(await curriculum.deleteModule(admin.id, m.id)).toMatchObject({ ok: false });
  });

  describe("video links", () => {
    const api = { libraryId: "123", apiKey: "k" };
    const bunny = (status: number, body: object = {}) =>
      vi.fn(async () => new Response(JSON.stringify({ status, length: 754.3, captions: [{ srclang: "en" }], ...body }), { status: 200 }));

    it("reads status, length and captions from Bunny", async () => {
      const id = await makeCourse();
      const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
      const fetch = bunny(4);
      expect(await curriculum.setLessonVideo(admin.id, lesson.id, GUID.toUpperCase(), api, fetch)).toMatchObject({ ok: true });
      expect(fetch).toHaveBeenCalledWith(`https://video.bunnycdn.com/library/123/videos/${GUID}`, expect.objectContaining({ headers: expect.objectContaining({ AccessKey: "k" }) }));
      const l = await db.lesson.findUniqueOrThrow({ where: { id: lesson.id }, include: { videoAsset: true } });
      expect(l.durationSec).toBe(754);
      expect(l.videoAsset).toMatchObject({ providerVideoId: GUID, status: "READY", captionsAvailable: true });
    });

    it("maps Bunny's processing and failure states", async () => {
      const id = await makeCourse();
      const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
      expect(await curriculum.setLessonVideo(admin.id, lesson.id, GUID, api, bunny(3))).toMatchObject({ ok: true, message: expect.stringMatching(/processing/) });
      expect((await db.videoAsset.findFirstOrThrow()).status).toBe("PROCESSING");
      await curriculum.setLessonVideo(admin.id, lesson.id, GUID, api, bunny(5));
      expect((await db.videoAsset.findFirstOrThrow()).status).toBe("FAILED");
    });

    it("rejects malformed ids and unknown videos, and can unlink", async () => {
      const id = await makeCourse();
      const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
      expect(await curriculum.setLessonVideo(admin.id, lesson.id, "not-a-guid", api, bunny(4))).toMatchObject({ ok: false });
      const missing = vi.fn(async () => new Response("{}", { status: 404 }));
      expect(await curriculum.setLessonVideo(admin.id, lesson.id, GUID, api, missing)).toMatchObject({ ok: false, fieldErrors: { videoId: expect.stringMatching(/doesn't exist/) } });
      await curriculum.setLessonVideo(admin.id, lesson.id, GUID, null);
      expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).videoAssetId).not.toBeNull();
      await curriculum.setLessonVideo(admin.id, lesson.id, "", null);
      expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).videoAssetId).toBeNull();
    });
  });

  describe("downloads", () => {
    const storage = { zone: "kaai-private", apiKey: "sk", host: "storage.bunnycdn.com" };
    const file = (name: string, size = 1000) => ({ name, size, arrayBuffer: async () => new ArrayBuffer(size) });

    it("uploads allowed files to a safe private key and records them", async () => {
      const id = await makeCourse();
      const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
      const fetch = vi.fn(async () => new Response(null, { status: 201 }));
      expect(await curriculum.addResource(admin.id, { lessonId: lesson.id }, { title: "Slides", file: file("Week 1 <slides>.PDF") }, storage, fetch)).toMatchObject({ ok: true });
      const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(init.method).toBe("PUT");
      expect(url).toMatch(new RegExp(`^https://storage\\.bunnycdn\\.com/kaai-private/courses/python-for-ai/${lesson.id}/[0-9a-f]{12}-Week-1-slides\\.pdf$`));
      expect(await db.resource.findFirstOrThrow()).toMatchObject({ title: "Slides", mimeType: "application/pdf", sizeBytes: 1000 });
    });

    it("refuses disallowed types, oversized files and missing storage", async () => {
      const id = await makeCourse();
      const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
      const fetch = vi.fn(async () => new Response(null, { status: 201 }));
      expect(await curriculum.addResource(admin.id, { lessonId: lesson.id }, { title: "Bad", file: file("run.exe") }, storage, fetch)).toMatchObject({ ok: false });
      expect(await curriculum.addResource(admin.id, { lessonId: lesson.id }, { title: "Big", file: file("big.zip", 60 * 1024 * 1024) }, storage, fetch)).toMatchObject({ ok: false });
      expect(await curriculum.addResource(admin.id, { lessonId: lesson.id }, { title: "Ok", file: file("ok.pdf") }, null, fetch)).toMatchObject({ ok: false });
      expect(fetch).not.toHaveBeenCalled();
      expect(await db.resource.count()).toBe(0);
    });

    it("removing a download deletes the record and the stored file", async () => {
      const id = await makeCourse();
      await curriculum.addResource(admin.id, { courseId: id }, { title: "Notes", file: file("notes.pdf") }, storage, vi.fn(async () => new Response(null, { status: 201 })));
      const r = await db.resource.findFirstOrThrow();
      const fetch = vi.fn(async () => new Response(null, { status: 200 }));
      expect(await curriculum.removeResource(admin.id, r.id, storage, fetch)).toMatchObject({ ok: true });
      expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("DELETE");
      expect(await db.resource.count()).toBe(0);
    });
  });
});

describe("audited enrollments", () => {
  async function setup() {
    const id = await makeCourse({ status: "PUBLISHED" });
    const s = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    return { id, s };
  }

  it("grants complimentary access with a reason and an audit record", async () => {
    const { id, s } = await setup();
    expect(await grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "no" })).toMatchObject({ ok: false });
    expect(await grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "AI@School scholarship" })).toMatchObject({ ok: true });
    expect(await db.enrollment.findFirstOrThrow()).toMatchObject({ status: "ACTIVE", source: "COMPLIMENTARY", grantedById: admin.id, note: "AI@School scholarship" });
    expect(await auditCount("enrollment.complimentary")).toBe(1);
    expect(await grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "AI@School scholarship" })).toMatchObject({ ok: false });
  });

  it("refuses archived courses and handles two admins granting at once", async () => {
    const { id, s } = await setup();
    await db.course.update({ where: { id }, data: { status: "ARCHIVED" } });
    expect(await grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "Scholarship" })).toMatchObject({ ok: false, fieldErrors: { courseId: expect.stringMatching(/archived/) } });
    await db.course.update({ where: { id }, data: { status: "PUBLISHED" } });

    const results = await Promise.all([1, 2].map(() => grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "Scholarship" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await db.enrollment.count()).toBe(1);
  });

  it("revokes with a reason, keeps progress, and can restore", async () => {
    const { id, s } = await setup();
    await grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "Support case 42" });
    const lesson = await db.lesson.findFirstOrThrow({ where: { module: { courseId: id } } });
    await db.lessonProgress.create({ data: { userId: s.id, lessonId: lesson.id, completedAt: new Date() } });
    const e = await db.enrollment.findFirstOrThrow();

    expect(await revokeEnrollment(admin.id, { enrollmentId: e.id, reason: "x" })).toMatchObject({ ok: false });
    expect(await revokeEnrollment(admin.id, { enrollmentId: e.id, reason: "Chargeback confirmed" })).toMatchObject({ ok: true });
    expect(await db.enrollment.findFirstOrThrow()).toMatchObject({ status: "REVOKED", revokedById: admin.id, revokeReason: "Chargeback confirmed" });
    expect(await db.lessonProgress.count()).toBe(1);

    expect(await grantComplimentary(admin.id, { userId: s.id, courseId: id, reason: "Dispute resolved" })).toMatchObject({ ok: true });
    expect(await db.enrollment.findFirstOrThrow()).toMatchObject({ status: "ACTIVE", source: "ADMIN_RESTORE", revokedAt: null });
    expect(await auditCount("enrollment.revoked")).toBe(1);
    expect(await auditCount("enrollment.restored")).toBe(1);
  });
});

describe("orders, reports and metrics", () => {
  async function order(ref: string, status: "PAID" | "CREATED" | "REFUNDED", email: string, opts: { total?: number; tax?: number; fee?: number; paymentId?: string } = {}) {
    const id = (await db.course.findFirst())?.id ?? (await makeCourse({ status: "PUBLISHED" }));
    const user = (await db.user.findUnique({ where: { email } })) ?? (await db.user.create({ data: { name: email, email, emailVerified: true } }));
    const total = opts.total ?? 100_000;
    return db.order.create({
      data: {
        publicRef: ref,
        userId: user.id,
        status,
        subtotalPaise: total - (opts.tax ?? 0),
        taxPaise: opts.tax ?? 0,
        totalPaise: total,
        expiresAt: new Date(Date.now() + 3_600_000),
        paidAt: status === "CREATED" ? null : new Date(),
        items: { create: { courseId: id, titleSnapshot: "Python for AI", unitPricePaise: total, termsSnapshot: {} } },
        ...(status !== "CREATED"
          ? { transactions: { create: { gatewayPaymentId: opts.paymentId ?? `pay_${ref}`, status: "CAPTURED", amountPaise: total, feePaise: opts.fee ?? 0, taxOnFeePaise: 0 } } }
          : {}),
      },
    });
  }

  it("metrics count only paid orders and break out tax, refunds and fees", async () => {
    await order("KAAI-2026-000001", "PAID", "a@example.com", { total: 118_000, tax: 18_000, fee: 2_000 });
    const refunded = await order("KAAI-2026-000002", "REFUNDED", "b@example.com", { total: 100_000, fee: 1_000 });
    await db.refundRecord.create({ data: { orderId: refunded.id, kind: "CONFIRMED", status: "PROCESSED", amountPaise: 100_000, processedAt: new Date() } });
    // An old refund whose record was merely touched today isn't this period's refund.
    const old = await order("KAAI-2026-000009", "REFUNDED", "d@example.com", { total: 10_000 });
    await db.order.update({ where: { id: old.id }, data: { createdAt: new Date("2025-01-01"), paidAt: new Date("2025-01-01") } });
    await db.refundRecord.create({ data: { orderId: old.id, kind: "CONFIRMED", status: "PROCESSED", amountPaise: 10_000, processedAt: new Date("2025-01-02") } });
    await order("KAAI-2026-000003", "CREATED", "c@example.com", { total: 50_000 });
    const m = await getMetrics("30d");
    expect(m).toMatchObject({ successfulOrders: 2, grossPaise: 218_000, taxPaise: 18_000, refundsPaise: 100_000, gatewayFeesPaise: 3_000, netPaise: 97_000 });
    expect(m.pendingCheckouts).toEqual({ count: 1, totalPaise: 50_000 });
    expect(m.bestSellers[0]).toMatchObject({ title: "Python for AI", sales: 2 });
  });

  it("finds orders by reference, email, course or Razorpay payment id", async () => {
    await order("KAAI-2026-000001", "PAID", "asha@example.com", { paymentId: "pay_ABC123" });
    await order("KAAI-2026-000002", "PAID", "ravi@example.com");
    const refs = async (q: string) => (await listOrders(parseOrderFilter({ q }))).rows.map((o) => o.publicRef);
    expect(await refs("000001")).toEqual(["KAAI-2026-000001"]);
    expect(await refs("RAVI@")).toEqual(["KAAI-2026-000002"]);
    expect(await refs("pay_ABC123")).toEqual(["KAAI-2026-000001"]);
    expect((await refs("python")).length).toBe(2);
    expect((await listOrders(parseOrderFilter({ status: "CREATED" }))).total).toBe(0);
  });

  it("drops only the invalid order filter, keeping the rest", () => {
    expect(parseOrderFilter({ q: "asha", status: "PAID", from: "2026-13", page: "abc" })).toEqual({ q: "asha", status: "PAID", from: undefined, to: undefined, page: 1 });
    expect(parseOrderFilter({ status: "NOPE", to: "2026-12-01", page: "3" })).toMatchObject({ status: undefined, to: "2026-12-01", page: 3 });
  });

  it("CSV export neutralises spreadsheet formulas", async () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("a,b")).toBe('"a,b"');
    await order("KAAI-2026-000001", "PAID", "=cmd@example.com", { total: 149_900 });
    const csv = await ordersCsv(parseOrderFilter({}));
    expect(csv.split("\r\n")[0]).toMatch(/^order_ref,created_at/);
    expect(csv).toContain(",1499.00,");
    expect(csv).toContain("'=cmd@example.com");
  });
});

describe("authorization", () => {
  it("every admin action refuses a signed-in student and changes nothing", async () => {
    const id = await makeCourse({ status: "PUBLISHED" });
    const student = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    const spy = vi.spyOn(session, "getCurrentUser").mockResolvedValue({ id: student.id, name: "S", email: student.email, phone: null, role: "STUDENT", emailVerified: true });
    try {
      const form = (o: Record<string, string>) => {
        const f = new FormData();
        for (const [k, v] of Object.entries(o)) f.set(k, v);
        return f;
      };
      const idle = { status: "idle" } as const;
      const attempts = [
        actions.setCourseStatusAction(idle, form({ courseId: id, status: "ARCHIVED" })),
        actions.updateCoursePricingAction(idle, form({ courseId: id, price: "1", compareAt: "" })),
        actions.deleteCourseAction(idle, form({ courseId: id })),
        actions.grantEnrollmentAction(idle, form({ userId: student.id, courseId: id, reason: "free please" })),
        actions.issueRefundAction(idle, form({ orderId: "x", amount: "1", reason: "because" })),
        actions.createCourseAction(idle, form({ title: "Hack", slug: "hack" })),
      ];
      for (const r of await Promise.all(attempts)) expect(r).toMatchObject({ status: "done", ok: false, message: "You don't have permission to do that." });
      expect(await db.course.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "PUBLISHED", pricePaise: 149_900 });
      expect(await db.enrollment.count()).toBe(0);
      expect(await db.course.count()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("the orders CSV export is admin-only", async () => {
    const { GET } = await import("@/app/api/admin/orders.csv/route");
    expect((await GET(new Request("http://localhost/api/admin/orders.csv"))).status).toBe(401);
    const student = await db.user.create({ data: { name: "S", email: "s@example.com", emailVerified: true } });
    const spy = vi.spyOn(session, "userFromHeaders").mockResolvedValue({ id: student.id, name: "S", email: student.email, phone: null, role: "STUDENT", emailVerified: true });
    try {
      expect((await GET(new Request("http://localhost/api/admin/orders.csv"))).status).toBe(403);
      spy.mockResolvedValue({ id: admin.id, name: "Admin", email: "admin@example.com", phone: null, role: "ADMIN", emailVerified: true });
      const res = await GET(new Request("http://localhost/api/admin/orders.csv"));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/text\/csv/);
      expect(await auditCount("report.orders_exported")).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
