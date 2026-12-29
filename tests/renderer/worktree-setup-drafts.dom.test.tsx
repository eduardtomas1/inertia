import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import { useDraftConversation } from "../../src/renderer/src/hooks/useDraftConversation";
import { useProjectChatNavigation } from "../../src/renderer/src/hooks/useProjectChatNavigation";
import { useWorkspaceAuthority } from "../../src/renderer/src/hooks/useWorkspaceAuthority";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { persistComposerDraft, readComposerDraft } from "../../src/renderer/src/utils/composerDraftPersistence";
import { RuntimeCommandError } from "../../src/renderer/src/utils/connectionMessages";
import {
  readPersistedDraftConversation,
  readPersistedMaterializedDraftConversation,
} from "../../src/renderer/src/utils/draftConversationPersistence";
import { defaultSettings, type AppSnapshot, type ConversationShell, type Project, type ServerEvent } from "../../src/shared/contracts";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { composerProps, conversation, deferred, provider } from "./composer-fixtures";

const prompt = "Check that the test suite runs.";
const action = { id: crypto.randomUUID(), name: "Install", executable: "npm", args: ["ci"] };
const approval = { actionId: action.id, executable: "/usr/bin/npm", digest: "a".repeat(64), includeAgents: false };
const now = "2026-09-10T00:00:00.000Z";
const project: Project = {
  id: crypto.randomUUID(), name: "Studio", path: "/workspace", normalizedPath: "/workspace",
  repositoryIdentity: "git:/workspace/.git", repositoryRoot: "/workspace", repositoryRelativePath: "",
  groupingMode: null, gitRepositoryLimit: 16, color: "#5661d8", status: "ready", createdAt: now, updatedAt: now,
  preferences: { ...defaultProjectPreferences(), workspace: "worktree", actions: [action] },
};
const initial: AppSnapshot = {
  projects: [{ ...project, worktreeSetup: approval }], conversations: [], providers: [provider], backendProfiles: [],
  backendDefaults: [], runs: [], activeProjectId: project.id, activeConversationId: null, settings: defaultSettings,
};

function checkout(id: string, failed = false): ConversationShell {
  return {
    ...conversation(id), title: "New chat", projectId: project.id, worktreePath: "/checkout", latestTurn: null,
    pendingApproval: false, pendingInput: false,
    ...(failed ? { worktreeSetup: { digest: approval.digest, attempt: 1, state: "failed", failure: "interrupted" } } : {}),
  };
}

function fixture() {
  const creation = deferred<ServerEvent>();
  const run = vi.fn((_key: string, _command: CommandWithoutId) => creation.promise);
  const sendMessage = vi.fn(async (conversationId: string) => ({
    kind: "message.accepted" as const, conversationId, turnId: crypto.randomUUID(),
    userMessageId: crypto.randomUUID(), disposition: "new-turn" as const,
  }));
  const mount = (initialProps = initial) => renderHook((snapshot: AppSnapshot) => {
    const draft = useDraftConversation({
      snapshot, settings: defaultSettings, run, sendMessage,
      persistedConversationId: snapshot.activeConversationId, updatePersistedConversation: vi.fn(),
    });
    const navigation = useProjectChatNavigation({
      project, newChatProject: project, projects: snapshot.projects, busyAction: null, draftConversation: draft,
      selectionCommandQueue: vi.fn(), conversationSelectionGenerationRef: { current: 0 },
      clearSplitPanes: vi.fn(), setSidebarOpen: vi.fn(), setView: vi.fn(),
    });
    return { draft, navigation };
  }, { initialProps });
  return { creation, run, sendMessage, mount };
}

afterEach(() => {
  window.localStorage.clear();
});

