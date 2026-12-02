// @inertia-test-suite portable
import { readTurnExecutionManifest } from "./helpers/turn-execution-manifest";
import { afterEach, describe, expect, it } from "vitest";

import { RESTORED_CHAT_HISTORY_LABEL } from "../../src/server/persistence/conversation-context-transport";
import { providerNativeModelSelection, type ModelSelection } from "../../src/shared/model-routing";
import { resolveNativeModelRoute } from "./model-route-fixture";
import {
  cleanupTurnControllerTestDirectories,
  createTurnControllerTestRuntime,
  flushTurnControllerTestPromises,
  turnControllerTestIdentity,
  type TurnControllerTestRuntime,
} from "../support/turn-controller-runtime";

const providers = ["codex", "claude"] as const;
const unavailable = {
  reason: "provider-error",
  message: "The saved provider session is no longer available.",
  sessionUnavailable: true,
} as const;

afterEach(cleanupTurnControllerTestDirectories);

async function establishedChat(providerId: (typeof providers)[number]) {
  let installation = "a".repeat(64);
  const runtime = await createTurnControllerTestRuntime({}, {
    modelSelection: providerNativeModelSelection({ providerId, modelId: "provider-default" }),
    resolveModelRoute: (selection: ModelSelection) => {
      const route = resolveNativeModelRoute(selection);
      return {
        ...route,
        continuationIdentity: {
          ...route.continuationIdentity,
          providerCompatibilityToken: installation,
        },
      };
    },
  });
  const first = runtime.controller.queue({
    conversationId: runtime.conversationId,
    content: "Keep the public API unchanged.",
  });
  runtime.controller.start(first.turn.id);
  runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "session", sessionId: "saved-session" });
  runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "text", text: "Understood, the API stays as it is." });
  runtime.provider.resolve({ status: "completed", sessionId: "saved-session", text: "Understood, the API stays as it is." });
  await flushTurnControllerTestPromises();
  return { runtime, updateProvider: () => { installation = "b".repeat(64); } };
}

function restoredLabels(runtime: TurnControllerTestRuntime, turnId: string): string[] {
  return (readTurnExecutionManifest(runtime.store, turnId)?.references ?? [])
    .map(({ label }) => label)
    .filter((label) => label.startsWith(RESTORED_CHAT_HISTORY_LABEL));
}

describe.each(providers)("%s session continuity across the turn controller", (providerId) => {
  it("resumes after an installation change and restarts in-turn when the provider rejects the session", async () => {
    const { runtime, updateProvider } = await establishedChat(providerId);
    try {
      updateProvider();
      const queued = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Continue.",
      });
      expect(queued.turn).toMatchObject({
        providerSessionBefore: "saved-session",
        continuationReasonCode: "same-continuation",
        sessionRecovery: null,
      });
      runtime.controller.start(queued.turn.id);
      expect(runtime.provider.input?.sessionId).toBe("saved-session");
      expect(runtime.provider.input?.prompt).not.toContain("Keep the public API unchanged.");
      expect(runtime.provider.callbacks?.freshSessionFallback).toBeTypeOf("function");

      const replacement = runtime.provider.freshSession();
      expect(replacement?.prompt).toContain("Keep the public API unchanged.");
      expect(replacement?.prompt).toContain("Understood, the API stays as it is.");
      expect(replacement?.prompt.split("Continue.").length).toBe(2);
      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
        completedAt: null,
        providerSessionBefore: null,
        usageAtStart: null,
        continuationReasonCode: "stale-provider-session",
        sessionRecovery: { restoredMessageCount: 2, omittedMessageCount: 0 },
      });
      expect(runtime.store.conversation(runtime.conversationId).providerSessionId).toBeNull();
      expect(restoredLabels(runtime, queued.turn.id)).toEqual([`${RESTORED_CHAT_HISTORY_LABEL} · 2 messages`]);
      expect(runtime.events).toContainEqual({
        type: "conversation.detail.invalidated",
        conversationId: runtime.conversationId,
      });
      expect(runtime.provider.freshSession()).toBeNull();

      const identity = turnControllerTestIdentity(runtime);
      runtime.provider.emit({ ...identity, type: "session", sessionId: "fresh-session" });
      runtime.provider.emit({ ...identity, type: "text", text: "Continuing with the API unchanged." });
      runtime.provider.resolve({ status: "completed", sessionId: "fresh-session", text: "Continuing with the API unchanged." });
      await flushTurnControllerTestPromises();

      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
        status: "completed",
        providerSessionBefore: null,
        providerSessionAfter: "fresh-session",
        continuationReasonCode: "stale-provider-session",
      });
      expect(runtime.store.conversation(runtime.conversationId).providerSessionId).toBe("fresh-session");

      const next = runtime.controller.queue({ conversationId: runtime.conversationId, content: "And now?" });
      expect(next.turn).toMatchObject({
        providerSessionBefore: "fresh-session",
        continuationReasonCode: "same-continuation",
        sessionRecovery: null,
      });
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });

  it("releases a rejected session so the next turn starts fresh with its history", async () => {
    const { runtime } = await establishedChat(providerId);
    try {
      const queued = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Continue.",
      });
      runtime.controller.start(queued.turn.id);
      runtime.provider.resolve({
        status: "failed",
        sessionId: "saved-session",
        error: unavailable.message,
        failure: unavailable,
      });
      await flushTurnControllerTestPromises();

      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
        status: "failed",
        providerSessionBefore: "saved-session",
        providerSessionAfter: null,
      });
      expect(runtime.store.conversation(runtime.conversationId)).toMatchObject({
        providerSessionId: null,
        continuationIdentity: null,
      });

      const retry = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Try again." });
      expect(retry.turn).toMatchObject({
        providerSessionBefore: null,
        continuationReasonCode: "missing-continuation-identity",
        sessionRecovery: { restoredMessageCount: 3, omittedMessageCount: 0 },
      });
      runtime.controller.start(retry.turn.id);
      expect(runtime.provider.input?.sessionId).toBeUndefined();
      expect(runtime.provider.input?.prompt).toContain("Keep the public API unchanged.");
      expect(runtime.provider.freshSession()).toBeNull();
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });
});

