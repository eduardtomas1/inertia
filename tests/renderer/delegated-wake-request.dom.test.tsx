import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { ResponseTimeline } from "../../src/renderer/src/components/ResponseTimeline";
import { responseTimelineArticleLabel } from "../../src/renderer/src/components/response-timeline/row-label";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import type { AgentTurn, ChatMessage } from "../../src/shared/contracts";
import type { ConversationDelegation, DelegatedCompletionAttribution } from "../../src/shared/orchestration-delegation";
import { providerNativeBackendProfile } from "../../src/shared/model-routing";
import { PARENT_ID, finished, parentDelegation, summary, taskId } from "./delegation-fixtures";

afterEach(cleanup);

function turn(id: string, requestedAt: string): AgentTurn {
  const backendProfileId = providerNativeBackendProfile("codex").id;
  return {
    id, conversationId: PARENT_ID, runId: `run-${id}`, userMessageId: `user-${id}`, terminalAssistantMessageId: `assistant-${id}`,
    providerId: "codex",
    modelSelection: {
      harnessId: "codex-app-server", backendProfileId,
      backendProfileDisplayName: providerNativeBackendProfile("codex").displayName, modelId: "fixture-model", alias: null,
      reasoningEffort: null, contextWindowOverride: null, providerOptions: {}, capabilities: [], backendConfigurationRevision: 1,
    },
    continuationIdentity: {
      harnessId: "codex-app-server", backendProfileId, backendConfigurationRevision: 1, modelIdentity: "fixture-model",
      endpointIdentity: null,
    },
    harnessId: "codex-app-server", backendProfileId, model: "fixture-model", modelAlias: null, reasoningEffort: "",
    interactionMode: "build", accessMode: "auto-edit", providerSessionBefore: null, providerSessionAfter: `session-${id}`,
    requestedAt, startedAt: requestedAt, completedAt: requestedAt, status: "completed", terminalReason: "provider-completed",
    checkpointId: null, usageAtStart: null, usageAtCompletion: null, configurationRevision: 1, association: "authoritative",
    createdAt: requestedAt, updatedAt: requestedAt,
  };
}

const attribution: DelegatedCompletionAttribution = { parentConversationId: PARENT_ID, generation: 2, taskIds: [taskId(1), taskId(2)] };

function messages(agentTurn: AgentTurn, request: string, extra: Partial<ChatMessage> = {}): ChatMessage[] {
  return [
    { id: agentTurn.userMessageId, conversationId: PARENT_ID, turnId: agentTurn.id, role: "user", content: request, attachments: [],
      createdAt: agentTurn.requestedAt, ...extra },
    { id: agentTurn.terminalAssistantMessageId!, conversationId: PARENT_ID, turnId: agentTurn.id, role: "assistant",
      content: `Answer ${agentTurn.id}`, attachments: [], createdAt: agentTurn.completedAt! },
  ];
}

const delegation = parentDelegation([
  finished(1, { title: "Audit the parser", resultPreview: "Two call sites still use the old name." }),
  finished(2, { title: "Write the tests", status: "failed", resultPreview: "The fixture could not be built." }),
  summary(3, { title: "Benchmark the change" }),
]);

function timeline(turns: AgentTurn[], allMessages: ChatMessage[], value: ConversationDelegation | undefined = delegation) {
  return render(<DelegationSurfaceProvider conversationId={PARENT_ID} delegation={value}
    conversations={undefined} run={undefined} openConversation={undefined}>
    <ResponseTimeline turns={turns} messages={allMessages} activities={[]} reasonings={[]} plans={[]} checkpoints={[]}
      projectRoot="/workspace" projectId="project-delegation" conversationId={PARENT_ID} streamingText="" streamingReasoning=""
      streamingChannel={null} approvals={[]} inputRequests={[]} showTimestamps={false} showThinking defaultCodeWrap={false}
      autoCollapseWorkLog showChangedFileSummaries={false} checkpointRestoreDisabled
      onRespondToApproval={async () => undefined} onRespondToInput={async () => undefined} onRevertCheckpoint={() => undefined}
      onOpenTurnDiff={() => undefined} onCompareTurnArtifacts={() => undefined} onOpenTurnFile={() => undefined}
      onStop={() => undefined} />
  </DelegationSurfaceProvider>);
}

describe("delegated results wake", () => {
  const first = turn("turn-a", "2026-10-31T10:00:00.000Z");
  const wake = turn("turn-b", "2026-10-31T10:05:00.000Z");
  const wakeText = "2 of 3 delegated tasks (1 failed, 1 finished): Audit the parser, Write the tests";

  it("renders a wake as a right-aligned user bubble sent by Inertia, with no results card", () => {
    const { container } = timeline([first, wake], [
      ...messages(first, "Split the parser work"),
      ...messages(wake, wakeText, { delegatedCompletion: attribution }),
    ]);
    const bubble = screen.getByRole("article", { name: "Sent by Inertia" });
    expect(bubble).toHaveClass("message", "is-user", "turn-user-request", "delegated-wake-request");
    expect(bubble).toHaveAttribute("data-delegated-wake", "");
    expect(bubble).toHaveTextContent(wakeText);
    const sender = bubble.previousElementSibling!;
    expect(sender).toHaveClass("delegated-wake-sender");
    expect(sender).toHaveTextContent(/^Sent by Inertia$/u);
    expect(screen.getAllByRole("article", { name: "Your request" })).toHaveLength(1);
    expect(container.querySelector(".delegated-completion-card")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show results/u })).toBeNull();
  });

  it("collapses a long wake behind Show full message", async () => {
    const long = Array.from({ length: 30 }, (_, index) => `Delegated task ${index} result line`).join("\n");
    timeline([wake], messages(wake, long, { delegatedCompletion: attribution }));
    const bubble = screen.getByRole("article", { name: "Sent by Inertia" });
    expect(bubble.querySelector(".message-body")).toHaveClass("is-collapsed");
    expect(bubble).not.toHaveTextContent("Delegated task 29 result line");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Show full message" }));
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
    expect(bubble).toHaveTextContent("Delegated task 29 result line");
  });

  it("keeps a short wake whole", () => {
    timeline([wake], messages(wake, wakeText, { delegatedCompletion: attribution }), undefined);
    expect(screen.queryByRole("button", { name: "Show full message" })).toBeNull();
    expect(screen.getByRole("article", { name: "Sent by Inertia" }).querySelector(".message-body"))
      .toHaveAttribute("data-request-content", "complete");
  });

  it("labels the timeline row of a wake", () => {
    const [request] = messages(wake, wakeText, { delegatedCompletion: attribution });
    expect(responseTimelineArticleLabel({ kind: "turn", id: wake.id, turn: { index: 4, userMessage: request } } as never))
      .toBe("Turn 4: Delegated results");
  });

  it("styles the sender line with tokens only, small and muted above the bubble", () => {
    const css = readFileSync(join(process.cwd(), "src/renderer/src/components/orchestration/delegated-wake-request.css"), "utf8");
    expect(css).toMatch(/\.delegated-wake-sender \{[^}]*color: color-mix\(in srgb, var\(--text-muted\) 70%, transparent\);/u);
    expect(css).toMatch(/\.delegated-wake-sender \{[^}]*font-size: calc\(var\(--text-xs\) - 1px\);[^}]*text-align: end;/u);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
  });
});
