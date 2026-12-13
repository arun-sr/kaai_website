"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setCompletedAction } from "@/lib/learning/actions";

interface Props {
  lessonId: string;
  completed: boolean;
  nextHref: string | null;
  /** False for video lessons in ordered courses: they complete by watching to the end. */
  manual?: boolean;
  /** False in ordered courses, where un-marking would re-lock later lessons. */
  allowUndo?: boolean;
  /** The next lesson is waiting for this one. */
  nextLocked?: boolean;
}

export function CompletionToggle({ lessonId, completed, nextHref, manual = true, allowUndo = true, nextLocked = false }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState<string | null>(null);

  const toggle = (value: boolean, goNext: boolean) =>
    start(async () => {
      setFailed(null);
      const r: { ok: boolean; message?: string } = await setCompletedAction(lessonId, value).catch(() => ({ ok: false }));
      if (!r.ok) return setFailed(r.message ?? "Couldn't save. Please try again.");
      if (goNext && nextHref) router.push(nextHref);
      else router.refresh();
    });

  if (completed) {
    return (
      <div className="completion">
        <span className="badge green">✓ Completed</span>
        {allowUndo && (
          <button type="button" className="btn outline small" disabled={pending} onClick={() => toggle(false, false)}>
            Mark as not complete
          </button>
        )}
        {failed && (
          <span className="field-error" role="alert">
            {failed}
          </span>
        )}
      </div>
    );
  }

  if (!manual) {
    return (
      <div className="completion">
        <p className="muted" role="status">
          Watch the video to the end to complete this lesson{nextLocked ? " and unlock the next one" : ""}.
        </p>
      </div>
    );
  }

  return (
    <div className="completion">
      <button type="button" className="btn primary" disabled={pending} onClick={() => toggle(true, false)}>
        {pending ? "Saving…" : "Mark as complete"}
      </button>
      {nextHref && (
        <button type="button" className="btn outline" disabled={pending} onClick={() => toggle(true, true)}>
          Complete and continue →
        </button>
      )}
      {failed && (
        <span className="field-error" role="alert">
          {failed}
        </span>
      )}
    </div>
  );
}
