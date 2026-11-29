import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import { conversationWorkspaceOptions } from "../../src/renderer/src/components/workspace-scene/conversationWorkspaceOptions";
import type { Conversation } from "../../src/shared/contracts";
import { composerProps, conversation as composerConversation } from "./composer-fixtures";
import { conversation, firstProjectId, project } from "./tasks-fixtures";

const studio = project(firstProjectId, "Studio");
const current = conversation({ id: "10000000-0000-4000-8000-000000000001", title: "Current chat", updatedAt: "2026-11-29T10:00:00.000Z" });
const child = conversation({
  id: "20000000-0000-4000-8000-000000000002", title: "Delegated cache probe", updatedAt: "2026-11-29T12:00:00.000Z",
  delegatedFrom: { parentConversationId: current.id },
});
const plain = conversation({ id: "30000000-0000-4000-8000-000000000003", title: "Plain notes", updatedAt: "2026-11-29T11:00:00.000Z" });

function options(active: typeof current, persistedConversationId: string | null = active.id) {
  return conversationWorkspaceOptions({
    conversations: [child, plain, current],
    projects: [studio],
    providers: [],
    persistedConversationId,
    conversation: active as Conversation,
    project: studio,
    workspaceToolsUnavailable: false,
  });
}

describe("chat pickers and delegated agent chats", () => {
  it("marks delegated chats among context sources so existing references keep their labels", () => {
    const { contextSources } = options(current);
    expect(contextSources.map(({ conversationTitle, delegated }) => [conversationTitle, delegated]))
      .toEqual([["Delegated cache probe", true], ["Plain notes", undefined]]);
  });

  it("leaves delegated chats out of the terminal resume picker unless the terminal belongs to that chat", () => {
    expect(options(current).resumeOptions.map(({ conversationTitle }) => conversationTitle)).toEqual(["Current chat", "Plain notes"]);
    expect(options(child, child.id).resumeOptions.map(({ conversationTitle }) => conversationTitle))
      .toEqual(["Delegated cache probe", "Plain notes", "Current chat"]);
  });

  it("never suggests a delegated chat in the @ chat mention menu", async () => {
    const user = userEvent.setup();
    const target = composerConversation("40000000-0000-4000-8000-000000000004");
    const { contextSources } = options(current);
    render(<Composer {...composerProps(target, { contextSources, onConversationContextCommand: async () => undefined as never })} />);
    const editor = screen.getByRole("textbox", { name: "Message" });
    await user.type(editor, "Compare @Plain");
    expect(await screen.findByRole("option", { name: /Plain notes/u })).toBeInTheDocument();
    await user.clear(editor);
    await user.type(editor, "Compare @Delegated");
    expect(screen.queryByRole("option", { name: /Delegated cache probe/u })).toBeNull();
  });
});
