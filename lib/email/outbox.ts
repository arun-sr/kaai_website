import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { renderEmail, SENSITIVE_KEYS, type TemplateName, type TemplatePayload } from "./templates";
import { transportFromEnv, type EmailTransport } from "./transport";

/**
 * Transactional email goes through the EmailOutbox table:
 *  1. enqueueEmail() writes a row (fast, inside or alongside the business transaction).
 *  2. Delivery happens after the response, and again from the cron processor for retries.
 * A provider outage therefore never loses a sign-up, purchase or enrollment (PRD §17).
 */

export const MAX_ATTEMPTS = 5;
/** How long a worker holds a row while sending, so two workers never send the same email. */
const CLAIM_MS = 5 * 60_000;

export interface EnqueueInput<T extends TemplateName> {
  template: T;
  to: string;
  toUserId?: string | null;
  payload: TemplatePayload<T>;
  /** Stops the same email being queued twice (e.g. one receipt per order). */
  dedupeKey?: string;
}

export async function enqueueEmail<T extends TemplateName>(
  input: EnqueueInput<T>,
  tx: Prisma.TransactionClient = db,
): Promise<{ id: string } | null> {
  const data = {
    template: input.template,
    toEmail: input.to.toLowerCase(),
    toUserId: input.toUserId ?? null,
    payload: input.payload as unknown as Prisma.InputJsonValue,
    dedupeKey: input.dedupeKey ?? null,
  };
  if (input.dedupeKey) {
    // ON CONFLICT DO NOTHING: two concurrent callers with the same key can't both insert,
    // and the loser gets null instead of a unique-key error that would abort its transaction.
    const [row] = await tx.emailOutbox.createManyAndReturn({ data: [data], skipDuplicates: true, select: { id: true } });
    return row ?? null;
  }
  return tx.emailOutbox.create({ data, select: { id: true } });
}

/** Enqueue, then try to deliver after the current request finishes. Never throws on delivery failure. */
export async function sendEmail<T extends TemplateName>(input: EnqueueInput<T>): Promise<void> {
  const row = await enqueueEmail(input);
  if (row) deliverSoon(row.id);
}

/**
 * Fire-and-forget delivery so auth responses don't wait on the provider (and don't
 * reveal through timing whether an account exists). EMAIL_DELIVERY=manual turns
 * this off for tests, which call deliverEmail() directly.
 */
export function deliverSoon(id: string): void {
  if (process.env.EMAIL_DELIVERY === "manual") return;
  setTimeout(() => {
    deliverEmail(id).catch((err) => console.error("email: delivery error", err));
  }, 0);
}

function backoffMs(attempts: number): number {
  return Math.min(60, 2 ** attempts) * 60_000;
}

function redact(template: TemplateName, payload: Prisma.JsonValue): Prisma.InputJsonValue {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  const copy = { ...(payload as Record<string, Prisma.JsonValue>) };
  for (const key of SENSITIVE_KEYS[template]) if (key in copy) copy[key] = "[redacted]";
  return copy as Prisma.InputJsonValue;
}

export type DeliveryResult = "sent" | "retry" | "failed" | "skipped";

/** Deliver one outbox row. Safe to call concurrently: a row is claimed before sending. */
export async function deliverEmail(id: string, transport?: EmailTransport, now = new Date()): Promise<DeliveryResult> {
  const claimed = await db.emailOutbox.updateMany({
    where: { id, status: "PENDING", nextAttemptAt: { lte: now } },
    data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
  });
  if (claimed.count !== 1) return "skipped";

  const row = await db.emailOutbox.findUniqueOrThrow({ where: { id } });
  const template = row.template as TemplateName;
  try {
    const rendered = renderEmail(template, row.payload as never);
    // The row id makes a resend after a crash (sent, but not yet marked SENT) a no-op at the provider.
    await (transport ?? transportFromEnv()).send({ to: row.toEmail, idempotencyKey: `outbox-${row.id}`, ...rendered });
    await db.emailOutbox.update({
      where: { id },
      data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastError: null, payload: redact(template, row.payload) },
    });
    return "sent";
  } catch (err) {
    const attempts = row.attempts + 1;
    const final = attempts >= MAX_ATTEMPTS;
    await db.emailOutbox.update({
      where: { id },
      data: {
        attempts,
        status: final ? "FAILED" : "PENDING",
        nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)),
        lastError: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        ...(final ? { payload: redact(template, row.payload) } : {}),
      },
    });
    return final ? "failed" : "retry";
  }
}

/** Cron entry point: deliver due emails, oldest first. */
export async function processOutbox(limit = 25, transport?: EmailTransport, now = new Date()) {
  const due = await db.emailOutbox.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  const results: Record<DeliveryResult, number> = { sent: 0, retry: 0, failed: 0, skipped: 0 };
  for (const { id } of due) {
    // One row's database error mustn't stop the rest of the batch.
    try {
      results[await deliverEmail(id, transport, now)] += 1;
    } catch (err) {
      console.error(`outbox: delivering ${id} failed`, err);
      results.retry += 1;
    }
  }
  return results;
}
