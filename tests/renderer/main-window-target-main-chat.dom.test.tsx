import { describe, expect, it, vi } from "vitest";

import { performMainWindowTarget, type MainWindowTargetActions } from "../../src/renderer/src/hooks/useMainWindowTargets";
import type { AppSnapshot } from "../../src/shared/contracts";
import { conversation } from "./composer-fixtures";

function actions(): MainWindowTargetActions {
  return {
    activateConversation: vi.fn(),
    activateMainChat: vi.fn(),
    reportUnavailable: vi.fn(),
  } as unknown as MainWindowTargetActions;
}

describe("main window conversation targets", () => {
  const parent = conversation("parent");
  const child = { ...conversation("child"), relationshipToParent: "subagent" as const, parentConversationId: parent.id };
  const snapshot = { conversations: [parent, child] } as unknown as AppSnapshot;

  it("opens a subagent as the main chat only when the detached window asked for that", () => {
    const explicit = actions();
    performMainWindowTarget(snapshot, { sourceConversationId: parent.id,
      target: { kind: "conversation", conversationId: child.id, asMainChat: true } }, explicit);
    expect(explicit.activateMainChat).toHaveBeenCalledWith(child);
    expect(explicit.activateConversation).not.toHaveBeenCalled();

    const plain = actions();
    performMainWindowTarget(snapshot, { sourceConversationId: parent.id,
      target: { kind: "conversation", conversationId: child.id } }, plain);
    expect(plain.activateConversation).toHaveBeenCalledWith(child);
    expect(plain.activateMainChat).not.toHaveBeenCalled();
  });

  it("never opens an archived chat as the main chat", () => {
    const archived = { ...child, archivedAt: "2030-01-01T00:00:00.000Z" };
    const target = actions();
    performMainWindowTarget({ conversations: [parent, archived] } as unknown as AppSnapshot, { sourceConversationId: parent.id,
      target: { kind: "conversation", conversationId: child.id, asMainChat: true } }, target);
    expect(target.activateMainChat).not.toHaveBeenCalled();
    expect(target.activateConversation).toHaveBeenCalledWith(archived);
  });
});
