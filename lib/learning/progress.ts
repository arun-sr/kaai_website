/**
 * Course progress = completed published lessons ÷ published lessons (PRD §12).
 * Completions of lessons that were later unpublished are kept in the database
 * but don't count, so the percentage can never exceed 100. When new lessons are
 * published the percentage may drop; completion records are never lost.
 */
export function courseProgressPercent(
  publishedLessonIds: readonly string[],
  completedLessonIds: Iterable<string>,
): number {
  if (publishedLessonIds.length === 0) return 0;
  const completed = new Set(completedLessonIds);
  const done = publishedLessonIds.filter((id) => completed.has(id)).length;
  return Math.floor((done * 100) / publishedLessonIds.length);
}

/** Share of a video that counts as "watched" for automatic completion. */
export const AUTO_COMPLETE_RATIO = 0.9;

/**
 * Whether a playback position should mark the lesson complete. Opening the page
 * never does; only an explicit click or reaching the threshold does.
 */
export function reachedCompletion(positionSec: number, durationSec: number | null | undefined): boolean {
  if (!durationSec || durationSec <= 0) return false;
  return positionSec >= durationSec * AUTO_COMPLETE_RATIO;
}
