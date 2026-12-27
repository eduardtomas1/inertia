import { describe, expect, it } from "vitest";
import type { AppSnapshot, ClientCommand, ServerEvent } from "../../src/shared/contracts";
import { clientCommandSchema } from "../../src/shared/contracts";
import { parseRuntimeResumeRequest, RuntimeSequencer } from "../../src/server/runtime-sequencing";
import { RuntimeSyncHub } from "../../src/server/runtime/runtime-sync-hub";
import { SerializedRuntimeEvent } from "../../src/server/serialized-runtime-event";
import {
  detachedChatCommandRejection,
  type DetachedChatRuntimePolicyResources,
} from "../../src/server/runtime/detached-chat-runtime-policy";
import { RuntimeDetailSubscriptions, runtimeResumeUrl } from "../../src/renderer/src/utils/runtimeSequencing";
import {
  companionDetailSubscriptionOwner,
  isCompanionDetailSubscriptionOwner,
  MAX_RUNTIME_DETAIL_SUBSCRIPTIONS,
  RUNTIME_DETAIL_SUBSCRIPTION_OWNERS,
  RUNTIME_PANE_DETAIL_SUBSCRIPTION_OWNERS,
  type RuntimeDetailSubscriptionOwner,
} from "../../src/shared/runtime-detail-subscriptions";

const GENERATION = "11111111-1111-4111-8111-111111111111";
const IDS = [
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  "ffffffff-ffff-4fff-8fff-ffffffffffff",
  "12121212-1212-4212-8212-121212121212",
  "34343434-3434-4434-8434-343434343434",
] as const;

function snapshot(sync: AppSnapshot["sync"]): AppSnapshot {
  return {
    projects: [], conversations: [], runs: [], providers: [], backendProfiles: [], backendDefaults: [],
    settings: {} as AppSnapshot["settings"], activeProjectId: null, activeConversationId: null, sync,
  };
}

function fixture() {
  const events = new Map<string, ServerEvent[]>();
  const hub = new RuntimeSyncHub<string>((socket, event, onSent) => {
    const current = events.get(socket) ?? [];
    current.push(event instanceof SerializedRuntimeEvent ? event.event : event);
    events.set(socket, current);
    onSent?.(true);
  }, new RuntimeSequencer({ runtimeGeneration: GENERATION }));
  const hydration = { snapshot, approvals: [], inputs: [], secretRequests: [], plans: [] };
  const publish = (socket: string, ids: readonly string[]) => {
    events.get(socket)!.length = 0;
    for (const conversationId of ids) {
      hub.broadcast({ type: "agent.text", conversationId, runId: "run", turnId: "turn", text: conversationId });
    }
    return events.get(socket)!.map((event) => event.type);
  };
  return { events, hub, hydration, publish };
}

function subscribe(owner: string, conversationId: string | null) {
  const command = clientCommandSchema.parse({
    requestId: crypto.randomUUID(),
    type: "conversation.detail.subscription",
    payload: { owner, conversationId },
  });
  if (command.type !== "conversation.detail.subscription") throw new Error("Unexpected command.");
  return command.payload;
}

