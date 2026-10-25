import type { Metadata } from "next";
import Link from "next/link";
import { CourseCard } from "@/components/CourseCard";
import { requireUser } from "@/lib/auth/session";
import { getOwnedCourses } from "@/lib/enrollment/queries";

export const metadata: Metadata = { title: "My Learning" };

export default async function DashboardPage() {
  const user = await requireUser("/dashboard");
  const courses = await getOwnedCourses(user.id);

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
          <div className="course-grid">
            {courses.map((c) => (
              <CourseCard key={c.id} course={c} headingLevel={2} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
