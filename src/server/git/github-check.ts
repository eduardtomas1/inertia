import type { GitPreMergeEvidenceState } from "../../shared/contracts";
import { isGitHubCheckUrl } from "../../shared/github-checks";

export function safeGitHubUrl(value: unknown, repositoryBaseUrl: string, expectedPullNumber?: number): string | null {
  if (typeof value !== "string" || value.length > 4_096) return null;
  try {
    const candidate = new URL(value);
    const repository = new URL(repositoryBaseUrl);
    if (
      candidate.protocol !== "https:"
      || candidate.username
      || candidate.password
      || candidate.origin !== repository.origin
      || !candidate.pathname.toLowerCase().startsWith(
        `${repository.pathname.toLowerCase()}/`,
      )
      || (expectedPullNumber !== undefined
        && candidate.pathname.toLowerCase().split("/").slice(0, 5).join("/")
          !== `${repository.pathname.toLowerCase()}/pull/${expectedPullNumber}`)
    ) {
      return null;
    }
    candidate.search = "";
    if (expectedPullNumber === undefined) candidate.hash = "";
    const url = candidate.toString();
    return expectedPullNumber !== undefined || isGitHubCheckUrl(url) ? url : null;
  } catch {
    return null;
  }
}

export function checkState(value: Record<string, unknown>): GitPreMergeEvidenceState | null {
  const status = typeof value.status === "string" ? value.status.toUpperCase() : "";
  const conclusion = typeof value.conclusion === "string" ? value.conclusion.toUpperCase() : "";
  const legacyState = typeof value.state === "string" ? value.state.toUpperCase() : "";
  if (status && !["COMPLETED", "IN_PROGRESS", "PENDING", "QUEUED", "REQUESTED", "WAITING"].includes(status)) return null;
  if (status && status !== "COMPLETED") return conclusion ? null : "pending";
  const lifecycle = status ? conclusion : legacyState;
  if ((!status && conclusion) || !lifecycle) return null;
  if (lifecycle === "SUCCESS") return "passed";
  if (["ACTION_REQUIRED", "ERROR", "FAILURE", "STALE", "STARTUP_FAILURE", "TIMED_OUT"].includes(lifecycle)) return "failed";
  if (lifecycle === "SKIPPED") return "skipped";
  if (lifecycle === "CANCELLED") return "cancelled";
  if (lifecycle === "NEUTRAL") return "neutral";
  return !status && ["EXPECTED", "PENDING"].includes(lifecycle) ? "pending" : null;
}
