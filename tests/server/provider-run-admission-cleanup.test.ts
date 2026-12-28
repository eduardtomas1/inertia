// @inertia-test-suite portable
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentHarnessRegistry } from "../../src/server/provider/agent-harness-registry";
import { createCodexAppServerHarness } from "../../src/server/provider/codex-app-server-harness";
import type { AgentHarnessStartOptions } from "../../src/server/provider/agent-harness";
import {
  ProviderRunRefusedError,
  ProviderRuntimeError,
  isolatedProviderConversationId,
  providerRunTerminal,
} from "../../src/server/provider/contracts";
import { ProviderMetadataCache } from "../../src/server/provider/metadata";
import { ProviderRunCoordinator } from "../../src/server/provider/run-coordinator";
import { ProviderInstallationAdmissionError } from "../../src/server/provider/installation-lease";
import { ProviderManager } from "../../src/server/providers";
import { PROVIDER_MAINTENANCE_RECOVERY_MESSAGE } from "../../src/shared/provider-maintenance";
import { nativeProviderRunInput } from "./model-route-fixture";
import {
  cleanupTurnControllerTestDirectories,
  createTurnControllerTestRuntime,
  flushTurnControllerTestPromises,
} from "../support/turn-controller-runtime";

afterEach(cleanupTurnControllerTestDirectories);

function fixture() {
  const start = vi.fn(({ input }: AgentHarnessStartOptions) => ({
    harnessId: "codex-app-server" as const,
    providerId: "codex" as const,
    extension: {
      kind: "codex-app-server" as const,
      respondToApproval: () => false,
      respondToInput: () => false,
      setGoal: async () => { throw new Error("Goals unavailable in this fixture."); },
      clearGoal: async () => false,
    },
    cancel: vi.fn(),
    result: Promise.resolve({
      ...providerRunTerminal(input, "completed"),
      text: "Done.",
      textTruncated: false,
      exitCode: 0,
      signal: null,
      cleanupConfirmed: true,
    }),
  }));
  const release = vi.fn(() => true);
  const acquireInstallationUse = vi.fn(() => ({ release, quarantine: vi.fn() }));
  const capabilityAdmissible = vi.fn(() => false);
  const resolveBackendLaunchOptions = vi.fn((_input, environment) => ({ environment }));
  const coordinator = new ProviderRunCoordinator({
    cancelGraceMs: 1,
    forceStopBudgetMs: 1,
    harnessRegistry: new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start }]),
    metadataCache: new ProviderMetadataCache(),
    resolveBackendLaunchOptions,
    commandFor: () => "never-spawned-codex",
    resolvedCommandFor: () => "never-spawned-codex",
    rememberResolvedCommand: () => undefined,
    processEnvironment: () => ({}),
    capabilityAvailable: () => true,
    capabilityAdmissible,
    acquireInstallationUse,
  });
  const input = nativeProviderRunInput({
    providerId: "codex",
    conversationId: "refused-conversation",
    cwd: process.cwd(),
    prompt: "Do the work.",
    interactionMode: "build",
    access: "supervised",
  });
  return { coordinator, input, start, capabilityAdmissible, acquireInstallationUse, resolveBackendLaunchOptions, release };
}

