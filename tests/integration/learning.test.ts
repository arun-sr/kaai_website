import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { revokeEnrollment, grantComplimentary } from "@/lib/admin/enrollments";
import { deleteAccount } from "@/lib/account/delete";
import { certificatesForCourses, getCertificate } from "@/lib/learning/certificates";
import { getLessonView, resumeLessonId } from "@/lib/learning/lesson-view";
import { isLessonLocked } from "@/lib/learning/sequence";
import { refundEligibility } from "@/lib/orders/refund-requests";
import { ownedLesson, progressForCourses, recordPosition, setLessonCompleted, touchLesson } from "@/lib/learning/progress-store";
import { getOrderHistory } from "@/lib/orders/history";
import { truncateAll } from "./helpers";

const STREAM = { libraryId: "759", tokenKey: "token-key" };
const GUID = "eb1c4f77-0cda-46be-b47d-1118ad7c2ffe";

beforeEach(truncateAll);
afterAll(() => db.$disconnect());

async function user(email: string, role: "STUDENT" | "ADMIN" = "STUDENT"): Promise<CurrentUser> {
  const u = await db.user.create({ data: { name: email.split("@")[0]!, email, emailVerified: true, role } });
  return { id: u.id, name: u.name, email: u.email, phone: null, role: u.role, emailVerified: true };
}

/** A published course: M1 = [preview, paid(video), draft], M2 = [paid]. Lessons open in any order unless asked. */
async function fixture(status: "PUBLISHED" | "UNPUBLISHED" | "DRAFT" = "PUBLISHED", opts: { lessonsInOrder?: boolean } = {}) {
  const video = await db.videoAsset.create({ data: { providerVideoId: GUID, status: "READY", durationSec: 600, captionsAvailable: true } });
  const course = await db.course.create({ data: { slug: "ml", title: "ML", description: "x", pricePaise: 100_000, status, lessonsInOrder: opts.lessonsInOrder ?? false } });
  const m1 = await db.module.create({ data: { courseId: course.id, title: "M1", sortOrder: 1 } });
  const m2 = await db.module.create({ data: { courseId: course.id, title: "M2", sortOrder: 2 } });
  const preview = await db.lesson.create({ data: { moduleId: m1.id, title: "Intro", sortOrder: 1, status: "PUBLISHED", isPreview: true, videoAssetId: video.id, durationSec: 600 } });
  const paid = await db.lesson.create({ data: { moduleId: m1.id, title: "Paid", sortOrder: 2, status: "PUBLISHED", videoAssetId: video.id, durationSec: 600, notes: "secret notes" } });
  const draft = await db.lesson.create({ data: { moduleId: m1.id, title: "Draft", sortOrder: 3, status: "DRAFT" } });
  const last = await db.lesson.create({ data: { moduleId: m2.id, title: "Last", sortOrder: 1, status: "PUBLISHED", durationSec: 300 } });
  await db.resource.create({ data: { lessonId: paid.id, title: "Slides", storageKey: "ml/slides.pdf" } });
  return { course, preview, paid, draft, last };
}

const enroll = (userId: string, courseId: string, status: "ACTIVE" | "REVOKED" = "ACTIVE") =>
  db.enrollment.create({ data: { userId, courseId, source: "COMPLIMENTARY", status, ...(status === "REVOKED" ? { revokedAt: new Date() } : {}) } });

const view = (lessonId: string, viewer: CurrentUser | null, slug = "ml") => getLessonView(slug, lessonId, viewer, { stream: STREAM });

