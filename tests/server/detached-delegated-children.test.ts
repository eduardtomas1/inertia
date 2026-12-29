import { describe, expect, it } from "vitest";

import type { AppSnapshot, ClientCommand, RuntimeSequencedFrame } from "../../src/shared/contracts";
import { defaultSettings } from "../../src/shared/contracts/app";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { providerNativeModelSelection } from "../../src/shared/model-routing";
import {
  projectDetachedChatSnapshot,
  projectRuntimeFrameForAuthority,
} from "../../src/server/runtime/detached-chat-runtime-projection";
import {
  detachedChatCommandRejection,
  type DetachedChatRuntimePolicyResources,
} from "../../src/server/runtime/detached-chat-runtime-policy";
import type { RuntimeClientAuthority } from "../../src/server/runtime/runtime-client-authority";

const PARENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHILD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GRANDCHILD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OTHER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const OTHER_CHILD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";

const authority: RuntimeClientAuthority = { kind: "detached-chat", conversationId: PARENT, clientId: "window-1" };
const sync = { runtimeGeneration: "33333333-3333-4333-8333-333333333333", latestSequence: 1 };

type Shell = AppSnapshot["conversations"][number];

const SECRETS = ["https://internal-endpoint.invalid/v1", "a".repeat(64), "gpt-5-secret-identity", "Internal child failure stderr",
  "run-child-secret", "turn-child-secret", "fast-mode-secret"];