describe("fresh session fallback guards", () => {
  it("restarts on a fresh session when the only record is a missing checkpoint", async () => {
    const { runtime } = await establishedChat("claude");
    try {
      const queued = runtime.controller.queue({
        conversationId: runtime.conversationId,
        content: "Continue.",
        checkpointFailure: "Checkpoint operation timed out.",
      });
      runtime.controller.start(queued.turn.id);
      expect(runtime.store.conversationDetail(runtime.conversationId)?.activities
        .filter(({ turnId }) => turnId === queued.turn.id)
        .map(({ title }) => title)).toEqual(["No checkpoint for this turn"]);

      const replacement = runtime.provider.freshSession();

      expect(replacement?.prompt).toContain("Keep the public API unchanged.");
      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
        providerSessionBefore: null,
        continuationReasonCode: "stale-provider-session",
      });
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });

  it("refuses to restart once the provider has produced output or the turn has settled", async () => {
    const { runtime } = await establishedChat("claude");
    try {
      const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Continue." });
      runtime.controller.start(queued.turn.id);
      const fallback = runtime.provider.callbacks!.freshSessionFallback!;
      runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "text", text: "Partial answer" });
      expect(fallback({ priorCleanup: "confirmed" })).toBeNull();
      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
        providerSessionBefore: "saved-session",
        continuationReasonCode: "same-continuation",
      });
      runtime.provider.resolve({ status: "completed", sessionId: "saved-session", text: "Partial answer" });
      await flushTurnControllerTestPromises();
      expect(fallback({ priorCleanup: "confirmed" })).toBeNull();
      expect(runtime.store.conversation(runtime.conversationId).providerSessionId).toBe("saved-session");
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });

  it("does not restart a turn whose rejected session already accepted a follow-up", async () => {
    const { runtime } = await establishedChat("claude");
    try {
      const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Continue." });
      runtime.controller.start(queued.turn.id);
      runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "status", status: "running" });
      const admission = runtime.controller.acquireFollowUpAdmission(runtime.conversationId)!;
      const followUp = await runtime.controller.steer(admission, {
        content: "Also cover the CSV export.",
        imagePaths: [],
      });
      admission.release();
      expect(followUp).toMatchObject({ kind: "accepted", message: { role: "user", turnId: queued.turn.id } });
      expect(runtime.provider.freshSession()).toBeNull();
      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({
        providerSessionBefore: "saved-session",
        continuationReasonCode: "same-continuation",
      });
      runtime.provider.resolve({
        status: "failed",
        sessionId: "saved-session",
        error: unavailable.message,
        failure: unavailable,
      });
      await flushTurnControllerTestPromises();
      expect(runtime.store.conversation(runtime.conversationId).providerSessionId).toBeNull();
      const retry = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Try again." });
      runtime.controller.start(retry.turn.id);
      const prompt = runtime.provider.input!.prompt;
      expect(prompt.indexOf("Continue.")).toBeGreaterThan(-1);
      expect(prompt.indexOf("Continue.")).toBeLessThan(prompt.indexOf("Also cover the CSV export."));
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });

  it("does not offer a fallback to a turn that already starts fresh", async () => {
    const runtime = await createTurnControllerTestRuntime();
    try {
      const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Start." });
      expect(queued.turn.continuationReasonCode).toBe("first-turn");
      runtime.controller.start(queued.turn.id);
      expect(runtime.provider.freshSession()).toBeNull();
      expect(runtime.store.agentTurn(queued.turn.id).continuationReasonCode).toBe("first-turn");
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });
});

