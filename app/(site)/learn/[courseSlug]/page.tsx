import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { resumeLessonId } from "@/lib/learning/lesson-view";

export const metadata: Metadata = { robots: { index: false, follow: false } };

type Params = Promise<{ courseSlug: string }>;

/** "/learn/<course>": continue where the student left off, or start at the first lesson. */
export default async function LearnCoursePage({ params }: { params: Params }) {
  const { courseSlug } = await params;
  const user = await requireUser(`/learn/${courseSlug}`);
  const target = await resumeLessonId(user.id, courseSlug);
  if (!target) redirect(`/courses/${encodeURIComponent(courseSlug)}`);
  if (!target.lessonId) redirect("/dashboard");
  redirect(`/learn/${encodeURIComponent(courseSlug)}/${target.lessonId}`);
}
