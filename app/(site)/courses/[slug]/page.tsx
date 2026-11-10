import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CourseCard } from "@/components/CourseCard";
import { JsonLd } from "@/components/JsonLd";
import { PurchasePanel } from "@/components/PurchasePanel";
import { getCurrentUser, isAdminRole } from "@/lib/auth/session";
import { LEVEL_LABELS } from "@/lib/catalog/params";
import { getCourseForAdminPreview, getPublicCourse, getRelatedCourses, type CourseDetail } from "@/lib/catalog/queries";
import { getEnrollment } from "@/lib/enrollment/queries";
import { DEFAULT_ACCESS_TERMS, DEFAULT_UPDATE_POLICY, NO_CERTIFICATE, REFUND_SUMMARY } from "@/lib/course-terms";
import { formatDuration } from "@/lib/format";
import { paymentsEnabled } from "@/lib/payments/config";
import { priceDisplay } from "@/lib/pricing/display";
import { absoluteUrl, site } from "@/lib/site";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const course = await getPublicCourse(slug);
  if (!course) {
    const user = await getCurrentUser();
    const preview = user && isAdminRole(user.role) ? await getCourseForAdminPreview(slug) : null;
    return preview
      ? { title: `Preview: ${preview.title}`, robots: { index: false, follow: false } }
      : { title: "Course not found", robots: { index: false } };
  }
  const title = course.seoTitle ?? course.title;
  const description = course.seoDescription ?? course.summary;
  const url = `/courses/${course.slug}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      title,
      description,
      images: course.thumbnailUrl ? [{ url: course.thumbnailUrl, alt: course.title }] : undefined,
    },
  };
}

function paragraphs(text: string) {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** ISO-8601 duration, e.g. PT2H15M, for structured data. */
function isoDuration(totalSec: number): string | undefined {
  if (totalSec <= 0) return undefined;
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}` || undefined;
}

function courseJsonLd(course: CourseDetail, payablePaise: number) {
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    name: course.title,
    description: course.summary,
    url: absoluteUrl(`/courses/${course.slug}`),
    ...(course.thumbnailUrl ? { image: course.thumbnailUrl } : {}),
    inLanguage: "en",
    educationalLevel: LEVEL_LABELS[course.level],
    ...(course.skills.length ? { teaches: course.skills } : {}),
    provider: { "@type": "EducationalOrganization", name: `${site.name} (${site.shortName})`, sameAs: site.url },
    ...(course.instructor ? { instructor: { "@type": "Person", name: course.instructor.name } } : {}),
    offers: {
      "@type": "Offer",
      category: payablePaise === 0 ? "Free" : "Paid",
      price: (payablePaise / 100).toFixed(2),
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: absoluteUrl(`/courses/${course.slug}`),
    },
    hasCourseInstance: {
      "@type": "CourseInstance",
      courseMode: "Online",
      ...(isoDuration(course.totalDurationSec) ? { courseWorkload: isoDuration(course.totalDurationSec) } : {}),
    },
  };
}

