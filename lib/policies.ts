import { site } from "@/lib/site";

/**
 * Policy versioning and the business facts the policy pages depend on (PRD §18).
 *
 * The page wording describes what the platform actually does. Facts only KAAI can
 * supply are null until confirmed; the pages then show "to be confirmed" instead of
 * inventing them, and a draft banner stays up until REVIEWED is true.
 * Bump POLICY_VERSION whenever the Terms or Privacy Policy change materially:
 * new sign-ups record the version they accepted.
 */

export const POLICY_VERSION = "2026-12-13";
export const POLICY_LAST_UPDATED = "13 December 2026";

/** Set to true once KAAI (and its adviser) have reviewed and approved the wording. */
export const POLICIES_REVIEWED = false;

export const legalFacts = {
  /** Registered business name and type, e.g. "XYZ Education Pvt Ltd" or a proprietorship name. */
  legalEntityName: null as string | null,
  /** Registered address for notices, if different from the academy address. */
  registeredAddress: null as string | null,
  /** Consumer Protection (E-Commerce) Rules 2020: a named grievance officer with contact details. */
  grievanceOfficer: null as { name: string; email: string; phone: string } | null,
  /** Decision D4 (2026-12-13): not GST-registered, so no GST is charged (TAX_MODE=none). */
  gstRegistered: false as boolean | null,
  /** GSTIN, once registered. Set gstRegistered to true and TAX_MODE/TAX_RATE_BPS at the same time. */
  gstin: null as string | null,
  /** Notice period promised if the platform were ever discontinued. */
  discontinuationNoticeDays: null as number | null,
  /** Minimum age to hold an account without a parent or guardian. */
  minimumAge: 18,
  /** Where the production servers run (shown in the privacy policy). */
  hostingProvider: null as string | null,
};

export const TBC = "to be confirmed";

/** Support contact for policy questions until a grievance officer is named. */
export const supportContact = {
  email: site.email,
  phone: site.phones[0],
  address: site.address.display,
};

export const POLICY_PAGES = [
  { href: "/terms", title: "Terms and Conditions" },
  { href: "/privacy", title: "Privacy Policy" },
  { href: "/refund-policy", title: "Refund and Cancellation Policy" },
  { href: "/course-access-policy", title: "Course Access and Lifetime Updates" },
] as const;

/** How long operational data is kept (also enforced by lib/retention.ts). */
export const RETENTION = {
  sentEmailsDays: 90,
  webhookPayloadDays: 180,
  rateLimitHours: 24,
  /** Orders and invoices: kept for accounting and tax law. */
  financialRecordsYears: 8,
} as const;
