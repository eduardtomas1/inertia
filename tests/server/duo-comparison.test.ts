import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AgentApprovalDecision,
  ProviderInfo,
} from "../../src/shared/contracts";
import {
  modelSelectionSchema,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { RuntimeStore } from "../../src/server/database";
import { publicRuntimeError } from "../../src/server/runtime-errors";
import type { OwnedProviderStopResult } from "../../src/server/providers";
import {
  providerRunTerminal,
  type ProviderRunCallbacks,
  type ProviderRunInput,
  type ProviderRunResult,
} from "../../src/server/provider/contracts";
import { createConversationCommandHandler } from "../../src/server/runtime/commands/conversation-commands";
import {
  DuoLaunchCoordinator,
  reconcileInterruptedDuoLaunches,
} from "../../src/server/runtime/duo/duo-launch-coordinator";
import { TurnController } from "../../src/server/runtime/turns/turn-controller";
import type {
  TurnControllerHooks,
  TurnProviderRuntime,
} from "../../src/server/runtime/turns/turn-controller-types";
import { recoverInterruptedTurns } from "../../src/server/runtime/turns/turn-recovery";
import { dispatchSettledTurnOwners } from "../../src/server/runtime/turns/turn-settled-orchestration";
import { resolveNativeModelRoute } from "./model-route-fixture";

const temporaryDirectories: string[] = [];


function providerInfo(): ProviderInfo {
  const field = {
    freshness: "fresh" as const,
    provenance: "provider" as const,
    updatedAt: "2030-01-01T00:00:00.000Z",
    lastAttemptedAt: "2030-01-01T00:00:00.000Z",
    refreshing: false,
  };
  return {
    id: "codex",
    label: "Codex",
    command: "fake-codex",
    available: true,
    version: "test",
    executable: "fake-codex",
    installState: "installed",
    authState: "authenticated",
    canRun: true,
    statusMessage: null,
    models: [{
      id: "gpt-test",
      label: "GPT Test",
      description: "Fake model",
      isDefault: true,
      inputModalities: ["text"],
      reasoningOptions: [{ value: "high", label: "High", description: "" }],
      defaultReasoningEffort: "high",
    }],
    rateLimits: [],
    metadataState: { models: field, rateLimits: field },
  };
}

class PairProvider implements TurnProviderRuntime {
  providerCapabilityAvailable(): boolean {
    return true;
  }
  readonly inputs: ProviderRunInput[] = [];
  readonly cancellations: string[] = [];
  readonly callbacks: ProviderRunCallbacks[] = [];
  readonly ownedStopResolvers = new Map<string, () => void>();
  readonly cleanupReceipts = new Map<
    string,
    { runId: string; turnId: string }
  >();
  readonly activeConversations = new Set<string>();
  readonly completions: Array<{
    input: ProviderRunInput;
    resolve: (result: ProviderRunResult) => void;
  }> = [];
  deferOwnedStops = false;
  ownedStopResult: OwnedProviderStopResult = "settled";
  synchronousResults: string[] = [];
  throwOnRun: number | null = null;
  rejectOnRun: number | null = null;

  resolveModelRoute = resolveNativeModelRoute;

  harnessIdFor(input: ProviderRunInput): string {
    return input.harnessId;
  }

  run(
    input: ProviderRunInput,
    callbacks: ProviderRunCallbacks,
  ): Promise<ProviderRunResult> {
    this.inputs.push(input);
    this.callbacks.push(callbacks);
    const conversationId = input.conversationId;
    if (this.inputs.length === this.throwOnRun) {
      // Production ProviderRunCoordinator records an exact receipt when a
      // synchronous pre-harness failure proves that no owned process escaped.
      // Keep this integration fixture on the same stopOwned contract.
      this.cleanupReceipts.set(conversationId, {
        runId: input.runId,
        turnId: input.turnId,
      });
      throw new Error("provider invocation rejected");
    }
    if (this.inputs.length === this.rejectOnRun) {
      this.activeConversations.add(conversationId);
      return Promise.reject(new Error("backend launch rejected before harness start"));
    }
    this.activeConversations.add(conversationId);
    callbacks.onStarted?.();
    const synchronousResult = this.synchronousResults.shift();
    if (synchronousResult !== undefined) {
      this.activeConversations.delete(conversationId);
      this.cleanupReceipts.set(conversationId, {
        runId: input.runId,
        turnId: input.turnId,
      });
      return Promise.resolve({
        ...providerRunTerminal(input, "completed"),
        text: synchronousResult,
        textTruncated: false,
        exitCode: 0,
        signal: null,
        cleanupConfirmed: true,
      });
    }
    return new Promise((resolve) => {
      this.completions.push({
        input,
        resolve: (result) => {
          this.activeConversations.delete(conversationId);
          if (
            result.cleanupConfirmed
            && result.conversationId === input.conversationId
            && result.runId === input.runId
            && result.turnId === input.turnId
          ) {
            this.cleanupReceipts.set(conversationId, {
              runId: input.runId,
              turnId: input.turnId,
            });
          }
          resolve(result);
        },
      });
    });
  }

  completeAll(texts: readonly string[] = []): void {
    for (const [index, { input, resolve }] of this.completions.splice(0).entries()) {
      resolve({
        ...providerRunTerminal(input, "completed"),
        text: texts[index] ?? "",
        textTruncated: false,
        exitCode: 0,
        signal: null,
        cleanupConfirmed: true,
      });
    }
  }

  cancel(conversationId: string): boolean {
    this.cancellations.push(conversationId);
    return true;
  }

  stopOwned(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): Promise<OwnedProviderStopResult> {
    this.cancellations.push(conversationId);
    if (!this.activeConversations.has(conversationId)) {
      const receipt = this.cleanupReceipts.get(conversationId);
      return Promise.resolve(
        receipt?.runId === identity.runId && receipt.turnId === identity.turnId
          ? "settled"
          : "missing",
      );
    }
    if (!this.ownsRun(conversationId, identity)) {
      return Promise.resolve("identity-mismatch");
    }
    if (this.ownedStopResult !== "settled") {
      return Promise.resolve(this.ownedStopResult);
    }
    if (!this.deferOwnedStops) {
      this.activeConversations.delete(conversationId);
      this.cleanupReceipts.set(conversationId, identity);
      return Promise.resolve("settled");
    }
    return new Promise((resolve) => {
      this.ownedStopResolvers.set(conversationId, () => {
        this.ownedStopResolvers.delete(conversationId);
        this.activeConversations.delete(conversationId);
        this.cleanupReceipts.set(conversationId, identity);
        resolve("settled");
      });
    });
  }

  resolveOwnedStop(conversationId: string): void {
    this.ownedStopResolvers.get(conversationId)?.();
  }

  isRunning(conversationId: string): boolean {
    return this.activeConversations.has(conversationId);
  }

  ownsRun(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): boolean {
    return this.activeConversations.has(conversationId)
      && this.inputs.some((input) =>
        input.conversationId === conversationId
        && input.runId === identity.runId
        && input.turnId === identity.turnId);
  }

  respondToApproval(
    _conversationId: string,
    _requestId: string,
    _decision: AgentApprovalDecision,
  ): boolean {
    return false;
  }

  respondToInput(): boolean {
    return false;
  }

  disposeAll(): Promise<void> {
    return Promise.resolve();
  }
}

interface DuoTestRuntime {
  controller: TurnController;
  databasePath: string;
  projectId: string;
  provider: PairProvider;
  store: RuntimeStore;
  workspace: string;
}

function confirmPriorRuntimeCleanup(store: RuntimeStore): void {
  const ownership = store.providerRunOwnership.all();
  expect(ownership.length).toBeGreaterThan(0);
  for (const owned of ownership) {
    store.providerRunOwnership.clear(owned.turnId, owned.runId);
  }
}

async function createRuntime(
  hookOverrides: Partial<TurnControllerHooks> = {},
): Promise<DuoTestRuntime> {
  const directory = await mkdtemp(join(tmpdir(), "inertia-duo-launch-"));
  temporaryDirectories.push(directory);
  const workspace = join(directory, "workspace");
  await mkdir(workspace);
  const databasePath = join(directory, "inertia.sqlite");
  const store = new RuntimeStore(databasePath, workspace, {
    recoverInterruptedRuns: false,
  });
  const project = store.createProject("Duo project", workspace);
  const provider = new PairProvider();
  const controller = new TurnController(
    store,
    provider,
    new Map(),
    new Map(),
    new Map(),
    {
      broadcast: () => undefined,
      broadcastSnapshot: () => undefined,
      providerInfo: () => [providerInfo()],
      ...hookOverrides,
    },
  );
  return {
    controller,
    databasePath,
    projectId: project.id,
    provider,
    store,
    workspace,
  };
}

function preparePayload(
  runtime: DuoTestRuntime,
  useWorktree = false,
): Parameters<DuoLaunchCoordinator["prepare"]>[0] {
  const modelSelection = modelSelectionSchema.parse(providerNativeModelSelection({
    providerId: "codex",
    modelId: "gpt-test",
    alias: "GPT Test",
    reasoningEffort: "high",
  }));
  return {
    launchId: randomUUID(),
    prompt: "Prepare both sides before dispatch.",
    sides: [
      {
        projectId: runtime.projectId,
        title: "Prepared left",
        modelSelection,
        interactionMode: "plan",
        accessMode: "supervised",
        activate: false,
        useWorktree,
      },
      {
        projectId: runtime.projectId,
        title: "Prepared right",
        modelSelection,
        interactionMode: "build",
        accessMode: "full",
        activate: false,
        useWorktree,
      },
    ],
  };
}

function comparisonPreparePayload(
  runtime: DuoTestRuntime,
): Parameters<DuoLaunchCoordinator["prepare"]>[0] {
  const payload = preparePayload(runtime);
  return {
    ...payload,
    comparison: {
      projectId: runtime.projectId,
      title: "Independent judge",
      modelSelection: payload.sides[0].modelSelection,
      interactionMode: "plan",
      accessMode: "supervised",
      activate: false,
    },
  };
}

function comparisonCoordinator(
  runtime: DuoTestRuntime,
  options: ConstructorParameters<typeof DuoLaunchCoordinator>[6] = {},
): DuoLaunchCoordinator {
  return new DuoLaunchCoordinator(
    runtime.store,
    { resolveModelRoute: resolveNativeModelRoute },
    {
      validateSelection: (selection: unknown) => selection,
      readiness: async () => null,
    } as never,
    runtime.controller,
    join(runtime.workspace, ".inertia"),
    () => [providerInfo()],
    options,
  );
}

async function settleNextProvider(
  runtime: DuoTestRuntime,
  text: string,
  status: "completed" | "failed" = "completed",
): Promise<void> {
  const completion = runtime.provider.completions.shift();
  if (!completion) throw new Error("Expected an active provider completion.");
  completion.resolve({
    ...providerRunTerminal(completion.input, status),
    text,
    textTruncated: false,
    exitCode: status === "completed" ? 0 : 1,
    signal: null,
    cleanupConfirmed: true,
    ...(status === "failed" ? { error: "Expected provider failure" } : {}),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })));
});

