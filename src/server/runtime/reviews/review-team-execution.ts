import type WebSocket from "ws";

import type { Conversation } from "../../../shared/contracts";
import {
  expandReviewers, TEAM_REVIEW_TIMEOUT_MS, type ReviewTeamMember, type ReviewTeamReport, type ReviewerReport,
} from "../../../shared/review-teams";
import { reviewerRouteLabel } from "../../../shared/review-team-routes";
import type { RuntimeStore } from "../../database";
import type { ProviderRunInput } from "../../providers";
import { isolatedRunSelection, IsolatedRunError, type IsolatedRunController } from "./isolated-run-controller";
import type { CapturedReview } from "./review-team-diff";
import { MAX_REVIEW_REPLY_BYTES, parseTeamReview, teamReviewPrompt } from "./review-team-prompts";
import {
  recheckReviewRoute, reviewFailureMessage, unavailableReviewRoute, type ReviewRoute, type ReviewRouteDependencies,
} from "./review-team-routes";

interface ExecutionDependencies extends ReviewRouteDependencies {
  isolatedRuns: Pick<IsolatedRunController<WebSocket>, "run" | "stopConversation">;
  store: Pick<RuntimeStore, "reviewTeams">;
}

function terminalFailure(error: unknown): ReviewerReport {
  if (error instanceof IsolatedRunError) {
    const cancelled = ["cancelled", "provider-cancelled", "disconnected", "runtime-shutdown"].includes(error.reason);
    return { status: cancelled ? "cancelled" : "failed", message: reviewFailureMessage(error.message) };
  }
  return { status: "failed", message: "This reviewer could not finish." };
}

export async function executeReviewTeam(
  dependencies: ExecutionDependencies,
  conversation: Conversation,
  socket: WebSocket,
  captured: CapturedReview,
  report: ReviewTeamReport,
  routes: ReadonlyMap<ReviewTeamMember, ReviewRoute>,
  maxBudget: number | null,
  assertCurrent: () => void,
): Promise<void> {
  const { store, isolatedRuns } = dependencies;
  const { projectId, conversationId, team } = report;
  const plans = expandReviewers(team).map(({ member, name }, index) => {
    const route = routes.get(member)!;
    const prompt = teamReviewPrompt(captured, member.role, index, report.reviewers.length);
    if (route.modelSelection.contextWindowOverride !== null
      && Buffer.byteLength(prompt) + 2_048 > route.modelSelection.contextWindowOverride) {
      throw unavailableReviewRoute(member, "This diff exceeds the safe input allowance for the model's context window.");
    }
    return { name, member, route, prompt };
  });

  const inputs = new Map<number, { input: ProviderRunInput; signal: AbortSignal }>();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let released = false;
  let rejected: Error | undefined;
  const rejectGroup = (error: unknown) => {
    if (released || rejected) return;
    rejected = error instanceof Error ? error : new IsolatedRunError("setup-failed");
    release();
    isolatedRuns.stopConversation(conversationId, "team-review");
  };
  const prepare = async (input: ProviderRunInput, index: number, signal: AbortSignal) => {
    inputs.set(index, { input, signal });
    if (inputs.size === plans.length && !rejected) {
      try {
        assertCurrent();
        for (const [position, { input: candidate, signal: reviewerSignal }] of inputs) {
          const { member, route } = plans[position]!;
          if (reviewerSignal.aborted) throw unavailableReviewRoute(member, "The review was stopped.");
          recheckReviewRoute(dependencies, conversation, member, route, candidate);
          const reason = dependencies.providers.admissionProblem(candidate);
          if (reason !== null) throw unavailableReviewRoute(member, reason);
        }
        store.reviewTeams.begin(report);
        released = true;
        release();
      } catch (error) {
        rejectGroup(error);
      }
    }
    await gate;
    if (!released) throw new IsolatedRunError("setup-failed", "No reviews started. Check the team and retry.");
  };

  const work = plans.map(async ({ name, member, route, prompt }, index) => {
    let outcome: ReviewerReport;
    try {
      const completed = await isolatedRuns.run({
        kind: "team-review",
        team: {
          id: report.id,
          beforeStart: (input, signal) => prepare(input, index, signal),
          ...(route.budgetApplies && maxBudget !== null ? { maxBudgetUsd: maxBudget } : {}),
        },
        projectId, conversationId, owner: socket,
        selection: isolatedRunSelection(route, null, route.provider),
        request: { visibleContent: null, executionPrompt: prompt },
        label: `Review ${index + 1} · ${reviewerRouteLabel(member)}`,
        detail: `${name} · ${captured.pin.files} files · ${captured.pin.head.slice(0, 8)}`,
        toolPolicy: "none", interactionPolicy: "fail-closed",
        timeoutMs: TEAM_REVIEW_TIMEOUT_MS, outputLimitChars: MAX_REVIEW_REPLY_BYTES,
        onResult: (output, context) => {
          context.assertActive();
          return parseTeamReview(output.text, captured.files, member, output.providerResult.executedModel);
        },
      });
      outcome = completed.value;
    } catch (error) {
      outcome = terminalFailure(error);
      rejectGroup(unavailableReviewRoute(member, outcome.status === "failed" ? outcome.message : "The review was stopped."));
    }
    if (!released) return;
    report.reviewers[index] = outcome;
    store.reviewTeams.update(report);
  });
  const results = await Promise.allSettled(work);
  if (rejected) throw rejected;
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}
