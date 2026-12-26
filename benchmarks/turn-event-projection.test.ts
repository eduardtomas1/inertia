import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { afterAll, describe, expect, it } from "vitest";

import { RuntimeStore } from "../src/server/database";
import { createAgentHarnessEmitter } from "../src/server/provider/agent-harness";
import type { ProviderEvent } from "../src/server/provider/contracts";
import { TurnController } from "../src/server/runtime/turns/turn-controller";
import { STREAM_PROJECTION_FLUSH_INTERVAL_MS } from "../src/server/runtime/turns/turn-stream-channel";
import type { ServerEvent } from "../src/shared/contracts";
import { FakeTurnProvider, FakeTurnScheduler } from "../tests/support/fake-turn-provider";
import { turnControllerTestProviderInfo } from "../tests/support/turn-controller-runtime";

interface BenchmarkRow {
  metric: string;
  eventsPerRound: number;
  rounds: number;
  bestWallUsPerEvent: number;
  bestCpuUsPerEvent: number;
}

const PRIOR_TURNS = 20;
const TASKS_PER_TURN = 40;
const ROUNDS = 3;
const UPDATES_PER_TASK = 25;
const TEXT_DELTAS = 4_000;
const OUTPUT_DELTAS = 1_000;
const DELTAS_PER_FLUSH = 20;
const NATIVE_SESSION_ID = "bench-native-session";

const rows: BenchmarkRow[] = [];
const directories: string[] = [];

