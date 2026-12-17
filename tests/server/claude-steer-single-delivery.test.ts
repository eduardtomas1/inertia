import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type Database from "better-sqlite3";
import type WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationAttachmentStore } from "../../src/node/conversation-attachment-store";
import type { ClientCommand, ProviderInfo } from "../../src/shared/contracts";
import { nativeModelSelection } from "../../src/shared/model-routing";
import { RuntimeStore } from "../../src/server/database";
import { createClaudeAgentSdkHarness } from "../../src/server/provider/claude-agent-sdk-harness";
import { AgentHarnessRegistry, ProviderManager } from "../../src/server/providers";
import type { TurnInteractionCommandDependencies } from "../../src/server/runtime/commands/turn-interaction-commands";
import { createQueuedMessageRuntime } from "../../src/server/runtime/queued-message-runtime";
import { TurnController } from "../../src/server/runtime/turns/turn-controller";
import {
  CLAUDE_PROTOCOL_SESSION_ID,
  claudeSessionState,
  claudeSuccessResult,
  fixtureClaudeQuery,
} from "../helpers/claude-agent-sdk-protocol";
import { turnControllerTestProviderInfo } from "../support/turn-controller-runtime";

const FIRST_PROMPT = "Run the checks.";
const FOLLOW_UP = "Also cover the Windows path.";

type ClaudeTurn = (context: {
  first: SDKUserMessage;
  aborted: Promise<never>;
  delivered: Promise<void>;
  nextPrompt(): Promise<SDKUserMessage>;
}) => AsyncGenerator<SDKMessage>;

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function databaseOf(store: RuntimeStore): Database.Database {
  return (store as unknown as { database: Database.Database }).database;
}

function lifecycle(command: SDKUserMessage, state: string): SDKMessage {
  return {
    type: "command_lifecycle",
    command_uuid: command.uuid,
    state,
    uuid: randomUUID(),
    session_id: CLAUDE_PROTOCOL_SESSION_ID,
  } as unknown as SDKMessage;
}

function answer(text: string, prompts: readonly SDKUserMessage[]): SDKMessage {
  return {
    ...claudeSuccessResult(text, "completed"),
    user_message_uuid: prompts[0]!.uuid,
    user_message_uuids: prompts.map(({ uuid }) => uuid),
  } as SDKMessage;
}

async function* plainTurn({ first }: Parameters<ClaudeTurn>[0]): AsyncGenerator<SDKMessage> {
  yield lifecycle(first, "started");
  yield claudeSessionState("running");
  yield answer("Second turn done.", [first]);
  yield lifecycle(first, "completed");
  yield claudeSessionState("idle");
}

