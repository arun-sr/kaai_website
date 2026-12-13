import type { Prisma } from "@/generated/prisma/client";
import { audit } from "@/lib/audit";
import { DEFAULT_ACCESS_TERMS, DEFAULT_UPDATE_POLICY, REFUND_SUMMARY, certificateText } from "@/lib/course-terms";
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

export type CheckoutErrorCode = "NOT_FOUND" | "ALREADY_OWNED" | "ACCESS_REVOKED" | "AMOUNT_TOO_LOW" | "GATEWAY_ERROR";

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
    select: { id: true, slug: true, title: true, pricePaise: true, currency: true, accessTerms: true, updatePolicy: true, certificateInfo: true, offersCertificate: true },
  });
  if (!course) return { kind: "error", code: "NOT_FOUND" };

  const totals = calculateTotals(course.pricePaise, tax);
  if (totals.totalPaise > 0 && totals.totalPaise < MIN_CHARGE_PAISE) return { kind: "error", code: "AMOUNT_TOO_LOW" };
  if (totals.totalPaise > 0 && !input.gateway) return { kind: "error", code: "GATEWAY_ERROR" };

  let emailId: string | null = null;
  let prepared: CheckoutResult | { kind: "needs_gateway"; orderId: string; publicRef: string };
  try {
    // Step 1: decide in the database, under a per-student/course lock. No network calls in
    // here, so a slow gateway can't hold database connections and locks.
    prepared = await db.$transaction(
      async (tx) => {
        // One checkout at a time per student and course.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`checkout:${input.userId}:${course.id}`}))`;

        const owned = await tx.enrollment.findUnique({
          where: { userId_courseId: { userId: input.userId, courseId: course.id } },
          select: { status: true, revokeKind: true },
        });
        if (owned?.status === "ACTIVE") return { kind: "error", code: "ALREADY_OWNED" } as const;
        // Access removed by staff can only be restored by staff, not bought back.
        if (owned?.status === "REVOKED" && owned.revokeKind === "ADMIN") return { kind: "error", code: "ACCESS_REVOKED" } as const;

        const open = await tx.order.findMany({
          where: { userId: input.userId, status: { in: [...OPEN_STATUSES] }, items: { some: { courseId: course.id } } },
          select: { id: true, publicRef: true, gatewayOrderId: true, totalPaise: true, taxMode: true, taxRateBps: true, expiresAt: true, currency: true },
          orderBy: { createdAt: "desc" },
        });
        for (const o of open) {
          const sameTerms = o.expiresAt > now && o.totalPaise === totals.totalPaise && o.taxMode === tax.mode && o.taxRateBps === tax.rateBps;
          if (sameTerms && o.gatewayOrderId) {
            return { kind: "pay", publicRef: o.publicRef, gatewayOrderId: o.gatewayOrderId, amountPaise: o.totalPaise, currency: o.currency, courseTitle: course.title } as const;
          }
          // An earlier attempt whose gateway call failed: finish it instead of starting another.
          if (sameTerms && totals.totalPaise > 0) return { kind: "needs_gateway", orderId: o.id, publicRef: o.publicRef } as const;
          // Only expire it if it's still open: a webhook may have just marked it paid.
          const expired = await tx.order.updateMany({ where: { id: o.id, status: { in: [...OPEN_STATUSES] } }, data: { status: "EXPIRED" } });
          if (expired.count > 0) {
            await audit({ action: "order.expired", entityType: "Order", entityId: o.id, after: { reason: o.expiresAt <= now ? "timeout" : "superseded_by_new_price" } }, tx);
          }
        }

        const publicRef = await nextOrderRef(tx, now);
        const termsSnapshot: Prisma.InputJsonValue = {
          accessTerms: course.accessTerms ?? DEFAULT_ACCESS_TERMS,
          updatePolicy: course.updatePolicy ?? DEFAULT_UPDATE_POLICY,
          certificateInfo: certificateText(course),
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
          return { kind: "enrolled", publicRef } as const;
        }
        return { kind: "needs_gateway", orderId: order.id, publicRef } as const;
      },
      { timeout: 10_000, maxWait: 10_000 },
    );
  } catch (err) {
    console.error("checkout: could not start", err);
    return { kind: "error", code: "GATEWAY_ERROR" };
  }
  if (emailId) deliverSoon(emailId);
  if (prepared.kind !== "needs_gateway") return prepared;

  // Step 2: create the gateway order outside any transaction. If this fails, our order stays
  // open without a gateway id; the next attempt reuses it, and reconcile expires it otherwise.
  try {
    const gatewayOrder = await input.gateway!.createOrder({
      amountPaise: totals.totalPaise,
      currency: course.currency,
      receipt: prepared.publicRef,
      notes: { order_ref: prepared.publicRef, course: course.slug },
    });
    if (gatewayOrder.amountPaise !== totals.totalPaise) throw new Error("Gateway order amount mismatch");
    // Attach it only if no concurrent attempt got there first and the order is still open.
    const attached = await db.order.updateMany({
      where: { id: prepared.orderId, gatewayOrderId: null, status: { in: [...OPEN_STATUSES] } },
      data: { gatewayOrderId: gatewayOrder.id },
    });
    let gatewayOrderId = gatewayOrder.id;
    if (attached.count === 0) {
      const current = await db.order.findUnique({ where: { id: prepared.orderId }, select: { gatewayOrderId: true, status: true } });
      if (!current?.gatewayOrderId || !(OPEN_STATUSES as readonly string[]).includes(current.status)) throw new Error("Order is no longer open");
      gatewayOrderId = current.gatewayOrderId;
    }
    return { kind: "pay", publicRef: prepared.publicRef, gatewayOrderId, amountPaise: totals.totalPaise, currency: course.currency, courseTitle: course.title };
  } catch (err) {
    console.error("checkout: could not create the gateway order", err);
    await discardUnstartedOrder(prepared.orderId).catch((e) => console.error("checkout: could not discard the unstarted order", e));
    return { kind: "error", code: "GATEWAY_ERROR" };
  }
}

/**
 * Remove an order that never reached the gateway, so a failed call leaves no half-created
 * order. Nothing can have been paid against it: it has no gateway order id.
 */
async function discardUnstartedOrder(orderId: string) {
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Order" WHERE "id" = ${orderId} AND "gatewayOrderId" IS NULL AND "status" = 'CREATED' FOR UPDATE`;
    if (!rows[0]) return;
    await tx.orderItem.deleteMany({ where: { orderId } });
    await tx.order.delete({ where: { id: orderId } });
  });
}