describe("companion detail subscription owners", () => {
  it("names one companion owner after each pane owner", () => {
    expect(RUNTIME_DETAIL_SUBSCRIPTION_OWNERS).toEqual([
      "primary", "secondary", "tertiary", "quaternary",
      "primary-agent", "secondary-agent", "tertiary-agent", "quaternary-agent",
    ]);
    expect(MAX_RUNTIME_DETAIL_SUBSCRIPTIONS).toBe(8);
    expect(RUNTIME_PANE_DETAIL_SUBSCRIPTION_OWNERS.map(companionDetailSubscriptionOwner))
      .toEqual(["primary-agent", "secondary-agent", "tertiary-agent", "quaternary-agent"]);
    expect(RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.filter(isCompanionDetailSubscriptionOwner))
      .toEqual(["primary-agent", "secondary-agent", "tertiary-agent", "quaternary-agent"]);
  });

  it("streams four panes and four companion child tabs independently on one socket", () => {
    const runtime = fixture();
    runtime.hub.connect("main", { kind: "none" }, runtime.hydration);
    for (const [index, owner] of RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.entries()) {
      const payload = subscribe(owner, IDS[index]!);
      runtime.hub.setConversationSubscription("main", payload.owner, payload.conversationId);
    }
    expect(runtime.publish("main", IDS)).toEqual(Array(8).fill("runtime.event"));
    const release = subscribe("primary-agent", null);
    runtime.hub.setConversationSubscription("main", release.owner, release.conversationId);
    expect(runtime.publish("main", IDS)).toEqual([
      "runtime.event", "runtime.event", "runtime.event", "runtime.event",
      "runtime.cursor", "runtime.event", "runtime.event", "runtime.event",
    ]);
    runtime.hub.setConversationSubscription("main", "primary", null);
    expect(runtime.publish("main", IDS.slice(0, 2))).toEqual(["runtime.cursor", "runtime.event"]);
  });

  it("switches a companion tab to another child without touching the pane it belongs to", () => {
    const runtime = fixture();
    const [parent, firstChild, secondChild] = IDS;
    runtime.hub.connect("main", { kind: "none" }, runtime.hydration);
    runtime.hub.setConversationSubscription("main", "primary", parent);
    runtime.hub.setConversationSubscription("main", "primary-agent", firstChild);
    runtime.hub.setConversationSubscription("main", "primary-agent", secondChild);
    expect(runtime.publish("main", [parent, firstChild, secondChild]))
      .toEqual(["runtime.event", "runtime.cursor", "runtime.event"]);
  });

  it("keeps a child that is open both as a companion tab and as a pane until both release it", () => {
    const runtime = fixture();
    const [parent, child] = IDS;
    runtime.hub.connect("main", { kind: "none" }, runtime.hydration);
    runtime.hub.setConversationSubscription("main", "primary", parent);
    runtime.hub.setConversationSubscription("main", "secondary", child);
    runtime.hub.setConversationSubscription("main", "primary-agent", child);
    runtime.hub.setConversationSubscription("main", "secondary", null);
    expect(runtime.publish("main", [child])).toEqual(["runtime.event"]);
    runtime.hub.setConversationSubscription("main", "primary-agent", null);
    expect(runtime.publish("main", [child])).toEqual(["runtime.cursor"]);
  });

  it("does not let a legacy detail load evict the secondary pane when a companion already owns the child", () => {
    const runtime = fixture();
    const [parent, split, child] = IDS;
    runtime.hub.connect("main", { kind: "none" }, runtime.hydration);
    runtime.hub.setConversationSubscription("main", "primary", parent);
    runtime.hub.setConversationSubscription("main", "secondary", split);
    runtime.hub.setConversationSubscription("main", "primary-agent", child);
    runtime.hub.ensureConversationSubscription("main", child);
    expect(runtime.publish("main", [parent, split, child]))
      .toEqual(["runtime.event", "runtime.event", "runtime.event"]);
  });

  it("ignores a late detail load for a child tab that was switched while a split pane is open", () => {
    const runtime = fixture();
    const [parent, split, firstChild, secondChild] = IDS;
    runtime.hub.connect("main", { kind: "none" }, runtime.hydration);
    runtime.hub.setConversationSubscription("main", "primary", parent);
    runtime.hub.setConversationSubscription("main", "secondary", split);
    runtime.hub.setConversationSubscription("main", "primary-agent", firstChild);
    runtime.hub.setConversationSubscription("main", "primary-agent", secondChild);
    runtime.hub.ensureConversationSubscription("main", firstChild);
    expect(runtime.publish("main", [parent, split, firstChild, secondChild]))
      .toEqual(["runtime.event", "runtime.event", "runtime.cursor", "runtime.event"]);
  });

  it("does not resurrect a closed child tab when its detail load finishes late", () => {
    const runtime = fixture();
    const [parent, child] = IDS;
    runtime.hub.connect("main", { kind: "none" }, runtime.hydration);
    runtime.hub.setConversationSubscription("main", "primary", parent);
    runtime.hub.setConversationSubscription("main", "primary-agent", child);
    runtime.hub.setConversationSubscription("main", "primary-agent", null);
    runtime.hub.ensureConversationSubscription("main", child);
    expect(runtime.publish("main", [parent, child])).toEqual(["runtime.event", "runtime.cursor"]);
  });

  it("keeps explicit ownership after a resume that named its owners, and dedupes a conversation two owners share", () => {
    const runtime = fixture();
    const [parent, child, late] = IDS;
    runtime.hub.connect("main", {
      kind: "resume", runtimeGeneration: GENERATION, afterSequence: runtime.hub.cursor().latestSequence,
      conversationIds: [parent, child, child], conversationOwners: ["primary", "secondary", "primary-agent"],
    }, runtime.hydration);
    runtime.hub.ensureConversationSubscription("main", late);
    expect(runtime.publish("main", [parent, child, late])).toEqual(["runtime.event", "runtime.event", "runtime.cursor"]);
    expect(runtime.events.get("main")!.filter((event) => event.type === "runtime.event")).toHaveLength(2);
    runtime.hub.setConversationSubscription("main", "secondary", null);
    expect(runtime.publish("main", [child])).toEqual(["runtime.event"]);
    runtime.hub.setConversationSubscription("main", "primary-agent", null);
    expect(runtime.publish("main", [child])).toEqual(["runtime.cursor"]);
  });

  it("still fills empty slots for a client that never names an owner", () => {
    const runtime = fixture();
    const [first, second, third] = IDS;
    runtime.hub.connect("legacy", {
      kind: "resume", runtimeGeneration: GENERATION, afterSequence: runtime.hub.cursor().latestSequence,
      conversationIds: [first],
    }, runtime.hydration);
    runtime.hub.ensureConversationSubscription("legacy", second);
    runtime.hub.ensureConversationSubscription("legacy", third);
    expect(runtime.publish("legacy", [first, second, third])).toEqual(["runtime.event", "runtime.cursor", "runtime.event"]);
  });

  it("resumes all eight owners and replays each one", () => {
    const runtime = fixture();
    const subscriptions = new RuntimeDetailSubscriptions();
    for (const [index, owner] of RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.entries()) subscriptions.set(owner, IDS[index]!);
    const cursor = runtime.hub.cursor();
    for (const conversationId of IDS) {
      runtime.hub.broadcast({ type: "agent.text", conversationId, runId: "run", turnId: "turn", text: conversationId });
    }
    const url = new URL(runtimeResumeUrl("ws://127.0.0.1/runtime/token", cursor, subscriptions.mountedPanes()));
    expect(url.searchParams.getAll("conversationOwner")).toEqual([...RUNTIME_DETAIL_SUBSCRIPTION_OWNERS]);
    const resume = parseRuntimeResumeRequest(`${url.pathname}${url.search}`, url.pathname);
    expect(resume).toMatchObject({
      kind: "resume", conversationIds: [...IDS], conversationOwners: [...RUNTIME_DETAIL_SUBSCRIPTION_OWNERS],
    });
    runtime.hub.connect("main", resume, runtime.hydration);
    expect(runtime.events.get("main")!.filter((event) => event.type === "runtime.event")).toHaveLength(8);
    runtime.hub.setConversationSubscription("main", "quaternary-agent", null);
    expect(runtime.publish("main", IDS.slice(6))).toEqual(["runtime.event", "runtime.cursor"]);
  });

  it("rejects a resume URL with more than eight owned conversations or an unknown companion", () => {
    const base = `/runtime/token?runtimeGeneration=${GENERATION}&afterSequence=0`;
    const nine = [...IDS, "56565656-5656-4656-8656-565656565656"]
      .map((id) => `&conversationId=${id}`).join("");
    expect(parseRuntimeResumeRequest(`${base}${nine}`, "/runtime/token")).toEqual({ kind: "invalid" });
    expect(parseRuntimeResumeRequest(
      `${base}&conversationId=${IDS[0]}&conversationOwner=quinary-agent`, "/runtime/token",
    )).toEqual({ kind: "invalid" });
  });

  it("keeps detached chats on their own conversation and refuses companion owners", () => {
    const runtime = fixture();
    const [owned, other] = IDS;
    const authority = { kind: "detached-chat", conversationId: owned, clientId: "detached" } as const;
    runtime.hub.connect("detached", {
      kind: "resume", runtimeGeneration: GENERATION, afterSequence: 0,
      conversationIds: [other], conversationOwners: ["primary-agent"],
    }, runtime.hydration, authority);
    runtime.hub.setConversationSubscription("detached", "primary-agent", other);
    expect(runtime.publish("detached", [owned, other])).toEqual(["runtime.event", "runtime.cursor"]);
    const resources = {
      snapshot: () => snapshot({ runtimeGeneration: GENERATION, latestSequence: 0 }),
    } as unknown as DetachedChatRuntimePolicyResources;
    const command = (owner: RuntimeDetailSubscriptionOwner, conversationId: string | null): ClientCommand => ({
      type: "conversation.detail.subscription", requestId: crypto.randomUUID(), payload: { owner, conversationId },
    });
    expect(detachedChatCommandRejection(authority, command("primary", owned), resources)).toBeNull();
    for (const owner of RUNTIME_DETAIL_SUBSCRIPTION_OWNERS.filter(isCompanionDetailSubscriptionOwner)) {
      expect(detachedChatCommandRejection(authority, command(owner, owned), resources)).not.toBeNull();
      expect(detachedChatCommandRejection(authority, command(owner, null), resources)).not.toBeNull();
      expect(detachedChatCommandRejection({ kind: "main" }, command(owner, other), resources)).toBeNull();
    }
  });
});
