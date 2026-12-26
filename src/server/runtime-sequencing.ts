import { randomUUID, timingSafeEqual } from "node:crypto";

import type {
  RuntimeEventScope,
  RuntimeMutationEvent,
  RuntimeSequencedFrame,
  RuntimeSyncCursor,
} from "../shared/contracts";
import { SerializedRuntimeEvent } from "./serialized-runtime-event";
import {
  RUNTIME_DETAIL_SUBSCRIPTION_OWNERS,
  type RuntimeDetailSubscriptionOwner,
} from "../shared/runtime-detail-subscriptions";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const DEFAULT_MAX_REPLAY_EVENTS = 2_048;
const DEFAULT_MAX_REPLAY_BYTES = 4 * 1024 * 1024;

export interface RuntimeDetailSubscription {
  conversationIds: string[];
}

export type RuntimeResumeRequest =
  | { kind: "none" }
  | {
      kind: "resume";
      runtimeGeneration: string;
      afterSequence: number;
      conversationIds: string[];
      /** Paired with IDs; omitted only by older renderers. */
      conversationOwners?: RuntimeDetailSubscriptionOwner[];
    }
  | { kind: "invalid" };

type RuntimeReplay =
  | {
      kind: "replay";
      cursor: RuntimeSyncCursor;
      frames: RuntimeSequencedFrame[];
    }
  | {
      kind: "refresh";
      cursor: RuntimeSyncCursor;
      reason: "generation-mismatch" | "cursor-ahead" | "cursor-too-old";
    };

interface RetainedRuntimeEvent {
  serialized: SerializedRuntimeEvent<Extract<RuntimeSequencedFrame, { type: "runtime.event" }>>;
  bytes: number;
}

type ConversationRuntimeMutationEvent = Exclude<
  RuntimeMutationEvent,
  | { type: "snapshot.updated" }
  | { type: "conversation.shell.updated" }
  | { type: "todos.updated" }
  | { type: "scheduled-tasks.changed" }
  | { type: "library.updated" }
  | { type: "workspace.git.invalidated" }
  | { type: "provider.maintenance.updated" }
  | { type: "provider.maintenance.operation" }
  | { type: "watcher.link.updated" }
  | { type: "watcher.link.removed" }
  | { type: "watcher.live" }
>;

function detailConversationId(event: ConversationRuntimeMutationEvent): string {
  switch (event.type) {
    case "conversation.detail.invalidated":
      return event.conversationId;
    case "conversation.message.persisted":
      return event.message.conversationId;
    case "agent.usage":
      return event.usage.conversationId;
    case "agent.commentary.persisted":
      return event.message.conversationId;
    case "agent.activity":
      return event.activity.conversationId;
    case "agent.subagent.updated":
      return event.trace.conversationId;
    case "agent.approval.requested":
      return event.request.conversationId;
    case "agent.input.requested":
      return event.request.conversationId;
    case "agent.plan.updated":
      return event.plan.conversationId;
    case "agent.goal.updated":
      return event.goal.conversationId;
    default:
      return event.conversationId;
  }
}

export function runtimeMutationScope(event: RuntimeMutationEvent): RuntimeEventScope {
  switch (event.type) {
    case "snapshot.updated":
    case "conversation.shell.updated":
    case "todos.updated":
    case "scheduled-tasks.changed":
    case "library.updated":
    case "workspace.git.invalidated":
    case "provider.maintenance.updated":
    case "provider.maintenance.operation":
    case "watcher.link.updated":
    case "watcher.link.removed":
    case "watcher.live":
      return { kind: "shell" };
    default:
      return {
        kind: "conversation-detail",
        conversationId: detailConversationId(event),
      };
  }
}

const cursorFrames = new WeakMap<
  Extract<RuntimeSequencedFrame, { type: "runtime.event" }>,
  Extract<RuntimeSequencedFrame, { type: "runtime.cursor" }>
>();

export function runtimeCursorFrame(
  frame: Extract<RuntimeSequencedFrame, { type: "runtime.event" }>,
): Extract<RuntimeSequencedFrame, { type: "runtime.cursor" }> {
  let cursor = cursorFrames.get(frame);
  if (!cursor) {
    cursor = { type: "runtime.cursor", sync: frame.sync };
    cursorFrames.set(frame, cursor);
  }
  return cursor;
}

