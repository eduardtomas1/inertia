import type { ConversationLatestTurnSummary } from "../../src/shared/contracts";
import type { AgentTurnStatus } from "../../src/shared/turn-lifecycle";
import type { DelegatedAgentShell } from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

export const PARENT = "10000000-0000-4000-8000-000000000000";
export const OTHER_PARENT = "20000000-0000-4000-8000-000000000000";
export const NOW = Date.parse("2026-11-29T10:00:00.000Z");

export function agentId(index: number): string {
  return `30000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

export function minutesAgo(minutes: number): string {
  return new Date(NOW - minutes * 60_000).toISOString();
}

export function turn(status: AgentTurnStatus, startedAt: string | null, completedAt: string | null = null, providerId = "codex"): ConversationLatestTurnSummary {
  return {
    id: `turn-${status}-${startedAt ?? "none"}`,
    runId: "run",
    status,
    providerId,
    model: "gpt-test",
    reasoningEffort: "",
    requestedAt: startedAt ?? minutesAgo(1),
    startedAt,
    completedAt,
    terminalReason: null,
    updatedAt: completedAt ?? startedAt ?? minutesAgo(1),
  } as ConversationLatestTurnSummary;
}

export function agentShell(id: string, title: string, overrides: Partial<DelegatedAgentShell> = {}): DelegatedAgentShell {
  return {
    id,
    title,
    providerId: "codex",
    model: "gpt-test",
    modelSelection: providerNativeModelSelection({ providerId: "codex" }),
    createdAt: minutesAgo(60),
    latestTurn: null,
    pendingApproval: false,
    pendingInput: false,
    delegatedFrom: null,
    ...overrides,
  };
}

export function child(index: number, overrides: Partial<DelegatedAgentShell> = {}, parent = PARENT): DelegatedAgentShell {
  return agentShell(agentId(index), `Agent ${index}`, {
    createdAt: minutesAgo(1000 - index),
    latestTurn: turn("completed", minutesAgo(30), minutesAgo(17)),
    delegatedFrom: { parentConversationId: parent },
    ...overrides,
  });
}

export const parentShell = agentShell(PARENT, "Release review");
