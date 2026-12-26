import {
  PROTOCOL_VERSION,
  type AgentApprovalRequest,
  type AgentInputRequest,
  type AgentPlan,
  type AppSnapshot,
  type ChatMessage,
  type RuntimeMutationEvent,
  type RuntimeSequencedFrame,
  type RuntimeSyncCursor,
  type ServerEvent,
} from "../../shared/contracts";
import type { AssistantCitation } from "../../shared/assistant-citations";
import {
  RuntimeSequencer,
  type RuntimeDetailSubscription,
  type RuntimeResumeRequest,
} from "../runtime-sequencing";
import { SerializedRuntimeEvent } from "../serialized-runtime-event";
import {
  projectDetachedChatInputRequest,
  projectDetachedChatSnapshot,
  projectRuntimeFrameForAuthority,
  type DetachedChatRecordLookup,
  type DetachedWatcherLinkLookup,
} from "./detached-chat-runtime-projection";
import {
  MAIN_RUNTIME_CLIENT_AUTHORITY,
  type RuntimeClientAuthority,
} from "./runtime-client-authority";
import type { MessageSearchTarget } from "../../shared/message-search";
import {
  RUNTIME_DETAIL_SUBSCRIPTION_OWNERS,
  type RuntimeDetailSubscriptionOwner,
} from "../../shared/runtime-detail-subscriptions";

interface RuntimeSyncHydration {
  beforeFreshSnapshot?(): void;
  snapshot: (sync: RuntimeSyncCursor) => AppSnapshot;
  approvals: Iterable<AgentApprovalRequest>;
  inputs: Iterable<AgentInputRequest>;
  secretRequests: Iterable<ChatMessage>;
  plans: Iterable<AgentPlan>;
}

interface PendingMessageFocus {
  target: MessageSearchTarget;
  citation?: AssistantCitation;
  expires: number;
}

interface RuntimeClientSubscription extends RuntimeDetailSubscription {
  authority: RuntimeClientAuthority;
  explicitOwners: boolean;
  mountedConversations: Record<
    RuntimeDetailSubscriptionOwner,
    string | null
  >;
}

function mountedConversationsFor(
  conversationFor: (owner: RuntimeDetailSubscriptionOwner) => string | null,
): Record<RuntimeDetailSubscriptionOwner, string | null> {
  const mounted = {} as Record<RuntimeDetailSubscriptionOwner, string | null>;
  for (const owner of RUNTIME_DETAIL_SUBSCRIPTION_OWNERS) mounted[owner] = conversationFor(owner);
  return mounted;
}

function mountConversation(
  subscription: RuntimeClientSubscription,
  owner: RuntimeDetailSubscriptionOwner,
  conversationId: string | null,
): void {
  subscription.mountedConversations[owner] = conversationId;
  subscription.conversationIds = RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.map((paneOwner) =>
    subscription.mountedConversations[paneOwner]).filter((id, index, ids): id is string =>
    id !== null && ids.indexOf(id) === index);
}

/**
 * Owns synchronization state for connected renderer sockets: subscriptions,
 * monotonic publication, replay, fresh hydration, and connection teardown.
 * Socket admission and command execution remain in the protocol layer.
 */
export function runtimeWireEvent(event: RuntimeMutationEvent): RuntimeMutationEvent {
  if (event.type !== "agent.activity" || !event.detailPatch || event.activity.detail === null) return event;
  return { ...event, activity: { ...event.activity, detail: event.activity.detail.slice(event.detailPatch.offset) } };
}

export class RuntimeSyncHub<Socket> {
  private readonly clients = new Map<Socket, RuntimeClientSubscription>();
  private readonly pendingMessageFocus = new Map<string, PendingMessageFocus>();
  private readonly connectionListeners = new Set<() => void>();

  constructor(
    private readonly send: (
      socket: Socket,
      event: ServerEvent | SerializedRuntimeEvent,
      onSent?: (sent: boolean) => void,
    ) => void,
    private readonly sequencer = new RuntimeSequencer(),
    private readonly watcherLink?: DetachedWatcherLinkLookup,
    private readonly detachedChatRecords?: DetachedChatRecordLookup,
  ) {}

  get connectionCount(): number {
    return this.clients.size;
  }

  onClientConnected(listener: () => void): () => void {
    this.connectionListeners.add(listener);
    return () => { this.connectionListeners.delete(listener); };
  }

