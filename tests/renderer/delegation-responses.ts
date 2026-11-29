import type { ServerEvent } from "../../src/shared/contracts";
import type { DelegationCommand } from "../../src/renderer/src/components/orchestration/delegation-model";
import type { DelegatedTaskView } from "../../src/shared/orchestration-delegation";
import type { DelegationCancelResult, DelegationDeliveryResult, DelegationTaskResult } from "../../src/shared/contracts/client-command/delegation";

type RequestResult = Extract<ServerEvent, { type: "request.result" }>;

export function taskView(taskId: string, overrides: Partial<DelegatedTaskView> = {}): DelegatedTaskView {
  return {
    taskId,
    kind: "original",
    originalTaskId: null,
    conversationId: "70707070-7070-4070-8070-707070707070",
    firstTurnId: "71717171-7171-4171-8171-717171717171",
    title: "Task",
    status: "running",
    workState: "working",
    needsAction: null,
    hasPendingChildTurns: false,
    result: null,
    latest: null,
    route: { providerId: "codex", harnessId: "codex-app-server", modelId: "gpt-test", reasoningEffort: "high" },
    accessMode: "supervised",
    interactionMode: "build",
    completionWake: "always",
    wakeArmed: true,
    delivery: { state: null, generation: null },
    cleanup: "not-started",
    ...overrides,
  };
}

function result(value: DelegationTaskResult | DelegationCancelResult | DelegationDeliveryResult): RequestResult {
  return { type: "request.result", requestId: "request", result: value } satisfies RequestResult;
}

export function serverReply(command: DelegationCommand): ServerEvent {
  switch (command.type) {
    case "agent.stop":
      return { type: "request.ok", requestId: "request" } satisfies ServerEvent;
    case "delegation.task.read":
      return result({ kind: "delegation.task", task: taskView(command.payload.taskId) });
    case "delegation.task.cancel":
      return result({ kind: "delegation.task.cancel", taskId: command.payload.taskId, status: "cancel_requested" });
    case "delegation.delivery.send":
      return result({ kind: "delegation.delivery", parentConversationId: command.payload.parentConversationId, action: "sent", taskIds: [], generation: 2 });
    case "delegation.delivery.dismiss":
      return result({ kind: "delegation.delivery", parentConversationId: command.payload.parentConversationId, action: "dismissed",
        taskIds: command.payload.taskIds ?? [], generation: null });
    case "delegation.wake.set":
      return result({ kind: "delegation.task", task: taskView(command.payload.taskId, { wakeArmed: command.payload.armed }) });
    default:
      throw new Error(`The card never sends ${command.type}`);
  }
}
