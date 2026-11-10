import Link from "next/link";
import type { CourseDetail } from "@/lib/catalog/queries";
import { DEFAULT_ACCESS_TERMS, REFUND_SUMMARY } from "@/lib/course-terms";
import { formatDuration } from "@/lib/format";
import type { PriceDisplay } from "@/lib/pricing/display";
import { site } from "@/lib/site";
import { CourseThumb } from "./CourseThumb";
import { Price } from "./Price";

interface Props {
  course: CourseDetail;
  price: PriceDisplay;
  /**
   * "owner": the viewer holds an active enrollment. "revoked": staff removed the viewer's
   * access, which can't be bought back (lib/orders/checkout.ts).
   */
  ownership: "none" | "owner" | "revoked";
  paymentsEnabled: boolean;
}

export function PurchasePanel({ course, price, ownership, paymentsEnabled }: Props) {
  const duration = formatDuration(course.totalDurationSec);
  const resourceCount = course.resources.length + course.modules.flatMap((m) => m.lessons).reduce((n, l) => n + l._count.resources, 0);

  return (
    <aside className="purchase-panel" aria-label="Purchase">
      <CourseThumb src={course.thumbnailUrl} title={course.title} priority sizes="360px" />
      <div className="purchase-body">
        <div>
          <Price pricePaise={course.pricePaise} compareAtPaise={course.compareAtPaise} />
          <p className="purchase-note">One-time payment · {price.taxNote}</p>
        </div>

        {ownership === "owner" ? (
          <>
            <Link className="btn primary large block" href={`/learn/${course.slug}`}>
              Continue learning
            </Link>
            <p className="purchase-note">You own this course.</p>
          </>
        ) : ownership === "revoked" ? (
          <p className="notice">
            Your access to this course was removed by KAAI, so it can&apos;t be bought again. If you think this is a mistake,{" "}
            <a href={`mailto:${site.email}?subject=${encodeURIComponent(`Access to ${course.title}`)}`}>email us</a>.
          </p>
        ) : paymentsEnabled ? (
          <Link className="btn primary large block" href={`/checkout/${course.slug}`}>
            Buy now
          </Link>
        ) : (
          <>
            <span className="btn primary large block" aria-disabled="true">
              Buy now
            </span>
            <p className="notice">
              Online enrollment is opening soon. To join now,{" "}
              <a href={site.whatsapp.url} target="_blank" rel="noopener noreferrer">
                message us on WhatsApp
              </a>{" "}
              or <a href={`mailto:${site.email}?subject=${encodeURIComponent(`Enrolling in ${course.title}`)}`}>email us</a>.
            </p>
          </>
        )}

        <div>
          <h3>This course includes</h3>
          <ul className="check-list">
            <li>
              {course.lessonCount} video lesson{course.lessonCount === 1 ? "" : "s"}
              {duration ? ` (${duration})` : ""}
            </li>
            {course.previewLessonCount > 0 && (
              <li>
                {course.previewLessonCount} free preview lesson{course.previewLessonCount === 1 ? "" : "s"}
              </li>
            )}
            {resourceCount > 0 && (
              <li>
                {resourceCount} downloadable resource{resourceCount === 1 ? "" : "s"}
              </li>
            )}
            <li>Lifetime access</li>
            <li>Future updates to this course</li>
            <li>Watch on phone, tablet or computer</li>
            {course.certificateInfo && <li>Certificate: {course.certificateInfo}</li>}
          </ul>
        </div>

        <p className="purchase-note">{course.accessTerms ?? DEFAULT_ACCESS_TERMS}</p>
        <p className="purchase-note">
          <strong>Refunds:</strong> {REFUND_SUMMARY} <Link href="/refund-policy">Refund policy</Link> ·{" "}
          <Link href="/course-access-policy">What lifetime access means</Link>
        </p>
      </div>
    </aside>
  );
}
