import type { AgentApprovalRequest, AgentInputRequest, ServerEvent } from "@shared/contracts";

import { interactionKey } from "./terminalTurnProjection";

export interface PendingInteractionSource {
  approvals: () => AgentApprovalRequest[];
  inputs: () => AgentInputRequest[];
}

export class PendingInteractionStore implements PendingInteractionSource {
  private readonly pendingApprovals = new Map<string, AgentApprovalRequest>();
  private readonly pendingInputs = new Map<string, AgentInputRequest>();
  private unconfirmed: Set<string> | null = null;

  apply(event: ServerEvent): void {
    switch (event.type) {
      case "server.welcome":
        this.unconfirmed = new Set([
          ...[...this.pendingApprovals.keys()].map((key) => `approval:${key}`),
          ...[...this.pendingInputs.keys()].map((key) => `input:${key}`),
        ]);
        return;
      case "agent.approval.requested": {
        const key = interactionKey(event.request);
        this.pendingApprovals.set(key, event.request);
        this.unconfirmed?.delete(`approval:${key}`);
        return;
      }
      case "agent.input.requested": {
        const key = interactionKey(event.request);
        this.pendingInputs.set(key, event.request);
        this.unconfirmed?.delete(`input:${key}`);
        return;
      }
      case "agent.approval.resolved":
        this.pendingApprovals.delete(interactionKey({ conversationId: event.conversationId, id: event.requestId }));
        return;
      case "agent.input.resolved":
        this.pendingInputs.delete(interactionKey({ conversationId: event.conversationId, id: event.requestId }));
        return;
      case "runtime.sync.completed":
        for (const entry of this.unconfirmed ?? []) {
          const [kind, ...rest] = entry.split(":");
          const key = rest.join(":");
          if (kind === "approval") this.pendingApprovals.delete(key);
          else this.pendingInputs.delete(key);
        }
        this.unconfirmed = null;
        return;
      default:
    }
  }

  approvals(): AgentApprovalRequest[] {
    return [...this.pendingApprovals.values()];
  }

  inputs(): AgentInputRequest[] {
    return [...this.pendingInputs.values()];
  }
}