function latestTurn(): NonNullable<Shell["latestTurn"]> {
  const modelSelection = { ...providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5" }), providerOptions: { fastMode: "fast-mode-secret" } };
  return {
    id: "turn-child-secret", runId: "run-child-secret", status: "failed",
    runState: { phase: "settled", outcome: "failed" } as never,
    providerId: "codex", harnessId: modelSelection.harnessId, backendProfileId: modelSelection.backendProfileId, modelSelection,
    continuationIdentity: {
      harnessId: modelSelection.harnessId, backendProfileId: modelSelection.backendProfileId,
      backendConfigurationRevision: modelSelection.backendConfigurationRevision,
      modelIdentity: "gpt-5-secret-identity", endpointIdentity: "https://internal-endpoint.invalid/v1",
      providerCompatibilityToken: "a".repeat(64),
    },
    model: "gpt-5", reasoningEffort: "", requestedAt: "2026-01-01T00:00:00.000Z", startedAt: "2026-01-01T00:00:01.000Z",
    completedAt: "2026-01-01T00:13:00.000Z", terminalReason: "Internal child failure stderr", updatedAt: "2026-01-01T00:13:00.000Z",
  };
}

function shell(id: string, title: string, parentConversationId?: string): Shell {
  const modelSelection = providerNativeModelSelection({ providerId: "codex", modelId: "gpt-5" });
  return {
    id, projectId: PROJECT, title, providerId: "codex", modelSelection,
    continuationIdentity: null, model: "gpt-5", reasoningEffort: "", interactionMode: "build",
    accessMode: "supervised", status: "running", attentionKind: null, branch: "feature/cache", worktreePath: `/worktrees/${id}`,
    providerSessionId: `session-${id}`, archivedAt: null, settledAt: null, completedAt: null, lastViewedAt: null,
    pinnedAt: null, snoozedUntil: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    latestTurn: parentConversationId ? latestTurn() : null, pendingApproval: true, pendingInput: false,
    ...(parentConversationId ? {
      delegatedFrom: { parentConversationId }, pullRequestFollow: { repositoryPath: "child-only-checkout" },
    } : {}),
  } as unknown as Shell;
}

function snapshot(): AppSnapshot {
  return {
    projects: [{ id: PROJECT, name: "Studio", path: "/studio" }] as AppSnapshot["projects"],
    conversations: [
      shell(PARENT, "Coordinate the release"),
      shell(CHILD, "Delegated cache probe", PARENT),
      shell(GRANDCHILD, "Delegated grandchild", CHILD),
      shell(OTHER, "Another chat"),
      shell(OTHER_CHILD, "Another chat's child", OTHER),
    ],
    runs: [
      { id: "run-parent", conversationId: PARENT, projectId: PROJECT },
      { id: "run-child", conversationId: CHILD, projectId: PROJECT },
    ] as AppSnapshot["runs"],
    providers: [],
    settings: defaultSettings,
    activeProjectId: PROJECT,
    activeConversationId: OTHER,
  };
}

function shellFrame(conversation: Shell): RuntimeSequencedFrame & { type: "runtime.event" } {
  return {
    type: "runtime.event", sync, scope: { kind: "shell" },
    event: { type: "conversation.shell.updated", conversation, runs: [{ id: "run-child", conversationId: conversation.id }] as never },
  };
}

function resources(): DetachedChatRuntimePolicyResources {
  const current = snapshot();
  return {
    snapshot: () => current,
    subagentConversationId: () => null,
    checkpointConversationId: () => null,
    turnConversationId: () => null,
    savedAnswerConversationId: () => null,
    duoLaunchConversationIds: () => null,
  } as unknown as DetachedChatRuntimePolicyResources;
}

describe("detached parent windows and their delegated children", () => {
  it("lists the owned chat's direct children as metadata only", () => {
    const projected = projectDetachedChatSnapshot(snapshot(), PARENT);
    expect(projected.conversations.map(({ id }) => id)).toEqual([PARENT, CHILD]);
    const child = projected.conversations[1]!;
    expect(child).not.toHaveProperty("pullRequestFollow");
    expect(child).toMatchObject({
      id: CHILD, title: "Delegated cache probe", status: "running", pendingApproval: true,
      delegatedFrom: { parentConversationId: PARENT },
      providerSessionId: null, continuationIdentity: null, worktreePath: null,
    });
    expect(projected.conversations[0]).toMatchObject({ providerSessionId: `session-${PARENT}` });
    expect(projected.runs.map(({ id }) => id)).toEqual(["run-parent"]);
    expect(projected.activeConversationId).toBe(PARENT);
    expect(JSON.stringify(projected)).not.toContain(GRANDCHILD);
    expect(JSON.stringify(projected)).not.toContain(OTHER_CHILD);
    expect(JSON.stringify(projected)).not.toContain(`session-${CHILD}`);
    for (const secret of SECRETS) expect(JSON.stringify(projected), secret).not.toContain(secret);
    expect(child.latestTurn).toMatchObject({ status: "failed", startedAt: "2026-01-01T00:00:01.000Z",
      completedAt: "2026-01-01T00:13:00.000Z", providerId: "codex", model: "gpt-5", terminalReason: null,
      modelSelection: { modelId: "gpt-5" } });
    expect(() => parseServerEvent({ type: "conversation.shell.updated", conversation: child, runs: [] })).not.toThrow();
  });

  it("never lists a malformed self-parented or cross-project row", () => {
    const current = snapshot();
    current.conversations.push({ ...shell(OTHER_CHILD, "Self parented", PARENT), id: PARENT } as Shell);
    current.conversations.push({ ...shell("ffffffff-ffff-4fff-8fff-ffffffffffff", "Other project child", PARENT), projectId: "other-project" });
    expect(projectDetachedChatSnapshot(current, PARENT).conversations.map(({ id }) => id)).toEqual([PARENT, CHILD]);
  });

  it("forwards live shell updates of direct children only, without their runs", () => {
    const records = { conversation: (id: string) => snapshot().conversations.find((entry) => entry.id === id) ?? null, project: () => null };
    const frame = (conversation: Shell) =>
      projectRuntimeFrameForAuthority(shellFrame(conversation), { conversationIds: [PARENT] }, authority, undefined, records);
    const live = frame(shell(CHILD, "Renamed probe", PARENT));
    for (const secret of SECRETS) expect(JSON.stringify(live), secret).not.toContain(secret);
    expect(live).toMatchObject({
      type: "runtime.event",
      event: { type: "conversation.shell.updated", runs: [],
        conversation: { id: CHILD, title: "Renamed probe", providerSessionId: null, worktreePath: null, continuationIdentity: null } },
    });
    expect(frame(shell(GRANDCHILD, "Grandchild", CHILD))).toEqual({ type: "runtime.cursor", sync });
    expect(frame(shell(OTHER_CHILD, "Other child", OTHER))).toEqual({ type: "runtime.cursor", sync });
    expect(frame(shell(CHILD, "No longer delegated"))).toEqual({ type: "runtime.cursor", sync });
    expect(frame({ ...shell(CHILD, "Other project child", PARENT), projectId: "other-project" })).toEqual({ type: "runtime.cursor", sync });
    expect(projectRuntimeFrameForAuthority(shellFrame(shell(CHILD, "Unverifiable parent", PARENT)), { conversationIds: [PARENT] }, authority))
      .toEqual({ type: "runtime.cursor", sync });
    expect(projectRuntimeFrameForAuthority({
      type: "runtime.event", sync, scope: { kind: "conversation-detail", conversationId: CHILD },
      event: { type: "agent.text", conversationId: CHILD, runId: "run", turnId: "turn", text: "child stream" },
    }, { conversationIds: [PARENT] }, authority)).toEqual({ type: "runtime.cursor", sync });
  });

  it("keeps refusing every command, detail read, subscription and send aimed at a listed child", () => {
    const commands: ClientCommand[] = [
      { type: "conversation.detail.load", requestId: REQUEST, payload: { conversationId: CHILD } },
      { type: "conversation.detail.load", requestId: REQUEST, payload: { conversationId: CHILD, subscribe: false } },
      { type: "conversation.detail.subscription", requestId: REQUEST, payload: { owner: "primary", conversationId: CHILD } },
      { type: "conversation.detail.subscription", requestId: REQUEST, payload: { owner: "primary-agent", conversationId: CHILD } },
      { type: "message.send", requestId: REQUEST, payload: { conversationId: CHILD, content: "hi", attachments: [], activate: false } },
      { type: "agent.stop", requestId: REQUEST, payload: { conversationId: CHILD } },
      { type: "conversation.select", requestId: REQUEST, payload: { conversationId: CHILD } },
      { type: "conversation.archive", requestId: REQUEST, payload: { conversationId: CHILD } },
    ];
    for (const command of commands) {
      expect(detachedChatCommandRejection(authority, command, resources()), command.type).not.toBeNull();
      expect(detachedChatCommandRejection({ kind: "main" }, command, resources()), command.type).toBeNull();
    }
    expect(detachedChatCommandRejection(authority,
      { type: "conversation.detail.load", requestId: REQUEST, payload: { conversationId: PARENT } }, resources())).toBeNull();
  });
});
