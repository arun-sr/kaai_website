"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { CourseStatus } from "@/generated/prisma/client";
import { getCurrentUser, isAdminRole } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { reconcileOrder } from "@/lib/orders/reconcile";
import { issueRefund } from "@/lib/orders/refunds";
import { getGateway, paymentsEnabled } from "@/lib/payments/config";
import { storageConfigFromEnv } from "@/lib/storage/bunny-storage";
import { streamApiConfigFromEnv } from "@/lib/video/bunny-api";
import * as courses from "./courses";
import * as curriculum from "./curriculum";
import * as enrollments from "./enrollments";
import { checkIntegration, type IntegrationId } from "./integrations";
import { fail, type AdminFormState, type AdminResult } from "./result";

/**
 * Admin server actions. Each one re-checks the admin role on the server: the admin
 * layout hiding pages is never the only protection (PRD §16).
 */

async function adminId(): Promise<string | null> {
  const user = await getCurrentUser();
  return user && isAdminRole(user.role) ? user.id : null;
}

const NOT_ALLOWED = fail("You don't have permission to do that.");
const done = (r: AdminResult<unknown>): AdminFormState => ({ status: "done", ...r });
const fields = (form: FormData) => Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
const str = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

function refreshCourse(courseId: string) {
  revalidatePath(`/admin/courses/${courseId}`, "layout");
  revalidatePath("/admin/courses");
  revalidatePath("/courses", "layout");
  revalidatePath("/learn", "layout");
  revalidatePath("/");
}

async function courseIdOfLesson(lessonId: string) {
  const l = await db.lesson.findUnique({ where: { id: lessonId }, select: { module: { select: { courseId: true } } } });
  return l?.module.courseId ?? null;
}

// ───────────── Courses ─────────────

export async function createCourseAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await courses.createCourse(actor, fields(form));
  if (!r.ok || !r.data) return done(r);
  revalidatePath("/admin/courses");
  redirect(`/admin/courses/${r.data.id}`);
}

export async function updateCourseDetailsAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const courseId = str(form, "courseId");
  const r = await courses.updateCourseDetails(actor, courseId, fields(form));
  if (r.ok) refreshCourse(courseId);
  return done(r);
}

export async function updateCoursePricingAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const courseId = str(form, "courseId");
  const r = await courses.updateCoursePricing(actor, courseId, fields(form));
  if (r.ok) refreshCourse(courseId);
  return done(r);
}

export async function updateCourseTermsAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const courseId = str(form, "courseId");
  const r = await courses.updateCourseTerms(actor, courseId, fields(form));
  if (r.ok) refreshCourse(courseId);
  return done(r);
}

export async function updateCourseLearningAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const courseId = str(form, "courseId");
  const r = await courses.updateCourseLearning(actor, courseId, fields(form));
  if (r.ok) refreshCourse(courseId);
  return done(r);
}

export async function setCourseStatusAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const courseId = str(form, "courseId");
  const status = str(form, "status") as CourseStatus;
  if (!["DRAFT", "PUBLISHED", "UNPUBLISHED", "ARCHIVED"].includes(status)) return done(fail("Unknown status."));
  const r = await courses.setCourseStatus(actor, courseId, status);
  if (r.ok) refreshCourse(courseId);
  return done(r);
}

export async function deleteCourseAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await courses.deleteDraftCourse(actor, str(form, "courseId"));
  if (!r.ok) return done(r);
  revalidatePath("/admin/courses");
  redirect("/admin/courses");
}

export async function saveCategoryAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await courses.saveCategory(actor, str(form, "id") || null, fields(form));
  if (r.ok) {
    revalidatePath("/admin/categories");
    revalidatePath("/courses", "layout");
  }
  return done(r);
}

export async function deleteCategoryAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await courses.deleteCategory(actor, str(form, "id"));
  if (r.ok) revalidatePath("/admin/categories");
  return done(r);
}

