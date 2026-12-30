import type { GitPreMergeConfidence } from "@shared/contracts";
import type { PullRequestFollow } from "@shared/pull-request-follow";
import type { CommandRunner } from "../../lib/runtimeCommands";

export interface FollowTarget {
  projectId: string;
  conversationId: string;
  follow: PullRequestFollow;
  run: CommandRunner;
}

export function followUrl({ repository, number }: PullRequestFollow): string {
  return `https://github.com/${repository}/pull/${number}`;
}

export function followedEvidenceChanged(
  follow: PullRequestFollow | undefined,
  evidence: GitPreMergeConfidence | null,
  followAtStart: PullRequestFollow | undefined,
): boolean {
  const pr = evidence?.github;
  if (!follow || !pr || pr.number !== follow.number || pr.repository.toLowerCase() !== follow.repository.toLowerCase()) return false;
  if (follow.problem === "head-changed" && pr.head !== follow.head
    && (followAtStart?.linkId !== follow.linkId || followAtStart.problem !== follow.problem || followAtStart.head !== follow.head)) return true;
  return Boolean(follow.lastSuccessfulAt && Date.parse(follow.lastSuccessfulAt) >= Date.parse(evidence.generatedAt)
    && (follow.state !== "open" || follow.head !== pr.head));
}

export async function changeFollow(
  { projectId, conversationId, follow: { linkId, alertId }, run }: FollowTarget,
  action: "acknowledge" | "unfollow" | "refresh",
): Promise<void> {
  const scope = { projectId, conversationId, linkId };
  if (action === "acknowledge") {
    if (!alertId) return;
    await run("git.pr.follow", { type: "git.pr.follow", payload: { ...scope, action, alertId } }, { reportError: false });
    return;
  }
  await run("git.pr.follow", { type: "git.pr.follow", payload: { ...scope, action } }, { reportError: false });
}