describe("lesson access", () => {
  it("owners get a signed, expiring video URL, notes and downloads", async () => {
    const f = await fixture();
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    const v = (await view(f.paid.id, owner))!;
    expect(v.access).toEqual({ allowed: true, reason: "owner" });
    expect(v.playback.kind).toBe("ready");
    const url = new URL((v.playback as { embedUrl: string }).embedUrl);
    expect(url.searchParams.get("token")).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(url.searchParams.get("expires"))).toBeGreaterThan(Date.now() / 1000);
    expect(v.lesson.notes).toBe("secret notes");
    expect(v.resources.map((r) => r.title)).toEqual(["Slides"]);
  });

  it("non-owners see paid lessons locked: no video URL, no notes, no downloads", async () => {
    const f = await fixture();
    const stranger = await user("stranger@example.com");
    for (const viewer of [stranger, null]) {
      const v = (await view(f.paid.id, viewer))!;
      expect(v.access.allowed).toBe(false);
      expect(v.playback.kind).toBe("none");
      expect(v.lesson.notes).toBeNull();
      expect(v.resources).toEqual([]);
      expect(JSON.stringify(v)).not.toContain(GUID);
    }
  });

  it("anyone can watch a preview lesson of a published course, without downloads", async () => {
    const f = await fixture();
    const v = (await view(f.preview.id, null))!;
    expect(v.access).toEqual({ allowed: true, reason: "preview" });
    expect(v.playback.kind).toBe("ready");
    expect(v.resources).toEqual([]);
    expect(v.progress).toBeNull();
  });

  it("owners keep full access when the course is unpublished; everyone else can't see it at all", async () => {
    const f = await fixture("UNPUBLISHED");
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    expect((await view(f.paid.id, owner))!.access.allowed).toBe(true);
    expect(await view(f.preview.id, null)).toBeNull();
    expect(await view(f.paid.id, await user("stranger@example.com"))).toBeNull();

    await db.course.update({ where: { id: f.course.id }, data: { status: "ARCHIVED" } });
    expect(await view(f.paid.id, null)).toBeNull();
    expect((await view(f.paid.id, owner))!.access.allowed).toBe(true);
  });

  it("a revoked owner is locked out of paid lessons", async () => {
    const f = await fixture();
    const u = await user("revoked@example.com");
    await enroll(u.id, f.course.id, "REVOKED");
    expect((await view(f.paid.id, u))!.access).toEqual({ allowed: false, reason: "revoked" });
  });

  it("draft lessons and draft courses don't exist for students", async () => {
    const f = await fixture();
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    expect(await view(f.draft.id, owner)).toBeNull();
    const v = (await view(f.paid.id, owner))!;
    expect(v.modules.flatMap((m) => m.lessons.map((l) => l.title))).toEqual(["Intro", "Paid", "Last"]);

    await db.course.update({ where: { id: f.course.id }, data: { status: "DRAFT" } });
    const stranger = await user("s@example.com");
    expect(await view(f.preview.id, stranger)).toBeNull();
  });

  it("admins can preview drafts", async () => {
    const f = await fixture("DRAFT");
    const admin = await user("admin@example.com", "ADMIN");
    const v = (await view(f.draft.id, admin))!;
    expect(v.access).toEqual({ allowed: true, reason: "admin" });
    expect(v.modules[0]!.lessons.some((l) => l.isDraft)).toBe(true);
  });

  it("a lesson id from another course can't be opened through this course's URL", async () => {
    const f = await fixture();
    const other = await db.course.create({ data: { slug: "other", title: "Other", description: "x", pricePaise: 1000, status: "PUBLISHED" } });
    const owner = await user("owner@example.com");
    await enroll(owner.id, other.id);
    // Owns "other", tries to open a lesson of "ml" by putting it under "other".
    expect(await view(f.paid.id, owner, "other")).toBeNull();
  });

  it("reports unavailable and processing videos instead of failing", async () => {
    const f = await fixture();
    await db.videoAsset.updateMany({ data: { status: "FAILED" } });
    expect((await view(f.preview.id, null))!.playback.kind).toBe("unavailable");
    await db.videoAsset.updateMany({ data: { status: "PROCESSING" } });
    expect((await view(f.preview.id, null))!.playback.kind).toBe("processing");
    await db.videoAsset.updateMany({ data: { status: "READY" } });
    expect((await getLessonView("ml", f.preview.id, null, { stream: null }))!.playback.kind).toBe("not_configured");
  });

  it("prev/next skip drafts and mark locked lessons", async () => {
    const f = await fixture();
    const v = (await view(f.preview.id, null))!;
    expect(v.prev).toBeNull();
    expect(v.next).toMatchObject({ title: "Paid", open: false });
  });
});