export async function saveInstructorAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await courses.saveInstructor(actor, str(form, "id") || null, fields(form));
  if (r.ok) {
    revalidatePath("/admin/instructors");
    revalidatePath("/courses", "layout");
  }
  return done(r);
}

// ───────────── Curriculum ─────────────

export async function addModuleAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const courseId = str(form, "courseId");
  const r = await curriculum.addModule(actor, courseId, fields(form));
  if (r.ok) refreshCourse(courseId);
  return done(r);
}

export async function updateModuleAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await curriculum.updateModule(actor, str(form, "moduleId"), fields(form));
  if (r.ok) refreshCourse(str(form, "courseId"));
  return done(r);
}

export async function moveModuleAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await curriculum.moveModule(actor, str(form, "moduleId"), str(form, "direction") === "up" ? "up" : "down");
  if (r.ok) refreshCourse(str(form, "courseId"));
  return done(r);
}

export async function deleteModuleAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await curriculum.deleteModule(actor, str(form, "moduleId"));
  if (r.ok) refreshCourse(str(form, "courseId"));
  return done(r);
}

export async function addLessonAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await curriculum.addLesson(actor, str(form, "moduleId"), fields(form));
  if (r.ok) refreshCourse(str(form, "courseId"));
  return done(r);
}

export async function updateLessonAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const lessonId = str(form, "lessonId");
  const r = await curriculum.updateLesson(actor, lessonId, { ...fields(form), isPreview: str(form, "isPreview") });
  const courseId = await courseIdOfLesson(lessonId);
  if (r.ok && courseId) refreshCourse(courseId);
  return done(r);
}

export async function setLessonStatusAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const lessonId = str(form, "lessonId");
  const r = await curriculum.setLessonStatus(actor, lessonId, str(form, "status") === "PUBLISHED" ? "PUBLISHED" : "DRAFT");
  const courseId = await courseIdOfLesson(lessonId);
  if (r.ok && courseId) refreshCourse(courseId);
  return done(r);
}

export async function moveLessonAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const lessonId = str(form, "lessonId");
  const r = await curriculum.moveLesson(actor, lessonId, str(form, "direction") === "up" ? "up" : "down");
  const courseId = await courseIdOfLesson(lessonId);
  if (r.ok && courseId) refreshCourse(courseId);
  return done(r);
}

export async function deleteLessonAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const lessonId = str(form, "lessonId");
  const courseId = await courseIdOfLesson(lessonId);
  const r = await curriculum.deleteLesson(actor, lessonId);
  if (!r.ok) return done(r);
  if (courseId) {
    refreshCourse(courseId);
    redirect(`/admin/courses/${courseId}`);
  }
  return done(r);
}

export async function setLessonVideoAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const lessonId = str(form, "lessonId");
  const r =
    str(form, "intent") === "refresh"
      ? await curriculum.refreshLessonVideo(actor, lessonId, streamApiConfigFromEnv())
      : await curriculum.setLessonVideo(actor, lessonId, str(form, "videoId"), streamApiConfigFromEnv());
  const courseId = await courseIdOfLesson(lessonId);
  if (r.ok && courseId) refreshCourse(courseId);
  return done(r);
}

export async function addResourceAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const lessonId = str(form, "lessonId");
  const courseIdField = str(form, "courseId");
  const file = form.get("file");
  const r = await curriculum.addResource(
    actor,
    lessonId ? { lessonId } : { courseId: courseIdField },
    { title: str(form, "title"), file: file instanceof File ? file : null },
    storageConfigFromEnv(),
  );
  const courseId = lessonId ? await courseIdOfLesson(lessonId) : courseIdField;
  if (r.ok && courseId) refreshCourse(courseId);
  return done(r);
}

export async function removeResourceAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await curriculum.removeResource(actor, str(form, "resourceId"), storageConfigFromEnv());
  const courseId = str(form, "courseId");
  if (r.ok && courseId) refreshCourse(courseId);
  return done(r);
}

