import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage, Tbc } from "@/components/PolicyPage";
import { legalFacts } from "@/lib/policies";

export const metadata: Metadata = {
  title: "Course Access and Lifetime Updates",
  description: "What one-time payment, lifetime access and future course updates mean for KAAI online courses.",
  alternates: { canonical: "/course-access-policy" },
};

export default function CourseAccessPolicyPage() {
  const notice = legalFacts.discontinuationNoticeDays;
  return (
    <PolicyPage title="Course Access and Lifetime Updates" path="/course-access-policy">
      <p className="lead-policy">
        <strong>One payment gives you lifetime access to the course you bought and its eligible future updates.</strong> There is no subscription.
      </p>

      <h2>What “lifetime access” means</h2>
      <ul>
        <li>The course stays in your account for as long as you keep your KAAI account and KAAI runs this learning platform.</li>
        <li>It stays yours if we change the price, edit or reorder lessons, or stop selling the course to new students.</li>
        <li>Watch on any device, as often as you like, at your own pace. Your progress is saved.</li>
        <li>
          If KAAI ever had to close the platform, we would email you at least {notice ? `${notice} days` : <Tbc>notice period to be confirmed</Tbc>} in
          advance so you can finish your courses and download the materials included with them.
        </li>
      </ul>

      <h2>Future updates you get for free</h2>
      <ul>
        <li>New lessons added to a course you own.</li>
        <li>Re-recorded or improved versions of existing lessons.</li>
        <li>Corrected or added downloads (notes, code, datasets) for that course.</li>
      </ul>
      <p>Your completed lessons stay completed when a course is updated. Your progress percentage may go down when new lessons are added.</p>

      <h2>Lessons in order and certificates</h2>
      <ul>
        <li>
          In most courses, lessons open in order: each one unlocks when you finish the one before it. A video lesson counts as finished when
          you’ve watched it to the end; a lesson without video when you mark it complete. Free preview lessons are always open.
        </li>
        <li>
          When a course offers a certificate (the course page says so), you get a certificate of completion as soon as you finish every lesson.
          It shows your account name, the course and the date, and has a link anyone can use to check it’s genuine.
        </li>
        <li>
          A certificate shows the name on your account when it’s issued, so check your name in Account settings before you finish. A certificate
          is cancelled if the course is refunded or its payment is reversed, and deleted if you delete your account.
        </li>
      </ul>

      <h2>What isn’t included unless the course page says so</h2>
      <ul>
        <li>New, separately sold courses, even on a related topic.</li>
        <li>Live classes, workshops or one-to-one mentoring.</li>
        <li>Job placement or internship support.</li>
        <li>Paid third-party software, cloud services or API credits used in the course.</li>
      </ul>
      <p>
        If we ever replace a course with a substantially new one that is sold separately, the course page will explain clearly whether and how
        existing owners can get it.
      </p>

      <h2>When access can end</h2>
      <ul>
        <li>When a full refund is processed, or a bank chargeback is decided in your favour.</li>
        <li>For a serious breach of our <Link href="/terms">Terms</Link>, such as sharing your account or redistributing content, after we contact you.</li>
        <li>If you delete your account.</li>
      </ul>
      <p>Access never ends just because a course was edited, re-priced or unpublished. Every access change is recorded.</p>

      <h2>Downloads and offline viewing</h2>
      <p>
        Videos stream online and can’t be downloaded. Notes, code and other files attached to lessons can be downloaded and kept for your personal
        use.
      </p>
    </PolicyPage>
  );
}
