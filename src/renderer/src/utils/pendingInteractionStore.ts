import type { AgentApprovalRequest, AgentInputRequest, ServerEvent } from "@shared/contracts";

import { interactionKey } from "./terminalTurnProjection";

export interface PendingInteractionSource {
  approvals: () => AgentApprovalRequest[];
  inputs: () => AgentInputRequest[];
}

export class PendingInteractionStore implements PendingInteractionSource {
  private readonly pendingApprovals = new Map<string, AgentApprovalRequest>();
  private readonly pendingInputs = new Map<string, AgentInputRequest>();
  private readonly listeners = new Set<() => void>();
  private unconfirmed: Set<string> | null = null;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  apply(event: ServerEvent): void {
    const pending = this.pendingApprovals.size + this.pendingInputs.size;
    const replaced = this.record(event);
    if (replaced || pending !== this.pendingApprovals.size + this.pendingInputs.size) {
      for (const listener of [...this.listeners]) listener();
    }
  }

  private record(event: ServerEvent): boolean {
    switch (event.type) {
      case "server.welcome":
        this.unconfirmed = new Set([
          ...[...this.pendingApprovals.keys()].map((key) => `approval:${key}`),
          ...[...this.pendingInputs.keys()].map((key) => `input:${key}`),
        ]);
        return false;
      case "agent.approval.requested": {
        const key = interactionKey(event.request);
        const replaced = this.pendingApprovals.has(key);
        this.pendingApprovals.set(key, event.request);
        this.unconfirmed?.delete(`approval:${key}`);
        return replaced;
      }
      case "agent.input.requested": {
        const key = interactionKey(event.request);
        const replaced = this.pendingInputs.has(key);
        this.pendingInputs.set(key, event.request);
        this.unconfirmed?.delete(`input:${key}`);
        return replaced;
      }
      case "agent.approval.resolved":
        this.pendingApprovals.delete(interactionKey({ conversationId: event.conversationId, id: event.requestId }));
        return false;
      case "agent.input.resolved":
        this.pendingInputs.delete(interactionKey({ conversationId: event.conversationId, id: event.requestId }));
        return false;
      case "runtime.sync.completed":
        for (const entry of this.unconfirmed ?? []) {
          const [kind, ...rest] = entry.split(":");
          const key = rest.join(":");
          if (kind === "approval") this.pendingApprovals.delete(key);
          else this.pendingInputs.delete(key);
        }
        this.unconfirmed = null;
        return false;
      default:
        return false;
    }
  }

  approvals(): AgentApprovalRequest[] {
    return [...this.pendingApprovals.values()];
  }

  inputs(): AgentInputRequest[] {
    return [...this.pendingInputs.values()];
  }
}