afterAll(() => {
  console.log("\n=== TURN EVENT PROJECTION BENCHMARK SUMMARY ===");
  console.log(JSON.stringify(rows, null, 2));
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function measure(metric: string, eventsPerRound: number, run: (round: number) => void): void {
  let bestWallMs = Number.POSITIVE_INFINITY;
  let bestCpuMs = Number.POSITIVE_INFINITY;
  for (let round = 0; round < ROUNDS; round += 1) {
    const cpuBefore = process.cpuUsage();
    const started = performance.now();
    run(round);
    bestWallMs = Math.min(bestWallMs, performance.now() - started);
    const cpu = process.cpuUsage(cpuBefore);
    bestCpuMs = Math.min(bestCpuMs, (cpu.user + cpu.system) / 1_000);
  }
  rows.push({
    metric,
    eventsPerRound,
    rounds: ROUNDS,
    bestWallUsPerEvent: Number(((bestWallMs / eventsPerRound) * 1_000).toFixed(1)),
    bestCpuUsPerEvent: Number(((bestCpuMs / eventsPerRound) * 1_000).toFixed(1)),
  });
}

async function settleMicrotasks(): Promise<void> {
  for (let step = 0; step < 12; step += 1) await Promise.resolve();
}

function runProjectionTimers(scheduler: FakeTurnScheduler): void {
  const due = [...scheduler.delays]
    .filter(([, delayMs]) => delayMs <= STREAM_PROJECTION_FLUSH_INTERVAL_MS)
    .map(([id]) => id);
  for (const id of due) {
    const callback = scheduler.callbacks.get(id);
    scheduler.clearTimeout(id);
    callback?.();
  }
}

describe("turn event projection benchmarks", () => {
  it("projects streamed text, command output and delegated task updates in a long chat", async () => {
    const directory = mkdtempSync(join(tmpdir(), "inertia-bench-turn-events-"));
    directories.push(directory);
    const workspace = join(directory, "workspace");
    mkdirSync(workspace);
    const store = new RuntimeStore(join(directory, "bench.sqlite"), workspace, {
      recoverInterruptedRuns: false,
    });
    try {
      const project = store.createProject("Turn events", workspace);
      const conversation = store.createConversation(project.id, "Long delegated chat", {
        providerId: "codex",
        model: "gpt-test",
        reasoningEffort: "high",
        interactionMode: "build",
        accessMode: "supervised",
      });
      const provider = new FakeTurnProvider();
      const scheduler = new FakeTurnScheduler();
      const eventCounts = new Map<ServerEvent["type"], number>();
      let sequence = 0;
      let clockMs = Date.parse("2030-01-01T00:00:00.000Z");
      const controller = new TurnController(
        store,
        provider,
        new Map(),
        new Map(),
        new Map(),
        {
          broadcast: (event) => {
            eventCounts.set(event.type, (eventCounts.get(event.type) ?? 0) + 1);
          },
          broadcastConversationShell: (conversationId) => {
            store.conversationShell(conversationId);
          },
          broadcastSnapshot: () => undefined,
          providerInfo: () => [turnControllerTestProviderInfo()],
          captureStructuredContext: ({ content }) => ({ visibleRequest: content }),
        },
        {
          scheduler,
          clock: () => new Date(clockMs += 5),
          id: () => `bench-id-${++sequence}`,
          turnTimeoutMs: 3_600_000,
        },
      );

      const beginTurn = async (content: string) => {
        const queued = controller.queue({ conversationId: conversation.id, content });
        expect(controller.start(queued.turn.id)).toBe(true);
        await settleMicrotasks();
        const input = provider.input;
        if (!input?.runId || !input.turnId) throw new Error("The benchmark turn did not start.");
        const identity = {
          providerId: input.providerId,
          conversationId: conversation.id,
          runId: input.runId,
          turnId: input.turnId,
        } as const;
        provider.emit({ ...identity, type: "session", sessionId: NATIVE_SESSION_ID });
        return identity;
      };
      const endTurn = async () => {
        runProjectionTimers(scheduler);
        await settleMicrotasks();
        provider.resolve({ sessionId: NATIVE_SESSION_ID });
        for (let step = 0; step < 100 && controller.isActive(conversation.id); step += 1) {
          await new Promise((resolve) => setImmediate(resolve));
          runProjectionTimers(scheduler);
        }
        expect(controller.isActive(conversation.id)).toBe(false);
      };
      const emitTaskUpdates = (
        identity: Awaited<ReturnType<typeof beginTurn>>,
        label: string,
      ): void => {
        for (let task = 0; task < TASKS_PER_TURN; task += 1) {
          for (let update = 1; update <= UPDATES_PER_TASK; update += 1) {
            const finished = update === UPDATES_PER_TASK;
            const event: ProviderEvent = {
              ...identity,
              type: "subagent",
              providerTaskId: `task-${label}-${task}`,
              providerAgentId: `agent-${label}-${task}`,
              parentProviderAgentId: null,
              parentProviderToolUseId: null,
              providerToolUseId: `tool-${label}-${task}`,
              providerRole: "explorer",
              providerName: `Explorer ${task}`,
              providerStatus: null,
              description: "Explore the code",
              progress: `Reading file ${update}`,
              result: finished ? "Done." : null,
              status: finished ? "completed" : "running",
              isLive: !finished,
              sequence: task * 1_000 + update,
              ...(finished ? {} : { activity: `Read ${workspace}/src/file-${update}.ts` }),
            };
            provider.emit(event);
          }
        }
      };

      for (let turn = 0; turn < PRIOR_TURNS; turn += 1) {
        const identity = await beginTurn(`Earlier request ${turn}`);
        emitTaskUpdates(identity, `prior-${turn}`);
        await endTurn();
      }

      const identity = await beginTurn("Measured request");
      const emitter = createAgentHarnessEmitter(
        "codex",
        conversation.id,
        {
          onEvent: (event) => {
            if (event.type !== "capability-observation" && event.type !== "extension") provider.emit(event);
          },
        },
        identity.runId,
        identity.turnId,
        workspace,
      );

      measure("text deltas", TEXT_DELTAS, (round) => {
        for (let delta = 0; delta < TEXT_DELTAS; delta += 1) {
          emitter.text(`Token ${round}:${delta} of the streamed answer. `);
          if (delta % DELTAS_PER_FLUSH === DELTAS_PER_FLUSH - 1) runProjectionTimers(scheduler);
        }
      });
      await settleMicrotasks();

      emitter.activity("command", "started", "npm test", {
        activityId: "bench-command",
        detail: "Command: npm test",
      });
      measure("command output deltas", OUTPUT_DELTAS, (round) => {
        for (let delta = 0; delta < OUTPUT_DELTAS; delta += 1) {
          emitter.activity("command", "started", "npm test", {
            activityId: "bench-command",
            outputDelta: `PASS ${workspace}/src/module-${round}-${delta}.test.ts (${delta} ms)\n`,
          });
          if (delta % DELTAS_PER_FLUSH === DELTAS_PER_FLUSH - 1) runProjectionTimers(scheduler);
        }
      });
      emitter.activity("command", "completed", "npm test", {
        activityId: "bench-command",
        detail: "Exit code: 0",
      });
      await settleMicrotasks();

      measure(
        `delegated task updates after ${PRIOR_TURNS * TASKS_PER_TURN} earlier tasks`,
        TASKS_PER_TURN * UPDATES_PER_TASK,
        (round) => emitTaskUpdates(identity, `measured-${round}`),
      );
      await endTurn();

      const detail = store.conversationDetail(conversation.id);
      const measuredTraces = detail?.subagents
        .filter(({ turnId }) => turnId === identity.turnId) ?? [];
      expect(measuredTraces).toHaveLength(ROUNDS * TASKS_PER_TURN);
      expect(measuredTraces.every(({ status, isLive }) => status === "completed" && !isLive)).toBe(true);
      expect(detail?.messages.at(-1)?.content).toContain(`Token ${ROUNDS - 1}:${TEXT_DELTAS - 1} of the streamed answer.`);
      expect(detail?.activities.find(({ title }) => title === "npm test")?.detail)
        .toContain(`module-${ROUNDS - 1}-${OUTPUT_DELTAS - 1}.test.ts`);
      expect(eventCounts.get("agent.subagent.updated")).toBe(
        (PRIOR_TURNS + ROUNDS) * TASKS_PER_TURN * UPDATES_PER_TASK,
      );
    } finally {
      store.close();
    }
  });
});
