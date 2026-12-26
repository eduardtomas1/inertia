import type { AgentApprovalRequest, AgentInputRequest, ServerEvent } from "@shared/contracts";

import { isSecretRequestMessage, type SecretRequestMessage } from "./response-timeline/secretRequests";
import { interactionKey } from "./terminalTurnProjection";

export interface PendingInteractionSource {
  subscribe: (listener: () => void) => () => void;
  approvals: () => AgentApprovalRequest[];
  inputs: () => AgentInputRequest[];
  secrets: () => SecretRequestMessage[];
}

interface TurnRequest {
  conversationId: string;
  turnId: string;
}

class PendingRequests<T extends TurnRequest> {
  private readonly byKey = new Map<string, T>();
  private unconfirmed: Set<string> | null = null;
  private listed: T[] = [];

  list(): T[] {
    return this.listed;
  }

  add(id: string, request: T): boolean {
    const key = interactionKey({ conversationId: request.conversationId, id });
    this.byKey.set(key, request);
    this.unconfirmed?.delete(key);
    return this.relist();
  }

  remove(conversationId: string, id: string): boolean {
    return this.byKey.delete(interactionKey({ conversationId, id })) && this.relist();
  }

  endTurn(turn: TurnRequest): boolean {
    return this.drop([...this.byKey]
      .filter(([, request]) => request.conversationId === turn.conversationId && request.turnId === turn.turnId)
      .map(([key]) => key));
  }

  awaitConfirmation(): void {
    this.unconfirmed = new Set(this.byKey.keys());
  }

  dropUnconfirmed(): boolean {
    const unconfirmed = this.unconfirmed ?? [];
    this.unconfirmed = null;
    return this.drop(unconfirmed);
  }

  private drop(keys: Iterable<string>): boolean {
    let dropped = false;
    for (const key of keys) dropped = this.byKey.delete(key) || dropped;
    return dropped && this.relist();
  }

  private relist(): true {
    this.listed = [...this.byKey.values()];
    return true;
  }
}

export class PendingInteractionStore implements PendingInteractionSource {
  private readonly pendingApprovals = new PendingRequests<AgentApprovalRequest>();
  private readonly pendingInputs = new PendingRequests<AgentInputRequest>();
  private readonly pendingSecrets = new PendingRequests<SecretRequestMessage>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  apply(event: ServerEvent): void {
    if (!this.record(event)) return;
    for (const listener of this.listeners) listener();
  }

  approvals(): AgentApprovalRequest[] {
    return this.pendingApprovals.list();
  }

  inputs(): AgentInputRequest[] {
    return this.pendingInputs.list();
  }

  secrets(): SecretRequestMessage[] {
    return this.pendingSecrets.list();
  }

  private record(event: ServerEvent): boolean {
    const kinds = [this.pendingApprovals, this.pendingInputs, this.pendingSecrets];
    switch (event.type) {
      case "server.welcome":
        for (const kind of kinds) kind.awaitConfirmation();
        return false;
      case "runtime.sync.completed":
        return kinds.map((kind) => kind.dropUnconfirmed()).includes(true);
      case "agent.completed":
      case "agent.failed":
        return kinds.map((kind) => kind.endTurn(event)).includes(true);
      case "agent.approval.requested":
        return this.pendingApprovals.add(event.request.id, event.request);
      case "agent.approval.resolved":
        return this.pendingApprovals.remove(event.conversationId, event.requestId);
      case "agent.input.requested":
        return this.pendingInputs.add(event.request.id, event.request);
      case "agent.input.resolved":
        return this.pendingInputs.remove(event.conversationId, event.requestId);
      case "conversation.message.persisted": {
        const { message } = event;
        if (!isSecretRequestMessage(message)) return false;
        const { requestId, status } = message.secretRequest;
        return status === "pending"
          ? this.pendingSecrets.add(requestId, message)
          : this.pendingSecrets.remove(message.conversationId, requestId);
      }
      default:
        return false;
    }
  }
}