describe("progress", () => {
  async function ownerSetup() {
    const f = await fixture();
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    return { f, owner };
  }

  it("opening a lesson records 'last viewed' but never completes it", async () => {
    const { f, owner } = await ownerSetup();
    await touchLesson(owner.id, f.course.id, f.paid.id);
    await touchLesson(owner.id, f.course.id, f.paid.id);
    const rows = await db.lessonProgress.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.completedAt).toBeNull();
    expect((await db.courseProgress.findFirstOrThrow()).lastLessonId).toBe(f.paid.id);
  });

  it("saves the position and completes at 90% of the server-side duration", async () => {
    const { f, owner } = await ownerSetup();
    const lesson = (await ownedLesson(owner.id, f.paid.id))!;
    expect(await recordPosition(owner.id, lesson, 300)).toEqual({ positionSec: 300, completed: false });
    expect(await recordPosition(owner.id, lesson, 545)).toEqual({ positionSec: 545, completed: true });
    // Later positions (rewatching) keep the original completion.
    const first = (await db.lessonProgress.findFirstOrThrow()).completedAt;
    expect(await recordPosition(owner.id, lesson, 10)).toEqual({ positionSec: 10, completed: true });
    expect((await db.lessonProgress.findFirstOrThrow()).completedAt).toEqual(first);
  });

  it("clamps silly positions sent by the browser", async () => {
    const { f, owner } = await ownerSetup();
    const lesson = (await ownedLesson(owner.id, f.paid.id))!;
    expect((await recordPosition(owner.id, lesson, -50)).positionSec).toBe(0);
    expect((await recordPosition(owner.id, lesson, 999_999)).positionSec).toBe(600);
  });

  it("only owners have lessons to record progress against", async () => {
    const f = await fixture();
    const stranger = await user("stranger@example.com");
    expect(await ownedLesson(stranger.id, f.paid.id)).toBeNull();
    expect(await ownedLesson(stranger.id, f.preview.id)).toBeNull();
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    expect(await ownedLesson(owner.id, f.draft.id)).toBeNull();
  });

  it("manual completion is idempotent and can be undone", async () => {
    const { f, owner } = await ownerSetup();
    const lesson = (await ownedLesson(owner.id, f.last.id))!;
    await setLessonCompleted(owner.id, lesson, true);
    const first = (await db.lessonProgress.findFirstOrThrow()).completedAt;
    await setLessonCompleted(owner.id, lesson, true);
    expect((await db.lessonProgress.findFirstOrThrow()).completedAt).toEqual(first);
    expect(await db.lessonProgress.count()).toBe(1);
    await setLessonCompleted(owner.id, lesson, false);
    expect((await db.lessonProgress.findFirstOrThrow()).completedAt).toBeNull();
  });

  it("course progress counts published lessons, survives edits, and marks completion", async () => {
    const { f, owner } = await ownerSetup();
    for (const id of [f.preview.id, f.paid.id]) await setLessonCompleted(owner.id, (await ownedLesson(owner.id, id))!, true);
    let p = (await progressForCourses(owner.id, [f.course.id])).get(f.course.id)!;
    expect(p).toMatchObject({ percent: 66, completedLessons: 2, totalLessons: 3 });

    await setLessonCompleted(owner.id, (await ownedLesson(owner.id, f.last.id))!, true);
    expect((await db.courseProgress.findFirstOrThrow()).completedAt).not.toBeNull();

    // A new lesson is published later: progress drops, but nothing is lost.
    const m2 = await db.module.findFirstOrThrow({ where: { title: "M2" } });
    await db.lesson.create({ data: { moduleId: m2.id, title: "Bonus", sortOrder: 2, status: "PUBLISHED" } });
    p = (await progressForCourses(owner.id, [f.course.id])).get(f.course.id)!;
    expect(p).toMatchObject({ percent: 75, completedLessons: 3, totalLessons: 4 });
    expect((await view(f.paid.id, owner))!.modules.flatMap((m) => m.lessons.map((l) => l.title))).toContain("Bonus");
  });

  it("resume goes to the last lesson opened, or the first lesson", async () => {
    const { f, owner } = await ownerSetup();
    expect((await resumeLessonId(owner.id, "ml"))!.lessonId).toBe(f.preview.id);
    await touchLesson(owner.id, f.course.id, f.last.id);
    expect((await resumeLessonId(owner.id, "ml"))!.lessonId).toBe(f.last.id);
    // If that lesson is unpublished later, fall back to the first.
    await db.lesson.update({ where: { id: f.last.id }, data: { status: "DRAFT" } });
    expect((await resumeLessonId(owner.id, "ml"))!.lessonId).toBe(f.preview.id);
  });

  it("resume is only for owners", async () => {
    await fixture();
    const stranger = await user("stranger@example.com");
    expect(await resumeLessonId(stranger.id, "ml")).toBeNull();
  });

  it("restores the saved position for the player", async () => {
    const { f, owner } = await ownerSetup();
    await recordPosition(owner.id, (await ownedLesson(owner.id, f.paid.id))!, 123);
    expect((await view(f.paid.id, owner))!.progress).toMatchObject({ positionSec: 123, completed: false });
  });
});

