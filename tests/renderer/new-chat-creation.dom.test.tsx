import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useNewChatCreation } from "../../src/renderer/src/hooks/useNewChatCreation";
import { defaultSettings, type AppSnapshot, type Project } from "../../src/shared/contracts";
import { conversation, deferred, provider } from "./composer-fixtures";

const existing = conversation("existing");
const project = { id: existing.projectId, name: "Inertia" } as Project;
const snapshot = {
  projects: [project], conversations: [existing], activeConversationId: existing.id,
  providers: [provider], backendProfiles: [], backendDefaults: [],
} as unknown as AppSnapshot;

function creation(targetProject: Project | null = project) {
  const created = deferred<void>();
  const options = {
    snapshot,
    settings: defaultSettings,
    project: targetProject,
    authority: { selectionGenerationRef: { current: 0 }, conversationCreateQueue: vi.fn(() => created.promise) },
    deactivateGlobalChat: vi.fn(),
    startWithoutTarget: vi.fn(),
    discardDraft: vi.fn(),
    showWorkspace: vi.fn(),
    setActionError: vi.fn(),
  };
  const { result } = renderHook(() => useNewChatCreation(options));
  return { created, options, create: result.current };
}

describe("new chat creation", () => {
  it("discards an abandoned draft only after the replacement chat exists", async () => {
    const { created, options, create } = creation();
    act(() => create());
    expect(options.authority.conversationCreateQueue).toHaveBeenCalledExactlyOnceWith(
      "conversation.create",
      expect.objectContaining({ type: "conversation.create", payload: expect.objectContaining({ projectId: project.id }) }),
    );
    expect(options.discardDraft).not.toHaveBeenCalled();
    await act(async () => { created.resolve(); });
    expect(options.discardDraft).toHaveBeenCalledOnce();
    expect(options.showWorkspace).toHaveBeenCalledOnce();
  });

  it.each(["created", "failed"])("leaves newer navigation alone when an older request is %s", async (outcome) => {
    const { created, options, create } = creation();
    act(() => create());
    options.authority.selectionGenerationRef.current += 1;
    await act(async () => {
      if (outcome === "created") created.resolve();
      else created.reject(new Error("Synthetic failure"));
    });
    expect(options.discardDraft).not.toHaveBeenCalled();
    expect(options.showWorkspace).not.toHaveBeenCalled();
    expect(options.setActionError).not.toHaveBeenCalled();
  });

  it("keeps the draft and reports a failed request", async () => {
    const { created, options, create } = creation();
    act(() => create());
    await act(async () => { created.reject(new Error("Synthetic failure")); });
    expect(options.discardDraft).not.toHaveBeenCalled();
    expect(options.setActionError).toHaveBeenCalledExactlyOnceWith("Synthetic failure");
  });

  it("leaves a chat with no target project to its caller", () => {
    const { options, create } = creation(null);
    act(() => create());
    expect(options.startWithoutTarget).toHaveBeenCalledOnce();
    expect(options.authority.conversationCreateQueue).not.toHaveBeenCalled();
  });
});
