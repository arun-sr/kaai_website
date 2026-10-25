import Link from "next/link";
import { LEVEL_LABELS } from "@/lib/catalog/params";
import type { CourseCard as CourseCardData } from "@/lib/catalog/queries";
import { formatMinutes } from "@/lib/format";
import { CourseThumb } from "./CourseThumb";
import { Price } from "./Price";

interface Props {
  course: CourseCardData;
  priority?: boolean;
  /** h2 when cards sit directly under the page h1 (catalog), h3 under a section heading. */
  headingLevel?: 2 | 3;
}

export function CourseCard({ course, priority, headingLevel = 3 }: Props) {
  const duration = formatMinutes(course.estimatedMinutes);
  const Heading = `h${headingLevel}` as const;

  return (
    <article className="course-card">
      <CourseThumb src={course.thumbnailUrl} title={course.title} priority={priority} />
      <div className="course-card-body">
        <div className="badges">
          <span className="badge">{LEVEL_LABELS[course.level]}</span>
          {course.category && <span className="badge yellow">{course.category.name}</span>}
          {course.isNew && <span className="badge green">New</span>}
        </div>
        <Heading className="course-card-title">
          <Link href={`/courses/${course.slug}`}>{course.title}</Link>
        </Heading>
        <p>{course.summary}</p>
        <div className="course-meta">
          {course.instructorName && <span>By {course.instructorName}</span>}
          {course.lessonCount > 0 && (
            <span>
              {course.lessonCount} lesson{course.lessonCount === 1 ? "" : "s"}
            </span>
          )}
          {duration && <span>{duration} of video</span>}
        </div>
        <div className="course-card-foot">
          <Price pricePaise={course.pricePaise} compareAtPaise={course.compareAtPaise} />
          <span className="view-link" aria-hidden="true">
            View course →
          </span>
        </div>
      </div>
    </article>
  );
}