export default async function CoursePage({ params }: { params: Params }) {
  const { slug } = await params;
  const user = await getCurrentUser();
  let course = await getPublicCourse(slug);
  // Admins can preview a course that isn't public yet; everyone else gets a 404.
  let previewStatus: string | null = null;
  if (!course && user && isAdminRole(user.role)) {
    const preview = await getCourseForAdminPreview(slug);
    if (preview) {
      course = preview;
      previewStatus = preview.status;
    }
  }
  if (!course) notFound();

  const price = priceDisplay(course.pricePaise);
  const [related, enrollment] = await Promise.all([
    previewStatus ? Promise.resolve([]) : getRelatedCourses(course),
    user ? getEnrollment(user.id, course.id) : Promise.resolve(null),
  ]);
  const ownership =
    enrollment?.status === "ACTIVE" ? "owner" : enrollment?.status === "REVOKED" && enrollment.revokeKind === "ADMIN" ? "revoked" : "none";
  const totalDuration = formatDuration(course.totalDurationSec);

  return (
    <>
      {previewStatus ? (
        <div className="container">
          <p className="notice" role="status" style={{ marginTop: 16 }}>
            Admin preview: this course is <strong>{previewStatus.toLowerCase()}</strong> and isn&apos;t visible to the public.
          </p>
        </div>
      ) : (
        <JsonLd data={courseJsonLd(course, price.payablePaise)} />
      )}
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: absoluteUrl("/") },
            { "@type": "ListItem", position: 2, name: "Courses", item: absoluteUrl("/courses") },
            { "@type": "ListItem", position: 3, name: course.title, item: absoluteUrl(`/courses/${course.slug}`) },
          ],
        }}
      />

      <div className="container">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href="/">Home</Link>
            </li>
            <li>
              <Link href="/courses">Courses</Link>
            </li>
            {course.category && (
              <li>
                <Link href={`/courses?category=${course.category.slug}`}>{course.category.name}</Link>
              </li>
            )}
            <li aria-current="page">{course.title}</li>
          </ol>
        </nav>

        <header className="course-hero">
          <div className="badges">
            <span className="badge">{LEVEL_LABELS[course.level]}</span>
            {course.category && <span className="badge yellow">{course.category.name}</span>}
          </div>
          <h1>{course.title}</h1>
          {course.subtitle && <p className="lead">{course.subtitle}</p>}
          <div className="course-meta" style={{ fontSize: 15 }}>
            {course.instructor && <span>By {course.instructor.name}</span>}
            <span>
              {course.lessonCount} lesson{course.lessonCount === 1 ? "" : "s"}
            </span>
            {totalDuration && <span>{totalDuration} of video</span>}
            <span>Updated {course.updatedAt.toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</span>
          </div>
        </header>

        <div className="course-layout">
          <div className="course-main">
            <section aria-labelledby="about-heading">
              <h2 id="about-heading">About this course</h2>
              <div className="prose">
                {paragraphs(course.description).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </section>

            {course.outcomes.length > 0 && (
              <section aria-labelledby="outcomes-heading">
                <h2 id="outcomes-heading">What you&apos;ll learn</h2>
                <ul className="check-list two-col">
                  {course.outcomes.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>
              </section>
            )}

            {(course.targetAudience || course.prerequisites.length > 0) && (
              <section aria-labelledby="audience-heading">
                <h2 id="audience-heading">Who this course is for</h2>
                {course.targetAudience && (
                  <div className="prose">
                    {paragraphs(course.targetAudience).map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                )}
                {course.prerequisites.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 17, margin: "20px 0 10px" }}>Prerequisites</h3>
                    <ul className="check-list">
                      {course.prerequisites.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}

            {course.skills.length > 0 && (
              <section aria-labelledby="skills-heading">
                <h2 id="skills-heading">Skills and tools covered</h2>
                <ul className="tag-list">
                  {course.skills.map((s) => (
                    <li key={s} className="badge">
                      {s}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-labelledby="curriculum-heading">
              <h2 id="curriculum-heading">Curriculum</h2>
              <p className="curriculum-summary">
                {course.modules.length} module{course.modules.length === 1 ? "" : "s"} · {course.lessonCount} lesson
                {course.lessonCount === 1 ? "" : "s"}
                {totalDuration ? ` · ${totalDuration} total` : ""}
              </p>
              {course.modules.length === 0 && <p className="muted">The curriculum will appear here as lessons are published.</p>}
              {course.modules.map((m, i) => {
                const dur = formatDuration(m.lessons.reduce((s, l) => s + (l.durationSec ?? 0), 0));
                return (
                  <details key={m.id} className="module" open={i === 0}>
                    <summary>
                      <span className="title">{m.title}</span>
                      <span className="meta">
                        {m.lessons.length} lesson{m.lessons.length === 1 ? "" : "s"}
                        {dur ? ` · ${dur}` : ""}
                      </span>
                    </summary>
                    {m.description && <p className="module-desc">{m.description}</p>}
                    <ol className="lesson-list">
                      {m.lessons.map((l) => (
                        <li key={l.id}>
                          {l.isPreview ? (
                            <Link className="name" href={`/learn/${course.slug}/${l.id}`}>
                              {l.title}
                            </Link>
                          ) : (
                            <span className="name">{l.title}</span>
                          )}
                          {l.isPreview && <span className="badge green">Free preview</span>}
                          {l.durationSec ? <span className="dur">{formatDuration(l.durationSec)}</span> : null}
                        </li>
                      ))}
                    </ol>
                  </details>
                );
              })}
            </section>

            {course.resources.length > 0 && (
              <section aria-labelledby="resources-heading">
                <h2 id="resources-heading">Included resources</h2>
                <ul className="check-list">
                  {course.resources.map((r) => (
                    <li key={r.title}>{r.title}</li>
                  ))}
                </ul>
              </section>
            )}

            {course.instructor && (
              <section aria-labelledby="instructor-heading">
                <h2 id="instructor-heading">Your instructor</h2>
                <div className="instructor">
                  {course.instructor.photoUrl && (
                    // Admin-supplied URL on any host, so not routed through next/image.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={course.instructor.photoUrl} alt={course.instructor.name} width={72} height={72} loading="lazy" />
                  )}
                  <div className="prose">
                    <p style={{ color: "var(--text-primary)", fontWeight: 600 }}>{course.instructor.name}</p>
                    {course.instructor.credentials && <p>{course.instructor.credentials}</p>}
                    {course.instructor.bio && paragraphs(course.instructor.bio).map((p, i) => <p key={i}>{p}</p>)}
                  </div>
                </div>
              </section>
            )}

            <section aria-labelledby="terms-heading">
              <h2 id="terms-heading">Access, updates and refunds</h2>
              <div className="grid cols-2">
                <div className="card">
                  <h3>Lifetime access</h3>
                  <p>{course.accessTerms ?? DEFAULT_ACCESS_TERMS}</p>
                </div>
                <div className="card">
                  <h3>Future updates</h3>
                  <p>{course.updatePolicy ?? DEFAULT_UPDATE_POLICY}</p>
                </div>
                <div className="card">
                  <h3>Certificate</h3>
                  <p>{course.certificateInfo ?? NO_CERTIFICATE}</p>
                </div>
                <div className="card">
                  <h3>Refunds</h3>
                  <p>{REFUND_SUMMARY}</p>
                </div>
              </div>
            </section>

            {course.faqs.length > 0 && (
              <section className="faq" aria-labelledby="faq-heading">
                <h2 id="faq-heading">Course FAQs</h2>
                {course.faqs.map((f) => (
                  <details key={f.question}>
                    <summary>{f.question}</summary>
                    <p>{f.answer}</p>
                  </details>
                ))}
              </section>
            )}
          </div>

          <PurchasePanel course={course} price={price} ownership={ownership} paymentsEnabled={paymentsEnabled()} />
        </div>

        {related.length > 0 && (
          <section className="section" aria-labelledby="related-heading" style={{ paddingTop: 0 }}>
            <h2 id="related-heading" style={{ fontSize: 24, marginBottom: 20 }}>
              Related courses
            </h2>
            <div className="course-grid">
              {related.map((c) => (
                <CourseCard key={c.id} course={c} />
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
