import { afterEach, describe, expect, it } from "vitest";

import type { ProviderRunInput } from "../../src/server/provider/contracts";
import { TurnController } from "../../src/server/runtime/turns/turn-controller";
import { ERP_BUILD_DECLINE_ACTIVITY_LIMIT } from "../../src/server/runtime/turns/turn-interaction-coordinator";
import type { TurnControllerHooks } from "../../src/server/runtime/turns/turn-controller-types";
import { ErpBuildPolicyService } from "../../src/server/erp/erp-build-policy-service";
import type { ErpBuildControlState, ErpBuildPolicy } from "../../src/shared/erp-build-policy";
import type { AgentApprovalDecision } from "../../src/shared/contracts";
import {
  cleanupTurnControllerTestDirectories,
  createTurnControllerTestRuntime,
  flushTurnControllerTestPromises,
  turnControllerTestIdentity,
  turnControllerTestProviderInfo,
  type TurnControllerTestRuntime,
} from "../support/turn-controller-runtime";

const openRuntimes: TurnControllerTestRuntime[] = [];

// Close every store before removing its directory: Windows cannot delete an
// open SQLite database, so cleanup would retry until the hook times out.
afterEach(async () => {
  for (const runtime of openRuntimes.splice(0)) runtime.store.close();
  await cleanupTurnControllerTestDirectories();
});

async function testRuntime(
  ...args: Parameters<typeof createTurnControllerTestRuntime>
): Promise<TurnControllerTestRuntime> {
  const runtime = await createTurnControllerTestRuntime(...args);
  openRuntimes.push(runtime);
  return runtime;
}

const LABEL = "[erp-build-actions]";

interface PolicyHarness {
  runtime: TurnControllerTestRuntime;
  state: { current: ErpBuildControlState | null };
  responses: Array<{ requestId: string; decision: AgentApprovalDecision }>;
  hooks: Partial<TurnControllerHooks>;
}

async function policyRuntime(initial: ErpBuildPolicy | null = "user-runs"): Promise<PolicyHarness> {
  const state: PolicyHarness["state"] = { current: null };
  const hooks: Partial<TurnControllerHooks> = {
    erpBuildPolicyForTurn: () => state.current,
    erpBuildCommandRefusal: ({ command }) => {
      const current = state.current;
      if (!current?.applies || current.policy !== "user-runs") return null;
      return typeof command === "string" && /smartbuild|update\.database/u.test(command) ? `REFUSED ${command}` : null;
    },
  };
  const runtime = await testRuntime(hooks);
  if (initial) {
    state.current = {
      conversationId: runtime.conversationId,
      workspace: "etendo",
      policy: initial,
      source: "default",
      applies: true,
    };
  }
  const responses: PolicyHarness["responses"] = [];
  runtime.provider.respondToApproval = (_conversationId, requestId, decision) => {
    responses.push({ requestId, decision });
    return runtime.provider.approvalSupported;
  };
  return { runtime, state, responses, hooks };
}

function setPolicy(harness: PolicyHarness, policy: ErpBuildPolicy): void {
  harness.state.current = { ...harness.state.current!, policy, source: "conversation" };
}

async function runTurn(
  runtime: TurnControllerTestRuntime,
  content: string,
  sessionId = "session-1",
  controller = runtime.controller,
): Promise<ProviderRunInput> {
  const queued = controller.queue({ conversationId: runtime.conversationId, content });
  expect(controller.start(queued.turn.id)).toBe(true);
  const input = runtime.provider.input!;
  runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "session", sessionId });
  runtime.provider.resolve({ status: "completed", sessionId });
  await flushTurnControllerTestPromises();
  expect(runtime.store.agentTurn(queued.turn.id).status).toBe("completed");
  return input;
}

