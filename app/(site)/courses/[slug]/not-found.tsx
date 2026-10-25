import Link from "next/link";

export default function CourseNotFound() {
  return (
    <div className="container" style={{ padding: "64px 16px" }}>
      <div className="empty-state">
        <h1 style={{ fontSize: 28 }}>Course not found</h1>
        <p>This course doesn&apos;t exist or isn&apos;t available right now.</p>
        <Link className="btn primary" href="/courses">
          Browse all courses
        </Link>
      </div>
    </div>
  );
}