export function projectRuntimeFrame(
  frame: Extract<RuntimeSequencedFrame, { type: "runtime.event" }>,
  subscription: RuntimeDetailSubscription,
): RuntimeSequencedFrame {
  // Main windows hydrate all pending interactions on connect. Keep that same
  // inbox live while their owning chats are unmounted (including resolutions).
  // Preserve the detail scope so detached authority still filters foreign chats.
  const interaction = frame.event.type === "agent.input.requested"
    || frame.event.type === "agent.input.resolved"
    || frame.event.type === "agent.approval.requested"
    || frame.event.type === "agent.approval.resolved"
    || (frame.event.type === "conversation.message.persisted" && frame.event.message.secretRequest !== undefined);
  if (
    frame.scope.kind === "conversation-detail"
    && !interaction
    && !subscription.conversationIds.includes(frame.scope.conversationId)
  ) {
    return runtimeCursorFrame(frame);
  }
  return frame;
}

/**
 * Small in-memory replay log for renderer synchronization. It is intentionally
 * not an event store: durable application state remains in SQLite, and an
 * unavailable cursor always falls back to authoritative shell/detail reads.
 */
export class RuntimeSequencer {
  readonly runtimeGeneration: string;
  private readonly maxReplayEvents: number;
  private readonly maxReplayBytes: number;
  private latestSequence = 0;
  private replayFloor = 0;
  private retainedBytes = 0;
  private retained: Array<RetainedRuntimeEvent | undefined> = [];
  private retainedHead = 0;
  private retainedCount = 0;

  constructor(options: {
    runtimeGeneration?: string;
    maxReplayEvents?: number;
    maxReplayBytes?: number;
  } = {}) {
    this.runtimeGeneration = options.runtimeGeneration ?? randomUUID();
    this.maxReplayEvents = Math.max(1, Math.trunc(options.maxReplayEvents ?? DEFAULT_MAX_REPLAY_EVENTS));
    this.maxReplayBytes = Math.max(1, Math.trunc(options.maxReplayBytes ?? DEFAULT_MAX_REPLAY_BYTES));
  }

  cursor(): RuntimeSyncCursor {
    return {
      runtimeGeneration: this.runtimeGeneration,
      latestSequence: this.latestSequence,
    };
  }

  commit(
    createEvent: (cursor: RuntimeSyncCursor) => RuntimeMutationEvent,
  ): SerializedRuntimeEvent<Extract<RuntimeSequencedFrame, { type: "runtime.event" }>> {
    const sequence = this.latestSequence + 1;
    if (!Number.isSafeInteger(sequence)) {
      throw new Error("The runtime event sequence is exhausted.");
    }
    const sync = {
      runtimeGeneration: this.runtimeGeneration,
      latestSequence: sequence,
    };
    const event = createEvent(sync);
    const frame: Extract<RuntimeSequencedFrame, { type: "runtime.event" }> = {
      type: "runtime.event",
      sync,
      scope: runtimeMutationScope(event),
      event,
    };
    const serialized = new SerializedRuntimeEvent(frame);
    this.latestSequence = sequence;
    this.retain(serialized);
    return serialized;
  }