describe("Duo third-model comparison", () => {
  it.each(["left", "right", "judge"] as const)("rejects a managed scratch %s before creating shared-root chats", async (target) => {
    const runtime = await createRuntime();
    try {
      const scratchPath = join(runtime.workspace, "scratch");
      await mkdir(scratchPath);
      const scratch = runtime.store.createProject("No project", scratchPath, {
        workspaceKind: "scratch", activate: false,
      });
      const payload = comparisonPreparePayload(runtime);
      if (target === "judge") payload.comparison!.projectId = scratch.id;
      else payload.sides[target === "left" ? 0 : 1].projectId = scratch.id;

      const failure = await comparisonCoordinator(runtime).prepare(payload).then(() => null, (error: unknown) => error);
      expect(publicRuntimeError(failure)).toBe("Choose a project for each Duo chat and comparison.");
      expect(runtime.store.shellSnapshot().conversations).toEqual([]);
      expect(runtime.store.findPairedLaunch(payload.launchId)).toBeNull();
      expect(runtime.provider.completions).toEqual([]);
    } finally {
      runtime.store.close();
    }
  });

  it.each(["throw", "reject"])("dispatches the durable judge once despite a sibling owner's %s", async (mode) => {
    let launches!: DuoLaunchCoordinator;
    const sourceOwner = vi.fn(() => {
      if (mode === "reject") return Promise.reject(new Error("source follow-up unavailable"));
      throw new Error("source follow-up unavailable");
    });
    const runtime = await createRuntime({
      onTurnSettled: (turn) => dispatchSettledTurnOwners(turn, [
        sourceOwner, (settled) => launches.onTurnSettled(settled),
      ]),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    await settleNextProvider(runtime, "Source A");
    await settleNextProvider(runtime, "Source B");
    await runtime.controller.drainSettlementTasks();
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison)
      .toMatchObject({ state: "running", attempt: 1 });
    expect(sourceOwner).toHaveBeenCalledTimes(2);
    for (const side of prepared.sides) {
      expect(runtime.store.agentTurn(side.turnId).status).toBe("completed");
      expect(runtime.store.conversationDetail(side.conversationId)!.activities
        .some(({ detail }) => detail?.includes('"effect":"orchestration"'))).toBe(true);
    }
    await launches.onTurnSettled(runtime.store.agentTurn(prepared.sides[0].turnId));
    await launches.onTurnSettled(runtime.store.agentTurn(prepared.sides[1].turnId));
    expect(runtime.provider.inputs).toHaveLength(3);
    await settleNextProvider(runtime, "Judge result");
    await runtime.controller.drainSettlementTasks();
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison)
      .toMatchObject({ state: "completed", attempt: 1 });
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();
  });

  it("recovers a failed Duo handoff from its existing durable waiting row after restart", async () => {
    const runtime = await createRuntime({
      onTurnSettled: (turn) => dispatchSettledTurnOwners(turn, [
        () => { throw new Error("Duo owner unavailable before accepting handoff"); },
      ]),
    });
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    await settleNextProvider(runtime, "Saved source A");
    await settleNextProvider(runtime, "Saved source B");
    await runtime.controller.drainSettlementTasks();
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison)
      .toMatchObject({ state: "waiting", attempt: 0 });
    expect(runtime.store.providerRunOwnership.all()).toEqual([]);
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();

    const store = new RuntimeStore(runtime.databasePath, runtime.workspace, { recoverInterruptedRuns: false });
    const provider = new PairProvider();
    let restarted!: DuoLaunchCoordinator;
    const controller = new TurnController(store, provider, new Map(), new Map(), new Map(), {
      providerInfo: () => [providerInfo()], broadcast: () => {}, broadcastSnapshot: () => {},
      onTurnSettled: (turn) => restarted.onTurnSettled(turn),
    });
    const recovered = { ...runtime, store, provider, controller };
    restarted = comparisonCoordinator(recovered);
    try {
      expect(recoverInterruptedTurns(store).recoveredTurns).toEqual([]);
      for (const side of prepared.sides) {
        const saved = store.agentTurn(side.turnId);
        expect(saved.status).toBe("completed");
        expect(store.conversation(side.conversationId).status).toBe("completed");
        expect(store.workspaceRun(saved.runId).status).toBe("succeeded");
        expect(store.conversationDetail(side.conversationId)!.activities
          .some(({ detail }) => detail?.includes('"effect":"orchestration"'))).toBe(true);
      }
      await restarted.resumeComparisons();
      await restarted.onTurnSettled(store.agentTurn(prepared.sides[1].turnId));
      expect(store.pairedLaunch(prepared.launchId).comparison)
        .toMatchObject({ state: "running", attempt: 1 });
      expect(provider.inputs).toHaveLength(1);
      expect(provider.inputs[0]!.prompt).toContain("Saved source A");
      expect(provider.inputs[0]!.prompt).toContain("Saved source B");
      await settleNextProvider(recovered, "Recovered judge result");
      await controller.drainSettlementTasks();
      expect(store.pairedLaunch(prepared.launchId).comparison)
        .toMatchObject({ state: "completed", attempt: 1 });
    } finally {
      await controller.dispose("runtime-shutdown");
      store.close();
    }
  });

  it("finalizes the quarantined active turn but keeps its ownership row when provider cleanup is unconfirmed", async () => {
    const broadcastSnapshot = vi.fn();
    const runtime = await createRuntime({ broadcastSnapshot });
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(preparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    const side = prepared.sides[0];
    runtime.provider.ownedStopResult = "force-detached";
    broadcastSnapshot.mockClear();

    await expect(runtime.controller.reconcileInactiveDuoTurn(
      prepared.launchId,
      side.conversationId,
      side.turnId,
    )).resolves.toBe(false);

    expect(runtime.store.agentTurn(side.turnId)).toMatchObject({
      status: "cancelled",
      runState: { state: "cancelled" },
    });
    expect(runtime.store.providerRunOwnership.all()).toContainEqual(
      expect.objectContaining({ turnId: side.turnId }),
    );
    expect(broadcastSnapshot).toHaveBeenCalled();
    runtime.store.close();
  });

  it("waits for both locked terminal turns and sends only bounded attributed evidence", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    const judgeId = prepared.comparison?.conversationId;
    expect(judgeId).toBeTruthy();
    expect(new Set([
      prepared.sides[0].conversationId,
      prepared.sides[1].conversationId,
      judgeId,
    ]).size).toBe(3);
    expect(runtime.store.conversation(judgeId!)).toMatchObject({
      title: "Independent judge",
      projectId: runtime.projectId,
      providerSessionId: null,
      interactionMode: "plan",
      accessMode: "supervised",
    });
    runtime.store.updateConversation(prepared.sides[0].conversationId, {
      providerSessionId: "source-session-must-not-cross",
    });
    runtime.store.addActivity({
      conversationId: prepared.sides[0].conversationId,
      runId: runtime.store.agentTurn(prepared.sides[0].turnId).runId,
      turnId: prepared.sides[0].turnId,
      kind: "tool",
      title: "hidden-tool-history-must-not-cross",
      detail: runtime.workspace,
      status: "completed",
    });

    await expect(launches.dispatch(prepared.launchId)).resolves.toMatchObject({
      state: "running",
      comparison: { state: "waiting", attempt: 0 },
    });
    await settleNextProvider(runtime, "Source A result");
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[0].turnId),
    );
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison?.state)
      .toBe("waiting");
    expect(runtime.provider.inputs).toHaveLength(2);

    await settleNextProvider(runtime, "B".repeat(30_000));
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    const running = runtime.store.pairedLaunch(prepared.launchId);
    expect(running.comparison).toMatchObject({
      state: "running",
      attempt: 1,
      conversationId: judgeId,
    });
    expect(runtime.provider.inputs).toHaveLength(3);
    const judgePrompt = runtime.provider.inputs[2]!.prompt;
    expect(judgePrompt.length).toBeLessThanOrEqual(20_000);
    expect(judgePrompt).toContain("## A — quoted evidence");
    expect(judgePrompt).toContain("Source A result");
    expect(judgePrompt).toContain("## B — quoted evidence");
    expect(judgePrompt).toContain("B assistant result truncated by Inertia");
    expect(judgePrompt).toContain("Authoritative terminal status: completed");
    expect(judgePrompt).not.toContain("source-session-must-not-cross");
    expect(judgePrompt).not.toContain("hidden-tool-history-must-not-cross");
    expect(judgePrompt).not.toContain(runtime.workspace);
    expect(judgePrompt).not.toContain("Prepared left");
    expect(judgePrompt).not.toContain("gpt-test");
    expect(judgePrompt).not.toContain("Access used by source");
    expect(judgePrompt).not.toContain("Reasoning:");

    await settleNextProvider(runtime, "Source A is stronger.");
    const comparisonTurnId = running.comparison?.turnId;
    expect(comparisonTurnId).toBeTruthy();
    await launches.onTurnSettled(runtime.store.agentTurn(comparisonTurnId!));
    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "completed",
      attempt: 1,
    });
    const judgeDetail = runtime.store.conversationDetail(judgeId!);
    expect(judgeDetail?.messages.map(({ role, content }) => ({ role, content })))
      .toEqual([
        { role: "user", content: judgePrompt },
        { role: "assistant", content: "Source A is stronger." },
      ]);
    const side = (index: 0 | 1) => {
      const conversation = runtime.store.conversation(prepared.sides[index].conversationId);
      return {
        conversationId: conversation.id,
        providerId: conversation.providerId,
        title: conversation.title,
        status: "completed",
        filesChanged: expect.toSatisfy((value: unknown) => value === null || Number.isInteger(value)),
      };
    };
    expect(judgeDetail?.messages[0]?.duoComparison).toEqual({
      launchId: prepared.launchId,
      sides: [side(0), side(1)],
    });
    expect(judgeDetail?.messages[1]).not.toHaveProperty("duoComparison");
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).not.toThrow();
    runtime.store.close();
  });

  it("still dispatches the judge when both source turns settle in one tick", async () => {
    // Production wires onTurnSettled straight into the coordinator, and both
    // agents finishing together is ordinary rather than exotic. Driving the real
    // hook keeps the settlement interleaving authentic instead of serialising it
    // with an await between the two sides.
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    expect(runtime.provider.completions).toHaveLength(2);

    const [first, second] = runtime.provider.completions.splice(0, 2) as [
      (typeof runtime.provider.completions)[number],
      (typeof runtime.provider.completions)[number],
    ];
    for (const [index, completion] of [first, second].entries()) {
      completion.resolve({
        ...providerRunTerminal(completion.input, "completed"),
        text: `Source ${index === 0 ? "A" : "B"} settled together`,
        textTruncated: false,
        exitCode: 0,
        signal: null,
      cleanupConfirmed: true,
      });
    }
    await vi.waitFor(() => expect(runtime.provider.inputs).toHaveLength(3));

    // A comparison stranded in "waiting" holds the source deletion lock with no
    // terminal state for the user to cancel, so the judge must have advanced.
    const comparison = runtime.store.pairedLaunch(prepared.launchId).comparison;
    expect(comparison?.state).not.toBe("waiting");
    expect(comparison).toMatchObject({
      state: "running",
      attempt: 1,
      conversationId: prepared.comparison?.conversationId,
    });
    expect(runtime.provider.inputs).toHaveLength(3);
    expect(runtime.provider.inputs[2]?.prompt)
      .toContain("Source A settled together");
    expect(runtime.provider.inputs[2]?.prompt)
      .toContain("Source B settled together");
    runtime.store.close();
  });

  it("waits for a terminal-projection workflow refresh before starting the judge", async () => {
    let launches!: DuoLaunchCoordinator;
    let runtime!: DuoTestRuntime;
    let observeTerminalProjection = false;
    let workflowReservation: boolean | null = null;
    const broadcastSnapshot = (): void => {
      if (!observeTerminalProjection || workflowReservation !== null) return;
      const launch = runtime.store.pairedLaunch(prepared.launchId);
      if (launch.sides.some(({ turnId }) => (
        !turnId || runtime.store.agentTurn(turnId).status !== "completed"
      ))) return;
      // A terminal snapshot changes the renderer workflow route identity from
      // a new thread to the provider session. The resulting background native
      // workflow refresh arrives on a later microtask and reserves the source
      // checkout while its one-shot provider control request is in flight.
      queueMicrotask(() => {
        workflowReservation = runtime.store.conversationWork.reserve(
          prepared.sides[1].conversationId,
        );
        setTimeout(() => {
          runtime.store.conversationWork.release(
            prepared.sides[1].conversationId,
          );
        }, 10);
      });
    };
    runtime = await createRuntime({
      broadcastSnapshot,
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    observeTerminalProjection = true;

    runtime.provider.completeAll(["Source A", "Source B"]);
    await vi.waitFor(() => {
      expect(runtime.store.pairedLaunch(prepared.launchId).comparison)
        .toMatchObject({ state: "running", attempt: 1 });
    }, { timeout: 5_000 });

    expect(workflowReservation).toBe(true);
    expect(runtime.provider.inputs).toHaveLength(3);
    runtime.store.close();
  });

  it("keeps the judge waiting while its folder is held and starts it once released", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime, {
      comparisonCheckoutAcquireTimeoutMs: 20,
      judgeRetryInitialDelayMs: 20,
    });
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    expect(runtime.store.conversationWork.reserve(
      prepared.sides[1].conversationId,
    )).toBe(true);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));

    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "waiting",
      attempt: 0,
      error: "Another operation, such as a resumed terminal, a run or a review, is using the judge's folder.",
    });
    expect(runtime.provider.inputs).toHaveLength(2);
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    expect(launches.status(prepared.launchId).comparison?.state).toBe("waiting");

    runtime.store.conversationWork.release(prepared.sides[1].conversationId);
    await vi.waitFor(() => {
      expect(launches.status(prepared.launchId).comparison).toMatchObject({
        state: "running",
        attempt: 1,
        error: null,
      });
    }, { timeout: 5_000 });
    expect(runtime.provider.inputs).toHaveLength(3);
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();
  });

  it("starts the judge while another chat is busy in the same folder", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    const neighbour = runtime.store.createConversation(
      runtime.projectId,
      "Unrelated chat in the same folder",
      { activate: false },
    );
    const busy = runtime.controller.queue({
      conversationId: neighbour.id,
      content: "Keep working here.",
    });
    expect(runtime.controller.start(busy.turn.id)).toBe(true);
    await vi.waitFor(() => expect(runtime.provider.inputs).toHaveLength(3));
    expect(runtime.controller.hasActiveCheckout(runtime.workspace)).toBe(true);

    await settleNextProvider(runtime, "Source A");
    await settleNextProvider(runtime, "Source B");
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "running",
      attempt: 1,
      error: null,
    });
    expect(runtime.provider.inputs).toHaveLength(4);
    expect(runtime.controller.isActive(neighbour.id)).toBe(true);
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();
  });

  it("keeps the real cause when the judge cannot start", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    vi.spyOn(runtime.controller, "queue").mockImplementationOnce(() => {
      throw new Error("The judge route lost its credentials.");
    });

    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "failed",
      attempt: 1,
      error:
        "The judge could not start: The judge route lost its credentials.",
    });
    runtime.store.close();
  });

  it("releases a failed comparison when one of its chats is deleted", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    vi.spyOn(runtime.controller, "queue").mockImplementationOnce(() => {
      throw new Error("Judge unavailable.");
    });
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).toThrow(/locked comparison/u);

    await expect(launches.reconcileConversationDeletion(
      prepared.sides[0].conversationId,
      "conversation-delete:test",
    )).resolves.toBe(true);

    expect(launches.status(prepared.launchId).comparison?.state).toBe("cancelled");
    runtime.store.deleteConversation(prepared.sides[0].conversationId);
    expect(runtime.store.conversation(prepared.sides[1].conversationId)).toBeTruthy();
    runtime.store.close();
  });

  it("keeps a failed comparison when deleting one of its chats is refused for another reason", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    vi.spyOn(runtime.controller, "queue").mockImplementationOnce(() => {
      throw new Error("Judge unavailable.");
    });
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("failed");
    vi.spyOn(runtime.store, "hasRecordedActiveWorkspaceRunForConversation")
      .mockImplementation((id) => id === prepared.sides[0].conversationId);
    const handler = createConversationCommandHandler({
      store: runtime.store,
      duoLaunches: launches,
      providerTerminalResumes: {
        acquireAtCheckout: () => true,
        release: () => undefined,
      },
    } as never);

    await expect(handler({} as never, {
      type: "conversation.delete",
      requestId: randomUUID(),
      payload: { conversationId: prepared.sides[0].conversationId },
    })).rejects.toThrow("Stop the active run or review before deleting this thread.");

    expect(launches.status(prepared.launchId).comparison?.state).toBe("failed");
    expect(runtime.store.conversation(prepared.sides[0].conversationId)).toBeTruthy();
    runtime.store.close();
  });

  it("releases a judge waiting for its folder when its chat is deleted", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime, {
      comparisonCheckoutAcquireTimeoutMs: 0,
      judgeRetryInitialDelayMs: 60_000,
    });
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(runtime.store.conversationWork.reserve(
      prepared.sides[0].conversationId,
    )).toBe(true);
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("waiting");

    await expect(launches.reconcileConversationDeletion(
      prepared.comparison!.conversationId,
      "conversation-delete:test",
    )).resolves.toBe(true);

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "cancelled",
      error: null,
    });
    runtime.store.deleteConversation(prepared.comparison!.conversationId);
    runtime.store.conversationWork.release(prepared.sides[0].conversationId);
    expect(runtime.provider.inputs).toHaveLength(2);
    runtime.store.close();
  });

  it("keeps the provider's reason when the judge turn fails", async () => {
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    await settleNextProvider(runtime, "Source A");
    await settleNextProvider(runtime, "Source B");
    await runtime.controller.drainSettlementTasks();
    expect(launches.status(prepared.launchId).comparison?.state).toBe("running");

    await settleNextProvider(runtime, "", "failed");
    await runtime.controller.drainSettlementTasks();

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "failed",
      error: expect.stringMatching(/^The judge turn failed: .*Expected provider failure.*\.$/u),
    });
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();
  });

  it("lets deletion interrupt a judge start that is still waiting for its folder", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime, {
      comparisonCheckoutAcquireTimeoutMs: 10_000,
    });
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(runtime.store.conversationWork.reserve(
      prepared.sides[0].conversationId,
    )).toBe(true);
    const starting = launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 30));

    const startedAt = Date.now();
    await expect(launches.reconcileConversationDeletion(
      prepared.comparison!.conversationId,
      "conversation-delete:test",
    )).resolves.toBe(true);
    await starting;

    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(launches.status(prepared.launchId).comparison?.state).toBe("cancelled");
    expect(runtime.provider.inputs).toHaveLength(2);
    runtime.store.conversationWork.release(prepared.sides[0].conversationId);
    runtime.store.close();
  });

  it("puts an explicit retry back to waiting while the judge folder is held", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime, {
      comparisonCheckoutAcquireTimeoutMs: 0,
      judgeRetryInitialDelayMs: 20,
    });
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    vi.spyOn(runtime.controller, "queue").mockImplementationOnce(() => {
      throw new Error("Transient queue failure.");
    });
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("failed");

    expect(runtime.store.conversationWork.reserve(
      prepared.sides[0].conversationId,
    )).toBe(true);
    expect(await launches.retryComparison(prepared.launchId)).toMatchObject({
      comparison: { state: "waiting", attempt: 1, turnId: null },
    });
    runtime.store.conversationWork.release(prepared.sides[0].conversationId);
    await vi.waitFor(() => {
      expect(launches.status(prepared.launchId).comparison).toMatchObject({
        state: "running",
        attempt: 2,
      });
    }, { timeout: 5_000 });
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();
  });

  it("starts the judge when a second retry lands while the first waits for its folder", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime, {
      comparisonCheckoutAcquireTimeoutMs: 100,
      judgeRetryInitialDelayMs: 60_000,
    });
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    vi.spyOn(runtime.controller, "queue").mockImplementationOnce(() => {
      throw new Error("Transient queue failure.");
    });
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("failed");
    expect(runtime.store.conversationWork.reserve(
      prepared.sides[0].conversationId,
    )).toBe(true);

    const first = launches.retryComparison(prepared.launchId);
    const second = launches.retryComparison(prepared.launchId);
    setTimeout(() => {
      runtime.store.conversationWork.release(prepared.sides[0].conversationId);
    }, 150);
    await Promise.all([first, second]);

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "running",
      attempt: 2,
      error: null,
    });
    expect(runtime.provider.inputs).toHaveLength(3);
    await runtime.controller.dispose("runtime-shutdown");
    runtime.store.close();
  });

  it("leaves checkout-blocked judge admission waiting during shutdown", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    expect(runtime.store.conversationWork.reserve(
      prepared.sides[1].conversationId,
    )).toBe(true);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));

    const transition = launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    const shutdown = runtime.controller.dispose("runtime-shutdown");
    await Promise.all([transition, shutdown]);

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "waiting",
      attempt: 0,
    });
    expect(runtime.provider.inputs).toHaveLength(2);
    runtime.store.conversationWork.release(prepared.sides[1].conversationId);
    runtime.store.close();
  });

  it.each([
    { label: "returns false", throws: false },
    { label: "throws", throws: true },
  ])("releases acquired judge checkout when the durable claim $label", async ({
    throws,
  }) => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const claim = vi.spyOn(runtime.store, "claimPairedLaunchComparison");
    if (throws) {
      claim.mockImplementation(() => {
        throw new Error("claim failed");
      });
    } else {
      claim.mockReturnValue(false);
    }

    const transition = launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    if (throws) {
      await expect(transition).rejects.toThrow("claim failed");
    } else {
      await expect(transition).resolves.toBeUndefined();
    }

    expect(runtime.store.conversationWork.hasConversation(
      prepared.comparison!.conversationId,
    )).toBe(false);
    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "waiting",
      attempt: 0,
    });
    runtime.store.close();
  });

  it("rechecks comparison eligibility after synchronous source settlement", async () => {
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    runtime.provider.synchronousResults.push("Fast source A", "Fast source B");

    await expect(launches.dispatch(prepared.launchId)).resolves.toMatchObject({
      state: "running",
      comparison: { state: "running", attempt: 1 },
    });
    expect(runtime.store.pairedLaunch(prepared.launchId).sides).toEqual([
      expect.objectContaining({ dispatchState: "started" }),
      expect.objectContaining({ dispatchState: "started" }),
    ]);
    expect(runtime.provider.inputs).toHaveLength(3);
    expect(runtime.provider.inputs[2]?.prompt).toContain("Fast source A");
    expect(runtime.provider.inputs[2]?.prompt).toContain("Fast source B");
    await launches.cancelComparison(prepared.launchId);
    runtime.store.close();
  });

  it("does not judge terminal sources from a partial dispatch", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    runtime.provider.throwOnRun = 2;

    await expect(launches.dispatch(prepared.launchId)).resolves.toMatchObject({
      state: "interrupted",
      sides: [
        { dispatchState: "started" },
        { dispatchState: "failed" },
      ],
    });
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[0].turnId),
    );
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );

    expect(runtime.provider.inputs).toHaveLength(2);
    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "cancelled",
      attempt: 0,
    });
    runtime.store.close();
  });

  it("releases the comparison lock when neither source dispatch starts", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    runtime.provider.throwOnRun = 1;

    await expect(launches.dispatch(prepared.launchId)).resolves.toMatchObject({
      state: "failed",
      sides: [
        { dispatchState: "failed" },
        { dispatchState: "failed" },
      ],
      comparison: { state: "cancelled", attempt: 0 },
    });
    await runtime.controller.drainSettlementTasks();

    expect(runtime.provider.inputs).toHaveLength(1);
    expect(runtime.store.pendingPairedLaunchIds([runtime.projectId], 8))
      .toEqual({ launchIds: [], hasMore: false });
    for (const conversationId of [
      prepared.sides[0].conversationId,
      prepared.sides[1].conversationId,
      prepared.comparison!.conversationId,
    ]) {
      expect(() => runtime.store.assertConversationDeletionAllowed(conversationId))
        .not.toThrow();
    }
    runtime.store.close();
  });

  it("does not resume a waiting comparison from a partial dispatch", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    runtime.provider.throwOnRun = 2;
    await launches.dispatch(prepared.launchId);
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    const provider = new PairProvider();
    const controller = new TurnController(
      reopened,
      provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [providerInfo()],
      },
    );
    const restarted = new DuoLaunchCoordinator(
      reopened,
      { resolveModelRoute: resolveNativeModelRoute },
      {} as never,
      controller,
      join(runtime.workspace, ".inertia"),
      () => [providerInfo()],
    );

    await restarted.resumeComparisons();

    expect(provider.inputs).toHaveLength(0);
    expect(restarted.status(prepared.launchId)).toMatchObject({
      state: "interrupted",
      comparison: { state: "cancelled", attempt: 0 },
    });
    await controller.dispose();
    reopened.close();
  });

  it("defers a shutdown-settled comparison for restart", async () => {
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.deferOwnedStops = true;
    const cleanupWait = vi.spyOn(runtime.controller, "waitForProviderCleanup");

    const cancelledConversationId = prepared.sides[0].conversationId;
    expect(runtime.controller.cancel(cancelledConversationId)).toBe(true);
    const survivorIndex = runtime.provider.completions.findIndex(({ input }) =>
      input.conversationId === prepared.sides[1].conversationId);
    const survivor = runtime.provider.completions.splice(survivorIndex, 1)[0]!;
    survivor.resolve({
      ...providerRunTerminal(survivor.input, "completed"),
      text: "Settled immediately before shutdown",
      textTruncated: false,
      exitCode: 0,
      signal: null,
    cleanupConfirmed: true,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(runtime.provider.ownedStopResolvers.has(cancelledConversationId))
      .toBe(true);
    // A cancelling source is not terminal comparison input until its exact
    // owned provider has stopped, so comparison cleanup admission has not yet
    // begun.
    expect(cleanupWait).not.toHaveBeenCalled();
    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "waiting",
      attempt: 0,
    });

    // startComparison is now suspended on the cancelled source's cleanup.
    // Closing admission before that barrier resolves is the precise race.
    const shutdown = runtime.controller.dispose("runtime-shutdown");
    runtime.provider.resolveOwnedStop(cancelledConversationId);
    await shutdown;

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "waiting",
      attempt: 0,
    });
    expect(runtime.provider.inputs).toHaveLength(2);
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    const provider = new PairProvider();
    const controller = new TurnController(
      reopened,
      provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [providerInfo()],
      },
    );
    const restarted = new DuoLaunchCoordinator(
      reopened,
      { resolveModelRoute: resolveNativeModelRoute },
      {} as never,
      controller,
      join(runtime.workspace, ".inertia"),
      () => [providerInfo()],
    );

    await restarted.resumeComparisons();

    expect(restarted.status(prepared.launchId).comparison).toMatchObject({
      state: "running",
      attempt: 1,
    });
    expect(provider.inputs).toHaveLength(1);
    await restarted.cancelComparison(prepared.launchId);
    await controller.dispose();
    reopened.close();
  });

  it("cancels a live judge provider when an interrupted launch is acknowledged", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["Source A", "Source B"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[0].turnId),
    );
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("running");

    runtime.store.failPairedLaunch(
      prepared.launchId,
      "interrupted",
      "Injected parent interruption after judge start.",
    );
    const judgeConversationId = prepared.comparison!.conversationId;
    expect(runtime.provider.cancellations).not.toContain(judgeConversationId);
    runtime.provider.deferOwnedStops = true;

    const acknowledgement = launches.acknowledgeInterrupted(prepared.launchId);
    expect(runtime.provider.ownedStopResolvers.has(judgeConversationId))
      .toBe(true);
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison?.state)
      .not.toBe("cancelled");
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).toThrow(/acknowledge an interrupted dispatch|locked comparison/u);

    runtime.provider.resolveOwnedStop(judgeConversationId);
    await expect(acknowledgement).resolves
      .toMatchObject({
      state: "failed",
      comparison: { state: "cancelled" },
    });
    expect(runtime.provider.cancellations).toContain(judgeConversationId);
    runtime.store.close();
  });

  it("keeps launch deletion locked until cancelled providers detach", async () => {
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.deferOwnedStops = true;

    const cancellation = launches.cancel(prepared.launchId);
    for (const { conversationId } of prepared.sides) {
      expect(runtime.provider.ownedStopResolvers.has(conversationId)).toBe(true);
      expect(() => runtime.store.assertConversationDeletionAllowed(conversationId))
        .toThrow(/active Duo launch|locked comparison/u);
    }
    expect(() => runtime.store.assertProjectDeletionAllowed(runtime.projectId))
      .toThrow(/active Duo launch|locked comparison/u);
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison?.state)
      .toBe("waiting");

    for (const { conversationId } of prepared.sides) {
      runtime.provider.resolveOwnedStop(conversationId);
    }
    await expect(cancellation).resolves.toMatchObject({
      state: "cancelled",
      comparison: { state: "cancelled" },
    });
    for (const { conversationId } of prepared.sides) {
      expect(() => runtime.store.assertConversationDeletionAllowed(conversationId))
        .not.toThrow();
    }
    runtime.store.close();
  });

  it("keeps a no-comparison launch locked while cancelled providers detach", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(preparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.deferOwnedStops = true;

    const cancellation = launches.cancel(prepared.launchId);
    expect(runtime.store.pairedLaunch(prepared.launchId)).toMatchObject({
      state: "running",
      cancelRequested: true,
    });
    for (const { conversationId } of prepared.sides) {
      expect(runtime.provider.ownedStopResolvers.has(conversationId)).toBe(true);
      expect(() => runtime.store.assertConversationDeletionAllowed(conversationId))
        .toThrow(/active Duo launch/u);
      expect(() => runtime.store.deleteConversation(conversationId))
        .toThrow(/active Duo launch/u);
    }
    expect(() => runtime.store.assertProjectDeletionAllowed(runtime.projectId))
      .toThrow(/active Duo launch/u);
    expect(() => runtime.store.removeProject(runtime.projectId))
      .toThrow(/active Duo launch/u);

    for (const { conversationId } of prepared.sides) {
      runtime.provider.resolveOwnedStop(conversationId);
    }
    await expect(cancellation).resolves.toMatchObject({ state: "cancelled" });
    for (const { conversationId } of prepared.sides) {
      expect(() => runtime.store.assertConversationDeletionAllowed(conversationId))
        .not.toThrow();
    }
    runtime.store.close();
  });

  it.each([
    { label: "without a comparison", withComparison: false },
    { label: "with a comparison", withComparison: true },
  ])("finishes a requested cancellation after restart $label", async ({
    withComparison,
  }) => {
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(withComparison
      ? comparisonPreparePayload(runtime)
      : preparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.deferOwnedStops = true;

    // Simulate process loss after the durable request and terminal turn writes,
    // but before the provider-cleanup barriers let cancel() finalize the launch.
    const abandonedCancellation = launches.cancel(prepared.launchId);
    for (const { conversationId } of prepared.sides) {
      expect(runtime.provider.ownedStopResolvers.has(conversationId)).toBe(true);
    }
    expect(runtime.store.pairedLaunch(prepared.launchId)).toMatchObject({
      state: "running",
      cancelRequested: true,
      ...(withComparison ? { comparison: { state: "waiting" } } : {}),
    });
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    confirmPriorRuntimeCleanup(reopened);
    recoverInterruptedTurns(reopened);
    await reconcileInterruptedDuoLaunches(reopened);

    expect(reopened.pairedLaunch(prepared.launchId)).toMatchObject({
      state: "cancelled",
      cancelRequested: true,
      ...(withComparison ? { comparison: { state: "cancelled" } } : {}),
    });
    expect(reopened.pendingPairedLaunchIds([runtime.projectId], 8))
      .toMatchObject({ launchIds: [] });
    for (const { conversationId } of prepared.sides) {
      expect(() => reopened.assertConversationDeletionAllowed(conversationId))
        .not.toThrow();
    }
    expect(() => reopened.assertProjectDeletionAllowed(runtime.projectId))
      .not.toThrow();
    reopened.close();

    for (const { conversationId } of prepared.sides) {
      runtime.provider.resolveOwnedStop(conversationId);
    }
    await expect(abandonedCancellation).rejects
      .toThrow(/database connection is not open/u);
  });

  it("releases the comparison lock when an interrupted launch is acknowledged", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    // An ambiguous provider dispatch is the documented route to "interrupted",
    // which is the one state the UI asks the user to acknowledge.
    runtime.provider.rejectOnRun = 1;
    await expect(launches.dispatch(prepared.launchId)).resolves.toMatchObject({
      state: "interrupted",
    });
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison?.state)
      .toBe("cancelled");

    await expect(launches.acknowledgeInterrupted(prepared.launchId)).resolves
      .toMatchObject({ state: "failed" });

    // Acknowledgement remains responsible for releasing legacy waiting rows,
    // while fresh failed/partial dispatches now cancel comparison atomically.
    // Either route must leave the launch deletable and no longer pending.
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison?.state)
      .not.toBe("waiting");
    expect(runtime.store.pendingPairedLaunchIds([runtime.projectId], 8))
      .toMatchObject({ launchIds: [] });
    for (const conversationId of [
      prepared.sides[0].conversationId,
      prepared.sides[1].conversationId,
      prepared.comparison!.conversationId,
    ]) {
      expect(() => runtime.store.assertConversationDeletionAllowed(conversationId))
        .not.toThrow();
    }
    expect(() => runtime.store.assertProjectDeletionAllowed(runtime.projectId))
      .not.toThrow();
    runtime.store.close();
  });

  it("waits for a cancelled source to detach before dispatching the judge", async () => {
    let launches!: DuoLaunchCoordinator;
    const runtime = await createRuntime({
      onTurnSettled: (turn) => launches.onTurnSettled(turn),
    });
    launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.deferOwnedStops = true;

    const cancelledConversationId = prepared.sides[0].conversationId;
    expect(runtime.controller.cancel(cancelledConversationId)).toBe(true);
    expect(runtime.provider.ownedStopResolvers.has(cancelledConversationId))
      .toBe(true);

    const survivingCompletionIndex = runtime.provider.completions
      .findIndex(({ input }) =>
        input.conversationId === prepared.sides[1].conversationId);
    const survivingCompletion = runtime.provider.completions
      .splice(survivingCompletionIndex, 1)[0]!;
    survivingCompletion.resolve({
      ...providerRunTerminal(survivingCompletion.input, "completed"),
      text: "Surviving source result",
      textTruncated: false,
      exitCode: 0,
      signal: null,
    cleanupConfirmed: true,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(runtime.store.pairedLaunch(prepared.launchId).comparison)
      .toMatchObject({ state: "waiting", attempt: 0 });
    expect(runtime.provider.inputs).toHaveLength(2);

    runtime.provider.resolveOwnedStop(cancelledConversationId);
    await runtime.controller.drainSettlementTasks();

    expect(runtime.store.pairedLaunch(prepared.launchId).comparison)
      .toMatchObject({ state: "running", attempt: 1 });
    expect(runtime.provider.inputs).toHaveLength(3);
    expect(runtime.provider.inputs[2]?.prompt)
      .toContain("Authoritative terminal status: cancelled");
    expect(runtime.provider.inputs[2]?.prompt)
      .toContain("Surviving source result");
    const comparisonCancellation = launches.cancelComparison(prepared.launchId);
    expect(runtime.provider.ownedStopResolvers.has(
      prepared.comparison!.conversationId,
    )).toBe(true);
    expect(runtime.store.pairedLaunch(prepared.launchId).comparison?.state)
      .toBe("running");
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).toThrow(/locked comparison/u);
    runtime.provider.resolveOwnedStop(prepared.comparison!.conversationId);
    await expect(comparisonCancellation).resolves.toMatchObject({
      comparison: { state: "cancelled" },
    });
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).not.toThrow();
    runtime.store.close();
  });

  it("compares a cancelled sibling, retries only explicitly, and releases the lock on cancel", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    runtime.provider.throwOnRun = 3;
    await launches.dispatch(prepared.launchId);

    expect(runtime.controller.cancel(prepared.sides[0].conversationId)).toBe(true);
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[0].turnId),
    );
    const secondIndex = runtime.provider.completions.findIndex(({ input }) =>
      input.conversationId === prepared.sides[1].conversationId);
    const second = runtime.provider.completions.splice(secondIndex, 1)[0]!;
    second.resolve({
      ...providerRunTerminal(second.input, "completed"),
      text: "Only surviving result",
      textTruncated: false,
      exitCode: 0,
      signal: null,
    cleanupConfirmed: true,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "failed",
      attempt: 1,
    });
    expect(runtime.provider.inputs[2]?.prompt).toContain(
      "Authoritative terminal status: cancelled",
    );
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).toThrow(/locked comparison/u);
    expect(() => runtime.store.assertProjectDeletionAllowed(runtime.projectId))
      .toThrow(/locked comparison/u);
    expect(() => runtime.store.assertDuoComparisonTurnAllowed(
      prepared.comparison!.conversationId,
    )).toThrow(/reserved/u);
    expect(() => runtime.controller.queue({
      conversationId: prepared.comparison!.conversationId,
      content: "Unrelated turn from an alternate entry path",
    })).toThrow(/reserved/u);

    runtime.provider.throwOnRun = null;
    expect(runtime.store.conversationWork.reserve(
      prepared.comparison!.conversationId,
    )).toBe(true);
    const retry = launches.retryComparison(prepared.launchId);
    setTimeout(() => {
      runtime.store.conversationWork.release(
        prepared.comparison!.conversationId,
      );
    }, 10);
    await expect(retry).resolves
      .toMatchObject({ comparison: { state: "running", attempt: 2 } });
    expect(runtime.provider.inputs).toHaveLength(4);
    expect(runtime.provider.inputs[3]?.prompt).toContain("Only surviving result");
    await expect(launches.cancelComparison(prepared.launchId)).resolves
      .toMatchObject({ comparison: { state: "cancelled", attempt: 2 } });
    expect(runtime.provider.cancellations).toContain(
      prepared.comparison!.conversationId,
    );
    expect(() => runtime.store.assertDuoComparisonTurnAllowed(
      prepared.comparison!.conversationId,
    )).not.toThrow();
    expect(() => runtime.store.assertConversationDeletionAllowed(
      prepared.sides[0].conversationId,
    )).not.toThrow();
    runtime.store.close();
  });

  it("still judges the surviving result when one source fails", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);

    await settleNextProvider(runtime, "Partial failed output", "failed");
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[0].turnId),
    );
    await settleNextProvider(runtime, "Surviving source result");
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );

    expect(launches.status(prepared.launchId).comparison).toMatchObject({
      state: "running",
      attempt: 1,
    });
    expect(runtime.provider.inputs[2]?.prompt).toContain(
      "Authoritative terminal status: failed",
    );
    expect(runtime.provider.inputs[2]?.prompt).toContain("Surviving source result");
    await launches.cancelComparison(prepared.launchId);
    runtime.store.close();
  });

  it("starts a still-waiting comparison after restart once both sources are terminal", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["First persisted result", "Second persisted result"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(launches.status(prepared.launchId).comparison?.state).toBe("waiting");
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    const provider = new PairProvider();
    const controller = new TurnController(
      reopened,
      provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [providerInfo()],
      },
    );
    const restarted = new DuoLaunchCoordinator(
      reopened,
      { resolveModelRoute: resolveNativeModelRoute },
      {
        validateSelection: (selection: unknown) => selection,
        readiness: async () => null,
      } as never,
      controller,
      join(runtime.workspace, ".inertia"),
      () => [providerInfo()],
    );

    await restarted.resumeComparisons();

    expect(restarted.status(prepared.launchId).comparison).toMatchObject({
      state: "running",
      attempt: 1,
    });
    expect(provider.inputs[0]?.prompt).toContain("First persisted result");
    expect(provider.inputs[0]?.prompt).toContain("Second persisted result");
    await restarted.cancelComparison(prepared.launchId);
    await controller.dispose();
    reopened.close();
  });

  it("does not start a recovered judge after runtime shutdown begins", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["First persisted result", "Second persisted result"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(launches.status(prepared.launchId).comparison?.state).toBe("waiting");
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    const provider = new PairProvider();
    const controller = new TurnController(
      reopened,
      provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [providerInfo()],
      },
    );
    let releaseCleanup = (): void => undefined;
    const cleanupGate = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const waitForCleanup = vi.spyOn(controller, "waitForProviderCleanup")
      .mockReturnValue(cleanupGate as never);
    let runtimeClosed = false;
    const restarted = new DuoLaunchCoordinator(
      reopened,
      { resolveModelRoute: resolveNativeModelRoute },
      {
        validateSelection: (selection: unknown) => selection,
        readiness: async () => null,
      } as never,
      controller,
      join(runtime.workspace, ".inertia"),
      () => [providerInfo()],
      { runtimeClosed: () => runtimeClosed },
    );

    const resuming = restarted.resumeComparisons();
    await vi.waitFor(() => expect(waitForCleanup).toHaveBeenCalledOnce());
    runtimeClosed = true;
    releaseCleanup();
    await resuming;

    expect(restarted.status(prepared.launchId).comparison).toMatchObject({
      state: "waiting",
      attempt: 0,
    });
    expect(provider.inputs).toHaveLength(0);
    await controller.dispose();
    reopened.close();
  });

  it("releases an interrupted judge whose turn still needs settling while the delete holds its folder", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["First", "Second"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("running");
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    confirmPriorRuntimeCleanup(reopened);
    const provider = new PairProvider();
    const controller = new TurnController(
      reopened,
      provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [providerInfo()],
      },
    );
    const restarted = new DuoLaunchCoordinator(
      reopened,
      { resolveModelRoute: resolveNativeModelRoute },
      {} as never,
      controller,
      join(runtime.workspace, ".inertia"),
      () => [providerInfo()],
    );
    await restarted.resumeComparisons();
    const judgeConversationId = prepared.comparison!.conversationId;
    expect(restarted.status(prepared.launchId).comparison?.state).toBe("interrupted");
    const judgeTurn = reopened.agentTurn(
      restarted.status(prepared.launchId).comparison!.turnId!,
    );
    expect(["completed", "failed", "cancelled", "interrupted"]).not.toContain(judgeTurn.status);
    provider.cleanupReceipts.set(judgeConversationId, {
      runId: judgeTurn.runId,
      turnId: judgeTurn.id,
    });
    const deletionReservationId = "conversation-delete:test";
    expect(reopened.conversationWork.reserveAtCheckout(
      deletionReservationId,
      runtime.projectId,
      runtime.workspace,
    )).toBe(true);

    await expect(restarted.reconcileConversationDeletion(
      judgeConversationId,
      deletionReservationId,
    )).resolves.toBe(true);

    expect(restarted.status(prepared.launchId).comparison?.state).toBe("cancelled");
    expect(() => reopened.assertConversationDeletionAllowed(judgeConversationId))
      .not.toThrow();
    reopened.conversationWork.release(deletionReservationId);
    await controller.dispose();
    reopened.close();
  });

  it("reconciles a running judge as interrupted after restart without an automatic retry", async () => {
    const runtime = await createRuntime();
    const launches = comparisonCoordinator(runtime);
    const prepared = await launches.prepare(comparisonPreparePayload(runtime));
    await launches.dispatch(prepared.launchId);
    runtime.provider.completeAll(["First", "Second"]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[0].turnId),
    );
    await launches.onTurnSettled(
      runtime.store.agentTurn(prepared.sides[1].turnId),
    );
    expect(launches.status(prepared.launchId).comparison?.state).toBe("running");
    runtime.store.close();

    const reopened = new RuntimeStore(
      runtime.databasePath,
      runtime.workspace,
      { recoverInterruptedRuns: false },
    );
    confirmPriorRuntimeCleanup(reopened);
    recoverInterruptedTurns(reopened);
    const provider = new PairProvider();
    const controller = new TurnController(
      reopened,
      provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [providerInfo()],
      },
    );
    const restarted = new DuoLaunchCoordinator(
      reopened,
      { resolveModelRoute: resolveNativeModelRoute },
      {} as never,
      controller,
      join(runtime.workspace, ".inertia"),
      () => [providerInfo()],
    );
    await restarted.resumeComparisons();
    expect(restarted.status(prepared.launchId).comparison).toMatchObject({
      state: "interrupted",
      attempt: 1,
    });
    expect(provider.inputs).toHaveLength(0);

    await expect(restarted.retryComparison(prepared.launchId)).resolves
      .toMatchObject({ comparison: { state: "running", attempt: 2 } });
    expect(provider.inputs).toHaveLength(1);
    await controller.dispose();
    reopened.close();
  });
});