  /** Ephemeral navigation only reaches the native window owning this chat. */
  focusDetachedMessage(target: MessageSearchTarget, citation?: AssistantCitation): void {
    const now = Date.now();
    for (const [id, pending] of this.pendingMessageFocus) {
      if (pending.expires <= now) this.pendingMessageFocus.delete(id);
    }
    this.pendingMessageFocus.delete(target.conversationId);
    const pending: PendingMessageFocus = { target, ...(citation ? { citation } : {}), expires: now + 10_000 };
    this.pendingMessageFocus.set(target.conversationId, pending);
    for (const [socket, { authority }] of this.clients) {
      if (authority.kind === "detached-chat" && authority.conversationId === target.conversationId) {
        this.sendMessageFocus(socket, pending);
      }
    }
    if (this.pendingMessageFocus.size > 20) {
      this.pendingMessageFocus.delete(this.pendingMessageFocus.keys().next().value!);
    }
  }

  private sendMessageFocus(socket: Socket, pending: PendingMessageFocus): void {
    this.send(socket, {
      type: "conversation.message.focus",
      target: pending.target,
      ...(pending.citation ? { citation: pending.citation } : {}),
    }, (sent) => {
      // A closing socket or failed write leaves the target for reconnect. A
      // late successful write must never consume a newer navigation intent.
      if (sent && this.pendingMessageFocus.get(pending.target.conversationId) === pending) {
        this.pendingMessageFocus.delete(pending.target.conversationId);
      }
    });
  }

  cursor(): RuntimeSyncCursor {
    return this.sequencer.cursor();
  }

  connect(
    socket: Socket,
    resumeRequest: RuntimeResumeRequest,
    hydration: RuntimeSyncHydration,
    authority: RuntimeClientAuthority = MAIN_RUNTIME_CLIENT_AUTHORITY,
  ): void {
    const resumedConversationIds = authority.kind === "detached-chat"
      ? [authority.conversationId]
      : resumeRequest.kind === "resume"
        ? [...resumeRequest.conversationIds]
        : [];
    const resumedOwners = authority.kind === "main" && resumeRequest.kind === "resume"
      ? resumeRequest.conversationOwners ?? RUNTIME_DETAIL_SUBSCRIPTION_OWNERS
      : RUNTIME_DETAIL_SUBSCRIPTION_OWNERS;
    const resumedConversationFor = (owner: RuntimeDetailSubscriptionOwner): string | null =>
      resumedConversationIds[resumedOwners.indexOf(owner)] ?? null;
    const subscription: RuntimeClientSubscription = {
      authority,
      explicitOwners: authority.kind === "main" && resumeRequest.kind === "resume"
        && resumeRequest.conversationOwners !== undefined,
      conversationIds: [...new Set(resumedConversationIds)],
      mountedConversations: mountedConversationsFor(resumedConversationFor),
    };
    const replay = resumeRequest.kind === "resume"
      ? this.sequencer.replay(
          resumeRequest.runtimeGeneration,
          resumeRequest.afterSequence,
          subscription,
        )
      : null;

    // Flush live state before owning a fresh socket. Existing clients receive
    // any final transient suffix, while the new client receives that same
    // suffix exactly once through its durable snapshot.
    if (replay?.kind !== "replay") {
      hydration.beforeFreshSnapshot?.();
    }
    // Own the socket before the first frame is sent. A synchronous close or
    // response to server.welcome must observe an already registered client.
    this.clients.set(socket, subscription);
    if (replay?.kind === "replay") {
      this.send(socket, {
        type: "runtime.resumed",
        protocolVersion: PROTOCOL_VERSION,
        sync: replay.cursor,
      });
      for (const frame of replay.frames) {
        this.send(socket, frame.type === "runtime.event"
          ? projectRuntimeFrameForAuthority(
              frame,
              subscription,
              authority,
              this.watcherLink,
              this.detachedChatRecords,
            )
          : frame);
      }
    } else {
      const sync = this.sequencer.cursor();
      const snapshot = hydration.snapshot(sync);
      this.send(socket, {
        type: "server.welcome",
        protocolVersion: PROTOCOL_VERSION,
        snapshot: authority.kind === "detached-chat"
          ? projectDetachedChatSnapshot(snapshot, authority.conversationId, this.detachedChatRecords)
          : snapshot,
        sync,
      });
      for (const request of hydration.approvals) {
        if (
          authority.kind === "detached-chat"
          && request.conversationId !== authority.conversationId
        ) continue;
        this.send(socket, { type: "agent.approval.requested", request });
      }
      for (const request of hydration.inputs) {
        if (
          authority.kind === "detached-chat"
          && request.conversationId !== authority.conversationId
        ) continue;
        this.send(socket, {
          type: "agent.input.requested",
          request: authority.kind === "detached-chat"
            ? projectDetachedChatInputRequest(
                request,
                authority.conversationId,
              )
            : request,
        });
      }
      for (const message of hydration.secretRequests) {
        if (
          authority.kind === "detached-chat"
          && message.conversationId !== authority.conversationId
        ) continue;
        this.send(socket, { type: "conversation.message.persisted", message });
      }
      for (const plan of hydration.plans) {
        if (
          authority.kind === "detached-chat"
          && plan.conversationId !== authority.conversationId
        ) continue;
        this.send(socket, { type: "agent.plan.updated", plan });
      }
    }

    this.send(socket, {
      type: "runtime.sync.completed",
      sync: this.sequencer.cursor(),
    });
    if (authority.kind === "detached-chat" && this.clients.has(socket)) {
      const pending = this.pendingMessageFocus.get(authority.conversationId);
      if (pending && pending.expires > Date.now()) {
        this.sendMessageFocus(socket, pending);
      } else {
        this.pendingMessageFocus.delete(authority.conversationId);
      }
    }
    for (const listener of this.connectionListeners) listener();
  }

