import type { Metadata } from "next";
import Link from "next/link";
import { GrievanceContact } from "@/components/GrievanceContact";
import { PolicyPage } from "@/components/PolicyPage";
import { REFUND_MAX_WATCHED_PERCENT, REFUND_WINDOW_DAYS } from "@/lib/enrollment/refund-policy";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Refund and Cancellation Policy",
  description: `Refunds for KAAI online courses: within ${REFUND_WINDOW_DAYS} days of purchase if less than ${REFUND_MAX_WATCHED_PERCENT}% of the course has been watched.`,
  alternates: { canonical: "/refund-policy" },
};

export default function RefundPolicyPage() {
  return (
    <PolicyPage title="Refund and Cancellation Policy" path="/refund-policy">
      <h2>Online courses</h2>
      <p>
        You can get a <strong>full refund</strong> for a course if you ask within <strong>{REFUND_WINDOW_DAYS} days</strong> of buying it and you
        have watched <strong>less than {REFUND_MAX_WATCHED_PERCENT}%</strong> of its lessons.
      </p>
      <p>
        Requests outside these limits are considered case by case, for example if a course was materially different from its description or
        you couldn’t access it for technical reasons we couldn’t fix.
      </p>

      <h2>How to ask for a refund</h2>
      <ol>
        <li>
          Open the order from <Link href="/orders">Order history</Link> and choose <strong>Request a refund</strong>, or email{" "}
          <a href={`mailto:${site.email}`}>{site.email}</a> with your order reference (for example KAAI-2026-000123).
        </li>
        <li>We reply within 2 working days.</li>
        <li>Approved refunds go back to the original payment method. Banks usually take 5–7 working days to show it.</li>
      </ol>

      <h2>What happens to your access</h2>
      <ul>
        <li>Asking for a refund doesn’t change your access.</li>
        <li>When a full refund is processed, the course is removed from your account.</li>
        <li>If we give a partial refund (for example as goodwill), you keep the course.</li>
        <li>You can buy the course again later; your earlier progress is kept.</li>
      </ul>

      <h2>Payments that don’t complete</h2>
      <p>
        If a payment fails, you are not charged. If money leaves your account but the payment isn’t completed, Razorpay or your bank returns it
        automatically. If a payment succeeded but the course didn’t appear, contact us with your order reference and we will fix it.
      </p>

      <h2>Cancellations</h2>
      <p>
        Online courses are a one-time purchase with no subscription, so there is nothing to cancel. For in-person programs and workshops,
        cancellation terms are given when you register.
      </p>

      <h2>Chargebacks</h2>
      <p>
        Please contact us before raising a dispute with your bank; we can usually resolve problems faster. While a dispute is open your access
        continues. If the bank rules in your favour, it is treated as a full refund and the course is removed.
      </p>

      <h2>Contact</h2>
      <GrievanceContact />
    </PolicyPage>
  );
}
