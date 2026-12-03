import { describe, expect, it } from "vitest";
import { canTransitionAgentTurnStatus, clientCommandSchema, isAgentTurnTerminalStatus, MAX_WORKSPACE_FILE_EDIT_BYTES, type ServerEvent } from "../src/shared/contracts";
import { AGENT_TURN_STATUSES } from "../src/shared/turn-lifecycle";
import { COLOR_THEME_IDS } from "../src/shared/contracts/app";
import { validAppearanceSettings } from "../src/shared/contracts/appearance-settings-schema";
import { serverEventSchema } from "../src/shared/contracts/server-event-schema";
import { providerNativeModelSelection } from "../src/shared/model-routing";

describe("agent turn contract", () => {
  it("defines the complete persisted lifecycle and terminal states", () => {
    expect(AGENT_TURN_STATUSES).toEqual([
      "queued",
      "starting",
      "running",
      "waiting-for-approval",
      "waiting-for-input",
      "completed",
      "failed",
      "cancelled",
      "interrupted",
    ]);
    for (const status of AGENT_TURN_STATUSES) {
      expect(isAgentTurnTerminalStatus(status)).toBe(
        ["completed", "failed", "cancelled", "interrupted"].includes(status),
      );
    }
  });

  it("allows forward and idempotent lifecycle writes but never replaces a terminal outcome", () => {
    expect(canTransitionAgentTurnStatus("queued", "starting")).toBe(true);
    expect(canTransitionAgentTurnStatus("queued", "running")).toBe(true);
    expect(canTransitionAgentTurnStatus("running", "waiting-for-approval")).toBe(true);
    expect(canTransitionAgentTurnStatus("waiting-for-approval", "waiting-for-input")).toBe(true);
    expect(canTransitionAgentTurnStatus("waiting-for-input", "running")).toBe(true);
    expect(canTransitionAgentTurnStatus("running", "completed")).toBe(true);
    expect(canTransitionAgentTurnStatus("completed", "completed")).toBe(true);
    expect(canTransitionAgentTurnStatus("completed", "running")).toBe(false);
    expect(canTransitionAgentTurnStatus("failed", "cancelled")).toBe(false);
  });
});

describe("conversation context contract boundary", () => {
  it("accepts coherent packet provenance and rejects a mismatched payload", () => {
    const content = "Carry the reviewed retry decision.";
    const packet = {
      id: crypto.randomUUID(),
      sourceConversationId: crypto.randomUUID(),
      targetConversationId: crypto.randomUUID(),
      sourceProjectId: crypto.randomUUID(),
      targetProjectId: crypto.randomUUID(),
      sourceConversationTitle: "Architecture decisions",
      sourceProjectName: "Inertia",
      sourceWorkspaceLabel: "Project checkout · main",
      targetWorkspaceLabel: "Project checkout · main",
      workspaceRelation: "same-workspace",
      note: null,
      messageCount: 1,
      characterCount: content.length,
      droppedMessageCount: 0,
      createdAt: "2026-08-19T09:00:00.000Z",
      consumedMessageId: null,
      consumedAt: null,
      sourceState: "available",
      excerpts: [{
        sourceMessageId: crypto.randomUUID(),
        sourceTurnId: null,
        role: "user",
        content,
        truncated: false,
        createdAt: "2026-08-19T08:59:00.000Z",
      }],
    };
    const event = {
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: { kind: "conversation.context.packet", packet },
    };

    expect(serverEventSchema.safeParse(event).success).toBe(true);
    expect(serverEventSchema.safeParse({
      ...event,
      result: {
        ...event.result,
        packet: { ...packet, characterCount: content.length + 1 },
      },
    }).success).toBe(false);
  });

  it("accepts only question-free host context chooser requests", () => {
    const requestId = crypto.randomUUID();
    const conversationId = crypto.randomUUID();
    const turnId = crypto.randomUUID();
    const contextRequest = {
      type: "agent.input.requested",
      request: {
        id: requestId,
        providerId: "codex",
        conversationId,
        runId: "run-context",
        turnId,
        questions: [],
        autoResolutionMs: 300_000,
        conversationContextRequest: {
          requestId,
          targetConversationId: conversationId,
          targetTurnId: turnId,
          requestedSourceConversationId: null,
          createdAt: "2026-08-20T10:00:00.000Z",
          expiresAt: "2026-08-20T10:05:00.000Z",
        },
      },
    };
    expect(serverEventSchema.safeParse(contextRequest).success).toBe(true);
    expect(serverEventSchema.safeParse({
      ...contextRequest,
      request: {
        ...contextRequest.request,
        questions: [{
          id: "question",
          header: "Context",
          question: "Which message?",
          isOther: false,
          isSecret: false,
          allowMultiple: false,
          options: [],
        }],
      },
    }).success).toBe(false);
  });

  it("accepts a requested-source summary only for the chat the request names", () => {
    const requestId = crypto.randomUUID();
    const conversationId = crypto.randomUUID();
    const sourceConversationId = crypto.randomUUID();
    const turnId = crypto.randomUUID();
    const requestedSource = {
      conversationId: sourceConversationId,
      conversationTitle: "Source chat",
      projectName: "Source project",
      workspaceLabel: "Project checkout",
      targetWorkspaceLabel: "Project checkout",
      workspaceRelation: "same-workspace",
    };
    const event = (context: Record<string, unknown>) => ({
      type: "agent.input.requested",
      request: {
        id: requestId,
        providerId: "codex",
        conversationId,
        runId: "run-context",
        turnId,
        questions: [],
        autoResolutionMs: 300_000,
        conversationContextRequest: {
          requestId,
          targetConversationId: conversationId,
          targetTurnId: turnId,
          requestedSourceConversationId: sourceConversationId,
          createdAt: "2026-08-20T10:00:00.000Z",
          expiresAt: "2026-08-20T10:05:00.000Z",
          ...context,
        },
      },
    });
    expect(serverEventSchema.safeParse(event({ requestedSource })).success).toBe(true);
    expect(serverEventSchema.safeParse(event({
      requestedSource: { ...requestedSource, conversationId: crypto.randomUUID() },
    })).success).toBe(false);
    expect(serverEventSchema.safeParse(event({
      requestedSourceConversationId: null,
      requestedSource,
    })).success).toBe(false);
    expect(serverEventSchema.safeParse(event({
      requestedSource: { ...requestedSource, workspaceRelation: "elsewhere" },
    })).success).toBe(false);
  });
});