describe("worktree draft recovery", () => {
  it.each([
    { restore: false, removed: false }, { restore: false, removed: true },
    { restore: true, removed: false }, { restore: true, removed: true },
  ])("adopts the saved checkout after a lost reply (restore $restore, approval removed $removed)", async ({ restore, removed }) => {
    const { creation, run, sendMessage, mount } = fixture();
    let hook = mount();
    act(() => hook.result.current.draft.start(project.id));
    const id = hook.result.current.draft.conversation!.id;
    persistComposerDraft(id, prompt);
    await act(async () => {
      const sending = hook.result.current.draft.sendFromComposer(prompt, []);
      creation.reject(new RuntimeCommandError("Connection lost", "ambiguous"));
      await expect(sending).rejects.toThrow("Connection lost");
    });
    expect(readPersistedDraftConversation()?.payload.draftConversationId).toBe(id);
    const paused = { ...initial, projects: removed ? [project] : initial.projects, conversations: [checkout(id, true)] };
    if (restore) {
      hook.unmount();
      hook = mount(paused);
    } else hook.rerender(paused);
    expect(hook.result.current.draft.workspaceConversation).toMatchObject({ id, worktreePath: "/checkout" });
    expect(readPersistedMaterializedDraftConversation()?.materializedConversationId).toBe(id);
    await expect(hook.result.current.draft.sendFromComposer(prompt, [])).rejects.toThrow(/setup/);
    expect(sendMessage).not.toHaveBeenCalled();
    hook.rerender({ ...paused, conversations: [checkout(id)] });
    expect(readComposerDraft(id)).toBe(prompt);
    await act(async () => { await hook.result.current.draft.sendFromComposer(prompt, []); });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(id, prompt, [], undefined, true);
    expect(run).toHaveBeenCalledOnce();
  });

  it("keeps a durable checkout received before the creation reply is lost", async () => {
    const { creation, run, sendMessage, mount } = fixture();
    const hook = mount();
    act(() => hook.result.current.draft.start(project.id));
    const id = hook.result.current.draft.conversation!.id;
    persistComposerDraft(id, prompt);
    let sending!: Promise<unknown>;
    await act(async () => { sending = hook.result.current.draft.sendFromComposer(prompt, []); });
    hook.rerender({ ...initial, conversations: [checkout(id, true)] });
    await act(async () => {
      creation.reject(new RuntimeCommandError("Connection lost", "ambiguous"));
      await expect(sending).rejects.toThrow("Connection lost");
    });
    expect(readPersistedMaterializedDraftConversation()?.materializedConversationId).toBe(id);
    expect(readComposerDraft(id)).toBe(prompt);
    expect(sendMessage).not.toHaveBeenCalled();
    hook.rerender({ ...initial, conversations: [checkout(id)] });
    await act(async () => { await hook.result.current.draft.sendFromComposer(prompt, []); });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(id, prompt, [], undefined, true);
    expect(run).toHaveBeenCalledOnce();
  });

  it("retries a rejected first send after the provisional chat disappears", async () => {
    const { creation, run, sendMessage, mount } = fixture();
    const hook = mount();
    act(() => hook.result.current.draft.start(project.id));
    const id = hook.result.current.draft.conversation!.id;
    persistComposerDraft(id, prompt);
    let sending!: Promise<unknown>;
    await act(async () => { sending = hook.result.current.draft.sendFromComposer(prompt, []); });
    const pending = { ...checkout(id), worktreePath: null };
    hook.rerender({ ...initial, conversations: [pending] });
    expect(readPersistedMaterializedDraftConversation()).toBeNull();
    await act(async () => {
      creation.reject(new RuntimeCommandError("Unable to create the worktree", "rejected"));
      await expect(sending).rejects.toThrow("Unable to create the worktree");
    });
    hook.rerender(initial);
    expect(readPersistedDraftConversation()?.conversation.id).toBe(id);
    expect(readPersistedDraftConversation()?.payload.draftConversationId).toBeUndefined();
    expect(readComposerDraft(id)).toBe(prompt);
    expect(sendMessage).not.toHaveBeenCalled();
    run.mockResolvedValueOnce({
      type: "request.result", requestId: "retry", result: { kind: "conversation.created", conversationId: id },
    });
    await act(async () => { await hook.result.current.draft.sendFromComposer(prompt, []); });
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]?.[1]).toMatchObject({ type: "conversation.create", payload: { draftConversationId: id } });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(id, prompt, [], undefined, true);
  });

  it("does not adopt a matching id from another project", async () => {
    const { mount, run, sendMessage } = fixture();
    const hook = mount();
    act(() => hook.result.current.draft.start(project.id));
    const id = hook.result.current.draft.conversation!.id;
    const other = { ...project, id: crypto.randomUUID() };
    hook.rerender({ ...initial, projects: [project, other], conversations: [{ ...checkout(id), projectId: other.id }] });
    expect(hook.result.current.draft.workspaceConversation).toBeNull();
    await expect(hook.result.current.draft.sendFromComposer(prompt, [])).rejects.toThrow(/chat/i);
    expect(run).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["Settings", "before"], ["Settings", "after"], ["New chat", "before"], ["New chat", "after"],
    ["another chat", "before"], ["another chat", "after"],
  ])("keeps the submitted prompt through %s navigation %s failure", async (destination, timing) => {
    const { creation, mount, sendMessage, run } = fixture();
    const hook = mount();
    act(() => hook.result.current.navigation.openGlobalChat());
    const local = hook.result.current.draft.conversation!;
    const id = local.id;
    const other = checkout(crypto.randomUUID());
    const failed = checkout(id, true);
    const editor = () => screen.getByRole("textbox", { name: "Message" });
    const send = () => fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const view = render(<Composer {...composerProps(local, { onSend: hook.result.current.navigation.sendMessage })} />);
    fireEvent.change(editor(), { target: { value: prompt } });
    await act(async () => { send(); });
    expect(readComposerDraft(id)).toBe(prompt);
    const leave = () => {
      act(() => {
        const { navigation } = hook.result.current;
        if (destination === "Settings") navigation.navigateToView("settings");
        else if (destination === "New chat") navigation.openGlobalChat();
        else navigation.exitGlobalChat();
      });
      view.unmount();
      if (destination === "another chat") {
        hook.rerender({ ...initial, activeConversationId: other.id, conversations: [other, failed] });
      }
      expect(readComposerDraft(id)).toBe(prompt);
    };
    if (timing === "before") leave();
    await act(async () => {
      creation.resolve({ type: "request.result", requestId: "create", result: {
        kind: "conversation.created", conversationId: id, worktreeSetupFailed: true,
      } });
    });
    hook.rerender({ ...initial, conversations: [other, failed] });
    if (timing === "after") leave();
    expect(readPersistedMaterializedDraftConversation()).toBeNull();
    if (destination === "New chat") {
      expect(hook.result.current.draft.conversation?.id).not.toBe(id);
      act(() => hook.result.current.navigation.exitGlobalChat());
    }
    hook.rerender({ ...initial, activeConversationId: id, conversations: [other, failed] });
    expect(hook.result.current.draft.conversation).toBeNull();
    const reopen = (chat: ConversationShell) => <Composer {...composerProps(chat, {
      disabled: Boolean(chat.worktreeSetup), onSend: hook.result.current.navigation.sendMessage,
    })} />;
    const saved = render(reopen(failed));
    expect(editor()).toHaveValue(prompt);
    const ready = checkout(id);
    hook.rerender({ ...initial, activeConversationId: id, conversations: [other, ready] });
    saved.rerender(reopen(ready));
    expect(editor()).toHaveValue(prompt);
    expect(sendMessage).not.toHaveBeenCalled();
    await act(async () => { send(); });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(id, prompt, [], undefined);
    expect(readComposerDraft(id)).toBe("");
    expect(run).toHaveBeenCalledOnce();
  });

  it("holds an implicitly isolated chat and rejects a resolved creation error before sending", async () => {
    const { creation, run, sendMessage } = fixture();
    const hook = renderHook((snapshot: AppSnapshot) =>
      useWorkspaceAuthority({ run, sendMessageToConversation: sendMessage }, snapshot), { initialProps: initial });
    let opening!: Promise<void>;
    await act(async () => {
      opening = hook.result.current.conversationCreateQueue("conversation.create", {
        type: "conversation.create", payload: { projectId: project.id, title: "New chat" },
      });
    });
    const create = run.mock.calls[0]![1];
    if (create.type !== "conversation.create" || !create.payload.draftConversationId) throw new Error("Missing draft id");
    const id = create.payload.draftConversationId;
    hook.rerender({ ...initial, activeConversationId: id, conversations: [checkout(id)] });
    await opening;
    const sending = hook.result.current.sendMessage(id, prompt, []);
    creation.resolve({ type: "request.error", requestId: "create", message: "Could not create checkout" });
    await expect(sending).rejects.toThrow("Could not create checkout");
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
