import type { Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { DEFAULT_ACCESS_TERMS, DEFAULT_UPDATE_POLICY, NO_CERTIFICATE, REFUND_SUMMARY } from "@/lib/course-terms";
import { db } from "@/lib/db";
import { deliverSoon } from "@/lib/email/outbox";
import type { PaymentGateway } from "@/lib/payments/gateway";
import { MIN_CHARGE_PAISE, orderExpiryMinutes } from "@/lib/payments/config";
import { calculateTotals, taxConfigFromEnv, type TaxConfig } from "@/lib/pricing/tax";
import { grantForPaidOrder } from "./fulfil";
import { nextOrderRef } from "./ref";

/**
 * Start (or resume) a checkout for one course (PRD §14, purchase flow steps 1–5).
 *
 * Rules:
 *  - The price comes from the database, never from the browser.
 *  - Only PUBLISHED courses can be bought, and never by someone who already owns them.
 *  - An open, unexpired order with the same amount is reused, so double-clicks or
 *    reloading the page don't create duplicate orders.
 *  - If the price (or tax setting) changed since an open order was created, that order
 *    is closed as EXPIRED and a new one is created at the current price. A previously
 *    created order's amount is never changed. If the customer still completes payment
 *    on the old order, it is honoured at the amount they were shown.
 */

export type CheckoutResult =
  | { kind: "pay"; publicRef: string; gatewayOrderId: string; amountPaise: number; currency: string; courseTitle: string }
  | { kind: "enrolled"; publicRef: string }
  | { kind: "error"; code: CheckoutErrorCode };

export type CheckoutErrorCode = "NOT_FOUND" | "ALREADY_OWNED" | "AMOUNT_TOO_LOW" | "GATEWAY_ERROR";

export interface StartCheckoutInput {
  userId: string;
  courseSlug: string;
  gateway: PaymentGateway | null;
  now?: Date;
  tax?: TaxConfig;
  expiryMinutes?: number;
}

const OPEN_STATUSES = ["CREATED", "ATTEMPTED"] as const;

export async function startCheckout(input: StartCheckoutInput): Promise<CheckoutResult> {
  const now = input.now ?? new Date();
  const tax = input.tax ?? taxConfigFromEnv();
  const expiryMinutes = input.expiryMinutes ?? orderExpiryMinutes();

  const course = await db.course.findFirst({
    where: { slug: input.courseSlug, status: "PUBLISHED" },
    select: { id: true, slug: true, title: true, pricePaise: true, currency: true, accessTerms: true, updatePolicy: true, certificateInfo: true },
  });
  if (!course) return { kind: "error", code: "NOT_FOUND" };

  const totals = calculateTotals(course.pricePaise, tax);
  if (totals.totalPaise > 0 && totals.totalPaise < MIN_CHARGE_PAISE) return { kind: "error", code: "AMOUNT_TOO_LOW" };
  if (totals.totalPaise > 0 && !input.gateway) return { kind: "error", code: "GATEWAY_ERROR" };

  let emailId: string | null = null;
  try {
    const result = await db.$transaction(
      async (tx): Promise<CheckoutResult> => {
        // One checkout at a time per student and course.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`checkout:${input.userId}:${course.id}`}))`;

        const owned = await tx.enrollment.findUnique({
          where: { userId_courseId: { userId: input.userId, courseId: course.id } },
          select: { status: true },
        });
        if (owned?.status === "ACTIVE") return { kind: "error", code: "ALREADY_OWNED" };

        const open = await tx.order.findMany({
          where: { userId: input.userId, status: { in: [...OPEN_STATUSES] }, items: { some: { courseId: course.id } } },
          select: { id: true, publicRef: true, gatewayOrderId: true, totalPaise: true, taxMode: true, taxRateBps: true, expiresAt: true, currency: true },
          orderBy: { createdAt: "desc" },
        });
        for (const o of open) {
          const reusable =
            o.expiresAt > now && o.gatewayOrderId && o.totalPaise === totals.totalPaise && o.taxMode === tax.mode && o.taxRateBps === tax.rateBps;
          if (reusable) {
            return { kind: "pay", publicRef: o.publicRef, gatewayOrderId: o.gatewayOrderId!, amountPaise: o.totalPaise, currency: o.currency, courseTitle: course.title };
          }
          await tx.order.update({ where: { id: o.id }, data: { status: "EXPIRED" } });
          await audit({ action: "order.expired", entityType: "Order", entityId: o.id, after: { reason: o.expiresAt <= now ? "timeout" : "superseded_by_new_price" } }, tx);
        }

        const publicRef = await nextOrderRef(tx, now);
        const termsSnapshot: Prisma.InputJsonValue = {
          accessTerms: course.accessTerms ?? DEFAULT_ACCESS_TERMS,
          updatePolicy: course.updatePolicy ?? DEFAULT_UPDATE_POLICY,
          certificateInfo: course.certificateInfo ?? NO_CERTIFICATE,
          refundPolicy: REFUND_SUMMARY,
          listPricePaise: course.pricePaise,
        };
        const order = await tx.order.create({
          data: {
            publicRef,
            userId: input.userId,
            subtotalPaise: totals.subtotalPaise,
            discountPaise: totals.discountPaise,
            taxPaise: totals.taxPaise,
            totalPaise: totals.totalPaise,
            currency: course.currency,
            taxMode: tax.mode,
            taxRateBps: tax.rateBps,
            gateway: totals.totalPaise === 0 ? "none" : input.gateway!.name,
            expiresAt: new Date(now.getTime() + expiryMinutes * 60_000),
            items: { create: { courseId: course.id, titleSnapshot: course.title, unitPricePaise: course.pricePaise, termsSnapshot } },
          },
          select: { id: true },
        });
        await audit({ action: "order.created", entityType: "Order", entityId: order.id, after: { publicRef, totalPaise: totals.totalPaise, courseId: course.id } }, tx);

        if (totals.totalPaise === 0) {
          // Free course: no payment step; the order is complete immediately.
          await tx.order.update({ where: { id: order.id }, data: { status: "PAID", paidAt: now } });
          const granted = await grantForPaidOrder(tx, order.id, "checkout:free");
          emailId = granted.emailId;
          return { kind: "enrolled", publicRef };
        }

        // The gateway call sits inside the transaction so a failed call leaves no orphan order.
        const gatewayOrder = await input.gateway!.createOrder({
          amountPaise: totals.totalPaise,
          currency: course.currency,
          receipt: publicRef,
          notes: { order_ref: publicRef, course: course.slug },
        });
        if (gatewayOrder.amountPaise !== totals.totalPaise) throw new Error("Gateway order amount mismatch");
        await tx.order.update({ where: { id: order.id }, data: { gatewayOrderId: gatewayOrder.id } });
        return { kind: "pay", publicRef, gatewayOrderId: gatewayOrder.id, amountPaise: totals.totalPaise, currency: course.currency, courseTitle: course.title };
      },
      { timeout: 25_000, maxWait: 10_000 },
    );
    if (emailId) deliverSoon(emailId);
    return result;
  } catch (err) {
    console.error("checkout: could not start", err);
    return { kind: "error", code: "GATEWAY_ERROR" };
  }
}
