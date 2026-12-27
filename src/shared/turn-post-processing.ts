export const TURN_POST_PROCESSING_FAILED = "turn-post-processing-failed";

export function isTurnPostProcessingFailure(activity: { detail: string | null }): boolean {
  if (!activity.detail?.includes(TURN_POST_PROCESSING_FAILED)) return false;
  try {
    return (JSON.parse(activity.detail) as { code?: unknown } | null)?.code === TURN_POST_PROCESSING_FAILED;
  } catch {
    return false;
  }
}
