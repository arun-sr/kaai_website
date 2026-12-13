import type { Metadata } from "next";
import Link from "next/link";
import { GrievanceContact } from "@/components/GrievanceContact";
import { PolicyPage, Tbc } from "@/components/PolicyPage";
import { legalFacts } from "@/lib/policies";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms and Conditions",
  description: "The terms for using the KAAI website, buying courses and accessing course content.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  const entity = legalFacts.legalEntityName;
  return (
    <PolicyPage title="Terms and Conditions" path="/terms">
      <h2>1. Who we are</h2>
      <p>
        This website and its online courses are provided by the {site.name} (“KAAI”, “we”, “us”)
        {entity ? `, operated by ${entity}` : ""}, {site.address.display}.{!entity && (
          <>
            {" "}
            Legal entity name: <Tbc />.
          </>
        )}{" "}
        By creating an account or buying a course you agree to these terms, our <Link href="/privacy">Privacy Policy</Link>, our{" "}
        <Link href="/refund-policy">Refund and Cancellation Policy</Link> and our <Link href="/course-access-policy">Course Access and Lifetime Updates</Link> policy.
      </p>

      <h2>2. Your account</h2>
      <p>
        You need an account to buy and watch courses. You must be at least {legalFacts.minimumAge} years old, or have a parent or guardian create
        the account and accept these terms for you. Keep your password private; you are responsible for activity in your account. One account
        is for one person.
      </p>

      <h2>3. Buying a course</h2>
      <p>
        Courses are sold for a one-time payment shown on the course page before you pay. There is no subscription and no renewal fee. Payments
        are processed by Razorpay; we never see or store your card details. A course is yours once Razorpay confirms the payment, and you will
        receive an email receipt. If a payment fails, you are not charged; if money leaves your account without the payment completing, it is
        returned by the payment provider or your bank.
      </p>
      <p>
        Prices are in Indian rupees.{" "}
        {legalFacts.gstin
          ? `Taxes are shown at checkout. GSTIN: ${legalFacts.gstin}.`
          : legalFacts.gstRegistered === false
            ? "KAAI is not registered for GST, so no GST is added to course prices. The price shown is the total you pay."
            : <>Tax treatment (GST): <Tbc />. Any tax is shown at checkout before you pay.</>}{" "}
        A price change never affects a course you have already bought.
      </p>

      <h2>4. Your access and licence</h2>
      <p>
        Buying a course gives you a personal, non-transferable licence to watch its lessons and use its downloads for your own learning. Please
        don’t share your account, re-upload, resell, publicly redistribute or record and republish course content. The scope of “lifetime access”
        and future updates is described in <Link href="/course-access-policy">Course Access and Lifetime Updates</Link>.
      </p>
      <p>
        We may suspend or end access only for a confirmed refund or chargeback, or for a serious breach of these terms such as account sharing
        or redistribution. We will tell you why and give you a chance to respond, except where the law or an ongoing fraud prevents it.
      </p>

      <h2>5. What courses include</h2>
      <p>
        Each course page lists what is included, including whether it offers a certificate of completion. Live classes, one-to-one
        mentoring, job placement and third-party software or services are only included when the course page says so. Course content is for education; results depend on your own effort.
      </p>

      <h2>6. Refunds</h2>
      <p>
        See the <Link href="/refund-policy">Refund and Cancellation Policy</Link>.
      </p>

      <h2>7. The website</h2>
      <p>
        We work to keep the platform available but cannot promise it will never be interrupted, for example during maintenance. We may update
        course content as described in our access policy. Don’t attempt to access other people’s accounts or content, or interfere with the
        site’s security.
      </p>

      <h2>8. Liability</h2>
      <p>
        Nothing in these terms limits rights you have under Indian consumer protection law. Otherwise, our total liability for any claim about a
        course is limited to the amount you paid for that course.
      </p>

      <h2>9. Changes to these terms</h2>
      <p>
        We may update these terms. If a change materially affects courses you have already bought, we will email you before it takes effect.
        Changes never reduce the access or updates promised for a course you bought before the change.
      </p>

      <h2>10. Contact and grievances</h2>
      <p>Questions or complaints about these terms or a purchase can be sent to:</p>
      <GrievanceContact />
      <p>We aim to acknowledge complaints within 48 hours and resolve them within one month.</p>
      <p>These terms are governed by the laws of India. Courts at Thiruvananthapuram, Kerala have jurisdiction, subject to your consumer rights.</p>
    </PolicyPage>
  );
}
