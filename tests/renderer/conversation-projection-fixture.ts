import { act, renderHook } from "@testing-library/react";
import { vi } from "vitest";

import {
  defaultSettings,
  type AgentApprovalRequest,
  type AgentInputRequest,
  type AgentTurn,
  type AppSnapshot,
  type ConversationShell,
  type ServerEvent,
} from "../../src/shared/contracts";
import {
  continuationIdentityForSelection,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { useConversationProjection } from "../../src/renderer/src/hooks/useConversationProjection";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { PendingInteractionStore } from "../../src/renderer/src/utils/pendingInteractionStore";

export const primaryId = "11111111-1111-4111-8111-111111111111";
export const secondaryId = "22222222-2222-4222-8222-222222222222";

export function conversation(id: string): ConversationShell {
  return {
    id,
    projectId: `${id}-project`,
    title: id === primaryId ? "Primary" : "Secondary",
    providerId: "codex",
    model: "default",
    modelSelection: providerNativeModelSelection({
      providerId: "codex",
      modelId: "default",
      reasoningEffort: "medium",
    }),
    continuationIdentity: null,
    reasoningEffort: "medium",
    interactionMode: "build",
    accessMode: "supervised",
    branch: null,
    worktreePath: null,
    status: "needs-input",
    attentionKind: "approval",
    settledAt: null,
    archivedAt: null,
    createdAt: "2026-07-28T12:00:00.000Z",
    updatedAt: "2026-07-28T12:00:00.000Z",
    completedAt: null,
    lastViewedAt: null,
    providerSessionId: null,
    latestTurn: null,
    pendingApproval: true,
    pendingInput: true,
  };
}

export const snapshot: AppSnapshot = {
  projects: [],
  conversations: [
    conversation(primaryId),
    conversation(secondaryId),
  ],
  providers: [],
  backendProfiles: [],
  backendDefaults: [],
  runs: [],
  activeProjectId: `${primaryId}-project`,
  activeConversationId: primaryId,
  settings: { ...defaultSettings },
};

export function runningTurn(conversationId = primaryId): AgentTurn {
  const modelSelection = providerNativeModelSelection({
    providerId: "codex",
    modelId: "default",
    reasoningEffort: "medium",
  });
  return {
    id: `${conversationId}-turn`,
    conversationId,
    runId: `${conversationId}-run`,
    userMessageId: `${conversationId}-user`,
    terminalAssistantMessageId: null,
    providerId: "codex",
    modelSelection,
    continuationIdentity: continuationIdentityForSelection(modelSelection),
    harnessId: modelSelection.harnessId,
    backendProfileId: modelSelection.backendProfileId,
    model: modelSelection.modelId,
    modelAlias: modelSelection.alias,
    reasoningEffort: modelSelection.reasoningEffort ?? "medium",
    interactionMode: "build",
    accessMode: "supervised",
    providerSessionBefore: null,
    providerSessionAfter: null,
    requestedAt: "2026-07-28T12:00:30.000Z",
    startedAt: "2026-07-28T12:00:31.000Z",
    completedAt: null,
    status: "running",
    terminalReason: null,
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: modelSelection.backendConfigurationRevision,
    association: "authoritative",
    createdAt: "2026-07-28T12:00:30.000Z",
    updatedAt: "2026-07-28T12:00:31.000Z",
  };
}

export function approval(
  conversationId: string,
  id = `${conversationId}-approval`,
): AgentApprovalRequest {
  return {
    id,
    providerId: "codex",
    conversationId,
    runId: `${conversationId}-run`,
    turnId: `${conversationId}-turn`,
    kind: "command",
    title: "Run tests",
    detail: null,
    command: "npm test",
    cwd: "/workspace",
    reason: null,
    networkScope: null,
    permissionRoots: [],
    availableDecisions: ["approve", "deny"],
  };
}

export function inputRequest(conversationId: string): AgentInputRequest {
  return {
    id: `${conversationId}-input`,
    providerId: "codex",
    conversationId,
    runId: `${conversationId}-run`,
    turnId: `${conversationId}-turn`,
    questions: [{
      id: "choice",
      header: "Choice",
      question: "Continue?",
      isOther: false,
      isSecret: false,
      allowMultiple: false,
      options: [{
        id: "yes",
        label: "Yes",
        description: "Continue the run.",
      }],
    }],
    autoResolutionMs: null,
  };
}

export function createEventSource() {
  const listeners = new Set<(event: ServerEvent) => void>();
  const pendingInteractions = new PendingInteractionStore();
  const subscribe = vi.fn((listener: (event: ServerEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  return {
    subscribe,
    pendingInteractions,
    emit(event: ServerEvent) {
      act(() => {
        pendingInteractions.apply(event);
        for (const listener of listeners) listener(event);
      });
    },
  };
}

export function renderProjection(
  source: ReturnType<typeof createEventSource>,
  initialProps: {
    enabled: boolean;
    targetConversationId: string | null;
  },
) {
  const request = vi.fn(
    async (_command: CommandWithoutId): Promise<ServerEvent> => {
      throw new Error("Offline projections must not load detail.");
    },
  );
  return renderHook(
    (props: {
      enabled: boolean;
      targetConversationId: string | null;
    }) => useConversationProjection({
      snapshot,
      status: "offline",
      request,
      subscribe: source.subscribe,
      pendingInteractions: source.pendingInteractions,
      targetConversationId: props.targetConversationId,
      enabled: props.enabled,
      autoOpenPlan: false,
      onOpenPlan: vi.fn(),
      onTerminal: vi.fn(),
    }),
    { initialProps },
  );
}
