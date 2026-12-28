import type WebSocket from "ws";

import type { ClientCommand, ServerEvent } from "../../../shared/contracts";
import { GIT_READ_OPERATION_TIMEOUT_MS } from "../../../shared/runtime-command-timeouts";
import { resolveGitHubCli } from "../../git/github-pull-request";
import { readPullRequestDraft } from "../../git/github-pull-request-draft";
import { SourceControlDeadline } from "./source-control-deadline";

type DraftCommand = Extract<ClientCommand, { type: "git.pr.prepare" }>;
type ReadOptions = { signal: AbortSignal; deadlineAt: number };

interface DraftCommandContext<Repository> {
  socket: WebSocket;
  command: DraftCommand;
  resolveRepository: (
    socket: WebSocket, payload: DraftCommand["payload"], options: ReadOptions & { requireAuthority: true },
  ) => Promise<Repository>;
  runVerified: <Result>(
    repository: Repository, operation: (root: string) => Promise<Result>, options: ReadOptions,
  ) => Promise<Result>;
  send: (socket: WebSocket, event: ServerEvent) => void;
}

export async function handlePullRequestDraftCommand<Repository>({
  socket, command, resolveRepository, runVerified, send,
}: DraftCommandContext<Repository>): Promise<"handled"> {
  const deadline = new SourceControlDeadline(Date.now() + GIT_READ_OPERATION_TIMEOUT_MS, "read");
  const cancel = (): void => deadline.cancel();
  socket.once("close", cancel);
  try {
    const options = { signal: deadline.signal, deadlineAt: deadline.deadlineAt };
    const repository = await deadline.run(async () =>
      await resolveRepository(socket, command.payload, { ...options, requireAuthority: true }));
    const draft = await deadline.runToSettlement(async (signal, recordFailure) => {
      try {
        return await runVerified(repository, async (root) => {
          const gh = await resolveGitHubCli({}, { signal });
          return await readPullRequestDraft(root, gh, { signal, includeTemplate: command.payload.includeTemplate });
        }, options);
      } catch (error) {
        recordFailure(error);
        throw error;
      }
    });
    send(socket, { type: "request.result", requestId: command.requestId, result: { kind: "git.pr.prepare", draft } });
  } finally {
    socket.off("close", cancel);
    deadline.dispose();
  }
  return "handled";
}