describe("provider admission cleanup proof", () => {
  it("disables native and host tools for team reviews while preserving watcher access", async () => {
    const { coordinator, input, start, capabilityAdmissible } = fixture();
    capabilityAdmissible.mockReturnValue(true);
    const watcher = { ...input, interactionMode: "plan" as const, readOnlyProfile: "watcher" as const };
    const review = {
      ...watcher, conversationId: isolatedProviderConversationId(input.conversationId, "review"), toolPolicy: "none" as const,
    };
    expect(coordinator.admissionProblem(review)).toBeNull();
    expect(coordinator.admissionProblem({ ...watcher, toolPolicy: "none" })).toContain("without tools");
    expect(coordinator.admissionProblem({ ...review, sessionId: "existing" })).toContain("without tools");
    expect(coordinator.admissionProblem({ ...review, attachmentReadRoots: [process.cwd()] })).toContain("without tools");
    expect(() => coordinator.run({ ...review, runId: "history" }, {
      freshSessionFallback: () => null,
    })).toThrow("session history");
    expect(() => coordinator.run({ ...review, runId: "bridge" }, {
      hostTools: { definitions: [], invoke: vi.fn() },
    })).toThrow("cannot use host tools");
    expect(start).not.toHaveBeenCalled();
    await expect(coordinator.run(review)).resolves.toMatchObject({ status: "completed" });
    expect(start.mock.calls[0]![0]).toMatchObject({ providerNativeToolsAvailable: false });
    expect(start.mock.calls[0]![0].hostTools).toBeUndefined();
    await expect(coordinator.run(watcher)).resolves.toMatchObject({ status: "completed" });
    expect(start.mock.calls[1]![0]).toMatchObject({ providerNativeToolsAvailable: true });
  });

  it("keeps a probed custom backend tool-free even with verified native tool support", async () => {
    const { coordinator, input, start, capabilityAdmissible } = fixture();
    capabilityAdmissible.mockReturnValue(true);
    const backendProfileId = "custom:review";
    const modelId = "review-model";
    const review = {
      ...input, conversationId: isolatedProviderConversationId(input.conversationId, "custom"),
      interactionMode: "plan" as const, readOnlyProfile: "watcher" as const, toolPolicy: "none" as const,
      backendProfile: { ...input.backendProfile, id: backendProfileId, source: "custom" as const },
      backendCompatibility: { ...input.backendCompatibility, backendProfileId, provenance: "probe" as const },
      modelSelection: { ...input.modelSelection, backendProfileId, modelId },
      continuationIdentity: { ...input.continuationIdentity, backendProfileId, modelIdentity: modelId },
      model: modelId,
    };
    expect(coordinator.admissionProblem(review)).toBeNull();
    await expect(coordinator.run(review)).resolves.toMatchObject({ status: "completed" });
    expect(start.mock.calls[0]![0]).toMatchObject({ providerNativeToolsAvailable: false, input: { toolPolicy: "none" } });
  });

  it.each(["cursor", "kimi", "antigravity", "grok"] as const)("refuses %s ACP before sharing a tool-free review", (providerId) => {
    const { coordinator, start, capabilityAdmissible } = fixture();
    capabilityAdmissible.mockReturnValue(true);
    const review = {
      ...nativeProviderRunInput({
        providerId, conversationId: isolatedProviderConversationId("chat", "review"),
        cwd: process.cwd(), prompt: "Review this diff.", interactionMode: "plan", access: "supervised",
      }),
      readOnlyProfile: "watcher" as const, toolPolicy: "none" as const,
    };
    expect(coordinator.admissionProblem(review)).toContain("without tools");
    expect(() => coordinator.run(review)).toThrow("without tools");
    expect(start).not.toHaveBeenCalled();
  });

  it("settles the pre-persisted turn owner when capability admission refuses before launch", async () => {
    const runtime = await createTurnControllerTestRuntime();
    const value = fixture();
    vi.spyOn(runtime.provider, "run").mockImplementation((input, callbacks) => {
      expect(runtime.store.providerRunOwnership.forConversation(input.conversationId))
        .toHaveLength(1);
      return value.coordinator.run(input, callbacks);
    });
    vi.spyOn(runtime.provider, "cancel").mockImplementation(() =>
      value.coordinator.cancel(runtime.conversationId));
    vi.spyOn(runtime.provider, "isRunning").mockImplementation((id) =>
      value.coordinator.isRunning(id));
    vi.spyOn(runtime.provider, "stopOwned").mockImplementation((id, owner) =>
      value.coordinator.stopOwned(id, owner));

    try {
      const first = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Refuse this unverified installation before launch.",
      });
      expect(runtime.controller.start(first.turn.id)).toBe(false);
      await flushTurnControllerTestPromises();

      expect(value.acquireInstallationUse).not.toHaveBeenCalled();
      expect(value.resolveBackendLaunchOptions).not.toHaveBeenCalled();
      expect(value.start).not.toHaveBeenCalled();
      expect(runtime.store.agentTurn(first.turn.id)).toMatchObject({
        status: "failed",
        runState: { state: "failed" },
        terminalReason: "turn-start-failed",
      });
      expect(runtime.store.providerRunOwnership.forConversation(runtime.conversationId)).toEqual([]);
      expect(runtime.controller.isActive(runtime.conversationId)).toBe(false);
      expect(runtime.events).toContainEqual(expect.objectContaining({
        type: "agent.failed",
        message: "The exact provider installation does not attest 'text-streaming'.",
      }));

      value.capabilityAdmissible.mockReturnValue(true);
      const retry = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Retry after installation evidence is repaired.",
      });
      expect(runtime.controller.start(retry.turn.id)).toBe(true);
      await flushTurnControllerTestPromises();
      expect(runtime.store.agentTurn(retry.turn.id).status).toBe("completed");
      expect(value.start).toHaveBeenCalledOnce();
      expect(value.release).toHaveBeenCalledOnce();
    } finally {
      runtime.store.close();
    }
  });

  it("settles the pre-persisted turn owner when run input validation refuses before launch", async () => {
    const runtime = await createTurnControllerTestRuntime();
    const value = fixture();
    value.capabilityAdmissible.mockReturnValue(true);
    vi.spyOn(runtime.provider, "run").mockImplementation((input, callbacks) =>
      value.coordinator.run({ ...input, performanceModeTransition: "to-fast" }, callbacks));
    vi.spyOn(runtime.provider, "cancel").mockImplementation(() =>
      value.coordinator.cancel(runtime.conversationId));
    vi.spyOn(runtime.provider, "isRunning").mockImplementation((id) =>
      value.coordinator.isRunning(id));
    vi.spyOn(runtime.provider, "stopOwned").mockImplementation((id, owner) =>
      value.coordinator.stopOwned(id, owner));

    try {
      const first = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Refuse this malformed continuation before launch.",
      });
      expect(runtime.controller.start(first.turn.id)).toBe(false);
      await flushTurnControllerTestPromises();

      expect(value.acquireInstallationUse).not.toHaveBeenCalled();
      expect(value.start).not.toHaveBeenCalled();
      expect(runtime.store.agentTurn(first.turn.id)).toMatchObject({
        status: "failed",
        terminalReason: "turn-start-failed",
      });
      expect(runtime.store.providerRunOwnership.forConversation(runtime.conversationId)).toEqual([]);
      expect(runtime.controller.isActive(runtime.conversationId)).toBe(false);
    } finally {
      runtime.store.close();
    }
  });

  it("releases a turn whose refusal the coordinator could not record without asking for a stop", async () => {
    const runtime = await createTurnControllerTestRuntime();
    const value = fixture();
    value.capabilityAdmissible.mockReturnValue(true);
    for (let index = 0; index < 64; index += 1) {
      expect(() => value.coordinator.run({
        ...value.input,
        conversationId: runtime.conversationId,
        runId: `filler-run-${index}`,
        turnId: `filler-turn-${index}`,
        prompt: " ",
      })).toThrow("A prompt is required.");
    }
    vi.spyOn(runtime.provider, "run").mockImplementation((input, callbacks) =>
      value.coordinator.run({ ...input, performanceModeTransition: "to-fast" }, callbacks));
    vi.spyOn(runtime.provider, "cancel").mockImplementation(() =>
      value.coordinator.cancel(runtime.conversationId));
    vi.spyOn(runtime.provider, "isRunning").mockImplementation((id) =>
      value.coordinator.isRunning(id));
    const stopOwned = vi.spyOn(runtime.provider, "stopOwned").mockImplementation((id, owner) =>
      value.coordinator.stopOwned(id, owner));

    try {
      const first = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Refuse this malformed continuation after the receipt store is full.",
      });
      expect(runtime.controller.start(first.turn.id)).toBe(false);
      await flushTurnControllerTestPromises();

      expect(stopOwned).not.toHaveBeenCalled();
      expect(value.start).not.toHaveBeenCalled();
      expect(runtime.store.agentTurn(first.turn.id)).toMatchObject({
        status: "failed",
        terminalReason: "turn-start-failed",
      });
      expect(runtime.store.providerRunOwnership.forConversation(runtime.conversationId)).toEqual([]);
      expect(runtime.controller.isActive(runtime.conversationId)).toBe(false);
    } finally {
      runtime.store.close();
    }
  });

  it("confirms only the exact refused conversation, run, and turn", async () => {
    const { coordinator, input, start, acquireInstallationUse } = fixture();
    expect(() => coordinator.run(input)).toThrow("does not attest");
    expect(start).not.toHaveBeenCalled();
    expect(acquireInstallationUse).not.toHaveBeenCalled();
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("settled");
    await expect(coordinator.stopOwned("another-conversation", input)).resolves.toBe("missing");
    await expect(coordinator.stopOwned(input.conversationId, {
      ...input, runId: "another-run",
    })).resolves.toBe("missing");
    await expect(coordinator.stopOwned(input.conversationId, {
      ...input, turnId: "another-turn",
    })).resolves.toBe("missing");
  });

  it("releases a queued turn refused by provider maintenance before launch", async () => {
    const runtime = await createTurnControllerTestRuntime();
    const value = fixture();
    value.capabilityAdmissible.mockReturnValue(true);
    value.acquireInstallationUse.mockImplementationOnce(() => {
      throw new ProviderInstallationAdmissionError(
        "The provider installation is unavailable while maintenance owns it.", [],
      );
    });
    vi.spyOn(runtime.provider, "run").mockImplementation((input, callbacks) =>
      value.coordinator.run(input, callbacks));
    vi.spyOn(runtime.provider, "cancel").mockImplementation(() =>
      value.coordinator.cancel(runtime.conversationId));
    vi.spyOn(runtime.provider, "isRunning").mockImplementation((id) =>
      value.coordinator.isRunning(id));
    vi.spyOn(runtime.provider, "stopOwned").mockImplementation((id, owner) =>
      value.coordinator.stopOwned(id, owner));

    try {
      const first = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Maintenance acquired its lease while this queued turn prepared.",
      });
      expect(runtime.controller.start(first.turn.id)).toBe(false);
      await flushTurnControllerTestPromises();

      expect(value.start).not.toHaveBeenCalled();
      expect(value.resolveBackendLaunchOptions).not.toHaveBeenCalled();
      expect(value.release).not.toHaveBeenCalled();
      expect(runtime.store.agentTurn(first.turn.id)).toMatchObject({
        status: "failed", terminalReason: "turn-start-failed",
      });
      expect(runtime.store.providerRunOwnership.forConversation(runtime.conversationId)).toEqual([]);
      expect(runtime.controller.isActive(runtime.conversationId)).toBe(false);
      await expect(value.coordinator.stopOwned(runtime.conversationId, {
        runId: "another-run", turnId: first.turn.id,
      })).resolves.toBe("missing");

      const retry = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Retry once maintenance has released its own authority.",
      });
      expect(runtime.controller.start(retry.turn.id)).toBe(true);
      await flushTurnControllerTestPromises();
      expect(runtime.store.agentTurn(retry.turn.id).status).toBe("completed");
      expect(value.start).toHaveBeenCalledOnce();
      expect(value.release).toHaveBeenCalledOnce();
    } finally {
      runtime.store.close();
    }
  });

  it("settles the pre-persisted turn owner when provider maintenance recovery blocks the launch", async () => {
    const runtime = await createTurnControllerTestRuntime();
    const value = fixture();
    let recoveryPending = true;
    const manager = ProviderManager.createForTests(
      { cancelGraceMs: 1, providerRecoveryPending: () => recoveryPending },
      new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start: value.start }]),
    );
    vi.spyOn(runtime.provider, "run").mockImplementation((input, callbacks) => {
      expect(runtime.store.providerRunOwnership.forConversation(input.conversationId))
        .toHaveLength(1);
      return manager.run(input, callbacks);
    });
    vi.spyOn(runtime.provider, "cancel").mockImplementation(() =>
      manager.cancel(runtime.conversationId));
    vi.spyOn(runtime.provider, "isRunning").mockImplementation((id) =>
      manager.isRunning(id));
    const stopOwned = vi.spyOn(runtime.provider, "stopOwned").mockImplementation((id, owner) =>
      manager.stopOwned(id, owner));

    try {
      const first = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Refuse this launch while provider recovery is unresolved.",
      });
      expect(runtime.controller.start(first.turn.id)).toBe(false);
      await flushTurnControllerTestPromises();

      expect(value.start).not.toHaveBeenCalled();
      expect(stopOwned).toHaveBeenCalled();
      await expect(stopOwned.mock.results[0]!.value).resolves.toBe("settled");
      expect(runtime.store.agentTurn(first.turn.id)).toMatchObject({
        status: "failed",
        runState: { state: "failed" },
        terminalReason: "turn-start-failed",
      });
      expect(runtime.store.providerRunOwnership.forConversation(runtime.conversationId)).toEqual([]);
      expect(runtime.controller.isActive(runtime.conversationId)).toBe(false);
      expect(runtime.events).toContainEqual(expect.objectContaining({
        type: "agent.failed",
        message: PROVIDER_MAINTENANCE_RECOVERY_MESSAGE,
      }));

      recoveryPending = false;
      const retry = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Retry once recovery has completed.",
      });
      expect(runtime.controller.start(retry.turn.id)).toBe(true);
      await flushTurnControllerTestPromises();
      expect(runtime.store.agentTurn(retry.turn.id).status).toBe("completed");
      expect(value.start).toHaveBeenCalledOnce();
    } finally {
      runtime.store.close();
      await manager.disposeAll();
    }
  });

  it("refuses a blocked compaction through the same refusal receipt", async () => {
    const value = fixture();
    const manager = ProviderManager.createForTests(
      { cancelGraceMs: 1, providerRecoveryPending: (providerId) => providerId === "codex" },
      new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start: value.start }]),
    );
    const owner = { ...value.input, sessionId: "thread-1" };
    let refused: unknown;
    try {
      void manager.compact(owner, "Keep the plan");
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(ProviderRunRefusedError);
    expect(refused).toMatchObject({
      code: "invalid_input",
      message: PROVIDER_MAINTENANCE_RECOVERY_MESSAGE,
      receipted: true,
    });
    expect(value.start).not.toHaveBeenCalled();
    await expect(manager.stopOwned(owner.conversationId, owner)).resolves.toBe("settled");
    await manager.disposeAll();
  });

  it("also settles an explicit custom-model refusal without acquiring installation authority", async () => {
    const { coordinator, input, acquireInstallationUse, start } = fixture();
    input.backendProfile = { ...input.backendProfile, source: "custom" };
    expect(() => coordinator.run(input)).toThrow("does not match the exact probed model identity");
    expect(acquireInstallationUse).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("settled");
  });

  it("does not synthesize cleanup proof for an unexpected admission exception", async () => {
    const { coordinator, input, capabilityAdmissible } = fixture();
    capabilityAdmissible.mockImplementationOnce(() => { throw new Error("Authority unavailable."); });
    expect(() => coordinator.run(input)).toThrow("Authority unavailable.");
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("missing");
  });

  it("does not turn a post-start exception into proof of cleanup and detaches it when stopped", async () => {
    const { coordinator, input, start, capabilityAdmissible, release } = fixture();
    capabilityAdmissible.mockReturnValue(true);
    start.mockImplementationOnce(() => { throw new Error("Harness failed after invocation."); });
    expect(() => coordinator.run(input)).toThrow("Harness failed after invocation.");
    capabilityAdmissible.mockReturnValue(false);
    expect(() => coordinator.run(input)).toThrow("already has an active provider run");
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("force-detached");
    expect(coordinator.isRunning(input.conversationId)).toBe(false);
    expect(release).not.toHaveBeenCalled();
  });

  it("settles cleanly without quarantine or stop stall when harness.start() throws a pre-spawn ProviderRuntimeError refusal", async () => {
    const start = vi.fn(({ input }: AgentHarnessStartOptions) => ({
      harnessId: "codex-app-server" as const,
      providerId: "codex" as const,
      extension: {
        kind: "codex-app-server" as const,
        respondToApproval: () => false,
        respondToInput: () => false,
        setGoal: async () => { throw new Error("Goals unavailable in this fixture."); },
        clearGoal: async () => false,
      },
      cancel: vi.fn(),
      result: Promise.resolve({
        ...providerRunTerminal(input, "completed"),
        text: "Done.",
        textTruncated: false,
        exitCode: 0,
        signal: null,
        cleanupConfirmed: true,
      }),
    }));
    const release = vi.fn(() => true);
    const quarantine = vi.fn();
    const coordinator = new ProviderRunCoordinator({
      cancelGraceMs: 5_000,
      forceStopBudgetMs: 5_000,
      harnessRegistry: new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start }]),
      metadataCache: new ProviderMetadataCache(),
      resolveBackendLaunchOptions: (_input, environment) => ({ environment }),
      commandFor: () => "codex",
      resolvedCommandFor: () => "codex",
      rememberResolvedCommand: () => undefined,
      processEnvironment: () => ({}),
      capabilityAvailable: () => true,
      capabilityAdmissible: () => true,
      acquireInstallationUse: () => ({ release, quarantine }),
    });
    const input = nativeProviderRunInput({
      providerId: "codex",
      conversationId: "pre-spawn-refusal-conversation",
      cwd: process.cwd(),
      prompt: "First attempt.",
      interactionMode: "build",
      access: "supervised",
    });

    start.mockImplementationOnce(() => {
      throw new ProviderRuntimeError("invalid_input", "Unsupported option before spawn.");
    });
    expect(() => coordinator.run(input)).toThrow("Unsupported option before spawn.");
    expect(coordinator.isRunning(input.conversationId)).toBe(false);
    expect(quarantine).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();

    const startedAt = Date.now();
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("settled");
    expect(Date.now() - startedAt).toBeLessThan(1_000);

    const retry = { ...input, runId: "retry-run", turnId: "retry-turn" };
    await expect(coordinator.run(retry)).resolves.toMatchObject({ status: "completed" });
    expect(quarantine).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("detaches immediately in stopOwned without stalling when harness.start() throws an unexpected error", async () => {
    const start = vi.fn(() => {
      throw new Error("Unexpected harness crash.");
    });
    const quarantine = vi.fn();
    const coordinator = new ProviderRunCoordinator({
      cancelGraceMs: 5_000,
      forceStopBudgetMs: 5_000,
      harnessRegistry: new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start }]),
      metadataCache: new ProviderMetadataCache(),
      resolveBackendLaunchOptions: (_input, environment) => ({ environment }),
      commandFor: () => "codex",
      resolvedCommandFor: () => "codex",
      rememberResolvedCommand: () => undefined,
      processEnvironment: () => ({}),
      capabilityAvailable: () => true,
      capabilityAdmissible: () => true,
      acquireInstallationUse: () => ({ release: vi.fn(() => true), quarantine }),
    });
    const input = nativeProviderRunInput({
      providerId: "codex",
      conversationId: "unexpected-start-throw-conversation",
      cwd: process.cwd(),
      prompt: "Crash on start.",
      interactionMode: "build",
      access: "supervised",
    });

    expect(() => coordinator.run(input)).toThrow("Unexpected harness crash.");
    const startedAt = Date.now();
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("force-detached");
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(coordinator.isRunning(input.conversationId)).toBe(false);
    expect(quarantine).toHaveBeenCalled();
  });

  it("settles cleanly in stopOwned when unabortable resolveBackendLaunchOptions is cancelled before harness.start()", async () => {
    const start = vi.fn();
    const release = vi.fn(() => true);
    const quarantine = vi.fn();
    const coordinator = new ProviderRunCoordinator({
      cancelGraceMs: 5_000,
      forceStopBudgetMs: 5_000,
      harnessRegistry: new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start }]),
      metadataCache: new ProviderMetadataCache(),
      resolveBackendLaunchOptions: () => new Promise(() => undefined),
      commandFor: () => "codex",
      resolvedCommandFor: () => "codex",
      rememberResolvedCommand: () => undefined,
      processEnvironment: () => ({}),
      capabilityAvailable: () => true,
      capabilityAdmissible: () => true,
      acquireInstallationUse: () => ({ release, quarantine }),
    });
    const input = nativeProviderRunInput({
      providerId: "codex",
      conversationId: "stalled-launch-resolution",
      cwd: process.cwd(),
      prompt: "Stalled launch.",
      interactionMode: "build",
      access: "supervised",
    });

    void coordinator.run(input);
    const startedAt = Date.now();
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("settled");
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(start).not.toHaveBeenCalled();
    expect(quarantine).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(coordinator.isRunning(input.conversationId)).toBe(false);
  });

  it("settles a mismatched harness-run owner once its cancelled harness confirms cleanup", async () => {
    let resolveMismatched!: (value: ReturnType<typeof providerRunTerminal> & {
      text: string;
      textTruncated: boolean;
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      cleanupConfirmed: boolean;
    }) => void;
    const mismatchedResult = new Promise<Parameters<typeof resolveMismatched>[0]>((resolve) => {
      resolveMismatched = resolve;
    });
    const liftQuarantine = vi.fn();
    const quarantine = vi.fn();
    const start = vi.fn(() => ({
      harnessId: "codex-app-server" as const,
      providerId: "claude" as const,
      extension: {
        kind: "codex-app-server" as const,
        respondToApproval: () => false,
        respondToInput: () => false,
        setGoal: async () => { throw new Error("Goals unavailable in this fixture."); },
        clearGoal: async () => false,
      },
      cancel: vi.fn(),
      result: mismatchedResult,
    }));
    const coordinator = new ProviderRunCoordinator({
      cancelGraceMs: 5_000,
      forceStopBudgetMs: 5_000,
      harnessRegistry: new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start }]),
      metadataCache: new ProviderMetadataCache(),
      resolveBackendLaunchOptions: (_input, environment) => ({ environment }),
      commandFor: () => "codex",
      resolvedCommandFor: () => "codex",
      rememberResolvedCommand: () => undefined,
      processEnvironment: () => ({}),
      capabilityAvailable: () => true,
      capabilityAdmissible: () => true,
      acquireInstallationUse: () => ({ release: vi.fn(() => true), quarantine, liftQuarantine }),
    });
    const input = nativeProviderRunInput({
      providerId: "codex",
      conversationId: "mismatched-owner-cleanup",
      cwd: process.cwd(),
      prompt: "Mismatched owner.",
      interactionMode: "build",
      access: "supervised",
    });

    expect(() => coordinator.run(input)).toThrow("mismatched run owner");
    expect(coordinator.isRunning(input.conversationId)).toBe(true);
    resolveMismatched({
      ...providerRunTerminal(input, "cancelled"),
      text: "",
      textTruncated: false,
      exitCode: null,
      signal: "SIGTERM",
      cleanupConfirmed: true,
    });
    await vi.waitFor(() => expect(coordinator.isRunning(input.conversationId)).toBe(false));
    await expect(coordinator.stopOwned(input.conversationId, input)).resolves.toBe("settled");
    expect(liftQuarantine).toHaveBeenCalledOnce();
  });

  it("does not confirm cleanup when a mismatched harness resolves with a foreign run identity", async () => {
    let resolveMismatched!: (value: ReturnType<typeof providerRunTerminal> & {
      text: string;
      textTruncated: boolean;
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      cleanupConfirmed: boolean;
    }) => void;
    const mismatchedResult = new Promise<Parameters<typeof resolveMismatched>[0]>((resolve) => {
      resolveMismatched = resolve;
    });
    const release = vi.fn(() => true);
    const quarantine = vi.fn();
    const onCleanupUnconfirmed = vi.fn();
    const onCleanupConfirmedLate = vi.fn();
    const start = vi.fn(() => ({
      harnessId: "codex-app-server" as const,
      providerId: "claude" as const,
      extension: {
        kind: "codex-app-server" as const,
        respondToApproval: () => false,
        respondToInput: () => false,
        setGoal: async () => { throw new Error("Goals unavailable in this fixture."); },
        clearGoal: async () => false,
      },
      cancel: vi.fn(),
      result: mismatchedResult,
    }));
    const coordinator = new ProviderRunCoordinator({
      cancelGraceMs: 5_000,
      forceStopBudgetMs: 5_000,
      harnessRegistry: new AgentHarnessRegistry([{ ...createCodexAppServerHarness(), start }]),
      metadataCache: new ProviderMetadataCache(),
      resolveBackendLaunchOptions: (_input, environment) => ({ environment }),
      commandFor: () => "codex",
      resolvedCommandFor: () => "codex",
      rememberResolvedCommand: () => undefined,
      processEnvironment: () => ({}),
      capabilityAvailable: () => true,
      capabilityAdmissible: () => true,
      acquireInstallationUse: () => ({ release, quarantine }),
      onCleanupUnconfirmed,
      onCleanupConfirmedLate,
    });
    const input = nativeProviderRunInput({
      providerId: "codex",
      conversationId: "mismatched-foreign-identity",
      cwd: process.cwd(),
      prompt: "Mismatched foreign owner.",
      interactionMode: "build",
      access: "supervised",
    });

    expect(() => coordinator.run(input)).toThrow("mismatched run owner");
    resolveMismatched({
      ...providerRunTerminal({ ...input, runId: "foreign-run-id" }, "cancelled"),
      text: "",
      textTruncated: false,
      exitCode: null,
      signal: "SIGTERM",
      cleanupConfirmed: true,
    });
    await vi.waitFor(() => expect(onCleanupUnconfirmed).toHaveBeenCalledOnce());
    expect(release).not.toHaveBeenCalled();
    expect(onCleanupConfirmedLate).not.toHaveBeenCalled();
    expect(quarantine).toHaveBeenCalled();
  });
});