  setConversationSubscription(
    socket: Socket,
    owner: RuntimeDetailSubscriptionOwner,
    conversationId: string | null,
  ): void {
    const subscription = this.clients.get(socket);
    if (!subscription) return;
    if (subscription.authority.kind === "detached-chat") {
      const owned = subscription.authority.conversationId;
      subscription.mountedConversations = mountedConversationsFor((paneOwner) =>
        paneOwner === "primary" ? owned : null);
      subscription.conversationIds = [
        subscription.authority.conversationId,
      ];
      return;
    }
    subscription.explicitOwners = true;
    mountConversation(subscription, owner, conversationId);
  }

  /**
   * Keeps detail.load compatible with older renderers and direct protocol
   * clients. Explicit pane ownership remains authoritative; an unowned load
   * fills an empty slot or replaces only the secondary slot, so it can never
   * evict the visible primary conversation.
   */
  ensureConversationSubscription(
    socket: Socket,
    conversationId: string,
  ): void {
    const subscription = this.clients.get(socket);
    if (
      !subscription
      || subscription.authority.kind === "detached-chat"
      || subscription.explicitOwners
      || subscription.conversationIds.includes(conversationId)
    ) return;
    const owner = subscription.mountedConversations.primary === null
      ? "primary"
      : "secondary";
    mountConversation(subscription, owner, conversationId);
  }

  disconnect(socket: Socket): void {
    this.clients.delete(socket);
  }

  broadcast(event: RuntimeMutationEvent): void {
    const wire = runtimeWireEvent(event);
    this.broadcastCommitted(() => wire);
  }

  broadcastSnapshot(snapshot: (sync: RuntimeSyncCursor) => AppSnapshot): void {
    this.broadcastCommitted((sync) => ({
      type: "snapshot.updated",
      snapshot: snapshot(sync),
    }));
  }

  terminateAll(terminate: (socket: Socket) => void): void {
    for (const socket of this.clients.keys()) terminate(socket);
    this.clients.clear();
  }

  private broadcastCommitted(
    createEvent: (sync: RuntimeSyncCursor) => RuntimeMutationEvent,
  ): void {
    const committed = this.sequencer.commit(createEvent);
    if (this.clients.size === 0) return;
    if (this.clients.size === 1) {
      for (const [socket, subscription] of this.clients) {
        const frame = projectRuntimeFrameForAuthority(
          committed.event,
          subscription,
          subscription.authority,
          this.watcherLink,
          this.detachedChatRecords,
        );
        this.send(
          socket,
          frame === committed.event ? committed : new SerializedRuntimeEvent(frame),
        );
      }
      return;
    }
    const payloads = new Map<RuntimeSequencedFrame, SerializedRuntimeEvent>([
      [committed.event, committed],
    ]);
    for (const [socket, subscription] of this.clients) {
      const frame = projectRuntimeFrameForAuthority(
        committed.event,
        subscription,
        subscription.authority,
        this.watcherLink,
        this.detachedChatRecords,
      );
      const payload = payloads.get(frame) ?? new SerializedRuntimeEvent(frame);
      payloads.set(frame, payload);
      this.send(socket, payload);
    }
  }
}
