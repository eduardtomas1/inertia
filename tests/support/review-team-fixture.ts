import { providerNativeModelSelection, type ProviderId } from "../../src/shared/contracts";
import type { ReviewFinding, ReviewPin, ReviewTeam, ReviewTeamMember, ReviewTeamReport } from "../../src/shared/review-teams";

export function reviewer(
  providerId: ProviderId = "codex",
  modelId = "gpt-test",
  modelLabel = "GPT Test",
  role = "Correctness",
  count = 1,
): ReviewTeamMember {
  const { harnessId, backendProfileId, backendConfigurationRevision, reasoningEffort } =
    providerNativeModelSelection({ providerId, modelId, reasoningEffort: "high" });
  return {
    role, count, modelLabel,
    backendRevision: backendConfigurationRevision,
    route: { harnessId, backendProfileId, modelId, reasoningEffort },
  };
}

export const releaseTeam: ReviewTeam = {
  id: "b22f0194-37c3-4801-978f-fa4efff15c7f",
  revision: 1,
  name: "Release review",
  members: [reviewer(), reviewer("claude", "atlas", "Atlas", "Security")],
};

export const reviewScope = {
  projectId: "e35be5df-b58e-4e8d-a17c-9a7efba07790",
  conversationId: "ae90f037-bce3-4167-9163-17068f22be54",
  repositoryPath: ".",
};

export const reviewPin: ReviewPin = {
  repositoryId: "a".repeat(64),
  source: { kind: "changes" },
  head: "b".repeat(40),
  base: "b".repeat(40),
  fingerprint: "c".repeat(64),
  files: 1,
  bytes: 190,
};

export const reviewFinding: ReviewFinding = {
  path: "parser.ts", line: 1, severity: "medium", title: "Empty input throws", detail: "No tokens exist for an empty expression.",
};

export function releaseReport(): ReviewTeamReport {
  return {
    ...reviewScope,
    id: crypto.randomUUID(),
    startedAt: "2030-01-02T03:04:05.000Z",
    team: releaseTeam,
    pin: reviewPin,
    reviewers: [
      { status: "completed", reply: { summary: "One error", findings: [reviewFinding] } },
      { status: "completed", reply: { summary: "Also found it", findings: [{ ...reviewFinding, severity: "high" }] } },
    ],
  };
}
