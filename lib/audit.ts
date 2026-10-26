import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";

export interface AuditEntry {
  /** Null for system actions (webhooks, reconciliation, checkout). */
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ip?: string | null;
}

/** Append an audit record, inside the caller's transaction when given one. */
export async function audit(entry: AuditEntry, tx: Prisma.TransactionClient = db): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      ip: entry.ip ?? null,
    },
  });
}