describe("ERP build policy in turns", () => {
  it("tells a new session the policy once, guards every turn, and does not repeat it on the same session", async () => {
    const { runtime } = await policyRuntime("user-runs");
    const first = await runTurn(runtime, "one");
    expect(first.prompt).toContain(LABEL);
    expect(first.prompt).toContain("tell the user exactly which command to run");
    expect(first.erpBuildGuard).toBe(true);
    const second = await runTurn(runtime, "two");
    expect(second.prompt).not.toContain(LABEL);
    expect(second.erpBuildGuard).toBe(true);
  });

  it("sends the new policy after each change, including a change back", async () => {
    const harness = await policyRuntime("user-runs");
    const { runtime } = harness;
    await runTurn(runtime, "one");
    setPolicy(harness, "agent-runs");
    const agentRuns = await runTurn(runtime, "two");
    expect(agentRuns.prompt).toContain(LABEL);
    expect(agentRuns.prompt).toContain("no longer applies");
    expect(agentRuns.erpBuildGuard).toBeUndefined();
    expect((await runTurn(runtime, "three")).prompt).not.toContain(LABEL);
    setPolicy(harness, "user-runs");
    const back = await runTurn(runtime, "four");
    expect(back.prompt).toContain(LABEL);
    expect(back.erpBuildGuard).toBe(true);
  });

  it("sends the policy again when the session changes or the runtime restarts", async () => {
    const harness = await policyRuntime("user-runs");
    const { runtime } = harness;
    await runTurn(runtime, "one", "session-1");
    // Resumes session-1, which held the latest turn, but settles on session-2.
    expect((await runTurn(runtime, "two", "session-2")).prompt).not.toContain(LABEL);
    // The latest turn settled on a session other than the one it resumed, as
    // with the build-mode instruction, so the policy is sent again.
    const afterSwitch = await runTurn(runtime, "three", "session-2");
    expect(afterSwitch.prompt).toContain(LABEL);
    expect(afterSwitch.prompt).toContain("[build-mode]");
    expect((await runTurn(runtime, "four", "session-2")).prompt).not.toContain(LABEL);
    const restarted = new TurnController(
      runtime.store,
      runtime.provider,
      new Map(),
      new Map(),
      new Map(),
      {
        broadcast: () => undefined,
        broadcastSnapshot: () => undefined,
        providerInfo: () => [turnControllerTestProviderInfo()],
        captureStructuredContext: ({ content }) => ({ visibleRequest: content }),
        ...harness.hooks,
      },
      { scheduler: runtime.scheduler, turnTimeoutMs: 1_000 },
    );
    expect((await runTurn(runtime, "five", "session-2", restarted)).prompt).toContain(LABEL);
  });

  it("leaves chats outside ERP workspaces untouched and survives a failing policy read", async () => {
    const plain = await policyRuntime(null);
    const input = await runTurn(plain.runtime, "one");
    expect(input.prompt).not.toContain(LABEL);
    expect(input.erpBuildGuard).toBeUndefined();

    const failing = await testRuntime({
      erpBuildPolicyForTurn: () => {
        throw new Error("database unavailable");
      },
    });
    const failed = await runTurn(failing, "one");
    expect(failed.prompt).not.toContain(LABEL);
    expect(failed.erpBuildGuard).toBeUndefined();
  });

  it("declines a matching command approval itself and asks the user about others", async () => {
    const { runtime, responses } = await policyRuntime("user-runs");
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "build it" });
    runtime.controller.start(queued.turn.id);
    const base = turnControllerTestIdentity(runtime);
    runtime.provider.emit({
      ...base,
      type: "approval",
      request: {
        requestId: "erp-1",
        kind: "command",
        title: "Run",
        command: "./gradlew smartbuild",
        permissionRoots: [],
        availableDecisions: ["approve", "deny"],
      },
    });
    expect(responses).toEqual([{ requestId: "erp-1", decision: "deny" }]);
    expect(runtime.store.agentTurn(queued.turn.id).status).not.toBe("waiting-for-approval");
    expect(runtime.store.conversation(runtime.conversationId).attentionKind).not.toBe("approval");
    expect(runtime.events.some((event) => event.type === "agent.activity"
      && event.activity.title.includes("Tell me what to run"))).toBe(true);

    runtime.provider.emit({
      ...base,
      type: "approval",
      request: {
        requestId: "tests-1",
        kind: "command",
        title: "Run tests",
        command: "./gradlew test",
        permissionRoots: [],
        availableDecisions: ["approve", "deny"],
      },
    });
    expect(responses).toHaveLength(1);
    expect(runtime.store.agentTurn(queued.turn.id).status).toBe("waiting-for-approval");
  });

  it("declines every retry but lists only the first few declines in a turn", async () => {
    const { runtime, responses } = await policyRuntime("user-runs");
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "build it" });
    runtime.controller.start(queued.turn.id);
    const attempts = ERP_BUILD_DECLINE_ACTIVITY_LIMIT + 4;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      runtime.provider.emit({
        ...turnControllerTestIdentity(runtime),
        type: "approval",
        request: {
          requestId: `erp-retry-${attempt}`,
          kind: "command",
          title: "Run",
          command: "./gradlew smartbuild",
          permissionRoots: [],
          availableDecisions: ["approve", "deny"],
        },
      });
    }
    expect(responses).toHaveLength(attempts);
    expect(responses.every(({ decision }) => decision === "deny")).toBe(true);
    const declined = runtime.events
      .filter((event) => event.type === "agent.activity" && event.activity.title.startsWith("Declined"))
      .map((event) => event.type === "agent.activity" ? event.activity.title : "");
    expect(declined).toHaveLength(ERP_BUILD_DECLINE_ACTIVITY_LIMIT + 1);
    expect(declined.at(-1)).toContain("Further ones in this turn are declined without a note.");
    expect(runtime.store.agentTurn(queued.turn.id).status).not.toBe("waiting-for-approval");
  });

  it("reads the policy live, so a change applies to a running turn", async () => {
    const harness = await policyRuntime("agent-runs");
    const { runtime, responses } = harness;
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "build it" });
    runtime.controller.start(queued.turn.id);
    expect(runtime.provider.input?.erpBuildGuard).toBeUndefined();
    setPolicy(harness, "user-runs");
    runtime.provider.emit({
      ...turnControllerTestIdentity(runtime),
      type: "approval",
      request: {
        requestId: "erp-live",
        kind: "command",
        title: "Run",
        command: "ant update.database",
        permissionRoots: [],
        availableDecisions: ["approve", "deny"],
      },
    });
    expect(responses).toEqual([{ requestId: "erp-live", decision: "deny" }]);
  });

  it("asks the user when the provider cannot take the decline", async () => {
    const { runtime, responses } = await policyRuntime("user-runs");
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "build it" });
    runtime.controller.start(queued.turn.id);
    const request = {
      requestId: "erp-no-deny",
      kind: "command" as const,
      title: "Run",
      command: "./gradlew smartbuild",
      permissionRoots: [],
      availableDecisions: ["approve" as const, "cancel" as const],
    };
    runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "approval", request });
    expect(responses).toEqual([]);
    expect(runtime.store.agentTurn(queued.turn.id).status).toBe("waiting-for-approval");

    runtime.provider.approvalSupported = false;
    runtime.provider.emit({
      ...turnControllerTestIdentity(runtime),
      type: "approval",
      request: { ...request, requestId: "erp-refused", availableDecisions: ["approve", "deny"] },
    });
    expect(responses).toEqual([{ requestId: "erp-refused", decision: "deny" }]);
    expect(runtime.store.agentTurn(queued.turn.id).status).toBe("waiting-for-approval");
  });
});

