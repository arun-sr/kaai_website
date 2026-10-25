export default function CoursesLoading() {
  return (
    <div className="container" style={{ paddingTop: 48, paddingBottom: 64 }} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading courses…</span>
      <div className="skeleton" style={{ height: 44, width: 220, marginBottom: 16 }} />
      <div className="skeleton" style={{ height: 76, marginBottom: 32 }} />
      <div className="course-grid">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skeleton" style={{ height: 360 }} />
        ))}
      </div>
    </div>
  );
}
