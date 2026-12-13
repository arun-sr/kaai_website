"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/session";
import { hitRateLimit } from "@/lib/rate-limit";
import { ownedLesson, recordPosition, setLessonCompleted } from "./progress-store";

const ID = /^[a-z0-9]{20,40}$/i;

/**
 * Called by the player every ~15 seconds and on pause/end. Only owners' progress is
 * stored; previews by visitors or non-owners are silently ignored.
 */
export async function savePositionAction(lessonId: string, positionSec: number): Promise<{ ok: boolean; completed?: boolean }> {
  if (typeof lessonId !== "string" || !ID.test(lessonId) || !Number.isFinite(positionSec)) return { ok: false };
  const user = await getCurrentUser();
  if (!user) return { ok: false };
  const limit = await hitRateLimit(`progress:user:${user.id}`, { limit: 120, windowSec: 60 });
  if (!limit.allowed) return { ok: false };
  const lesson = await ownedLesson(user.id, lessonId);
  if (!lesson) return { ok: false };
  const r = await recordPosition(user.id, lesson, positionSec);
  return { ok: true, completed: r.completed };
}

export async function setCompletedAction(lessonId: string, completed: boolean): Promise<{ ok: boolean; message?: string }> {
  if (typeof lessonId !== "string" || !ID.test(lessonId) || typeof completed !== "boolean") return { ok: false };
  const user = await getCurrentUser();
  if (!user) return { ok: false };
  // Each call revalidates cached pages, so keep a script from hammering it.
  const limit = await hitRateLimit(`complete:user:${user.id}`, { limit: 30, windowSec: 60 });
  if (!limit.allowed) return { ok: false };
  const lesson = await ownedLesson(user.id, lessonId);
  if (!lesson) return { ok: false };
  if (lesson.lessonsInOrder) {
    // Un-marking would re-lock every later lesson; watching is what completes a video lesson.
    if (!completed) return { ok: false, message: "Finished lessons stay complete in this course." };
    if (lesson.timedVideo) return { ok: false, message: "Watch the video to the end to complete this lesson." };
  }
  await setLessonCompleted(user.id, lesson, completed);
  revalidatePath("/learn", "layout");
  revalidatePath("/dashboard");
  return { ok: true };
}
