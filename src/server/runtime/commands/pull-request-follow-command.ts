import WebSocket from "ws";

import type { ClientCommand } from "../../../shared/contracts";
import { GIT_READ_OPERATION_TIMEOUT_MS } from "../../../shared/runtime-command-timeouts";
import type { RuntimeStore } from "../../database";
import { verifyPullRequestToFollow } from "../../git/github-pull-request-follow";
import { observeFollow, type PullRequestObservation } from "../../git/pull-request-follow-state";
import { MAX_ACTIVE_PULL_REQUESTS } from "../../persistence/pull-request-follow-repository";
import { RestrictedCliError } from "../../restricted-cli-runner";
import { RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../../runtime-errors";
import type { PullRequestFollows } from "../pull-request-follows";
import { SourceControlDeadline } from "./source-control-deadline";

type FollowCommand = Extract<ClientCommand, { type: "git.pr.follow" }>;
type FollowPayload = Extract<FollowCommand["payload"], { action: "follow" }>;
type ReadOptions = { signal: AbortSignal; deadlineAt: number };

interface Context<Repository> {
  socket: WebSocket;
  command: FollowCommand;
  dependencies: {
    store: Pick<RuntimeStore, "conversation" | "pullRequestFollows">;
    pullRequestFollows?: PullRequestFollows;
    workspacePath(projectId: string, conversationId?: string): string;
  };
  resolveRepository(socket: WebSocket, payload: FollowPayload, options: ReadOptions & { requireAuthority: true }): Promise<Repository>;
  runVerified<T>(repository: Repository, operation: (root: string) => Promise<T>, options: ReadOptions): Promise<T>;
}

function changed(): RuntimeRequestError {
  return new RuntimeRequestError("The chat or its followed pull request changed. Check the latest status and try again.", USER_CORRECTABLE_REQUEST);
}

function requireEvidence(problem: PullRequestObservation["problem"], refresh: boolean): void {
  if (problem === "head-changed") throw changed();
  if (problem === "incomplete") {
    if (refresh) throw new RuntimeRequestError("GitHub returned incomplete evidence. Try refreshing again.", USER_CORRECTABLE_REQUEST);
    return;
  }
  if (problem) {
    throw new RuntimeRequestError("GitHub could not verify this PR. Check GitHub CLI access and try again.", USER_CORRECTABLE_REQUEST);
  }
}

export async function handlePullRequestFollowCommand<Repository>({
  socket, command: { payload }, dependencies, resolveRepository, runVerified,
}: Context<Repository>): Promise<"mutation"> {
  const { conversationId, projectId } = payload;
  const { store, pullRequestFollows: follows, workspacePath } = dependencies;
  if (!follows) throw changed();
  const requireCurrent = (): void => {
    if (socket.readyState !== WebSocket.OPEN || follows.lifetime.aborted) throw changed();
    const chat = store.conversation(conversationId);
    if (chat.archivedAt !== null || chat.projectId !== projectId) throw changed();
  };
  requireCurrent();
  const links = store.pullRequestFollows;
  const link = links.get(conversationId);
  if (payload.action !== "follow") {
    if (!link || link.linkId !== payload.linkId) throw changed();
    if (payload.action === "unfollow") {
      if (!follows.unlink(link)) throw changed();
      return "mutation";
    }
    if (payload.action === "acknowledge") {
      if (!links.acknowledge(conversationId, link.linkId, payload.alertId)) throw changed();
      return "mutation";
    }
    if (link.view.state !== "open") throw changed();
  } else if (link) {
    throw new RuntimeRequestError("Stop following the linked pull request before following another.", USER_CORRECTABLE_REQUEST);
  }
  const initialWorkspace = payload.action === "follow" ? workspacePath(projectId, conversationId) : null;
  const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
  const deadline = new SourceControlDeadline(deadlineAt, "read");
  const cancel = (): void => deadline.cancel();
  socket.once("close", cancel);
  follows.lifetime.addEventListener("abort", cancel, { once: true });
  const options = { deadlineAt, signal: deadline.signal };
  try {
    if (payload.action === "refresh") {
      if (!link) throw changed();
      const observation = await deadline.runToSettlement(() =>
        follows.read(link.identity, { ...options, action: "refresh", subscription: link }));
      deadline.requireTime();
      requireCurrent();
      const current = links.get(conversationId);
      if (!current || current.linkId !== payload.linkId) throw changed();
      requireEvidence(observation.problem ?? current.view.problem, true);
      return "mutation";
    }
    const repository = await deadline.run(() =>
      resolveRepository(socket, payload, { requireAuthority: true, ...options }));
    const { identity, observation } = await deadline.runToSettlement(async (_signal, recordFailure) => {
      try {
        return await runVerified(
          repository,
          (root) => follows.verifyLink(options, (read) => verifyPullRequestToFollow(root, payload.expected, options, read)),
          options,
        );
      } catch (error) {
        recordFailure(error);
        throw error;
      }
    });
    deadline.requireTime();
    requireCurrent();
    requireEvidence(observation.problem, false);
    if (workspacePath(projectId, conversationId) !== initialWorkspace) throw changed();
    if (!links.canFollow(identity)) {
      throw new RuntimeRequestError(
        `You can follow up to ${MAX_ACTIVE_PULL_REQUESTS} different open pull requests. Stop following one to add another.`,
        USER_CORRECTABLE_REQUEST,
      );
    }
    const now = Date.now();
    const data = observeFollow(null, observation, now, payload.repositoryPath);
    deadline.requireTime();
    if (!links.link(projectId, conversationId, identity, data, now)) throw changed();
    return "mutation";
  } catch (error) {
    if (error instanceof RestrictedCliError) throw follows.cliFailure(error);
    throw error;
  } finally {
    socket.off("close", cancel);
    follows.lifetime.removeEventListener("abort", cancel);
    deadline.dispose();
    follows.reschedule();
  }
}