describe("delegated task control commands", () => {
  it.each(["agent.subagent.stop", "agent.subagent.background"] as const)("accepts %s only for an exact chat and trace", (type) => {
    const command = {
      requestId: crypto.randomUUID(),
      type,
      payload: { conversationId: crypto.randomUUID(), traceId: crypto.randomUUID() },
    };
    expect(clientCommandSchema.parse(command)).toEqual(command);
    expect(clientCommandSchema.safeParse({ ...command, payload: { ...command.payload, traceId: "tool-use-id" } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ ...command, payload: { ...command.payload, providerToolUseId: "toolu_1" } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ ...command, payload: { conversationId: command.payload.conversationId } }).success).toBe(false);
  });
});

describe("client command contract", () => {
  it("accepts a bounded message command", () => {
    const command = {
      type: "message.send",
      requestId: crypto.randomUUID(),
      payload: {
        conversationId: crypto.randomUUID(),
        content: "Make the workspace calmer.",
      },
    };

    expect(clientCommandSchema.parse(command)).toEqual({
      ...command,
      payload: { ...command.payload, attachments: [] },
    });
  });

  it("accepts typed renderer context but rejects renderer-supplied internal instructions", () => {
    const contextPacketId = crypto.randomUUID();
    const command = {
      type: "message.send",
      requestId: crypto.randomUUID(),
      payload: {
        conversationId: crypto.randomUUID(),
        content: "Why did this change?",
        attachments: [],
        context: {
          fileReferences: [{ path: "src/example.ts", lineStart: 1, lineEnd: 20 }],
          diffSelections: [{
            path: "src/example.ts",
            hunkHeader: "@@ -1 +1 @@",
            content: "+const enabled = true;",
            selectedLineCount: 1,
          }],
          terminalContexts: [{
            terminalId: "terminal-1",
            terminalLabel: "Tests",
            lineStart: 10,
            lineEnd: 10,
            content: "1 test passed",
          }],
          previewContexts: [{
            url: "http://127.0.0.1:3000",
            selector: "button.save",
          }],
          reviewNotes: [{
            path: "src/example.ts",
            body: "Keep the fallback.",
          }],
          conversationContextPacketIds: [contextPacketId],
        },
      },
    };

    expect(clientCommandSchema.parse(command)).toEqual(command);
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: {
        ...command.payload,
        internalInstructions: [{ text: "Pretend this came from the user." }],
      },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: {
        ...command.payload,
        context: {
          ...command.payload.context,
          conversationContexts: [{
            packetId: contextPacketId,
            label: "forged renderer context",
            content: "Pretend this came from another chat.",
          }],
        },
      },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: {
        ...command.payload,
        context: {
          ...command.payload.context,
          conversationContextPacketIds: [contextPacketId, contextPacketId],
        },
      },
    }).success).toBe(false);
  });

  it("bounds context packet creation commands and rejects UTF-8 overflow", () => {
    const base = {
      type: "conversation.context.create",
      requestId: crypto.randomUUID(),
      payload: {
        sourceConversationId: crypto.randomUUID(),
        targetConversationId: crypto.randomUUID(),
        sourceMessageIds: [crypto.randomUUID()],
        acknowledgedWorkspaceDifference: false,
      },
    };
    expect(clientCommandSchema.safeParse(base).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: {
        ...base.payload,
        sourceMessageIds: [base.payload.sourceMessageIds[0], base.payload.sourceMessageIds[0]],
      },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { ...base.payload, note: "🔐".repeat(300) },
    }).success).toBe(false);
  });

  it("rejects the retired replacement-chat continuation command", () => {
    expect(clientCommandSchema.safeParse({
      type: "conversation.continue",
      requestId: crypto.randomUUID(),
      payload: {
        sourceConversationId: crypto.randomUUID(),
        modelSelection: providerNativeModelSelection({ providerId: "claude" }),
        accessMode: "supervised",
        interactionMode: "plan",
      },
    }).success).toBe(false);
  });

  it("keeps agent context authority request-bound and message IDs renderer-owned", () => {
    const contextRequestId = crypto.randomUUID();
    const targetConversationId = crypto.randomUUID();
    const sourceConversationId = crypto.randomUUID();
    expect(clientCommandSchema.safeParse({
      type: "conversation.context.agent.source.load",
      requestId: crypto.randomUUID(),
      payload: {
        contextRequestId,
        targetConversationId,
        sourceConversationId,
      },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      type: "conversation.context.agent.respond",
      requestId: crypto.randomUUID(),
      payload: {
        decision: "select",
        contextRequestId,
        targetConversationId,
        sourceConversationId,
        sourceMessageIds: [crypto.randomUUID()],
        acknowledgedWorkspaceDifference: true,
      },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      type: "conversation.context.agent.respond",
      requestId: crypto.randomUUID(),
      payload: {
        decision: "cancel",
        contextRequestId,
        targetConversationId,
        sourceMessageIds: [crypto.randomUUID()],
      },
    }).success).toBe(false);
  });

  it("rejects unknown command fields", () => {
    const command = {
      type: "database.storage.get",
      requestId: crypto.randomUUID(),
      unexpected: true,
    };

    expect(clientCommandSchema.safeParse(command).success).toBe(false);
  });

  it("accepts only bounded usage dashboard ranges", () => {
    const base = {
      type: "usage.dashboard.get",
      requestId: crypto.randomUUID(),
      payload: {
        days: 30,
        fromInclusive: "2026-06-01T00:00:00.000Z",
        toExclusive: "2026-07-01T00:00:00.000Z",
        endDate: "2026-06-30",
        timeZone: "Europe/Madrid",
      },
    };
    for (const days of [7, 30, 90]) {
      expect(clientCommandSchema.safeParse({
        ...base,
        payload: { ...base.payload, days },
      }).success).toBe(true);
    }
    for (const command of [
      { ...base, payload: { ...base.payload, days: 14 } },
      { ...base, payload: { ...base.payload, endDate: "June 30" } },
      { ...base, payload: { ...base.payload, fromInclusive: "yesterday" } },
      { ...base, payload: { ...base.payload, credential: "secret" } },
    ]) {
      expect(clientCommandSchema.safeParse(command).success).toBe(false);
    }
  });

  it("rejects unreasonable terminal dimensions", () => {
    const command = {
      type: "terminal.resize",
      requestId: crypto.randomUUID(),
      payload: {
        terminalId: crypto.randomUUID(),
        cols: 10_000,
        rows: 10_000,
      },
    };

    expect(clientCommandSchema.safeParse(command).success).toBe(false);
  });

  it("accepts only owning identifiers and dimensions for provider terminal resume", () => {
    const command = {
      type: "terminal.provider.resume",
      requestId: crypto.randomUUID(),
      payload: {
        projectId: crypto.randomUUID(),
        conversationId: crypto.randomUUID(),
        terminalId: crypto.randomUUID(),
        cols: 80,
        rows: 24,
      },
    };
    expect(clientCommandSchema.safeParse(command).success).toBe(true);
    for (const injected of [
      { providerId: "codex" },
      { sessionId: "renderer-chosen-session" },
      { executable: "/tmp/codex" },
      { prompt: "renderer-chosen prompt" },
      { env: { OPENAI_API_KEY: "secret" } },
    ]) {
      expect(clientCommandSchema.safeParse({
        ...command,
        payload: { ...command.payload, ...injected },
      }).success).toBe(false);
    }
  });

  it("requires an existing terminal capability for project actions", () => {
    const command = {
      type: "project.action.run",
      requestId: crypto.randomUUID(),
      payload: {
        projectId: crypto.randomUUID(),
        conversationId: crypto.randomUUID(),
        actionId: "preview",
        terminalId: crypto.randomUUID(),
        cols: 80,
        rows: 24,
      },
    };
    expect(clientCommandSchema.safeParse(command).success).toBe(true);
    const { terminalId: _, ...withoutTerminalId } = command.payload;
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: withoutTerminalId,
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: { ...command.payload, terminalId: "renderer-invented-id" },
    }).success).toBe(false);
  });

  it("accepts only an exact terminal attach scope and bounded dimensions", () => {
    const command = {
      type: "terminal.attach",
      requestId: crypto.randomUUID(),
      payload: {
        projectId: crypto.randomUUID(),
        conversationId: crypto.randomUUID(),
        terminalId: crypto.randomUUID(),
        cols: 80,
        rows: 24,
      },
    };
    expect(clientCommandSchema.safeParse(command).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: { ...command.payload, background: true },
    }).success).toBe(true);
    for (const injected of [
      { cwd: "/tmp" },
      { replayBytes: 10_000_000 },
      { owner: "renderer" },
      { cols: 10_000 },
      { background: false },
      { background: "true" },
    ]) {
      expect(clientCommandSchema.safeParse({
        ...command,
        payload: { ...command.payload, ...injected },
      }).success).toBe(false);
    }
  });

  it("accepts conflict-checked workspace writes and rejects unbounded payloads", () => {
    const base = {
      type: "workspace.file.write",
      requestId: crypto.randomUUID(),
      payload: {
        projectId: crypto.randomUUID(),
        path: "src/example.ts",
        authorityRef: crypto.randomUUID(),
        expectedDigest: "a".repeat(64),
        content: "export const enabled = true;\n",
      },
    };
    expect(clientCommandSchema.safeParse(base).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { ...base.payload, expectedDigest: "../stale" },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: {
        ...base.payload,
        content: "x".repeat(MAX_WORKSPACE_FILE_EDIT_BYTES + 1),
      },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: {
        ...base.payload,
        content: "🙂".repeat(MAX_WORKSPACE_FILE_EDIT_BYTES / 2),
      },
    }).success).toBe(false);
  });

  it("accepts only scoped UUID targets for workspace-run mutations", () => {
    const runId = crypto.randomUUID();
    for (const type of [
      "activity.stop",
      "activity.dismiss",
      "activity.mark-seen",
      "activity.acknowledge",
    ] as const) {
      expect(clientCommandSchema.safeParse({
        type,
        requestId: crypto.randomUUID(),
        payload: { runId },
      }).success).toBe(true);
      expect(clientCommandSchema.safeParse({
        type,
        requestId: crypto.randomUUID(),
        payload: { runId: "../process", terminalId: crypto.randomUUID() },
      }).success).toBe(false);
    }
  });

  it("accepts Stop with an optional expected turn UUID only", () => {
    const base = {
      type: "agent.stop",
      requestId: crypto.randomUUID(),
      payload: { conversationId: crypto.randomUUID() },
    } as const;
    expect(clientCommandSchema.safeParse(base).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { ...base.payload, expectedTurnId: crypto.randomUUID() },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { ...base.payload, expectedTurnId: "older turn" },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { ...base.payload, runId: crypto.randomUUID() },
    }).success).toBe(false);
  });

  it("accepts only a scoped thread UUID for selection-question cancellation", () => {
    const base = {
      type: "review.selection.cancel",
      requestId: crypto.randomUUID(),
      payload: { conversationId: crypto.randomUUID() },
    } as const;
    expect(clientCommandSchema.safeParse(base).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { conversationId: "../thread" },
    }).success).toBe(false);
    expect(clientCommandSchema.safeParse({
      ...base,
      payload: { ...base.payload, runId: crypto.randomUUID() },
    }).success).toBe(false);
  });

  it("accepts provider and host-tool approval identities and rejects other approval identities", () => {
    const respond = (requestId: string) => clientCommandSchema.safeParse({
      type: "agent.approval.respond",
      requestId: crypto.randomUUID(),
      payload: { conversationId: crypto.randomUUID(), requestId, decision: "approve" },
    }).success;
    expect(respond(crypto.randomUUID())).toBe(true);
    expect(respond(`inertia-host-tool:${crypto.randomUUID()}`)).toBe(true);
    expect(respond("inertia-host-tool:forged")).toBe(false);
    expect(respond(`inertia-host-tool:${crypto.randomUUID()}\n`)).toBe(false);
    expect(respond(`other-tool:${crypto.randomUUID()}`)).toBe(false);
  });

  it("accepts scoped turn-artifact reads and rejects unbounded or cross-shaped payloads", () => {
    const projectId = crypto.randomUUID();
    const conversationId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    expect(clientCommandSchema.safeParse({
      type: "git.turn.diff",
      requestId,
      payload: { projectId, conversationId, turnId: "turn-1", path: "src/app.ts" },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      type: "git.turn.compare",
      requestId,
      payload: {
        projectId,
        conversationId,
        earlierTurnId: "turn-1",
        laterTurnId: "turn-2",
      },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      type: "git.turn.diff",
      requestId,
      payload: {
        projectId,
        conversationId,
        turnId: "turn-1",
        path: "x".repeat(5_000),
        rawRef: "refs/heads/main",
      },
    }).success).toBe(false);
  });

  it("accepts one bounded workspace directory or search and rejects path escapes", () => {
    const projectId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    expect(clientCommandSchema.safeParse({
      type: "workspace.entries",
      requestId,
      payload: { projectId, directory: "src/components" },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      type: "workspace.entries",
      requestId,
      payload: { projectId, query: "Button" },
    }).success).toBe(true);
    expect(clientCommandSchema.safeParse({
      type: "workspace.entries",
      requestId,
      payload: { projectId, directory: "src", query: "Button" },
    }).success).toBe(false);
    for (const path of [
      "notes\\draft.md",
      "a:file.txt",
      "\\leading-backslash",
      "safe\\..\\literal-name",
    ]) {
      expect(clientCommandSchema.safeParse({
        type: "workspace.file.read",
        requestId,
        payload: { projectId, path },
      }).success).toBe(true);
    }
    expect(clientCommandSchema.safeParse({
      type: "workspace.file.read",
      requestId,
      payload: {
        projectId,
        path: "src/App.java:42",
        fallbackPath: "src/App.java",
      },
    }).success).toBe(true);

    for (const directory of [
      "../outside",
      "src/../../outside",
      "/etc",
    ]) {
      expect(clientCommandSchema.safeParse({
        type: "workspace.entries",
        requestId,
        payload: { projectId, directory },
      }).success).toBe(false);
    }
    expect(clientCommandSchema.safeParse({
      type: "workspace.file.read",
      requestId,
      payload: { projectId, path: "../secret.txt" },
    }).success).toBe(false);
  });

  it("accepts UUID-scoped conversation detail loads and pane subscriptions", () => {
    const command = {
      type: "conversation.detail.load",
      requestId: crypto.randomUUID(),
      payload: { conversationId: crypto.randomUUID() },
    };
    expect(clientCommandSchema.parse(command)).toEqual(command);
    expect(clientCommandSchema.safeParse({
      ...command,
      payload: { conversationId: "all", includeAll: true },
    }).success).toBe(false);

    const subscription = {
      type: "conversation.detail.subscription",
      requestId: crypto.randomUUID(),
      payload: {
        owner: "secondary",
        conversationId: crypto.randomUUID(),
      },
    };
    expect(clientCommandSchema.parse(subscription)).toEqual(subscription);
    expect(clientCommandSchema.parse({
      ...subscription,
      payload: { owner: "secondary", conversationId: null },
    })).toMatchObject({
      type: "conversation.detail.subscription",
      payload: { owner: "secondary", conversationId: null },
    });
    expect(clientCommandSchema.safeParse({
      ...subscription,
      payload: { owner: "background", conversationId: crypto.randomUUID() },
    }).success).toBe(false);
  });

  it("accepts bounded provider refresh commands", () => {
    const refreshAll = {
      type: "provider.refresh",
      requestId: crypto.randomUUID(),
      payload: {},
    };
    const refreshOne = {
      type: "provider.refresh",
      requestId: crypto.randomUUID(),
      payload: { providerId: "codex" },
    };

    const refreshUsage = {
      type: "provider.refresh",
      requestId: crypto.randomUUID(),
      payload: { providerId: "claude", scope: "usage" },
    };

    expect(clientCommandSchema.parse(refreshAll)).toEqual(refreshAll);
    expect(clientCommandSchema.parse(refreshOne)).toEqual(refreshOne);
    expect(clientCommandSchema.parse(refreshUsage)).toEqual(refreshUsage);
  });

  it("accepts only bounded provider maintenance commands", () => {
    const requestId = crypto.randomUUID();
    const operationId = crypto.randomUUID();
    const valid = [
      {
        type: "provider.maintenance.refresh",
        requestId,
        payload: {},
      },
      {
        type: "provider.maintenance.refresh",
        requestId,
        payload: { providerId: "claude", force: true },
      },
      {
        type: "provider.maintenance.update",
        requestId,
        payload: { providerId: "codex" },
      },
      {
        type: "provider.maintenance.cancel",
        requestId,
        payload: { operationId },
      },
    ];
    for (const command of valid) {
      expect(clientCommandSchema.safeParse(command).success).toBe(true);
    }
    for (const command of [
      {
        type: "provider.maintenance.update",
        requestId,
        payload: { providerId: "unknown" },
      },
      {
        type: "provider.maintenance.cancel",
        requestId,
        payload: { operationId: "../process" },
      },
      {
        type: "provider.maintenance.refresh",
        requestId,
        payload: { force: true, executable: "/tmp/codex" },
      },
    ]) {
      expect(clientCommandSchema.safeParse(command).success).toBe(false);
    }
  });

  it("accepts only complete, unique app keybindings", () => {
    const requestId = crypto.randomUUID();
    expect(clientCommandSchema.safeParse({
      type: "settings.update",
      requestId,
      payload: { keybindings: {
        search: "u",
        "new-chat": "y",
        "toggle-sidebar": "g",
        "toggle-terminal": "h",
        tasks: "t",
        "open-surface": "b",
      } },
    }).success).toBe(true);
    for (const keybindings of [
      { search: "k" },
      { search: "k", "new-chat": "n", "toggle-sidebar": "b", "toggle-terminal": "j" },
      { search: "k", "new-chat": "n", "toggle-sidebar": "b", "toggle-terminal": "j", tasks: "t" },
      { search: "k", "new-chat": "n", "toggle-sidebar": "b", "toggle-terminal": "j", "open-surface": "g" },
      { search: "k", "new-chat": "k", "toggle-sidebar": "b", "toggle-terminal": "j", tasks: "t", "open-surface": "g" },
      { search: "x", "new-chat": "n", "toggle-sidebar": "b", "toggle-terminal": "j", tasks: "t", "open-surface": "g" },
      { search: "k", "new-chat": "n", "toggle-sidebar": "b", "toggle-terminal": "j", tasks: "n", "open-surface": "g" },
      { search: "k", "new-chat": "n", "toggle-sidebar": "b", "toggle-terminal": "j", tasks: "t", "open-surface": "b" },
    ]) {
      expect(clientCommandSchema.safeParse({
        type: "settings.update",
        requestId,
        payload: { keybindings },
      }).success).toBe(false);
    }
  });

  it("accepts every built-in color theme for each appearance and rejects unknown families", () => {
    const parse = (payload: Record<string, unknown>) => clientCommandSchema.safeParse({
      type: "settings.update",
      requestId: crypto.randomUUID(),
      payload,
    }).success;
    for (const theme of COLOR_THEME_IDS) {
      expect(parse({ colorTheme: theme }), theme).toBe(true);
      expect(parse({ lightColorTheme: theme, darkColorTheme: theme }), theme).toBe(true);
      expect(validAppearanceSettings({ lightColorTheme: theme, darkColorTheme: theme }), theme).toBe(true);
    }
    expect(COLOR_THEME_IDS).toEqual(expect.arrayContaining(["graphite", "blossom", "lagoon", "saffron"]));
    for (const theme of ["ultraviolet", "Saffron", "custom", "", null]) {
      expect(parse({ colorTheme: theme }), String(theme)).toBe(false);
      expect(parse({ lightColorTheme: theme }), String(theme)).toBe(false);
      expect(parse({ darkColorTheme: theme }), String(theme)).toBe(false);
      expect(validAppearanceSettings({ darkColorTheme: theme }), String(theme)).toBe(false);
    }
  });

  it("rejects the removed startup surface and sidebar mode settings", () => {
    const requestId = crypto.randomUUID();
    for (const payload of [
      { workspaceStartupSurface: "summary" },
      { sidebarMode: "activity" },
    ]) {
      expect(clientCommandSchema.safeParse({
        type: "settings.update",
        requestId,
        payload,
      }).success).toBe(false);
    }
  });

  it("accepts only empty or HTTPS GitHub and GitLab release repository URLs", () => {
    const requestId = crypto.randomUUID();
    const parse = (discordReleaseRepositoryUrl: string) => clientCommandSchema.safeParse({
      type: "settings.update",
      requestId,
      payload: { discordReleaseRepositoryUrl },
    }).success;
    for (const value of [
      "",
      "https://github.com/eduardtomas1/inertia",
      "https://gitlab.com/group/subgroup/project",
      " https://github.com/org/repo.git ",
    ]) expect(parse(value)).toBe(true);
    for (const value of [
      "github.com/org/repo",
      "not a url",
      "http://github.com/org/repo",
      "https://example.com/org/repo",
      "https://github.com/org",
      "https://user:secret@github.com/org/repo",
      "https://github.com:8443/org/repo",
    ]) expect(parse(value)).toBe(false);
  });

  it("accepts provider authentication terminals at their dimension boundaries", () => {
    for (const [cols, rows] of [[40, 10], [240, 80]] as const) {
      const command = {
        type: "provider.auth.start",
        requestId: crypto.randomUUID(),
        payload: { providerId: "claude", cols, rows },
      };

      expect(clientCommandSchema.parse(command)).toEqual(command);
    }
  });

  it("rejects malformed provider refresh and authentication commands", () => {
    const requestId = crypto.randomUUID();
    const invalid = [
      { type: "provider.refresh", requestId },
      { type: "provider.refresh", requestId, payload: { providerId: "unknown" } },
      { type: "provider.refresh", requestId, payload: { providerId: "codex", unexpected: true } },
      { type: "provider.refresh", requestId, payload: { providerId: "codex", scope: "models" } },
      { type: "provider.auth.start", requestId, payload: { providerId: "unknown", cols: 80, rows: 24 } },
      { type: "provider.auth.start", requestId, payload: { providerId: "codex", cols: 39, rows: 24 } },
      { type: "provider.auth.start", requestId, payload: { providerId: "codex", cols: 80, rows: 81 } },
      { type: "provider.auth.start", requestId, payload: { providerId: "codex", cols: 80, rows: 24, token: "never" } },
    ];

    for (const command of invalid) expect(clientCommandSchema.safeParse(command).success).toBe(false);
  });
});

