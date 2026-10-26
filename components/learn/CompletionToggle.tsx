"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setCompletedAction } from "@/lib/learning/actions";

export function CompletionToggle({ lessonId, completed, nextHref }: { lessonId: string; completed: boolean; nextHref: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);

  const toggle = (value: boolean, goNext: boolean) =>
    start(async () => {
      setFailed(false);
      const r = await setCompletedAction(lessonId, value).catch(() => ({ ok: false }));
      if (!r.ok) return setFailed(true);
      if (goNext && nextHref) router.push(nextHref);
      else router.refresh();
    });

  return (
    <div className="completion">
      {completed ? (
        <>
          <span className="badge green">✓ Completed</span>
          <button type="button" className="btn outline small" disabled={pending} onClick={() => toggle(false, false)}>
            Mark as not complete
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn primary" disabled={pending} onClick={() => toggle(true, false)}>
            {pending ? "Saving…" : "Mark as complete"}
          </button>
          {nextHref && (
            <button type="button" className="btn outline" disabled={pending} onClick={() => toggle(true, true)}>
              Complete and continue →
            </button>
          )}
        </>
      )}
      {failed && (
        <span className="field-error" role="alert">
          Couldn&apos;t save. Please try again.
        </span>
      )}
    </div>
  );
}
