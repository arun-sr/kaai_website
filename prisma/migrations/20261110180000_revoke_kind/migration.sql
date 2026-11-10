-- CreateEnum
CREATE TYPE "RevokeKind" AS ENUM ('ADMIN', 'REFUND', 'CHARGEBACK', 'ACCOUNT_DELETED');

-- AlterTable
ALTER TABLE "Enrollment" ADD COLUMN     "revokeKind" "RevokeKind";

-- Backfill existing revocations from the reasons the code has always written.
UPDATE "Enrollment" SET "revokeKind" = CASE
    WHEN "revokeReason" = 'refund' THEN 'REFUND'::"RevokeKind"
    WHEN "revokeReason" = 'chargeback' THEN 'CHARGEBACK'::"RevokeKind"
    WHEN "revokeReason" = 'Account deleted by the student' THEN 'ACCOUNT_DELETED'::"RevokeKind"
    ELSE 'ADMIN'::"RevokeKind"
  END
WHERE "status" = 'REVOKED';
