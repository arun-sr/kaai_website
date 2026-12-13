"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { savePositionAction } from "@/lib/learning/actions";

const SAVE_EVERY_MS = 15_000;

interface Props {
  embedUrl: string;
  lessonId: string;
  title: string;
  /** Where to resume, for owners. */
  resumeAtSec: number;
  /** Only owners' progress is saved. */
  trackProgress: boolean;
  /** Already completed; when watching completes it, the page refreshes to unlock the next lesson. */
  completed?: boolean;
}

/**
 * Bunny Stream iframe with resume and progress reporting via player.js.
 * The embed URL is signed and short-lived; nothing here can extend it.
 */
export function LessonPlayer({ embedUrl, lessonId, title, resumeAtSec, trackProgress, completed = false }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState(false);
  const router = useRouter();
  const completedRef = useRef(completed);
  useEffect(() => {
    completedRef.current = completed;
  }, [completed]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let disposed = false;
    let lastSent = 0;
    let lastSeconds = 0;

    const send = (seconds: number) => {
      if (!trackProgress) return;
      lastSent = Date.now();
      void savePositionAction(lessonId, seconds)
        .then((r) => {
          // Watching just completed the lesson: refresh to show the tick and open the next lesson.
          if (r.ok && r.completed && !completedRef.current && !disposed) {
            completedRef.current = true;
            router.refresh();
          }
        })
        .catch(() => undefined);
    };

    (async () => {
      // player.js touches window on load, so it's imported in the browser only.
      const { default: playerjs } = await import("player.js");
      if (disposed) return;
      const player = new playerjs.Player(frame);
      player.on("ready", () => {
        if (resumeAtSec > 5) {
          player.getDuration((duration) => {
            // Don't resume into the closing seconds; start again instead.
            if (!duration || resumeAtSec < duration - 10) player.setCurrentTime(resumeAtSec);
          });
        }
        player.on("timeupdate", ({ seconds }) => {
          lastSeconds = seconds;
          if (Date.now() - lastSent >= SAVE_EVERY_MS) send(seconds);
        });
        player.on("pause", () => send(lastSeconds));
        player.on("ended", () => {
          player.getDuration((d) => send(d || lastSeconds));
        });
      });
      player.on("error", () => undefined);
    })().catch(() => setError(true));

    return () => {
      disposed = true;
      if (lastSeconds > 0) send(lastSeconds);
    };
  }, [embedUrl, lessonId, resumeAtSec, trackProgress, router]);

  return (
    <div className="player-frame">
      <iframe
        ref={frameRef}
        src={embedUrl}
        title={`Video: ${title}`}
        loading="eager"
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        // Bunny's domain restriction relies on the referrer.
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {error && (
        <p className="form-message error" role="alert">
          Progress tracking couldn&apos;t start. The video still plays; refresh the page if your progress isn&apos;t saved.
        </p>
      )}
    </div>
  );
}
