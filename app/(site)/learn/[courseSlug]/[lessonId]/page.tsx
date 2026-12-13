import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CompletionToggle } from "@/components/learn/CompletionToggle";
import { LessonPlayer } from "@/components/learn/LessonPlayer";
import { loginHref } from "@/lib/auth/redirect";
import { getCurrentUser } from "@/lib/auth/session";
import { formatDuration } from "@/lib/format";
import { getLessonView, type LessonView, type Playback } from "@/lib/learning/lesson-view";
import { touchLesson } from "@/lib/learning/progress-store";

export const metadata: Metadata = { title: "Learn", robots: { index: false, follow: false } };

type Params = Promise<{ courseSlug: string; lessonId: string }>;

function paragraphs(text: string) {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}

function formatSize(bytes: number | null) {
  if (!bytes) return null;
  return bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const lessonHref = (slug: string, id: string) => `/learn/${slug}/${id}`;

function PlaybackArea({ view }: { view: LessonView }) {
  const p: Playback = view.playback;
  if (p.kind === "ready") {
    return (
      <LessonPlayer
        embedUrl={p.embedUrl}
        lessonId={view.lesson.id}
        title={view.lesson.title}
        resumeAtSec={view.progress?.positionSec ?? 0}
        trackProgress={view.isOwner}
        completed={view.progress?.completed ?? false}
      />
    );
  }
  if (p.kind === "none") return null;
  const message =
    p.kind === "processing"
      ? "This video is still being prepared. Please check back in a few minutes."
      : p.kind === "not_configured"
        ? "Video playback isn't configured on this server yet."
        : "This video isn't available right now. We've been notified; please try again later or contact us.";
  return (
    <div className="player-frame placeholder" role="status">
      <p>{message}</p>
    </div>
  );
}

export default async function LessonPage({ params }: { params: Params }) {
  const { courseSlug, lessonId } = await params;
  const user = await getCurrentUser();
  const view = await getLessonView(courseSlug, lessonId, user);
  if (!view) notFound();

  const here = lessonHref(view.course.slug, view.lesson.id);
  if (!view.access.allowed && !user) redirect(loginHref(here));
  if (view.isOwner && user) await touchLesson(user.id, view.course.id, view.lesson.id);

  // For owners the next lesson is either open or waiting for this one, so completing leads there.
  const nextOpen = view.next && (view.next.open || view.isOwner) ? lessonHref(view.course.slug, view.next.id) : null;

  return (
    <div className="container learn-wrap">
      <div className="learn-head">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <ol>
            <li>
              <Link href={view.isOwner ? "/dashboard" : `/courses/${view.course.slug}`}>{view.isOwner ? "My Learning" : "Course"}</Link>
            </li>
            <li>
              <Link href={`/courses/${view.course.slug}`}>{view.course.title}</Link>
            </li>
            <li aria-current="page">{view.lesson.title}</li>
          </ol>
        </nav>
        {view.progress && (
          <div className="course-progress" aria-label={`Course progress ${view.progress.percent}%`}>
            <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={view.progress.percent}>
              <span style={{ width: `${view.progress.percent}%` }} />
            </div>
            <small>{view.progress.percent}% complete</small>
          </div>
        )}
      </div>

      <div className="learn-layout">
        <article className="learn-main" aria-labelledby="lesson-title">
          {view.access.allowed ? (
            <PlaybackArea view={view} />
          ) : view.access.reason === "locked" ? (
            <div className="player-frame placeholder locked">
              <p>
                <strong>🔒 This lesson unlocks when you finish the one before it.</strong>
              </p>
              <p>Lessons in this course open in order, so each one builds on the last.</p>
              {view.nextRequired && (
                <Link className="btn primary" href={lessonHref(view.course.slug, view.nextRequired.id)}>
                  Continue with “{view.nextRequired.title}”
                </Link>
              )}
            </div>
          ) : (
            <div className="player-frame placeholder locked">
              <p>
                <strong>This lesson is part of the full course.</strong>
              </p>
              <p>{view.access.reason === "revoked" ? "Your access to this course has ended." : "Buy the course once to unlock every lesson, including future updates."}</p>
              <Link className="btn primary" href={`/courses/${view.course.slug}`}>
                View course and price
              </Link>
            </div>
          )}

          <div className="lesson-titlebar">
            <h1 id="lesson-title">{view.lesson.title}</h1>
            <div className="badges">
              {view.lesson.isPreview && <span className="badge green">Free preview</span>}
              {view.lesson.status !== "PUBLISHED" && <span className="badge yellow">Draft (admin view)</span>}
              {view.lesson.captionsAvailable && <span className="badge">Captions</span>}
              {formatDuration(view.lesson.durationSec) && <span className="badge">{formatDuration(view.lesson.durationSec)}</span>}
            </div>
          </div>

          {view.isOwner && view.progress && view.access.allowed && (
            <CompletionToggle
              lessonId={view.lesson.id}
              completed={view.progress.completed}
              nextHref={nextOpen}
              manual={view.manualCompletion}
              allowUndo={!view.lessonsInOrder}
              nextLocked={Boolean(view.next && !view.next.open)}
            />
          )}

          {view.lesson.description && (
            <section className="prose lesson-text" aria-label="About this lesson">
              {paragraphs(view.lesson.description).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </section>
          )}

          {view.lesson.notes && (
            <section className="lesson-text" aria-labelledby="notes-heading">
              <h2 id="notes-heading">Lesson notes</h2>
              <div className="prose">
                {paragraphs(view.lesson.notes).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            </section>
          )}

          {view.resources.length > 0 && (
            <section className="lesson-text" aria-labelledby="resources-heading">
              <h2 id="resources-heading">Downloads</h2>
              <ul className="resource-list">
                {view.resources.map((r) => (
                  <li key={r.id}>
                    <a href={`/api/resources/${r.id}/download`} download>
                      ⬇ {r.title}
                    </a>
                    {formatSize(r.sizeBytes) && <small className="muted"> ({formatSize(r.sizeBytes)})</small>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <nav className="lesson-nav" aria-label="Lesson navigation">
            {view.prev ? (
              <Link className="btn outline" href={lessonHref(view.course.slug, view.prev.id)} rel="prev">
                ← {view.prev.title}
              </Link>
            ) : (
              <span />
            )}
            {view.next &&
              (view.next.open ? (
                <Link className="btn outline" href={lessonHref(view.course.slug, view.next.id)} rel="next">
                  {view.next.title} →
                </Link>
              ) : view.isOwner ? (
                <span className="btn outline disabled" aria-disabled="true">
                  🔒 {view.next.title}
                </span>
              ) : (
                <Link className="btn outline" href={`/courses/${view.course.slug}`}>
                  Unlock the full course →
                </Link>
              ))}
          </nav>
        </article>

        <aside className="learn-sidebar" aria-label="Course contents">
          <details open>
            <summary>Course contents</summary>
            {view.modules.map((m) => (
              <div key={m.id} className="side-module">
                <h2>{m.title}</h2>
                <ol>
                  {m.lessons.map((l) => {
                    const current = l.id === view.lesson.id;
                    const label = (
                      <>
                        <span className="tick" aria-hidden="true">
                          {l.completed ? "✓" : l.open ? "○" : "🔒"}
                        </span>
                        <span className="name">{l.title}</span>
                        {l.durationSec ? <span className="dur">{formatDuration(l.durationSec)}</span> : null}
                        {l.completed && <span className="sr-only">(completed)</span>}
                        {!l.open && <span className="sr-only">(locked)</span>}
                      </>
                    );
                    return (
                      <li key={l.id} className={current ? "current" : undefined}>
                        {l.open ? (
                          <Link href={lessonHref(view.course.slug, l.id)} aria-current={current ? "page" : undefined}>
                            {label}
                          </Link>
                        ) : (
                          <span className="locked-item">{label}</span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </details>
        </aside>
      </div>
    </div>
  );
}
