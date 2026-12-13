-- AlterTable
ALTER TABLE "RefundRecord" ADD COLUMN     "processedAt" TIMESTAMP(3);

-- Backfill: before this column, the last update of a processed refund was when it was processed.
UPDATE "RefundRecord" SET "processedAt" = "updatedAt" WHERE "status" = 'PROCESSED';

-- CreateIndex
CREATE INDEX "RefundRecord_status_processedAt_idx" ON "RefundRecord"("status", "processedAt");
