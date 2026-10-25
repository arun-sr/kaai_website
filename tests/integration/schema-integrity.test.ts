import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { nextOrderRef } from "@/lib/orders/ref";

// DATABASE_URL is pointed at TEST_DATABASE_URL by the integration project in vitest.config.ts.

async function truncateAll() {
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
  await db.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

async function makeStudent(email = "student@example.com") {
  return db.user.create({ data: { name: "Test Student", email, emailVerified: true } });
}

async function makeCourse(slug = "course-a", pricePaise = 149_900) {
  return db.course.create({ data: { slug, title: "Course A", description: "Test", pricePaise, status: "PUBLISHED" } });
}

async function makePaidOrderItem(userId: string, courseId: string, publicRef = "KAAI-2026-000001") {
  const order = await db.order.create({
    data: {
      publicRef,
      userId,
      subtotalPaise: 149_900,
      totalPaise: 149_900,
      status: "PAID",
      expiresAt: new Date(Date.now() + 30 * 60_000),
      items: { create: { courseId, titleSnapshot: "Course A", unitPricePaise: 149_900, termsSnapshot: {} } },
    },
    include: { items: true },
  });
  return order.items[0]!;
}

beforeEach(truncateAll);
afterAll(() => db.$disconnect());

describe("entitlement integrity", () => {
  it("a student can hold at most one enrollment per course", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    const item = await makePaidOrderItem(user.id, course.id);
    await db.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "PURCHASE", orderItemId: item.id } });

    await expect(
      db.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "COMPLIMENTARY" } }),
    ).rejects.toThrow();
    expect(await db.enrollment.count()).toBe(1);
  });

  it("a PURCHASE enrollment must reference the order item that paid for it", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    await expect(
      db.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "PURCHASE" } }),
    ).rejects.toThrow(/Enrollment_purchase_has_order_item/);
  });

  it("a revoked enrollment must record when it was revoked", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    await expect(
      db.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "COMPLIMENTARY", status: "REVOKED" } }),
    ).rejects.toThrow(/Enrollment_revocation_recorded/);
  });

  it("enrollment survives price changes, edits and unpublishing", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    const item = await makePaidOrderItem(user.id, course.id);
    await db.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "PURCHASE", orderItemId: item.id } });

    await db.course.update({ where: { id: course.id }, data: { pricePaise: 299_900, title: "Course A v2" } });
    await db.course.update({ where: { id: course.id }, data: { status: "UNPUBLISHED" } });

    const enrollment = await db.enrollment.findUniqueOrThrow({
      where: { userId_courseId: { userId: user.id, courseId: course.id } },
      include: { orderItem: true },
    });
    expect(enrollment.status).toBe("ACTIVE");
    // The order keeps the price that was actually paid.
    expect(enrollment.orderItem?.unitPricePaise).toBe(149_900);
    expect(enrollment.orderItem?.titleSnapshot).toBe("Course A");
  });

  it("lessons published later are reachable through the course-level entitlement", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    await db.enrollment.create({ data: { userId: user.id, courseId: course.id, source: "COMPLIMENTARY" } });
    const mod = await db.module.create({ data: { courseId: course.id, title: "M1", sortOrder: 1 } });
    await db.lesson.create({ data: { moduleId: mod.id, title: "New lesson", sortOrder: 1, status: "PUBLISHED" } });

    const owned = await db.course.findFirstOrThrow({
      where: { id: course.id, enrollments: { some: { userId: user.id, status: "ACTIVE" } } },
      include: { modules: { include: { lessons: { where: { status: "PUBLISHED" } } } } },
    });
    expect(owned.modules[0]!.lessons.map((l) => l.title)).toEqual(["New lesson"]);
  });
});

describe("history protection", () => {
  it("a course with orders cannot be hard-deleted", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    await makePaidOrderItem(user.id, course.id);
    await expect(db.course.delete({ where: { id: course.id } })).rejects.toThrow();
    expect(await db.course.count()).toBe(1);
  });

  it("a student with orders cannot be hard-deleted", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    await makePaidOrderItem(user.id, course.id);
    await expect(db.user.delete({ where: { id: user.id } })).rejects.toThrow();
  });
});

describe("money constraints", () => {
  it("rejects negative prices", async () => {
    await expect(makeCourse("neg", -1)).rejects.toThrow(/Course_price_nonnegative/);
  });

  it("rejects a comparison price that isn't higher than the real price", async () => {
    await expect(
      db.course.create({ data: { slug: "fake-discount", title: "X", description: "X", pricePaise: 1000, compareAtPaise: 1000 } }),
    ).rejects.toThrow(/Course_compare_at_gt_price/);
  });
});

describe("uniqueness", () => {
  it("emails are unique regardless of case", async () => {
    await makeStudent("Asha@Example.com");
    await expect(makeStudent("asha@example.com")).rejects.toThrow();
  });

  it("the same webhook event can only be recorded once", async () => {
    const data = { gateway: "razorpay", eventId: "evt_1", eventType: "payment.captured", payloadHash: "h", payload: {} };
    await db.webhookEvent.create({ data });
    await expect(db.webhookEvent.create({ data })).rejects.toThrow();
  });

  it("lesson progress has one row per student and lesson", async () => {
    const user = await makeStudent();
    const course = await makeCourse();
    const mod = await db.module.create({ data: { courseId: course.id, title: "M1", sortOrder: 1 } });
    const lesson = await db.lesson.create({ data: { moduleId: mod.id, title: "L1", sortOrder: 1 } });
    await db.lessonProgress.create({ data: { userId: user.id, lessonId: lesson.id } });
    await expect(db.lessonProgress.create({ data: { userId: user.id, lessonId: lesson.id } })).rejects.toThrow();
  });
});

describe("order references", () => {
  it("are allocated without collisions under concurrency", async () => {
    const refs = await Promise.all(
      Array.from({ length: 20 }, () => db.$transaction((tx) => nextOrderRef(tx, new Date("2026-10-25T00:00:00Z")))),
    );
    expect(new Set(refs).size).toBe(20);
    expect(refs).toContain("KAAI-2026-000001");
    expect(refs).toContain("KAAI-2026-000020");
  });
});