describe("order history", () => {
  it("shows only the student's own orders and hides stale unpaid checkouts", async () => {
    const f = await fixture();
    const a = await user("a@example.com");
    const b = await user("b@example.com");
    const mk = (userId: string, ref: string, status: "PAID" | "EXPIRED", createdAt: Date) =>
      db.order.create({
        data: { publicRef: ref, userId, status, subtotalPaise: 1000, totalPaise: 1000, expiresAt: createdAt, createdAt, items: { create: { courseId: f.course.id, titleSnapshot: "ML", unitPricePaise: 1000, termsSnapshot: {} } } },
      });
    const old = new Date(Date.now() - 3 * 86_400_000);
    await mk(a.id, "KAAI-2026-000001", "PAID", old);
    await mk(a.id, "KAAI-2026-000002", "EXPIRED", old);
    await mk(a.id, "KAAI-2026-000003", "EXPIRED", new Date());
    await mk(b.id, "KAAI-2026-000004", "PAID", new Date());
    expect((await getOrderHistory(a.id)).map((o) => o.publicRef)).toEqual(["KAAI-2026-000003", "KAAI-2026-000001"]);
  });
});

describe("resource downloads", () => {
  async function call(resourceId: string, headers: Headers) {
    const { GET } = await import("@/app/api/resources/[id]/download/route");
    return GET(new Request(`http://localhost/api/resources/${resourceId}/download`, { headers }), { params: Promise.resolve({ id: resourceId }) });
  }

  it("refuses visitors, non-owners and unknown ids alike", async () => {
    const f = await fixture();
    const resource = await db.resource.findFirstOrThrow();
    expect((await call(resource.id, new Headers())).status).toBe(401);

    // Signed-in non-owner: same 404 as a resource that doesn't exist.
    const session = await import("@/lib/auth/session");
    const stranger = await user("stranger@example.com");
    const spy = vi.spyOn(session, "userFromHeaders").mockResolvedValue(stranger);
    try {
      expect((await call(resource.id, new Headers())).status).toBe(404);
      expect((await call("does-not-exist", new Headers())).status).toBe(404);

      await enroll(stranger.id, f.course.id);
      // Owner now, but storage isn't configured in tests: the access check passed.
      expect((await call(resource.id, new Headers())).status).toBe(503);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("lessons in order", () => {
  // Order: Intro (preview, video) → Paid (video) → Last (no video). Draft is skipped.
  async function ordered() {
    const f = await fixture("PUBLISHED", { lessonsInOrder: true });
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    return { ...f, owner };
  }

  it("opens each lesson only after the one before it is finished", async () => {
    const f = await ordered();
    // Paid is locked until Intro is done; Last until Paid is done. Previews are always open.
    let v = (await view(f.paid.id, f.owner))!;
    expect(v.access).toEqual({ allowed: false, reason: "locked" });
    expect(v.playback.kind).toBe("none");
    expect(v.lesson.notes).toBeNull();
    expect(v.resources).toEqual([]);
    expect(v.nextRequired).toEqual({ id: f.preview.id, title: "Intro" });
    expect(v.modules.flatMap((m) => m.lessons).map((l) => [l.title, l.open])).toEqual([["Intro", true], ["Paid", false], ["Last", false]]);
    expect(await ownedLesson(f.owner.id, f.paid.id)).toBeNull();

    // Watching Intro to 90% completes it and opens Paid.
    await recordPosition(f.owner.id, (await ownedLesson(f.owner.id, f.preview.id))!, 545);
    v = (await view(f.paid.id, f.owner))!;
    expect(v.access).toEqual({ allowed: true, reason: "owner" });
    expect(v.manualCompletion).toBe(false); // a timed video completes by watching
    expect(await isLessonLocked(f.owner.id, f.course.id, f.last.id)).toBe(true);

    await recordPosition(f.owner.id, (await ownedLesson(f.owner.id, f.paid.id))!, 600);
    const last = (await view(f.last.id, f.owner))!;
    expect(last.access.allowed).toBe(true);
    expect(last.manualCompletion).toBe(true); // no video: a button completes it
  });

  it("admins and courses with free order aren't locked", async () => {
    const f = await ordered();
    const admin = await user("admin@example.com", "ADMIN");
    expect((await view(f.last.id, admin))!.access.allowed).toBe(true);
    await db.course.update({ where: { id: f.course.id }, data: { lessonsInOrder: false } });
    expect((await view(f.last.id, f.owner))!.access.allowed).toBe(true);
  });

  it("new lessons added later don't re-lock lessons already opened past them", async () => {
    const f = await ordered();
    for (const l of [f.preview, f.paid]) await setLessonCompleted(f.owner.id, { id: l.id, courseId: f.course.id }, true);
    expect(await isLessonLocked(f.owner.id, f.course.id, f.last.id)).toBe(false);
    // Publishing the draft (between Paid and Last) makes it the next one to finish.
    await db.lesson.update({ where: { id: f.draft.id }, data: { status: "PUBLISHED" } });
    expect(await isLessonLocked(f.owner.id, f.course.id, f.draft.id)).toBe(false);
    expect(await isLessonLocked(f.owner.id, f.course.id, f.last.id)).toBe(true);
  });
});

describe("certificates", () => {
  async function finished() {
    const f = await fixture();
    const owner = await user("owner@example.com");
    await db.user.update({ where: { id: owner.id }, data: { name: "Asha Nair" } });
    await enroll(owner.id, f.course.id);
    for (const l of [f.preview, f.paid, f.last]) await setLessonCompleted(owner.id, { id: l.id, courseId: f.course.id }, true);
    return { ...f, owner };
  }

  it("is issued once when every lesson is finished, with an email and a verification page", async () => {
    const f = await finished();
    const cert = await db.certificate.findFirstOrThrow();
    expect(cert).toMatchObject({ userId: f.owner.id, courseId: f.course.id, recipientName: "Asha Nair", courseTitle: "ML", revokedAt: null });
    expect(cert.serial).toMatch(/^KAAI-C-\d{4}-000001$/);
    expect(await db.emailOutbox.count({ where: { template: "certificate_issued" } })).toBe(1);
    expect(await getCertificate(cert.id)).toMatchObject({ recipientName: "Asha Nair", courseTitle: "ML" });
    expect(await getCertificate("not-a-real-id")).toBeNull();

    // Finishing again, or the dashboard asking, never issues a second one.
    await setLessonCompleted(f.owner.id, { id: f.last.id, courseId: f.course.id }, true);
    await Promise.all([1, 2, 3].map(() => certificatesForCourses(f.owner.id, [f.course.id])));
    expect(await db.certificate.count()).toBe(1);
  });

  it("isn't issued for courses without certificates or before the last lesson", async () => {
    const f = await fixture();
    await db.course.update({ where: { id: f.course.id }, data: { offersCertificate: false } });
    const owner = await user("owner@example.com");
    await enroll(owner.id, f.course.id);
    await setLessonCompleted(owner.id, { id: f.preview.id, courseId: f.course.id }, true);
    expect(await db.certificate.count()).toBe(0);
    for (const l of [f.paid, f.last]) await setLessonCompleted(owner.id, { id: l.id, courseId: f.course.id }, true);
    expect(await db.certificate.count()).toBe(0);
    // Turning certificates on later issues it from the dashboard.
    await db.course.update({ where: { id: f.course.id }, data: { offersCertificate: true } });
    expect((await certificatesForCourses(owner.id, [f.course.id])).size).toBe(1);
  });

  it("is revoked when access is revoked and comes back when access is restored", async () => {
    const f = await finished();
    const admin = await user("admin@example.com", "ADMIN");
    const e = await db.enrollment.findFirstOrThrow();
    await revokeEnrollment(admin.id, { enrollmentId: e.id, reason: "Chargeback confirmed" });
    const cert = await db.certificate.findFirstOrThrow();
    expect(cert.revokedAt).not.toBeNull();
    expect((await getCertificate(cert.id))!.revokedAt).not.toBeNull();

    await grantComplimentary(admin.id, { userId: f.owner.id, courseId: f.course.id, reason: "Dispute resolved" });
    await certificatesForCourses(f.owner.id, [f.course.id]);
    expect((await db.certificate.findFirstOrThrow()).revokedAt).toBeNull();
  });

  it("is deleted with the account", async () => {
    const f = await finished();
    await deleteAccount(f.owner.id);
    expect(await db.certificate.count()).toBe(0);
  });

  it("puts a refund request outside the standard policy", async () => {
    const f = await finished();
    const order = await db.order.create({
      data: {
        publicRef: "KAAI-2026-000001", userId: f.owner.id, status: "PAID", subtotalPaise: 100_000, taxPaise: 0, totalPaise: 100_000,
        paidAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000),
        items: { create: { courseId: f.course.id, titleSnapshot: "ML", unitPricePaise: 100_000, termsSnapshot: {} } },
      },
    });
    const r = (await refundEligibility(f.owner.id, order.publicRef))!;
    expect(r.withinPolicy).toBe(false);
    expect(r.policyGaps).toContain("a certificate has been issued");
  });
});
