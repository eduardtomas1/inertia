import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DelegatedCompletionCard, clearDelegatedCompletionCardState } from "../../src/renderer/src/components/orchestration/delegated-completion-card";
import { DelegatedAgentOpenerProvider } from "../../src/renderer/src/components/orchestration/delegated-agent-opener";
import { setDelegatedAgentOpenTarget } from "../../src/renderer/src/components/orchestration/delegated-agent-open-target";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import {
  DelegatedByBreadcrumb,
  DelegationLineagePanel,
  DelegationSurfaceProvider,
} from "../../src/renderer/src/components/orchestration/delegation-surface";
import type { ChatMessage } from "../../src/shared/contracts";
import { conversationDelegationSchema } from "../../src/shared/orchestration-delegation";
import { PARENT_ID, childId, finished, parentDelegation, taskId } from "./delegation-fixtures";

const REASON = "Open this chat in the main window to open its agents in the side panel.";

function message(): ChatMessage {
  return {
    id: "50505050-5050-4050-8050-505050505050",
    conversationId: PARENT_ID,
    role: "user",
    content: `Delegated task "Task 1" finished`,
    createdAt: "2026-10-31T10:10:00.000Z",
    delegatedCompletion: { parentConversationId: PARENT_ID, taskIds: [taskId(1)], generation: 1 },
  } as ChatMessage;
}

function card(openAgent: OpenDelegatedAgent | null, panelUnavailableReason?: string) {
  render(<DelegationSurfaceProvider conversationId={PARENT_ID} delegation={parentDelegation([finished(1)])}
    conversations={undefined} run={undefined} openConversation={undefined}>
    <DelegatedAgentOpenerProvider value={openAgent} panelUnavailableReason={panelUnavailableReason}>
      <DelegatedCompletionCard message={message()} />
    </DelegatedAgentOpenerProvider>
  </DelegationSurfaceProvider>);
  fireEvent.click(screen.getByRole("button", { name: /Show results/u }));
}

beforeEach(() => {
  window.localStorage.clear();
  clearDelegatedCompletionCardState();
});

afterEach(cleanup);

describe("delegated agent opener", () => {
  it("opens a delivered task's agent through the opener with the Open agents in preference", () => {
    const openAgent = vi.fn<OpenDelegatedAgent>();
    card(openAgent);
    const list = screen.getByRole("list", { name: "Delivered delegated tasks" });
    fireEvent.click(within(list).getByRole("button", { name: "Open agent for Task 1" }));
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "panel");
    act(() => setDelegatedAgentOpenTarget("main"));
    fireEvent.click(within(list).getByRole("button", { name: "Open agent for Task 1" }));
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "main");
  });

  it("opens in the main view when the side panel is unavailable and offers no link without an opener", () => {
    const openAgent = vi.fn<OpenDelegatedAgent>();
    card(openAgent, REASON);
    fireEvent.click(screen.getByRole("button", { name: "Open agent for Task 1" }));
    expect(openAgent).toHaveBeenCalledExactlyOnceWith(childId(1), "main");
    cleanup();
    clearDelegatedCompletionCardState();
    card(null);
    expect(screen.queryByRole("button", { name: /Open agent/u })).toBeNull();
  });
});

describe("delegated-by breadcrumb", () => {
  it("renders only for a delegated child and opens the parent with the surface opener", async () => {
    const openConversation = vi.fn(() => true);
    const delegation = conversationDelegationSchema.parse({
      asParent: null,
      asChild: { taskId: taskId(1), parentConversationId: PARENT_ID, parentTitle: "Release review", status: "completed", workState: "result_available" },
    });
    const view = render(<DelegationSurfaceProvider conversationId={childId(1)} delegation={delegation}
      conversations={undefined} run={undefined} openConversation={openConversation}>
      <DelegatedByBreadcrumb />
    </DelegationSurfaceProvider>);
    const nav = await screen.findByRole("navigation", { name: "Delegation lineage" });
    expect(nav).toHaveTextContent("Delegated by Release review");
    fireEvent.click(within(nav).getByRole("button", { name: "Open parent chat Release review" }));
    expect(openConversation).toHaveBeenCalledExactlyOnceWith(PARENT_ID);
    view.rerender(<DelegationSurfaceProvider conversationId={PARENT_ID} delegation={parentDelegation([finished(1)])}
      conversations={undefined} run={undefined} openConversation={openConversation}>
      <DelegatedByBreadcrumb />
      <DelegationLineagePanel />
    </DelegationSurfaceProvider>);
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Delegation lineage" })).toBeNull());
    expect(await screen.findByRole("region", { name: "Delegated work" })).toBeInTheDocument();
  });
});