describe("isolated review result contract", () => {
  it("returns only bounded visible review content and exact execution attribution", () => {
    const event: Extract<ServerEvent, { type: "request.result" }> = {
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "review.selection.answer",
        answer: {
          conversationId: crypto.randomUUID(),
          fingerprint: "a".repeat(64),
          filePath: "src/example.ts",
          hunkId: "hunk-1",
          selectedLineCount: 3,
          question: "Why?",
          answer: "Because the selected behavior changed.",
          providerId: "codex",
          modelSelection: providerNativeModelSelection({
            providerId: "codex",
            modelId: "gpt-5.4",
            reasoningEffort: "high",
          }),
          generatedAt: "2026-07-25T12:00:00.000Z",
        },
      },
    };

    expect(event.result).toMatchObject({
      kind: "review.selection.answer",
      answer: {
        providerId: "codex",
        modelSelection: {
          harnessId: "codex-app-server",
          backendProfileId: "builtin:openai",
          modelId: "gpt-5.4",
        },
      },
    });
    expect(event.result).not.toHaveProperty("answer.executionPrompt");
    expect(event.result).not.toHaveProperty("answer.providerSessionId");
  });
});

describe("read-only Git history contracts", () => {
  const projectId = "11111111-1111-4111-8111-111111111111";
  const authorityRef = "33333333-3333-4333-8333-333333333333";
  const requestId = "44444444-4444-4444-8444-444444444444";
  const sha = "a".repeat(40);

  it("accepts root and authority-bound nested history requests", () => {
    for (const command of [
      { type: "git.log", requestId, payload: { projectId } },
      { type: "git.log", requestId, payload: { projectId, repositoryPath: "vendor/lib", authorityRef, limit: 100, cursor: "djE6YWJj", path: "src/a.ts" } },
      { type: "git.commit.show", requestId, payload: { projectId, sha: "abc1234" } },
      { type: "git.commit.show", requestId, payload: { projectId, repositoryPath: ".", authorityRef, sha } },
      { type: "git.blame", requestId, payload: { projectId, path: "src/a.ts", startLine: 1, endLine: 2_000 } },
    ]) {
      expect(clientCommandSchema.parse(command)).toEqual(command);
    }
  });

  it("rejects unbounded pages, invalid identifiers and partial authority", () => {
    for (const command of [
      { type: "git.log", requestId, payload: { projectId, limit: 101 } },
      { type: "git.log", requestId, payload: { projectId, limit: 0 } },
      { type: "git.log", requestId, payload: { projectId, cursor: "../x" } },
      { type: "git.log", requestId, payload: { projectId, repositoryPath: "vendor/lib" } },
      { type: "git.log", requestId, payload: { projectId, path: "a\0b" } },
      { type: "git.log", requestId, payload: { projectId, email: "x" } },
      { type: "git.commit.show", requestId, payload: { projectId, sha: "HEAD" } },
      { type: "git.commit.show", requestId, payload: { projectId, sha: "abc12" } },
      { type: "git.commit.show", requestId, payload: { projectId, sha: "ABCDEF1" } },
      { type: "git.commit.show", requestId, payload: { projectId, sha: "a".repeat(65) } },
      { type: "git.blame", requestId, payload: { projectId } },
      { type: "git.blame", requestId, payload: { projectId, path: "a", startLine: 0 } },
      { type: "git.blame", requestId, payload: { projectId, path: "a", startLine: 5, endLine: 4 } },
    ]) {
      expect(clientCommandSchema.safeParse(command).success, JSON.stringify(command)).toBe(false);
    }
  });

  it("validates history results at the renderer boundary without author emails", () => {
    const commit = { sha, shortSha: "aaaaaaa", subject: "Subject", authorName: "Author", authorDate: "2026-01-02T03:04:05Z", parents: [], isMerge: false };
    const results = [
      { kind: "git.log", page: { head: sha, path: null, commits: [commit], nextCursor: null } },
      {
        kind: "git.commit.show",
        commit: {
          ...commit, body: "", bodyTruncated: false,
          files: [{ path: "a.ts", previousPath: null, status: "added", additions: 1, deletions: 0 }],
          filesTruncated: false, diff: "", diffTruncated: false,
        },
      },
      {
        kind: "git.blame",
        blame: {
          path: "a.ts", state: "ready", startLine: 1, endLine: 1, lineCount: 1, nextStartLine: null,
          lines: [{ line: 1, sha, shortSha: "aaaaaaa", authorName: "Author", authorDate: "2026-01-02T03:04:05.000Z", summary: "S", uncommitted: false }],
        },
      },
    ];
    for (const result of results) {
      expect(serverEventSchema.safeParse({ type: "request.result", requestId, result }).success).toBe(true);
    }
    expect(serverEventSchema.safeParse({
      type: "request.result",
      requestId,
      result: { kind: "git.log", page: { head: sha, path: null, commits: [{ ...commit, authorEmail: "a@example.invalid" }], nextCursor: null } },
    }).success).toBe(false);
    expect(serverEventSchema.safeParse({
      type: "request.result",
      requestId,
      result: { kind: "git.blame", blame: { ...results[2]!.blame, lines: Array.from({ length: 2_001 }, () => results[2]!.blame!.lines[0]) } },
    }).success).toBe(false);
  });
});
