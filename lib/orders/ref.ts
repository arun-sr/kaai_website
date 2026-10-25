import type { Prisma } from "@/generated/prisma/client";

/** KAAI-2026-000123 */
export function formatOrderRef(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError("sequence must be a positive integer");
  return `KAAI-${year}-${String(sequence).padStart(6, "0")}`;
}

/**
 * Allocate the next order reference inside the caller's transaction.
 * The upsert-increment is atomic in Postgres, so concurrent checkouts never collide.
 */
export async function nextOrderRef(tx: Prisma.TransactionClient, now = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const seq = await tx.sequence.upsert({
    where: { name: `order:${year}` },
    create: { name: `order:${year}`, value: 1 },
    update: { value: { increment: 1 } },
  });
  return formatOrderRef(year, seq.value);
}