describe("ERP build policy service with the real store", () => {
  it("guards a turn in a detected Etendo workspace by default", async () => {
    const { writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    let service: ErpBuildPolicyService | null = null;
    const runtime = await testRuntime({
      erpBuildPolicyForTurn: ({ conversationId }) => service!.state(conversationId),
      erpBuildCommandRefusal: ({ conversationId, command }) => service!.refusal(conversationId, command),
    });
    await writeFile(join(runtime.workspace, "build.gradle"), "plugins { id 'com.etendoerp.gradleplugin' }\n");
    service = new ErpBuildPolicyService(runtime.store);
    const input = await runTurn(runtime, "one");
    expect(input.erpBuildGuard).toBe(true);
    expect(input.prompt).toContain("This workspace is an Etendo ERP environment.");
  });
});

describe("ERP build policy on forks", () => {
  async function finishedTurn(runtime: TurnControllerTestRuntime) {
    const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "first" });
    runtime.controller.start(queued.turn.id);
    runtime.provider.resolve({ text: "done" });
    await flushTurnControllerTestPromises();
    return queued.turn;
  }

  function fork(runtime: TurnControllerTestRuntime, sourceTurnId: string, commandId: string) {
    const input = { projectId: runtime.store.conversation(runtime.conversationId).projectId,
      sourceConversationId: runtime.conversationId, sourceTurnId, activate: false };
    return runtime.store.orchestration.forks.create(input, { actorId: "human", commandId, command: { ...input } });
  }

  it("gives a fork the source chat's explicit choice and leaves the default alone", async () => {
    const { randomUUID } = await import("node:crypto");
    const runtime = await testRuntime({}, { id: randomUUID });
    const turn = await finishedTurn(runtime);
    const plain = fork(runtime, turn.id, randomUUID());
    expect(runtime.store.erpBuildPolicies.resolve(plain.id)).toEqual({ policy: "user-runs", source: "default" });

    runtime.store.erpBuildPolicies.set(runtime.conversationId, "agent-runs", "2030-01-01T00:00:00.000Z");
    const chosen = fork(runtime, turn.id, randomUUID());
    expect(runtime.store.erpBuildPolicies.resolve(chosen.id)).toEqual({ policy: "agent-runs", source: "conversation" });
    // The fork's own choice is independent of the source chat afterwards.
    runtime.store.erpBuildPolicies.set(runtime.conversationId, "user-runs", "2030-01-01T00:00:01.000Z");
    expect(runtime.store.erpBuildPolicies.resolve(chosen.id).policy).toBe("agent-runs");
  });
});