async function fixture(turns: readonly ClaudeTurn[]) {
  const directory = mkdtempSync(join(tmpdir(), "inertia-steer-delivery-"));
  const workspace = join(directory, "workspace");
  mkdirSync(workspace);
  const store = new RuntimeStore(join(directory, "runtime.sqlite"), workspace, { recoverInterruptedRuns: false });
  const project = store.createProject("Steer delivery", workspace);
  const conversation = store.createConversation(project.id, "Claude chat", {
    modelSelection: nativeModelSelection({ providerId: "claude", modelId: "opus", reasoningEffort: "high" }),
    accessMode: "supervised",
    interactionMode: "build",
  });
  let confirmDelivery!: () => void;
  const delivered = new Promise<void>((resolve) => { confirmDelivery = resolve; });
  const prompts: string[] = [];
  const resumedSessions: Array<string | undefined> = [];
  let launches = 0;
  const harness = createClaudeAgentSdkHarness({
    createQuery: ({ prompt, options }) => {
      const turn = turns[launches++] ?? plainTurn;
      const iterator = (prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]();
      const nextPrompt = async (): Promise<SDKUserMessage> => {
        const message = (await iterator.next()).value as SDKUserMessage;
        const content = message.message.content;
        prompts.push(typeof content === "string"
          ? content
          : content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n"));
        return message;
      };
      const signal = options!.abortController!.signal;
      const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
      aborted.catch(() => undefined);
      resumedSessions.push(options?.resume);
      return fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
        yield* turn({ first: await nextPrompt(), nextPrompt, aborted, delivered });
      })());
    },
  });
  const providers = ProviderManager.createForTests(
    { commands: { claude: process.execPath } },
    new AgentHarnessRegistry([harness]),
  );
  const base = turnControllerTestProviderInfo();
  const claudeInfo: ProviderInfo = { ...base, id: "claude", label: "Claude", command: process.execPath,
    executable: process.execPath,
    models: base.models.map((model) => ({ ...model, id: "opus", label: "Opus" })) };
  let queue: ReturnType<typeof createQueuedMessageRuntime> | undefined;
  const controller = new TurnController(store, providers, new Map(), new Map(), new Map(), {
    broadcast: () => undefined,
    broadcastSnapshot: () => undefined,
    providerInfo: () => [claudeInfo],
    onTurnSettled: (turn) => { queue?.onTurnSettled(turn); },
  });
  const attachments = await ConversationAttachmentStore.open(directory);
  const abort = new AbortController();
  const tasks = new Set<Promise<unknown>>();
  const dependencies = {
    store, turns: controller, conversationAttachments: attachments,
    backendProfileController: { validateSelection: (selection: unknown) => selection,
      isExternalSelection: () => false, readiness: async () => null },
    isolatedRuns: { has: () => false }, workspaceRuns: {}, pendingApprovals: new Map(), pendingInputs: new Map(),
    dataDirectory: directory, enableProviders: true,
    attachmentResolver: { resolvePayloads: async () => [], releaseAll: async () => undefined, relinquishAll: async () => undefined },
    generatedAttachments: { release: async () => undefined },
    workflows: { resolveTurnSkills: async () => ({ inputs: [], routeKey: null }), assertTurnSkillsCurrent: () => undefined },
    providerTerminalResumes: { isActive: () => false, acquireWhenAvailable: async () => true, release: () => undefined },
    providerInfo: () => [claudeInfo], broadcast: () => undefined, broadcastSnapshot: () => undefined, send: () => undefined,
  } as unknown as TurnInteractionCommandDependencies;
  queue = createQueuedMessageRuntime(dependencies, { signal: abort.signal, compacting: () => false, track: (operation) => {
    const task = operation();
    tasks.add(task);
    void task.finally(() => tasks.delete(task)).catch(() => undefined);
    return task;
  } });
  const settle = async (): Promise<void> => {
    const deadline = Date.now() + 5_000;
    let idlePasses = 0;
    while (idlePasses < 10 && Date.now() < deadline) {
      await Promise.allSettled(tasks);
      await controller.drainSettlementTasks();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const idle = tasks.size === 0 && !providers.isRunning(conversation.id)
        && store.queuedMessages.list(conversation.id).length === 0;
      idlePasses = idle ? idlePasses + 1 : 0;
    }
  };
  const steerSettled = async (): Promise<void> => {
    await vi.waitFor(() => {
      const rows = databaseOf(store).prepare(`SELECT json_extract(payload_json, '$.state') AS state
        FROM orchestration_v2_entities WHERE kind = 'run-steer' AND thread_id = ?`).all(conversation.id) as { state: string }[];
      expect(rows.map(({ state }) => state)).toEqual(["settled"]);
    });
    confirmDelivery();
  };
  cleanups.push(async () => {
    abort.abort();
    await settle();
    await controller.dispose();
    await providers.disposeAll();
    await attachments.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const initial = controller.queue({ conversationId: conversation.id, content: FIRST_PROMPT });
  expect(controller.start(initial.turn.id)).toBe(true);
  const running = async (): Promise<void> => {
    await vi.waitFor(() => expect(store.agentTurn(initial.turn.id).status).toBe("running"));
  };
  const deliveries = {
    "a direct follow-up": async (): Promise<void> => {
      await queue!.turnInteractionHandler(null as unknown as WebSocket, { type: "message.send", requestId: randomUUID(),
        payload: { conversationId: conversation.id, content: FOLLOW_UP, attachments: [] } });
      await steerSettled();
    },
    "a queued message sent now": async (): Promise<void> => {
      const id = randomUUID();
      const send = async (type: "message.queue.enqueue" | "message.queue.send"): Promise<void> => {
        await queue!.handler(null as unknown as WebSocket, { type, requestId: randomUUID(),
          payload: { conversationId: conversation.id, id,
            ...(type === "message.queue.enqueue" ? { content: FOLLOW_UP, attachments: [] } : {}) } } as ClientCommand);
      };
      await send("message.queue.enqueue");
      await send("message.queue.send");
      await steerSettled();
    },
  };
  return { store, controller, conversation, initial, prompts, resumedSessions, running, deliveries, settle, launches: () => launches,
    sentFollowUps: () => prompts.filter((prompt) => prompt.includes(FOLLOW_UP)).length,
    steers: () => store.orchestration.runControl.listUnreadAcceptedSteers(initial.turn.runId) };
}

const foldsFollowUpMidTurn: ClaudeTurn = async function* ({ first, nextPrompt, delivered }) {
  yield lifecycle(first, "queued");
  yield lifecycle(first, "started");
  yield claudeSessionState("running");
  const followUp = await nextPrompt();
  yield lifecycle(followUp, "queued");
  yield lifecycle(followUp, "started");
  await delivered;
  yield lifecycle(followUp, "completed");
  yield answer("Both done.", [first, followUp]);
  yield lifecycle(first, "completed");
  yield claudeSessionState("idle");
};

describe("a follow-up sent while Claude works", () => {
  it.each(["a direct follow-up", "a queued message sent now"] as const)(
    "delivers %s once when Claude reads it during the turn",
    async (kind) => {
      const chat = await fixture([foldsFollowUpMidTurn]);
      await chat.running();
      await chat.deliveries[kind]();
      await vi.waitFor(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
      await chat.settle();

      expect(chat.sentFollowUps()).toBe(1);
      expect(chat.launches()).toBe(1);
      expect(chat.steers()).toEqual([]);
      expect(chat.store.queuedMessages.list(chat.conversation.id)).toEqual([]);
      expect(chat.store.orchestration.queue.listActive(chat.conversation.id)).toEqual([]);
    },
  );

  it("delivers it once when Claude names it only in the result", async () => {
    const chat = await fixture([async function* ({ first, nextPrompt, delivered }) {
      yield claudeSessionState("running");
      const followUp = await nextPrompt();
      await delivered;
      yield answer("Both done.", [first, followUp]);
      yield claudeSessionState("idle");
    }]);
    await chat.running();
    await chat.deliveries["a direct follow-up"]();
    await vi.waitFor(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
    await chat.settle();

    expect(chat.sentFollowUps()).toBe(1);
    expect(chat.launches()).toBe(1);
    expect(chat.steers()).toEqual([]);
  });

  it("sends it as the next turn, once, when Claude discards it unread", async () => {
    const chat = await fixture([async function* ({ first, nextPrompt }) {
      yield lifecycle(first, "started");
      yield claudeSessionState("running");
      const followUp = await nextPrompt();
      yield lifecycle(followUp, "queued");
      yield answer("First done.", [first]);
      yield lifecycle(followUp, "discarded");
      yield claudeSessionState("idle");
    }]);
    await chat.running();
    await chat.deliveries["a direct follow-up"]();
    await vi.waitFor(() => expect(chat.launches()).toBe(2));
    await chat.settle();

    expect(chat.launches()).toBe(2);
    expect(chat.sentFollowUps()).toBe(2);
    expect(chat.store.latestAgentTurnForConversation(chat.conversation.id)?.status).toBe("completed");
    expect(chat.store.queuedMessages.list(chat.conversation.id)).toEqual([]);
  });

  it("says nothing about unconfirmed delivery when the chat stops after Claude read it", async () => {
    let read!: () => void;
    const followUpRead = new Promise<void>((resolve) => { read = resolve; });
    const chat = await fixture([async function* ({ first, nextPrompt, aborted }) {
      yield lifecycle(first, "started");
      yield claudeSessionState("running");
      const followUp = await nextPrompt();
      yield lifecycle(followUp, "started");
      read();
      await aborted;
    }]);
    await chat.running();
    await chat.deliveries["a direct follow-up"]();
    await followUpRead;
    await vi.waitFor(() => expect(chat.steers()).toEqual([]));
    chat.controller.cancel(chat.conversation.id);
    await vi.waitFor(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("cancelled"));
    await chat.settle();

    const titles = databaseOf(chat.store).prepare("SELECT title FROM activities WHERE conversation_id = ?")
      .all(chat.conversation.id) as { title: string }[];
    expect(titles.map(({ title }) => title)).not.toContain("Steer delivery not confirmed");
    expect(chat.sentFollowUps()).toBe(1);
  });

  it("delivers it once after the chat restarts on a fresh Claude session", async () => {
    const freshSessionId = randomUUID();
    const chat = await fixture([
      plainTurn,
      async function* () {
        yield { type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0, duration_ms: 1,
          duration_api_ms: 0, total_cost_usd: 0, permission_denials: [], modelUsage: {}, uuid: randomUUID(),
          session_id: CLAUDE_PROTOCOL_SESSION_ID,
          errors: [`No conversation found with session ID: ${CLAUDE_PROTOCOL_SESSION_ID}`] } as unknown as SDKMessage;
      },
      async function* (context) {
        for await (const message of foldsFollowUpMidTurn(context)) yield { ...message, session_id: freshSessionId } as SDKMessage;
      },
    ]);
    await vi.waitFor(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
    await chat.settle();
    const resumed = chat.controller.queue({ conversationId: chat.conversation.id, content: "Continue." });
    expect(chat.controller.start(resumed.turn.id)).toBe(true);
    await vi.waitFor(() => expect(chat.launches()).toBe(3));
    await vi.waitFor(() => expect(chat.store.agentTurn(resumed.turn.id).status).toBe("running"));
    await chat.deliveries["a direct follow-up"]();
    await vi.waitFor(() => expect(chat.store.agentTurn(resumed.turn.id).status).toBe("completed"));
    await chat.settle();

    expect(chat.resumedSessions).toEqual([undefined, CLAUDE_PROTOCOL_SESSION_ID, undefined]);
    expect(chat.sentFollowUps()).toBe(1);
    expect(chat.launches()).toBe(3);
    expect(chat.store.orchestration.runControl.listUnreadAcceptedSteers(resumed.turn.runId)).toEqual([]);
  });
});
