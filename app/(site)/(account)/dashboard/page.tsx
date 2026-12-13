import type { Metadata } from "next";
import Link from "next/link";
import { CourseThumb } from "@/components/CourseThumb";
import { requireUser } from "@/lib/auth/session";
import { getOwnedCourses, type OwnedCourse } from "@/lib/enrollment/queries";
import { certificatesForCourses, type IssuedCertificate } from "@/lib/learning/certificates";
import { progressForCourses, type CourseProgressSummary } from "@/lib/learning/progress-store";

export const metadata: Metadata = { title: "My Learning" };

function ProgressCard({ course, progress, certificate }: { course: OwnedCourse; progress: CourseProgressSummary | undefined; certificate?: IssuedCertificate }) {
  const p = progress;
  const started = Boolean(p?.lastLessonId);
  const resumeHref = p?.lastLessonId ? `/learn/${course.slug}/${p.lastLessonId}` : `/learn/${course.slug}`;
  return (
    <article className="course-card learning-card">
      <CourseThumb src={course.thumbnailUrl} title={course.title} />
      <div className="course-card-body">
        <h2 className="course-card-title">
          <Link href={resumeHref}>{course.title}</Link>
        </h2>
        <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p?.percent ?? 0} aria-label={`${course.title} progress`}>
          <span style={{ width: `${p?.percent ?? 0}%` }} />
        </div>
        <p className="course-meta">
          {p ? `${p.completedLessons} of ${p.totalLessons} lessons · ${p.percent}%` : "Not started"}
        </p>
        {p?.lastLessonTitle && <p>Last watched: {p.lastLessonTitle}</p>}
        <div className="course-card-foot">
          <span className="view-link" aria-hidden="true">
            {p?.percent === 100 ? "Review course →" : started ? "Resume learning →" : "Start learning →"}
          </span>
          {certificate && (
            // Above the card's stretched title link, so it stays clickable on its own.
            <Link className="btn outline small" href={`/certificates/${certificate.id}`} style={{ position: "relative", zIndex: 2 }}>
              🎓 View certificate
            </Link>
          )}
        </div>
      </div>
    </article>
  );
}

export default async function DashboardPage() {
  const user = await requireUser("/dashboard");
  const courses = await getOwnedCourses(user.id);
  const progress = await progressForCourses(user.id, courses.map((c) => c.id));
  const certificates = await certificatesForCourses(
    user.id,
    courses.filter((c) => progress.get(c.id)?.completedAt).map((c) => c.id),
  );

  // Most recently studied first; then most recently bought.
  const sorted = [...courses].sort(
    (a, b) =>
      (progress.get(b.id)?.lastAccessedAt?.getTime() ?? 0) - (progress.get(a.id)?.lastAccessedAt?.getTime() ?? 0) ||
      b.grantedAt.getTime() - a.grantedAt.getTime(),
  );
  const inProgress = sorted.filter((c) => (progress.get(c.id)?.percent ?? 0) < 100);
  const completed = sorted.filter((c) => (progress.get(c.id)?.percent ?? 0) === 100);
  const resume = inProgress.find((c) => progress.get(c.id)?.lastLessonId);

  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">My Learning</h1>
        <p>Hi {user.name}. Your courses stay here for good, including future updates.</p>
      </div>
      <div className="container" style={{ paddingBottom: 64 }}>
        {courses.length === 0 ? (
          <div className="empty-state">
            <h2>You haven&apos;t enrolled in a course yet</h2>
            <p>Browse the catalog to find a course. Once you buy one, it appears here.</p>
            <Link className="btn primary" href="/courses">
              Explore Courses
            </Link>
          </div>
        ) : (
          <>
            {resume && (
              <section className="card resume-card" aria-label="Continue where you left off">
                <div>
                  <small className="muted">Continue where you left off</small>
                  <p className="resume-title">
                    {resume.title} — {progress.get(resume.id)?.lastLessonTitle}
                  </p>
                </div>
                <Link className="btn primary" href={`/learn/${resume.slug}/${progress.get(resume.id)?.lastLessonId}`}>
                  Resume learning
                </Link>
              </section>
            )}

            {inProgress.length > 0 && (
              <section aria-labelledby="active-heading" className="dash-section">
                <h2 id="active-heading" className="dash-heading">
                  Your courses
                </h2>
                <div className="course-grid">
                  {inProgress.map((c) => (
                    <ProgressCard key={c.id} course={c} progress={progress.get(c.id)} certificate={certificates.get(c.id)} />
                  ))}
                </div>
              </section>
            )}

            {completed.length > 0 && (
              <section aria-labelledby="done-heading" className="dash-section">
                <h2 id="done-heading" className="dash-heading">
                  Completed
                </h2>
                <div className="course-grid">
                  {completed.map((c) => (
                    <ProgressCard key={c.id} course={c} progress={progress.get(c.id)} certificate={certificates.get(c.id)} />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
        <p className="auth-switch">
          <Link href="/orders">Order history</Link> · <Link href="/account">Account settings</Link>
        </p>
      </div>
    </>
  );
}
