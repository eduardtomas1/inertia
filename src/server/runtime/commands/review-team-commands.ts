import WebSocket from "ws";

import type { ClientCommand, ServerEvent } from "../../../shared/contracts";
import {
  MAX_TEAM_REVIEWERS, reviewerCount, type ReviewTeamReport, type ReviewTeamResult,
} from "../../../shared/review-teams";
import type { RuntimeStore } from "../../database";
import { ReviewTeamStorageError, type ReviewTeamScope } from "../../persistence/review-team-repository";
import { RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../../runtime-errors";
import type { IsolatedRunController } from "../reviews/isolated-run-controller";
import { inspectTeamDiff, type ReviewDiffDependencies } from "../reviews/review-team-diff";
import { executeReviewTeam } from "../reviews/review-team-execution";
import { buildReviewWriterDraft } from "../reviews/review-team-prompts";
import { checkReviewRoutes, checkSavedReviewRoute, type ReviewRouteDependencies } from "../reviews/review-team-routes";
import type { TurnController } from "../turns/turn-controller";
import { defineRuntimeCommandHandler, type RuntimeCommandHandler } from "./command-router";

interface ReviewTeamDependencies extends ReviewRouteDependencies, ReviewDiffDependencies {
  store: Pick<RuntimeStore, "reviewTeams" | "conversation" | "project" | "conversationWork">;
  enableProviders: boolean;
  lifetimeSignal: AbortSignal;
  isolatedRuns: Pick<IsolatedRunController<WebSocket>, "has" | "activeReviewers" | "hasRetainedReviewer" | "run" | "stopConversation">;
  turns: Pick<TurnController, "isActive">;
  send(socket: WebSocket, event: ServerEvent): void;
}

interface ActiveTeam {
  runId: string;
  repositoryPath: string;
  owner: WebSocket;
  reserved: number;
  abort: AbortController;
}

const commands = [
  "review.team.read", "review.team.inspect", "review.team.save", "review.team.delete",
  "review.team.start", "review.team.cancel", "review.team.draft",
] as const;
type TeamCommand = Extract<ClientCommand, { type: (typeof commands)[number] }>;

function isTeamCommand(command: ClientCommand): command is TeamCommand {
  return commands.some((type) => type === command.type);
}

export function createReviewTeamCommandHandler(dependencies: ReviewTeamDependencies): RuntimeCommandHandler {
  const { store, isolatedRuns, turns, lifetimeSignal } = dependencies;
  const active = new Map<string, ActiveTeam>();
  const cleanupPending = "Inertia is waiting for confirmation that a reviewer stopped. If this persists, restart Inertia.";
  const conversationFor = (scope: ReviewTeamScope) => {
    const conversation = store.conversation(scope.conversationId);
    if (conversation.projectId !== scope.projectId) throw new RuntimeRequestError("This chat is outside the review project.");
    return conversation;
  };
  const requireIdle = (scope: ReviewTeamScope) => {
    const chat = conversationFor(scope);
    if (chat.archivedAt) throw new RuntimeRequestError("Restore the chat before starting a review or drafting fixes.");
    if (turns.isActive(chat.id) || store.conversationWork.hasConversation(chat.id)) {
      throw new RuntimeRequestError("Wait for the current agent or resumed terminal to finish first.");
    }
    return chat;
  };
  const start = async (
    socket: WebSocket,
    payload: Extract<TeamCommand, { type: "review.team.start" }>["payload"],
    abort: AbortController,
    signal: AbortSignal,
  ) => {
    if (!dependencies.enableProviders) throw new RuntimeRequestError("Team reviews are unavailable in this runtime.");
    const { conversationId, projectId, repositoryPath, runId, expected, expectedClaudeBudgetUsd } = payload;
    if (active.has(conversationId) || isolatedRuns.has(conversationId)) {
      throw new RuntimeRequestError(isolatedRuns.hasRetainedReviewer(conversationId)
        ? cleanupPending : "A review is already running in this chat.");
    }
    const chat = requireIdle(payload);
    const team = store.reviewTeams.requireTeam(projectId, payload.team);
    const count = reviewerCount(team.members);
    const reserved = [...active.values()].reduce((total, pending) => total + pending.reserved, 0);
    if (reserved + isolatedRuns.activeReviewers() + count > MAX_TEAM_REVIEWERS) {
      const guidance = isolatedRuns.hasRetainedReviewer() ? cleanupPending : "Wait for another review to finish.";
      throw new RuntimeRequestError(`At most six reviewers can run at once. ${guidance}`);
    }
    const usesClaude = team.members.some(({ route }) => route.harnessId === "claude-agent-sdk");
    const assertBudget = () => {
      if (usesClaude && (store.project(projectId).preferences?.claudeMaxBudgetUsd ?? null) !== expectedClaudeBudgetUsd) {
        throw new RuntimeRequestError("The project's spend limit changed. Check the team and try again.");
      }
    };
    const assertCurrent = () => {
      if (signal.aborted || socket.readyState !== WebSocket.OPEN) throw new RuntimeRequestError("The review was stopped.");
      const current = requireIdle(payload);
      if (current.worktreePath !== chat.worktreePath) throw new RuntimeRequestError("This chat moved to another checkout.");
      store.reviewTeams.requireTeam(projectId, payload.team);
      assertBudget();
    };
    assertBudget();
    if (!store.conversationWork.reserve(conversationId)) throw new RuntimeRequestError("This checkout is busy. Try again later.");
    const pending = { runId, repositoryPath, reserved: count, owner: socket, abort };
    const releasePreflight = () => {
      if (!pending.reserved) return;
      store.conversationWork.release(conversationId);
      pending.reserved = 0;
    };
    const stop = (): void => { isolatedRuns.stopConversation(conversationId, "team-review"); };
    active.set(conversationId, pending);
    signal.addEventListener("abort", stop, { once: true });
    try {
      const routes = await checkReviewRoutes(dependencies, chat, team, signal);
      signal.throwIfAborted();
      const { captured } = await inspectTeamDiff(dependencies, socket, payload, expected.source, signal, expected);
      releasePreflight();
      assertCurrent();
      if (!captured || isolatedRuns.has(conversationId)) throw new RuntimeRequestError("Refresh the diff and try again.");
      const report: ReviewTeamReport = {
        projectId, conversationId, repositoryPath, id: runId, team, pin: captured.pin,
        startedAt: new Date().toISOString(),
        reviewers: Array.from({ length: count }, () => ({ status: "running" })),
      };
      await executeReviewTeam(dependencies, chat, socket, captured, report, routes, expectedClaudeBudgetUsd, assertCurrent);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      releasePreflight();
      signal.removeEventListener("abort", stop);
      active.delete(conversationId);
    }
    return store.reviewTeams.read(payload, null, runId);
  };

  return defineRuntimeCommandHandler(commands, async (socket, command) => {
    if (!isTeamCommand(command)) return "not-handled";
    const { projectId, conversationId, repositoryPath } = command.payload;
    const scope = { projectId, conversationId, repositoryPath };
    conversationFor(scope);
    const pending = active.get(conversationId);
    const activeRunId = pending?.repositoryPath === repositoryPath ? pending.runId : null;
    const respond = (result: ReviewTeamResult) => {
      if (socket.readyState === WebSocket.OPEN && !lifetimeSignal.aborted) {
        dependencies.send(socket, { type: "request.result", requestId: command.requestId, result });
      }
      return "handled" as const;
    };
    const abort = new AbortController();
    const disconnect = (): void => abort.abort();
    const signal = AbortSignal.any([lifetimeSignal, abort.signal]);
    if (socket.readyState !== WebSocket.OPEN || signal.aborted) throw new RuntimeRequestError("The review was stopped.");
    socket.once("close", disconnect);
    try {
      switch (command.type) {
        case "review.team.read":
          return respond(store.reviewTeams.read(scope, activeRunId, command.payload.runId));
        case "review.team.save":
          for (const member of command.payload.draft.members) checkSavedReviewRoute(dependencies, member);
          store.reviewTeams.save(projectId, command.payload.draft, command.payload.expected);
          return respond(store.reviewTeams.read(scope, activeRunId));
        case "review.team.delete":
          store.reviewTeams.delete(projectId, command.payload.expected);
          return respond(store.reviewTeams.read(scope, activeRunId));
        case "review.team.inspect": {
          const { inspection } = await inspectTeamDiff(dependencies, socket, command.payload, command.payload.source, signal);
          return respond(inspection);
        }
        case "review.team.start":
          return respond(await start(socket, command.payload, abort, signal));
        case "review.team.cancel":
          if (!pending || activeRunId !== command.payload.runId || pending.owner !== socket) {
            throw new RuntimeRequestError("This window does not own that active review.");
          }
          pending.abort.abort();
          return respond(store.reviewTeams.read(scope, activeRunId, activeRunId));
        case "review.team.draft": {
          requireIdle(scope);
          if (pending || isolatedRuns.has(conversationId)) {
            throw new RuntimeRequestError(isolatedRuns.hasRetainedReviewer(conversationId)
              ? cleanupPending : "Wait for the review to finish first.");
          }
          const { runId, findings } = command.payload;
          const { report } = store.reviewTeams.read(scope, null, runId);
          if (!report) throw new RuntimeRequestError("That report is no longer available for this chat and repository.");
          await inspectTeamDiff(dependencies, socket, command.payload, report.pin.source, signal, report.pin);
          requireIdle(scope);
          if (active.has(conversationId) || isolatedRuns.has(conversationId)) {
            throw new RuntimeRequestError("A new review has started. Check the latest report.");
          }
          return respond({ kind: "review.team.draft", conversationId, runId, text: buildReviewWriterDraft(report, findings) });
        }
      }
    } catch (error) {
      if (error instanceof ReviewTeamStorageError) throw new RuntimeRequestError(error.message, USER_CORRECTABLE_REQUEST);
      throw error;
    } finally {
      socket.off("close", disconnect);
    }
  });
}
