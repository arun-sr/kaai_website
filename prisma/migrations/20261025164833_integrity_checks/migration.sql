-- Integrity rules Prisma's schema language cannot express.

-- Money is never negative; a comparison ("was") price must exceed the real price.
ALTER TABLE "Course" ADD CONSTRAINT "Course_price_nonnegative" CHECK ("pricePaise" >= 0);
ALTER TABLE "Course" ADD CONSTRAINT "Course_compare_at_gt_price"
  CHECK ("compareAtPaise" IS NULL OR "compareAtPaise" > "pricePaise");

ALTER TABLE "Order" ADD CONSTRAINT "Order_amounts_nonnegative"
  CHECK ("subtotalPaise" >= 0 AND "discountPaise" >= 0 AND "taxPaise" >= 0 AND "totalPaise" >= 0);
ALTER TABLE "Order" ADD CONSTRAINT "Order_tax_rate_range" CHECK ("taxRateBps" BETWEEN 0 AND 10000);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_price_nonnegative" CHECK ("unitPricePaise" >= 0);
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_amount_nonnegative" CHECK ("amountPaise" >= 0);
ALTER TABLE "RefundRecord" ADD CONSTRAINT "RefundRecord_amount_positive" CHECK ("amountPaise" > 0);

-- A purchased entitlement must trace back to the order item that paid for it.
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_purchase_has_order_item"
  CHECK ("source" <> 'PURCHASE' OR "orderItemId" IS NOT NULL);

-- A revoked entitlement records when it was revoked.
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_revocation_recorded"
  CHECK ("status" <> 'REVOKED' OR "revokedAt" IS NOT NULL);

-- A resource belongs to exactly one of: a lesson, or the course as a whole.
ALTER TABLE "Resource" ADD CONSTRAINT "Resource_single_owner"
  CHECK (("lessonId" IS NULL) <> ("courseId" IS NULL));

-- Progress values are sane.
ALTER TABLE "LessonProgress" ADD CONSTRAINT "LessonProgress_position_nonnegative" CHECK ("positionSec" >= 0);

-- Emails are case-insensitively unique (the app also lower-cases on write).
CREATE UNIQUE INDEX "User_email_lower_key" ON "User" (lower("email"));