// T3 d32df2d34 (#27517): a replacement that comes back under the rejected session's id.
const REUSED = "The provider returned its existing session when asked for a fresh one, so the conversation context could not be moved to a new session.";

describe.each(providers)("%s replacement session that reports the rejected id", (providerId) => {
  const savedBacking = (runtime: TurnControllerTestRuntime, turnId: string) => runtime.store.orchestration.backings.find({
    threadId: runtime.conversationId, providerId, workspaceKey: runtime.workspace,
    identity: runtime.store.agentTurn(turnId).continuationIdentity, nativeSessionId: "saved-session" });

  it("fails honestly, keeps the rejected session retired and never retries; the next turn fails the same way", async () => {
    const { runtime } = await establishedChat(providerId);
    try {
      const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Continue." });
      runtime.controller.start(queued.turn.id);
      expect(runtime.provider.freshSession()?.prompt).toContain("Keep the public API unchanged.");
      expect(savedBacking(runtime, queued.turn.id)?.status).toBe("retired");
      const cancelsBefore = runtime.provider.cancelCount;

      const identity = turnControllerTestIdentity(runtime);
      runtime.provider.emit({ ...identity, type: "session", sessionId: "saved-session" });
      runtime.provider.emit({ ...identity, type: "text", text: "Answer on the old session." });
      runtime.provider.resolve({ status: "completed", sessionId: "saved-session", text: "Answer on the old session." });
      await flushTurnControllerTestPromises();

      expect(runtime.provider.cancelCount).toBe(cancelsBefore + 1);
      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({ status: "failed", providerSessionBefore: null,
        providerSessionAfter: null });
      expect(runtime.events).toContainEqual(expect.objectContaining({ type: "agent.failed", turnId: queued.turn.id,
        message: REUSED }));
      expect(runtime.store.conversation(runtime.conversationId)).toMatchObject({ providerSessionId: null,
        continuationIdentity: null });
      expect(savedBacking(runtime, queued.turn.id)?.status).toBe("retired");
      expect(runtime.provider.freshSession()).toBeNull();
      expect(runtime.provider.runCount).toBe(2);

      const next = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Try again." });
      expect(next.turn.providerSessionBefore).toBeNull();
      runtime.controller.start(next.turn.id);
      expect(runtime.provider.input?.sessionId).toBeUndefined();
      expect(runtime.provider.input?.prompt).toContain("Keep the public API unchanged.");
      runtime.provider.emit({ ...turnControllerTestIdentity(runtime), type: "session", sessionId: "saved-session" });
      await flushTurnControllerTestPromises();
      expect(runtime.store.agentTurn(next.turn.id).status).toBe("failed");
      expect(runtime.events.filter((event) => event.type === "agent.failed" && event.message === REUSED)).toHaveLength(2);
      expect(runtime.store.conversation(runtime.conversationId).providerSessionId).toBeNull();
      expect(savedBacking(runtime, next.turn.id)?.status).toBe("retired");
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });

  it("fails honestly when the rejected id arrives only on the result", async () => {
    const { runtime } = await establishedChat(providerId);
    try {
      const queued = runtime.controller.queue({ conversationId: runtime.conversationId, content: "Continue." });
      runtime.controller.start(queued.turn.id);
      runtime.provider.freshSession();
      runtime.provider.resolve({ status: "completed", sessionId: "saved-session", text: "Answer on the old session." });
      await flushTurnControllerTestPromises();

      expect(runtime.store.agentTurn(queued.turn.id)).toMatchObject({ status: "failed", providerSessionAfter: null });
      expect(runtime.events).toContainEqual(expect.objectContaining({ type: "agent.failed", turnId: queued.turn.id,
        message: REUSED }));
      expect(runtime.store.conversation(runtime.conversationId).providerSessionId).toBeNull();
      expect(savedBacking(runtime, queued.turn.id)?.status).toBe("retired");
    } finally {
      await runtime.controller.dispose();
      runtime.store.close();
    }
  });
});
