import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CURRENT_KNOWN_HARNESS_IDS } from "../../src/shared/model-routing";
import { supportsActiveParentFollowUp } from "../../src/shared/follow-up-steer";
import { RuntimeStore } from "../../src/server/database";
import { createAgentHarnessEmitter, type AgentHarness } from "../../src/server/provider/agent-harness";
import { createClaudeAgentSdkHarness } from "../../src/server/provider/claude-agent-sdk-harness";
import { createCodexAppServerHarness } from "../../src/server/provider/codex-app-server-harness";
import { providerRunTerminal, type ProviderSteerInput } from "../../src/server/provider/contracts";
import { CursorSdkController } from "../../src/server/provider/cursor-sdk-controller";
import { createCursorSdkHarness } from "../../src/server/provider/cursor-sdk-harness";
import type { CursorSdkInstallation } from "../../src/server/provider/cursor-sdk-installation";
import { createOpenCodeSdkHarness } from "../../src/server/provider/opencode-sdk-harness";
import { createPiRpcHarness } from "../../src/server/provider/pi-rpc-harness";
import { reconcileQueueOnBoot } from "../../src/server/runtime/queue-boot-reconciliation";
import { databaseOf, eventually, FOLLOW_UP, FOLLOW_UP_ROUTES, followUpDeliveryChat } from "../support/follow-up-delivery-chat";

const HARNESSES = {
  "codex-app-server": createCodexAppServerHarness,
  "claude-agent-sdk": createClaudeAgentSdkHarness,
  "opencode-sdk": createOpenCodeSdkHarness,
  "pi-rpc": createPiRpcHarness,
  "cursor-sdk": createCursorSdkHarness,
} as const;

type SteeringHarnessId = keyof typeof HARNESSES;

const steeringHarnessIds = Object.keys(HARNESSES) as SteeringHarnessId[];

const cleanups: Array<() => Promise<void> | void> = [];

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

async function steeringChat(harnessId: SteeringHarnessId, reportsRead: boolean) {
  if (harnessId === "cursor-sdk") {
    vi.spyOn(CursorSdkController.prototype, "requireInstallation")
      .mockReturnValue({ node: process.execPath } as CursorSdkInstallation);
    vi.spyOn(CursorSdkController.prototype, "requireModel").mockReturnValue(undefined);
  }
  const prompts: string[] = [];
  let launches = 0;
  let finishTurn!: () => void;
  const harness = {
    ...HARNESSES[harnessId](),
    supports: () => true,
    start: ({ input, callbacks, onSteerRead }) => {
      launches += 1;
      prompts.push(input.prompt);
      const emit = createAgentHarnessEmitter(input.providerId, input.conversationId, callbacks, input.runId, input.turnId);
      emit.status("running");
      const sessionId = randomUUID();
      emit.nativeBoundary({ nativeConversationId: sessionId, nativeSessionId: sessionId,
        nativeTurnId: harnessId === "codex-app-server" ? randomUUID() : null, persistedHeadId: null, phase: "started" });
      return {
        harnessId,
        providerId: input.providerId,
        cancel: () => finishTurn(),
        result: new Promise((resolve) => {
          const finish = (): void => {
            emit.status("completed");
            resolve({ ...providerRunTerminal(input, "completed"), sessionId, text: "Done.",
              textTruncated: false, exitCode: 0, signal: null, cleanupConfirmed: true });
          };
          if (launches === 1) finishTurn = finish;
          else setTimeout(finish, 0);
        }),
        extension: {
          kind: harnessId,
          respondToApproval: () => false,
          respondToInput: () => false,
          steer: async (steer: ProviderSteerInput) => {
            prompts.push(steer.content);
            if (reportsRead) onSteerRead?.(steer.steerId!, new Date().toISOString());
            return true;
          },
        },
      };
    },
  } as AgentHarness;
  const chat = await followUpDeliveryChat(harness);
  cleanups.push(async () => {
    finishTurn();
    await chat.close();
  });
  return { ...chat, finishTurn: () => finishTurn(), launches: () => launches,
    sentFollowUps: () => prompts.filter((prompt) => prompt.includes(FOLLOW_UP)).length,
    afterCrash: async () => {
      const path = join(chat.directory, `${randomUUID()}.sqlite`);
      databaseOf(chat.store).prepare("VACUUM INTO ?").run(path);
      const restarted = new RuntimeStore(path, join(chat.directory, "workspace"), { recoverInterruptedRuns: false });
      cleanups.push(() => restarted.close());
      databaseOf(restarted).prepare("DELETE FROM provider_run_ownership").run();
      restarted.recoverInterruptedRuns();
      expect(restarted.agentTurn(chat.initial.turn.id).status).toBe("interrupted");
      const report = await reconcileQueueOnBoot(restarted);
      return { report, queued: restarted.orchestration.queue.listActive(chat.conversation.id),
        transcript: restarted.conversationDetail(chat.conversation.id)!.messages.map(({ content }) => content) };
    } };
}

describe("a follow-up sent while an agent works", () => {
  it("covers every harness that takes follow-ups during a turn", () => {
    expect(CURRENT_KNOWN_HARNESS_IDS.filter((id) => supportsActiveParentFollowUp(id)).sort()).toEqual([...steeringHarnessIds].sort());
  });

  describe.each(steeringHarnessIds)("with %s", (harnessId) => {
    it.each(FOLLOW_UP_ROUTES)("sends %s once when the turn ends", async (route) => {
      const chat = await steeringChat(harnessId, harnessId === "claude-agent-sdk");
      await chat.running();
      await chat.deliveries[route]();
      chat.finishTurn();
      await eventually(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
      await chat.settle();

      expect(chat.sentFollowUps()).toBe(1);
      expect(chat.launches()).toBe(1);
      expect(chat.store.orchestration.queue.listActive(chat.conversation.id)).toEqual([]);
    });

    it.each(FOLLOW_UP_ROUTES)("does not queue %s again after a restart", async (route) => {
      const chat = await steeringChat(harnessId, harnessId === "claude-agent-sdk");
      await chat.running();
      await chat.deliveries[route]();
      const { report, queued, transcript } = await chat.afterCrash();

      expect(report.requeuedUnreadSteers).toEqual([]);
      expect(queued).toEqual([]);
      expect(transcript.filter((content) => content === FOLLOW_UP)).toHaveLength(1);
    });
  });

  it("queues a follow-up Claude had not read again after a restart, held", async () => {
    const chat = await steeringChat("claude-agent-sdk", false);
    await chat.running();
    await chat.deliveries["a direct follow-up"]();
    const { queued } = await chat.afterCrash();

    expect(queued).toMatchObject([{ state: "waiting", queueHeld: true }]);
  });
});