// ───────────── Orders and students ─────────────

export async function reconcileOrderAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  if (!paymentsEnabled()) return done(fail("Razorpay isn't configured."));
  const orderId = str(form, "orderId");
  try {
    const outcome = await reconcileOrder(orderId, getGateway());
    revalidatePath(`/admin/orders/${orderId}`);
    const messages: Record<string, string> = {
      paid: "Payment found and the order is now paid. The student has access.",
      already_paid: "Already paid; nothing to change.",
      expired: "No payment found; the order has expired.",
      no_payment: "No completed payment found at Razorpay yet.",
      mismatch: "Razorpay reports a payment that doesn't match this order's amount. See the audit history.",
      skipped: "This order doesn't need reconciling.",
    };
    return done({ ok: true, message: messages[outcome] ?? `Result: ${outcome}` });
  } catch (err) {
    console.error("admin: reconcile failed", err);
    return done(fail("Couldn't reach Razorpay. Try again in a moment."));
  }
}

export async function issueRefundAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  if (!paymentsEnabled()) return done(fail("Razorpay isn't configured."));
  const orderId = str(form, "orderId");
  const amount = courses.rupees.safeParse(str(form, "amount"));
  if (!amount.success) return done(fail("Please fix the highlighted fields.", { amount: amount.error.issues[0]!.message }));
  const reason = str(form, "reason").trim();
  if (reason.length < 5) return done(fail("Please fix the highlighted fields.", { reason: "Give a short reason (at least 5 characters)." }));
  const r = await issueRefund({ orderId, amountPaise: amount.data, reason, actorId: actor, gateway: getGateway() });
  revalidatePath(`/admin/orders/${orderId}`);
  if (r.ok) {
    return done({
      ok: true,
      message:
        r.status === "processed"
          ? "Refund processed. Access was updated according to the refund policy."
          : "Refund submitted to Razorpay. Access changes only when Razorpay confirms it.",
    });
  }
  const msg = { NOT_REFUNDABLE: "This order can't be refunded.", AMOUNT_INVALID: "That amount is more than can be refunded.", NO_CAPTURED_PAYMENT: "No captured payment to refund.", GATEWAY_ERROR: "Razorpay rejected the refund. Check the Razorpay dashboard.",
    GATEWAY_UNCERTAIN: "Razorpay didn't confirm the refund, so it may still go through. Check the Razorpay dashboard. Retrying the same amount is safe and won't refund twice.",
  };
  return done(fail(msg[r.code]));
}

export async function grantEnrollmentAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const userId = str(form, "userId");
  const r = await enrollments.grantComplimentary(actor, { userId, courseId: str(form, "courseId"), reason: str(form, "reason") });
  if (r.ok) revalidatePath(`/admin/students/${userId}`);
  return done(r);
}

export async function revokeEnrollmentAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const actor = await adminId();
  if (!actor) return done(NOT_ALLOWED);
  const r = await enrollments.revokeEnrollment(actor, { enrollmentId: str(form, "enrollmentId"), reason: str(form, "reason") });
  if (r.ok) revalidatePath(`/admin/students/${str(form, "userId")}`);
  return done(r);
}

const INTEGRATIONS: readonly IntegrationId[] = ["razorpay", "bunny_stream", "bunny_storage", "email"];

/** Live connection check from the Integrations page. Email sends a test to the signed-in admin. */
export async function checkIntegrationAction(_: AdminFormState, form: FormData): Promise<AdminFormState> {
  const user = await getCurrentUser();
  if (!user || !isAdminRole(user.role)) return done(NOT_ALLOWED);
  const id = str(form, "service") as IntegrationId;
  if (!INTEGRATIONS.includes(id)) return done(fail("Unknown service."));
  const r = await checkIntegration(id, { adminEmail: user.email });
  return done(r.ok ? { ok: true, message: r.message } : fail(r.message));
}
