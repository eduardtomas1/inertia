import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "../../src/renderer/src/components/CommandPalette";
import type { Project, ServerEvent } from "../../src/shared/contracts";
import type { MessageSearchHit } from "../../src/shared/message-search";
import { conversation } from "./composer-fixtures";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const PLAIN = "33333333-3333-4333-8333-333333333333";

const parent = { ...conversation(PARENT), title: "Coordinate the release" };
const child = { ...conversation(CHILD), title: "Delegated cache probe", delegatedFrom: { parentConversationId: PARENT } };
const plain = { ...conversation(PLAIN), title: "Plain cache notes", delegatedFrom: null };
const project = { id: parent.projectId, name: "Inertia", path: "/workspace" } as Project;
const noOp = (): void => undefined;

function hit(conversationId: string, messageId: string): MessageSearchHit {
  return { projectId: parent.projectId, conversationId, turnId: `${messageId}-turn`, messageId, role: "assistant",
    createdAt: parent.createdAt, snippet: "cache answer", matchStart: 0, matchEnd: 5 };
}

function palette(onSelectConversation = vi.fn(), sendCommand?: () => Promise<ServerEvent>) {
  render(<CommandPalette open projects={[project]} conversations={[parent, child, plain]} newThreadShortcut="Ctrl+N"
    {...(sendCommand ? { sendCommand, onSelectMessage: async () => true } : {})}
    onClose={noOp} onSelectProject={noOp} onSelectConversation={onSelectConversation} onNewThread={noOp}
    onNewThreadIn={noOp} currentProjectId={null} onAddProject={noOp} onOpenSettings={noOp} />);
  return screen.getByRole("combobox");
}

afterEach(() => { vi.useRealTimers(); });

describe("delegated children in the command palette", () => {
  it("keeps children out of the opening list of recent chats", () => {
    palette();
    expect(screen.getByRole("option", { name: /Coordinate the release/u })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Plain cache notes/u })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Delegated cache probe/u })).toBeNull();
  });

  it("never offers a child as a chat result, even for its exact title", () => {
    const select = vi.fn();
    const input = palette(select);
    fireEvent.change(input, { target: { value: "Delegated cache probe" } });
    expect(screen.queryByRole("option", { name: /Delegated cache probe/u })).toBeNull();
    fireEvent.change(input, { target: { value: "cache" } });
    expect(screen.getByRole("option", { name: /Plain cache notes/u })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Delegated cache probe/u })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Plain cache notes/u }));
    expect(select).toHaveBeenCalledWith(plain);
  });

  it("drops message hits inside a child and keeps hits in listed chats", async () => {
    vi.useFakeTimers();
    const sendCommand = vi.fn(async (): Promise<ServerEvent> => ({ type: "request.result", requestId: "request", result: {
      kind: "conversation.messages.search", query: "cache", hasMore: false, incomplete: false,
      hits: [hit(CHILD, "child-message"), hit(PARENT, "parent-message"), hit(PLAIN, "plain-message")],
    } }));
    const input = palette(vi.fn(), sendCommand);
    fireEvent.change(input, { target: { value: "cache" } });
    await act(() => vi.advanceTimersByTimeAsync(201));
    expect(sendCommand).toHaveBeenCalled();
    const messageOptions = screen.getAllByRole("option").filter((option) => option.id.startsWith("palette-message:"));
    expect(messageOptions.map((option) => option.id).sort()).toEqual(["palette-message:parent-message", "palette-message:plain-message"]);
  });
});
