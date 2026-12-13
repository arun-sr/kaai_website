"use client";

/** Opens the browser's print dialog, where "Save as PDF" is one of the destinations. */
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <button type="button" className="btn primary" onClick={() => window.print()}>
      {label}
    </button>
  );
}
