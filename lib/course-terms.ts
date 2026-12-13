import { REFUND_MAX_WATCHED_PERCENT, REFUND_WINDOW_DAYS } from "@/lib/enrollment/refund-policy";

/**
 * Default wording for course terms when a course doesn't set its own.
 * The promise (PRD §13): one payment, lifetime access to the course and its eligible future updates.
 */
export const DEFAULT_ACCESS_TERMS =
  "One-time payment. Lifetime access to this course for as long as you hold your KAAI account, under the published course access terms. No subscription or renewal fees.";

export const DEFAULT_UPDATE_POLICY =
  "When KAAI adds or improves lessons and materials in this course, they appear in your account automatically at no extra cost. Separately sold new courses, live classes and one-to-one mentoring are not included unless stated on this page.";

/** Refund summary built from the policy constants so the page and the code always agree (decision D5). */
export const REFUND_SUMMARY = `Full refund if requested within ${REFUND_WINDOW_DAYS} days of purchase, before you complete ${REFUND_MAX_WATCHED_PERCENT}% of the course and before a certificate is issued. A refunded course is removed from your account.`;

export const NO_CERTIFICATE = "This course does not include a certificate.";

export const DEFAULT_CERTIFICATE =
  "Certificate of completion from KAAI when you finish every lesson. Print it or save it as a PDF, and share its verification link with employers.";

/** What a course page and the order snapshot say about certificates (decision D6: offered). */
export function certificateText(course: { offersCertificate: boolean; certificateInfo: string | null }): string {
  if (!course.offersCertificate) return NO_CERTIFICATE;
  return course.certificateInfo ?? DEFAULT_CERTIFICATE;
}
