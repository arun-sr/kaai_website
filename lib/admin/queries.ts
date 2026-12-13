import { z } from "zod";
import type { OrderStatus, Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { progressForCourses } from "@/lib/learning/progress-store";

/** Read-only queries for the admin dashboard. Callers must already have checked the admin role. */

export const ADMIN_PAGE_SIZE = 25;
const ORDER_STATUSES = ["CREATED", "ATTEMPTED", "PAID", "FAILED", "EXPIRED", "REFUNDED", "PARTIALLY_REFUNDED", "DISPUTED"] as const;

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const blank = (v: unknown) => {
  const s = first(v);
  return typeof s === "string" && s.trim() !== "" ? s.trim() : undefined;
};

export const orderFilterSchema = z.object({
  q: z.preprocess(blank, z.string().max(120).optional()),
  status: z.preprocess(blank, z.enum(ORDER_STATUSES).optional()),
  from: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  to: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
  page: z.preprocess(blank, z.coerce.number().int().min(1).max(10_000).default(1)),
});
export type OrderFilter = z.infer<typeof orderFilterSchema>;

/** Each field is parsed on its own, so one bad value (say, a mistyped date) drops only itself. */
export function parseOrderFilter(raw: Record<string, string | string[] | undefined>): OrderFilter {
  const field = <K extends keyof OrderFilter>(key: K): OrderFilter[K] | undefined => {
    const r = orderFilterSchema.shape[key].safeParse(raw[key]);
    return r.success ? (r.data as OrderFilter[K]) : undefined;
  };
  return { q: field("q"), status: field("status"), from: field("from"), to: field("to"), page: field("page") ?? 1 };
}

/** Dates are entered as India dates; ranges cover whole days in IST. */
function istDayStart(d: string): Date {
  return new Date(`${d}T00:00:00+05:30`);
}

export function orderWhere(f: OrderFilter): Prisma.OrderWhereInput {
  const and: Prisma.OrderWhereInput[] = [];
  if (f.status) and.push({ status: f.status });
  if (f.from) and.push({ createdAt: { gte: istDayStart(f.from) } });
  if (f.to) and.push({ createdAt: { lt: new Date(istDayStart(f.to).getTime() + 86_400_000) } });
  if (f.q) {
    and.push({
      OR: [
        { publicRef: { contains: f.q, mode: "insensitive" } },
        { gatewayOrderId: f.q },
        { transactions: { some: { gatewayPaymentId: f.q } } },
        { user: { email: { contains: f.q, mode: "insensitive" } } },
        { user: { name: { contains: f.q, mode: "insensitive" } } },
        { items: { some: { titleSnapshot: { contains: f.q, mode: "insensitive" } } } },
      ],
    });
  }
  return { AND: and };
}

export async function listOrders(f: OrderFilter) {
  const where = orderWhere(f);
  const [total, rows] = await Promise.all([
    db.order.count({ where }),
    db.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (f.page - 1) * ADMIN_PAGE_SIZE,
      take: ADMIN_PAGE_SIZE,
      select: {
        id: true,
        publicRef: true,
        status: true,
        totalPaise: true,
        createdAt: true,
        paidAt: true,
        user: { select: { id: true, name: true, email: true } },
        items: { select: { titleSnapshot: true } },
      },
    }),
  ]);
  return { total, rows, pageCount: Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE)) };
}

export async function getOrderDetail(orderId: string) {
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: {
      user: { select: { id: true, name: true, email: true } },
      items: { include: { enrollment: { select: { id: true, status: true, revokeReason: true } }, course: { select: { id: true, slug: true } } } },
      transactions: { orderBy: { createdAt: "asc" } },
      refunds: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!order) return null;
  const history = await db.auditLog.findMany({
    where: { entityType: "Order", entityId: order.id },
    orderBy: { createdAt: "asc" },
    include: { actor: { select: { email: true } } },
  });
  const refundedPaise = order.refunds.filter((r) => r.kind === "CONFIRMED" && r.status === "PROCESSED").reduce((s, r) => s + r.amountPaise, 0);
  const pendingRefundPaise = order.refunds.filter((r) => r.kind === "CONFIRMED" && r.status === "APPROVED").reduce((s, r) => s + r.amountPaise, 0);
  return { order, history, refundedPaise, refundablePaise: Math.max(0, order.totalPaise - refundedPaise - pendingRefundPaise) };
}

