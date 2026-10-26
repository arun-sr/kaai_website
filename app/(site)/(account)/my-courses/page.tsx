import { redirect } from "next/navigation";

/** /my-courses is an alias for the student dashboard. */
export default function MyCoursesPage() {
  redirect("/dashboard");
}
