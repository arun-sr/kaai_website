import type { Metadata } from "next";
import Link from "next/link";
import { GrievanceContact } from "@/components/GrievanceContact";
import { PolicyPage, Tbc } from "@/components/PolicyPage";
import { legalFacts, RETENTION } from "@/lib/policies";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What personal data KAAI collects, why, who processes it, how long it is kept and how to exercise your rights.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <PolicyPage title="Privacy Policy" path="/privacy">
      <p>
        This policy explains how the {site.name} (“KAAI”) handles personal data on this website, in line with India’s Digital Personal Data
        Protection Act, 2023. We collect only what we need to provide your courses.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account:</strong> your name, email address, a securely hashed password (never the password itself), an optional phone
          number, and the date you accepted our terms.
        </li>
        <li>
          <strong>Purchases:</strong> what you bought, the amount, tax, order references and the payment status and references Razorpay sends
          us. We never receive or store card numbers, CVV, UPI PINs or bank passwords.
        </li>
        <li>
          <strong>Learning:</strong> which lessons you opened and completed, and where you stopped in a video, so you can resume.
        </li>
        <li>
          <strong>Security:</strong> your IP address and browser type with your sign-in sessions, and short-lived counters used to stop
          password guessing.
        </li>
        <li>
          <strong>Messages:</strong> emails we send you (receipts, verification, password reset) and anything you send to support.
        </li>
      </ul>

      <h2>Why we use it</h2>
      <ul>
        <li>To create and secure your account and let you sign in.</li>
        <li>To take payment, give you access to the courses you bought, and keep records required for accounting and tax.</li>
        <li>To save your progress and let you resume learning.</li>
        <li>To send you emails about your account, purchases and refunds. We don’t send marketing emails without your consent.</li>
        <li>To handle refunds, disputes, support requests and complaints.</li>
      </ul>
      <p>We rely on your consent when you create an account, and on the legitimate uses the law allows for completing purchases you request and meeting legal obligations.</p>

      <h2>Cookies</h2>
      <p>
        We use one essential cookie to keep you signed in. We do not use advertising or cross-site tracking cookies. If we add privacy-friendly
        analytics later, it will not use personal identifiers, and this policy will be updated.
      </p>

      <h2>Who processes data for us</h2>
      <ul>
        <li>
          <strong>Razorpay</strong>: payment processing.
        </li>
        <li>
          <strong>Bunny.net</strong>: video streaming and storage of course downloads (no personal data beyond what your browser sends when
          playing a video).
        </li>
        <li>
          <strong>Resend</strong>: delivering transactional emails.
        </li>
        <li>
          <strong>Hosting and database</strong>: {legalFacts.hostingProvider ?? <Tbc />}.
        </li>
      </ul>
      <p>These providers process data only to provide their service to us. Some may store data outside India, with appropriate safeguards.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Account and learning data: while your account is open.</li>
        <li>Orders and payment records: {RETENTION.financialRecordsYears} years, as required for accounting and tax, even if you delete your account.</li>
        <li>Copies of emails we sent: {RETENTION.sentEmailsDays} days. One-time links in them are deleted as soon as the email is sent.</li>
        <li>Payment notifications from Razorpay (which include your email and phone): {RETENTION.webhookPayloadDays} days.</li>
        <li>Sign-in rate-limit counters: about {RETENTION.rateLimitHours} hours.</li>
      </ul>

      <h2>Your rights</h2>
      <p>You can:</p>
      <ul>
        <li>see and correct your name and phone number on your <Link href="/account">Account</Link> page;</li>
        <li>ask for a summary of the personal data we hold about you;</li>
        <li>
          delete your account from the <Link href="/account">Account</Link> page. This removes your name, email and phone from our systems
          and ends your access; purchase records are kept in anonymised form for the period above;
        </li>
        <li>withdraw consent (by deleting your account) and nominate someone to exercise your rights if you cannot;</li>
        <li>raise a grievance with us, and if unresolved, with the Data Protection Board of India.</li>
      </ul>

      <h2>Children</h2>
      <p>
        Accounts are for people aged {legalFacts.minimumAge} or over. A learner under {legalFacts.minimumAge} needs a parent or guardian to create
        the account and consent on their behalf.
      </p>

      <h2>Security</h2>
      <p>
        Passwords are hashed, sessions use secure cookies, paid videos use short-lived signed links, and staff access is limited to administrators
        whose actions are logged. No system is perfectly secure; if a breach affects your data we will tell you and the authorities as the law requires.
      </p>

      <h2>Contact and grievances</h2>
      <GrievanceContact />
      <p>We will update this page if our practices change, and email you about material changes.</p>
    </PolicyPage>
  );
}