export async function listStudents(q: string | undefined, page: number) {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    ...(q ? { OR: [{ email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * ADMIN_PAGE_SIZE,
      take: ADMIN_PAGE_SIZE,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        emailVerified: true,
        createdAt: true,
        _count: { select: { enrollments: { where: { status: "ACTIVE" } }, orders: { where: { status: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"] } } } } },
      },
    }),
  ]);
  return { total, rows, pageCount: Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE)) };
}

export async function getStudentDetail(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      emailVerified: true,
      createdAt: true,
      deletedAt: true,
      enrollments: {
        orderBy: { grantedAt: "desc" },
        include: { course: { select: { id: true, title: true, slug: true, status: true } }, grantedBy: { select: { email: true } }, revokedBy: { select: { email: true } } },
      },
      orders: { orderBy: { createdAt: "desc" }, take: 50, select: { id: true, publicRef: true, status: true, totalPaise: true, createdAt: true } },
    },
  });
  if (!user) return null;
  const progress = await progressForCourses(user.id, user.enrollments.map((e) => e.course.id));
  const enrollmentIds = user.enrollments.map((e) => e.id);
  const history = await db.auditLog.findMany({
    where: { OR: [{ entityType: "User", entityId: user.id }, { entityType: "Enrollment", entityId: { in: enrollmentIds } }] },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { actor: { select: { email: true } } },
  });
  const courses = await db.course.findMany({ where: { status: { not: "ARCHIVED" } }, orderBy: { title: "asc" }, select: { id: true, title: true } });
  return { user, progress, history, courses };
}

export async function listAuditLog(filter: { entityType?: string; action?: string; page: number }) {
  const where: Prisma.AuditLogWhereInput = {
    ...(filter.entityType ? { entityType: filter.entityType } : {}),
    ...(filter.action ? { action: { startsWith: filter.action } } : {}),
  };
  const [total, rows] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * 50,
      take: 50,
      include: { actor: { select: { email: true } } },
    }),
  ]);
  return { total, rows, pageCount: Math.max(1, Math.ceil(total / 50)) };
}

/** Quote a CSV cell and neutralise spreadsheet formula injection. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const rupeesCell = (paise: number | null | undefined) => (paise == null ? "" : (paise / 100).toFixed(2));

/** Orders report for accounting: one row per order, amounts in rupees. */
export async function ordersCsv(f: OrderFilter): Promise<string> {
  const rows = await db.order.findMany({
    where: orderWhere(f),
    orderBy: { createdAt: "asc" },
    take: 50_000,
    include: {
      user: { select: { name: true, email: true } },
      items: { select: { titleSnapshot: true } },
      transactions: { where: { status: { in: ["CAPTURED", "REFUNDED"] } }, select: { gatewayPaymentId: true, feePaise: true, taxOnFeePaise: true, method: true } },
      refunds: { where: { kind: "CONFIRMED", status: "PROCESSED" }, select: { amountPaise: true } },
    },
  });
  const header = [
    "order_ref", "created_at", "paid_at", "status", "student_name", "student_email", "courses",
    "subtotal_inr", "tax_inr", "total_inr", "refunded_inr", "gateway_fee_inr", "gateway_fee_tax_inr", "payment_id", "method",
  ];
  const lines = [header.join(",")];
  for (const o of rows) {
    const t = o.transactions[0];
    lines.push(
      [
        o.publicRef, o.createdAt, o.paidAt, o.status, o.user.name, o.user.email, o.items.map((i) => i.titleSnapshot).join("; "),
        rupeesCell(o.subtotalPaise), rupeesCell(o.taxPaise), rupeesCell(o.totalPaise),
        rupeesCell(o.refunds.reduce((s, r) => s + r.amountPaise, 0)), rupeesCell(t?.feePaise), rupeesCell(t?.taxOnFeePaise), t?.gatewayPaymentId, t?.method,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  CREATED: "Created",
  ATTEMPTED: "Attempted",
  PAID: "Paid",
  FAILED: "Failed",
  EXPIRED: "Expired",
  REFUNDED: "Refunded",
  PARTIALLY_REFUNDED: "Partly refunded",
  DISPUTED: "Disputed",
};