  replay(
    runtimeGeneration: string,
    afterSequence: number,
    subscription: RuntimeDetailSubscription,
  ): RuntimeReplay {
    const cursor = this.cursor();
    if (runtimeGeneration !== this.runtimeGeneration) {
      return { kind: "refresh", cursor, reason: "generation-mismatch" };
    }
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0 || afterSequence > this.latestSequence) {
      return { kind: "refresh", cursor, reason: "cursor-ahead" };
    }
    if (afterSequence < this.replayFloor) {
      return { kind: "refresh", cursor, reason: "cursor-too-old" };
    }
    const frames: RuntimeSequencedFrame[] = [];
    const capacity = this.retained.length;
    if (this.retainedCount > 0 && capacity > 0) {
      const firstSeq = this.retained[this.retainedHead]!.serialized.event.sync.latestSequence;
      const startOffset = Math.max(0, afterSequence + 1 - firstSeq);
      for (let i = startOffset; i < this.retainedCount; i += 1) {
        const entry = this.retained[(this.retainedHead + i) % capacity];
        if (!entry) continue;
        const frame = entry.serialized.event;
        if (frame.sync.latestSequence > afterSequence) {
          frames.push(projectRuntimeFrame(frame, subscription));
        }
      }
    }
    return {
      kind: "replay",
      cursor,
      frames,
    };
  }

  private clearRetained(): void {
    this.retained = [];
    this.retainedHead = 0;
    this.retainedCount = 0;
    this.retainedBytes = 0;
  }

  private pushRetained(entry: RetainedRuntimeEvent): void {
    const capacity = this.retained.length;
    if (this.retainedCount === capacity) {
      const nextCapacity = Math.min(
        this.maxReplayEvents,
        Math.max(16, capacity * 2),
      );
      if (nextCapacity > capacity) {
        const next = Array.from<RetainedRuntimeEvent | undefined>({ length: nextCapacity });
        for (let i = 0; i < this.retainedCount; i += 1) {
          next[i] = this.retained[(this.retainedHead + i) % capacity];
        }
        this.retained = next;
        this.retainedHead = 0;
      }
    }
    const ringCapacity = this.retained.length;
    const tail = (this.retainedHead + this.retainedCount) % ringCapacity;
    this.retained[tail] = entry;
    this.retainedCount += 1;
  }

  private shiftRetained(): RetainedRuntimeEvent | undefined {
    if (this.retainedCount === 0) return undefined;
    const entry = this.retained[this.retainedHead];
    this.retained[this.retainedHead] = undefined;
    this.retainedHead = (this.retainedHead + 1) % this.retained.length;
    this.retainedCount -= 1;
    return entry;
  }

  private retain(
    serialized: SerializedRuntimeEvent<Extract<RuntimeSequencedFrame, { type: "runtime.event" }>>,
  ): void {
    const frame = serialized.event;
    if (frame.event.type === "snapshot.updated") {
      // A shell snapshot is authoritative but highly redundant. Retaining
      // several multi-conversation snapshots wastes memory and makes resumed
      // renderers parse stale states in sequence. Missing one now forces the
      // existing fresh-hydration path instead.
      this.replayFloor = frame.sync.latestSequence;
      this.clearRetained();
      return;
    }
    const { bytes } = serialized.encode();
    if (bytes > this.maxReplayBytes) {
      this.replayFloor = frame.sync.latestSequence;
      this.clearRetained();
      return;
    }
    while (
      this.retainedCount >= this.maxReplayEvents
      || (this.retainedCount > 0 && this.retainedBytes + bytes > this.maxReplayBytes)
    ) {
      const removed = this.shiftRetained();
      if (!removed) break;
      this.retainedBytes -= removed.bytes;
      this.replayFloor = removed.serialized.event.sync.latestSequence;
    }
    this.pushRetained({ serialized, bytes });
    this.retainedBytes += bytes;
  }
}

function sameRuntimePath(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return actualBytes.length === expectedBytes.length
    && timingSafeEqual(actualBytes, expectedBytes);
}

export function parseRuntimeResumeRequest(
  requestUrl: string | undefined,
  expectedPath: string,
): RuntimeResumeRequest {
  if (!requestUrl) return { kind: "invalid" };
  let url: URL;
  try {
    url = new URL(requestUrl, "http://runtime.invalid");
  } catch {
    return { kind: "invalid" };
  }
  if (!sameRuntimePath(url.pathname, expectedPath)) return { kind: "invalid" };
  const keys = [...url.searchParams.keys()];
  if (keys.length === 0) return { kind: "none" };
  if (
    keys.some((key) =>
      key !== "runtimeGeneration"
      && key !== "afterSequence"
      && key !== "conversationId"
      && key !== "conversationOwner")
    || url.searchParams.getAll("runtimeGeneration").length !== 1
    || url.searchParams.getAll("afterSequence").length !== 1
    || url.searchParams.getAll("conversationId").length > RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.length
  ) {
    return { kind: "invalid" };
  }
  const runtimeGeneration = url.searchParams.get("runtimeGeneration");
  const rawSequence = url.searchParams.get("afterSequence");
  const conversationIds = url.searchParams.getAll("conversationId");
  const conversationOwners = url.searchParams.getAll("conversationOwner");
  const hasOwners = conversationOwners.length > 0;
  const knownOwner = (owner: string): owner is RuntimeDetailSubscriptionOwner =>
    RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.some((known) => known === owner);
  if (hasOwners && (
    conversationOwners.length !== conversationIds.length
    || !conversationOwners.every(knownOwner)
    || new Set(conversationOwners).size !== conversationOwners.length
  )) return { kind: "invalid" };
  if (
    !runtimeGeneration
    || !UUID_PATTERN.test(runtimeGeneration)
    || !rawSequence
    || !/^(?:0|[1-9]\d*)$/u.test(rawSequence)
    || conversationIds.some((conversationId) =>
      !UUID_PATTERN.test(conversationId))
    || (!hasOwners && new Set(conversationIds).size !== conversationIds.length)
  ) {
    return { kind: "invalid" };
  }
  const afterSequence = Number(rawSequence);
  if (!Number.isSafeInteger(afterSequence)) return { kind: "invalid" };
  return {
    kind: "resume",
    runtimeGeneration,
    afterSequence,
    conversationIds,
    ...(hasOwners ? { conversationOwners: conversationOwners.filter(knownOwner) } : {}),
  };
}
