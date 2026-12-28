import type { GitHubRequiredChecks } from "./contracts/git";

export function isGitHubCheckUrl(value: unknown): value is string {
  return typeof value === "string" && value.length <= 4096
    && /^https:\/\/github\.com\/[a-z\d_-]+\/(?!\.{1,2}\/)[a-z\d_.-]+\/(?:actions\/runs\/\d+(?:\/(?:job|attempts)\/\d+)?|runs\/\d+|pull\/\d+\/checks|commit\/[a-f\d]{40,64}(?:\/checks)?)\/?$/iu.test(value);
}

export function requiredCheckOutcome(checks: readonly { state: string }[]): GitHubRequiredChecks["state"] {
  if (!checks.length) return "none";
  if (checks.some(({ state }) => state === "failed" || state === "cancelled")) return "failed";
  if (checks.some(({ state }) => state === "unknown")) return "unknown";
  if (checks.some(({ state }) => state === "missing")) return "missing";
  if (checks.some(({ state }) => state === "pending" || state === "approval")) return "pending";
  return "passed";
}
