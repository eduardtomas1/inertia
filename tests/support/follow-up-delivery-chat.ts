import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { expect, vi } from "vitest";
import type WebSocket from "ws";

import { ConversationAttachmentStore } from "../../src/node/conversation-attachment-store";
import type { ClientCommand, ProviderInfo } from "../../src/shared/contracts";
import { modelSelectionSchema, providerNativeModelSelection, type KnownHarnessId } from "../../src/shared/model-routing";
import { RuntimeStore } from "../../src/server/database";
import type { AgentHarness } from "../../src/server/provider/agent-harness";
import { AgentHarnessRegistry, ProviderManager } from "../../src/server/providers";
import type { TurnInteractionCommandDependencies } from "../../src/server/runtime/commands/turn-interaction-commands";
import { createQueuedMessageRuntime } from "../../src/server/runtime/queued-message-runtime";
import { TurnController } from "../../src/server/runtime/turns/turn-controller";
import { turnControllerTestProviderInfo } from "./turn-controller-runtime";

export const FOLLOW_UP = "Also cover the Windows path.";

export const FOLLOW_UP_ROUTES = ["a direct follow-up", "a queued message sent now"] as const;

export function eventually(assertion: () => void): Promise<void> {
  return vi.waitFor(assertion, { timeout: 20_000 });
}

export function databaseOf(store: RuntimeStore): Database.Database {
  return (store as unknown as { database: Database.Database }).database;
}

export async function followUpDeliveryChat(harness: AgentHarness) {
  const { providerId } = harness;
  const directory = mkdtempSync(join(tmpdir(), "inertia-steer-delivery-"));
  const workspace = join(directory, "workspace");
  mkdirSync(workspace);
  const store = new RuntimeStore(join(directory, "runtime.sqlite"), workspace, { recoverInterruptedRuns: false });
  const project = store.createProject("Steer delivery", workspace);
  const conversation = store.createConversation(project.id, "Follow-up chat", {
    modelSelection: modelSelectionSchema.parse({
      ...providerNativeModelSelection({ providerId, modelId: "test-model", reasoningEffort: "high" }),
      harnessId: harness.id as KnownHarnessId,
    }),
    accessMode: "supervised",
    interactionMode: "build",
  });
  const providers = ProviderManager.createForTests(
    { commands: { [providerId]: process.execPath } },
    new AgentHarnessRegistry([harness]),
  );
  const base = turnControllerTestProviderInfo();
  const info: ProviderInfo = { ...base, id: providerId, label: providerId, command: process.execPath,
    executable: process.execPath,
    models: base.models.map((model) => ({ ...model, id: "test-model", label: "Test model" })) };
  let queue: ReturnType<typeof createQueuedMessageRuntime> | undefined;
  const controller = new TurnController(store, providers, new Map(), new Map(), new Map(), {
    broadcast: () => undefined,
    broadcastSnapshot: () => undefined,
    providerInfo: () => [info],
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
    providerInfo: () => [info], broadcast: () => undefined, broadcastSnapshot: () => undefined, send: () => undefined,
  } as unknown as TurnInteractionCommandDependencies;
  queue = createQueuedMessageRuntime(dependencies, { signal: abort.signal, compacting: () => false, track: (operation) => {
    const task = operation();
    tasks.add(task);
    void task.finally(() => tasks.delete(task)).catch(() => undefined);
    return task;
  } });
  const settle = async (): Promise<void> => {
    const deadline = Date.now() + 20_000;
    let idlePasses = 0;
    while (idlePasses < 10 && Date.now() < deadline) {
      await Promise.allSettled(tasks);
      await controller.drainSettlementTasks();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const idle = tasks.size === 0 && !providers.isRunning(conversation.id)
        && store.queuedMessages.list(conversation.id).length === 0;
      idlePasses = idle ? idlePasses + 1 : 0;
    }
    if (idlePasses < 10) throw new Error("The chat never settled.");
  };
  const steerSettled = async (): Promise<void> => {
    await eventually(() => {
      const rows = databaseOf(store).prepare(`SELECT json_extract(payload_json, '$.state') AS state
        FROM orchestration_v2_entities WHERE kind = 'run-steer' AND thread_id = ?`).all(conversation.id) as { state: string }[];
      expect(rows.map(({ state }) => state)).toEqual(["settled"]);
    });
  };
  const close = async (): Promise<void> => {
    abort.abort();
    await settle().catch(() => undefined);
    await controller.dispose();
    await providers.disposeAll();
    await attachments.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  };
  const initial = controller.queue({ conversationId: conversation.id, content: "Run the checks." });
  expect(controller.start(initial.turn.id)).toBe(true);
  const running = async (): Promise<void> => {
    await eventually(() => expect(store.agentTurn(initial.turn.id).status).toBe("running"));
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
  return { directory, store, controller, conversation, initial, running, deliveries, settle, close,
    unreadFollowUps: () => store.orchestration.runControl.listUnreadAcceptedSteers(initial.turn.runId) };
}
