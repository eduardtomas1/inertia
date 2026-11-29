import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/Composer", () => ({
  Composer: () => (
    <section aria-label="Message composer">
      <textarea aria-label="Message" defaultValue="" />
    </section>
  ),
}));

import type { ConversationDelegation } from "../../src/shared/orchestration-delegation";
import { DelegatedAgentPane } from "../../src/renderer/src/components/delegated-agents/DelegatedAgentPane";
import { parentId, setupPane } from "./delegated-agent-pane-fixture";

const asChild: ConversationDelegation = {
  asParent: null,
  asChild: {
    taskId: "a".repeat(64),
    parentConversationId: parentId,
    parentTitle: "Parent chat",
    status: "running",
    workState: "working",
  },
};

describe("embedded child chat in the side panel", () => {
  it("shows neither the Delegated by breadcrumb nor the new-chat welcome", async () => {
    const { props } = setupPane({}, { ready: { delegation: asChild } });
    render(<DelegatedAgentPane {...props} />);
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeInTheDocument();
    await screen.findByLabelText("Thread transcript");
    expect(screen.queryByRole("navigation", { name: "Delegation lineage" })).toBeNull();
    expect(screen.queryByText(/Delegated by/u)).toBeNull();
    expect(screen.queryByRole("heading", { name: /What should we build/u })).toBeNull();
    expect(document.querySelector(".chat-workspace")).not.toHaveClass("is-empty-thread");
  });

  it("replaces the composer with the archived notice", async () => {
    const { props } = setupPane({}, { archived: true });
    render(<DelegatedAgentPane {...props} />);
    expect(await screen.findByRole("button", { name: "Restore chat" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });
});
