import { useLayoutEffect, useState } from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "../../src/renderer/src/components/Composer";
import { ProjectSettings } from "../../src/renderer/src/components/ProjectSettings";
import { StatusSurface, StatusSurfaceProvider } from "../../src/renderer/src/components/status-surface/StatusSurface";
import { WorktreeSetupSettings } from "../../src/renderer/src/components/settings/sections/WorktreeSetupSettings";
import { SetupRecovery } from "../../src/renderer/src/components/worktree-setup/SetupRecovery";
import WorktreeSetupStatus from "../../src/renderer/src/components/worktree-setup/WorktreeSetupStatus";
import { useDraftConversation } from "../../src/renderer/src/hooks/useDraftConversation";
import { useWorkspaceAuthority } from "../../src/renderer/src/hooks/useWorkspaceAuthority";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { readComposerDraft } from "../../src/renderer/src/utils/composerDraftPersistence";
import { defaultSettings, type AppSnapshot, type Project, type ServerEvent } from "../../src/shared/contracts";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { composerProps, conversation, deferred, provider } from "./composer-fixtures";

const action = { id: crypto.randomUUID(), name: "Install dependencies", executable: "npm", args: ["ci", "--offline", "one argument", ""] };
const approval = { actionId: action.id, executable: "/usr/bin/npm", digest: "a".repeat(64), includeAgents: false };
const now = "2026-09-10T00:00:00.000Z";
const project: Project = {
  id: crypto.randomUUID(), name: "Studio", path: "/workspace", normalizedPath: "/workspace",
  repositoryIdentity: "git:/workspace/.git", repositoryRoot: "/workspace", repositoryRelativePath: "",
  groupingMode: null, gitRepositoryLimit: 16, color: "#5661d8", status: "ready", createdAt: now, updatedAt: now,
  preferences: { ...defaultProjectPreferences(), workspace: "worktree", actions: [action] },
};

function settings(current = project) {
  const request = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> => {
    if (command.type === "worktree.setup.preview") {
      const { includeAgents } = command.payload;
      return { type: "request.result", requestId: "preview", result: { kind: "worktree.setup.preview",
        approval: { ...approval, includeAgents, digest: includeAgents ? "b".repeat(64) : approval.digest } } };
    }
    return { type: "request.ok", requestId: "save" };
  });
  const element = (selected: Project) => <ProjectSettings projects={[selected]} initialProjectId={selected.id}
    conversations={[]} providers={[provider]} backendDefaults={[]} backendProfiles={[]} settings={defaultSettings}
    disabled={false} request={request} onUpdateSettings={vi.fn()} />;
  const view = render(element(current));
  const select = screen.getByRole("combobox", { name: "Set up new worktrees" });
  return { request, select, update: (next: Project) => view.rerender(element(next)) };
}

describe("worktree setup controls", () => {
  it("focuses Cancel, quotes each argument, and only enables the exact reviewed scope", async () => {
    const { request, select } = settings();
    expect(select).toHaveValue("");
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(select, { target: { value: action.id } });
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(await screen.findByText('"/usr/bin/npm"')).toBeVisible();
    for (const arg of action.args) expect(screen.getByText(JSON.stringify(arg))).toBeVisible();
    const scope = screen.getByRole("checkbox", { name: /agent-created worktrees/ });
    expect(scope).not.toBeChecked();
    fireEvent.click(scope);
    const accept = screen.getByRole("button", { name: "Trust and use" });
    await waitFor(() => expect(accept).toBeEnabled());
    fireEvent.click(accept);
    await waitFor(() => expect(request).toHaveBeenLastCalledWith({
      type: "worktree.setup.configure", payload: { projectId: project.id, expectedUpdatedAt: now,
        approval: { actionId: action.id, digest: "b".repeat(64), includeAgents: true } },
    }));
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("keeps the review closed when approval completes as the saved project renders", async () => {
    const saved = deferred<boolean>();
    const preview = async (): Promise<ServerEvent> => ({
      type: "request.result", requestId: "preview", result: { kind: "worktree.setup.preview", approval },
    });
    function Setup() {
      const [current, setCurrent] = useState(project);
      useLayoutEffect(() => {
        if (current.worktreeSetup) saved.resolve(true);
      }, [current]);
      const save = (): Promise<boolean> => {
        queueMicrotask(() => setCurrent({ ...project, worktreeSetup: approval }));
        return saved.promise;
      };
      return <WorktreeSetupSettings project={current} conversations={[]} request={preview}
        disabled={false} save={save} notice={null} />;
    }
    render(<Setup />);
    const select = screen.getByRole("combobox", { name: "Set up new worktrees" });
    fireEvent.change(select, { target: { value: action.id } });
    await screen.findByText('"/usr/bin/npm"');
    fireEvent.click(screen.getByRole("button", { name: "Trust and use" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Review worktree setup" })).toBeNull());
    expect(select).toHaveFocus();
    expect(select).toHaveValue(action.id);
  });

  it("discards a stale preview, restores focus, and shows that an edited command is off", async () => {
    const { request, select, update } = settings({ ...project, worktreeSetup: approval });
    fireEvent.click(screen.getByRole("button", { name: "Review worktree setup" }));
    await screen.findByText('"/usr/bin/npm"');
    update({ ...project, updatedAt: "2026-09-10T00:01:00.000Z",
      preferences: { ...project.preferences!, actions: [{ ...action, args: ["install"] }] } });
    expect(screen.getByRole("button", { name: "Trust and use" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(select).toHaveFocus();
    expect(select).toHaveValue("");
    expect(screen.getByText(/Command changed/)).toBeVisible();
    expect(request).toHaveBeenCalledOnce();
  });

  it("keeps the reviewed command across chat activity and saves against the current project version", async () => {
    const { request, select, update } = settings();
    fireEvent.change(select, { target: { value: action.id } });
    await screen.findByText('"/usr/bin/npm"');
    const updatedAt = "2026-09-10T00:02:00.000Z";
    update({ ...project, updatedAt, preferences: { ...project.preferences!, actions: [{ ...action, args: [...action.args] }] } });
    expect(request).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Trust and use" }));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith({
      type: "worktree.setup.configure", payload: { projectId: project.id, expectedUpdatedAt: updatedAt,
        approval: { actionId: action.id, digest: approval.digest, includeAgents: false } },
    }));
  });

  it.each(["action", "repository", "approval"])("requires a fresh review after a change to the %s", async (change) => {
    const { request, select, update } = settings();
    fireEvent.change(select, { target: { value: action.id } });
    await screen.findByText('"/usr/bin/npm"');
    const next = change === "repository" ? { ...project, repositoryIdentity: "git:/another/.git" }
      : change === "approval" ? { ...project, worktreeSetup: { ...approval, includeAgents: true } }
      : { ...project, preferences: { ...project.preferences!, actions: [{ ...action, args: ["install"] }] } };
    update(next);
    expect(screen.getByRole("button", { name: "Trust and use" })).toBeDisabled();
    expect(screen.queryByText('"/usr/bin/npm"')).toBeNull();
    expect(request).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Review again" }));
    await screen.findByText('"/usr/bin/npm"');
    if (change === "action") expect(screen.getByText('"install"')).toBeVisible();
    expect(screen.getByRole("button", { name: "Trust and use" })).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("lets a failed preview be retried without changing the selection", async () => {
    const { request, select } = settings();
    request.mockResolvedValueOnce({ type: "request.error", requestId: "preview", message: "Executable unavailable" });
    fireEvent.change(select, { target: { value: action.id } });
    expect(await screen.findByText("Executable unavailable")).toBeVisible();
    expect(screen.getByRole("button", { name: "Trust and use" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Review again" }));
    expect(await screen.findByText('"/usr/bin/npm"')).toBeVisible();
    expect(select).toHaveValue(action.id);
    expect(screen.queryByText("Executable unavailable")).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("explains that setup is off after the trusted action is removed", () => {
    const { select, update } = settings({ ...project, worktreeSetup: approval });
    update({ ...project, preferences: { ...project.preferences!, actions: [] } });
    expect(select).toHaveValue("");
    expect(select).toBeDisabled();
    expect(screen.getByText(/Worktree setup is off because the saved action was removed/)).toBeVisible();
    expect(screen.queryByText(/Command changed/)).toBeNull();
  });

  it("can turn setup off without previewing or starting the action", async () => {
    const { request, select } = settings({ ...project, worktreeSetup: approval });
    expect(select).toHaveValue(action.id);
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(request).toHaveBeenCalledWith({
      type: "worktree.setup.configure", payload: { projectId: project.id, expectedUpdatedAt: now, approval: null },
    }));
    expect(request).toHaveBeenCalledOnce();
  });

  it("only sends the held attempt identity for Stop and Retry, then removes the status on success", async () => {
    const conversationId = crypto.randomUUID();
    const request = vi.fn(async (_command: CommandWithoutId): Promise<ServerEvent> => ({ type: "request.ok", requestId: "resolve" }));
    const props = { project: { ...project, worktreeSetup: approval }, conversationId, request };
    const scope = { projectId: project.id, conversationId, digest: approval.digest };
    const element = (state: "running" | "failed" | null, attempt: number) => (
      <StatusSurfaceProvider scope={conversationId}>
        {state && <WorktreeSetupStatus {...props}
          status={{ state, attempt, digest: approval.digest, failure: state === "failed" ? "cancelled" : null }} />}
        <StatusSurface />
      </StatusSurfaceProvider>
    );
    const view = render(element("running", 1));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith({
      type: "worktree.setup.resolve", payload: { ...scope, attempt: 1, decision: "cancel" },
    }));
    view.rerender(element("failed", 1));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith({
      type: "worktree.setup.resolve", payload: { ...scope, attempt: 1, decision: "retry" },
    }));
    view.rerender(element("running", 2));
    expect(await screen.findByRole("button", { name: "Stop" })).toBeEnabled();
    view.rerender(element(null, 2));
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("names the failure and requires explicit confirmation after cleanup could not be verified", async () => {
    const conversationId = crypto.randomUUID();
    const request = vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "resolve" }));
    const props = { project: { ...project, worktreeSetup: approval }, conversationId, request };
    render(<StatusSurfaceProvider scope={conversationId}>
      <WorktreeSetupStatus {...props} status={{ digest: approval.digest, attempt: 1, state: "failed", failure: "cleanup" }} />
      <StatusSurface />
    </StatusSurfaceProvider>);
    expect(await screen.findByText(/^Inertia could not confirm/)).toBeVisible();
    const skip = screen.getByRole("button", { name: "Continue without setup" });
    expect(skip).toBeDisabled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /all setup processes stopped/ }));
    fireEvent.click(skip);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use this worktree" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "worktree.setup.resolve", payload: {
      projectId: project.id, conversationId, digest: approval.digest, attempt: 1, decision: "skip", acknowledgedCleanup: true,
    } }));
  });

  it("reviews the literal replacement command and requires a fresh click after the approval changes", async () => {
    const conversationId = crypto.randomUUID();
    const status = { digest: "c".repeat(64), attempt: 2, state: "failed", failure: "changed" } as const;
    const request = vi.fn(async (_command: CommandWithoutId): Promise<ServerEvent> => ({ type: "request.ok", requestId: "run" }));
    const element = (current: Project) => <StatusSurfaceProvider scope={conversationId}>
      <WorktreeSetupStatus project={current} conversationId={conversationId} status={status} request={request} />
      <StatusSurface />
    </StatusSurfaceProvider>;
    const view = render(element({ ...project, worktreeSetup: approval }));
    const review = () => screen.getByRole("button", { name: "Review updated setup" });
    const run = () => screen.queryByRole("button", { name: "Run updated setup" });
    await screen.findByRole("button", { name: "Review updated setup" });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(run()).toBeNull();
    fireEvent.click(review());
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(screen.getByText(JSON.stringify(approval.executable))).toBeVisible();
    for (const arg of action.args) expect(screen.getByText(JSON.stringify(arg))).toBeVisible();
    fireEvent.keyDown(run()!, { key: "Escape" });
    expect(review()).toHaveFocus();
    expect(run()).toBeNull();
    fireEvent.click(review());
    const approvedDigest = "d".repeat(64);
    const revised = { ...project, worktreeSetup: { ...approval, digest: approvedDigest, executable: "/bin/new-tool" },
      preferences: { ...project.preferences!, actions: [{ ...action, args: ["fixed argument"] }] } };
    view.rerender(element(revised));
    await waitFor(() => expect(run()).toBeNull());
    expect(screen.queryByText(JSON.stringify(approval.executable))).toBeNull();
    fireEvent.click(review());
    expect(screen.getByText('"/bin/new-tool"')).toBeVisible();
    expect(screen.getByText('"fixed argument"')).toBeVisible();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(run()!);
    await waitFor(() => expect(request).toHaveBeenCalledExactlyOnceWith({
      type: "worktree.setup.resolve", payload: {
        projectId: project.id, conversationId, digest: status.digest, attempt: 2, decision: "update", approvedDigest,
      },
    }));
  });

  it("requires a connected main window, a current action and cleanup acknowledgement for updated setup", async () => {
    const conversationId = crypto.randomUUID();
    const status = { digest: "e".repeat(64), attempt: 3, state: "failed", failure: "cleanup" } as const;
    const current = { ...project, worktreeSetup: approval };
    const props = { project: current, conversationId, status };
    const request = vi.fn(async (_command: CommandWithoutId): Promise<ServerEvent> => ({ type: "request.ok", requestId: "run" }));
    const view = render(<SetupRecovery {...props} />);
    expect(screen.getByText(/main window/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(<SetupRecovery {...props} project={{ ...current, preferences: defaultProjectPreferences() }} request={request} />);
    expect(screen.queryByRole("button", { name: "Review updated setup" })).toBeNull();
    view.rerender(<SetupRecovery {...props} request={request} />);
    const review = screen.getByRole("button", { name: "Review updated setup" });
    expect(review).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /all setup processes stopped/ }));
    fireEvent.click(review);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Run updated setup" }));
    await waitFor(() => expect(request).toHaveBeenCalledExactlyOnceWith({
      type: "worktree.setup.resolve", payload: {
        projectId: project.id, conversationId, digest: status.digest, attempt: 3,
        decision: "update", approvedDigest: approval.digest, acknowledgedCleanup: true,
      },
    }));
  });

  it("drops a stale resolution error on a new retry", async () => {
    const conversationId = crypto.randomUUID();
    const request = vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "retry" }));
    request.mockResolvedValueOnce({ type: "request.error", requestId: "retry", message: "Checkout busy" });
    render(<StatusSurfaceProvider scope={conversationId}>
      <WorktreeSetupStatus project={{ ...project, worktreeSetup: approval }} conversationId={conversationId} request={request}
        status={{ digest: approval.digest, attempt: 1, state: "failed", failure: "failed" }} />
      <StatusSurface />
    </StatusSurfaceProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Checkout busy")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText("Checkout busy")).toBeNull());
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["failed", "ready", "navigated"])("holds a prompt sent before the activated checkout is attached (%s)", async (outcome) => {
    const snapshot = {
      projects: [{ ...project, worktreeSetup: approval }], conversations: [], activeConversationId: null,
      activeProjectId: project.id, providers: [provider], backendProfiles: [], backendDefaults: [], settings: defaultSettings,
    } as unknown as AppSnapshot;
    const request = deferred<ServerEvent>();
    const run = vi.fn((_key: string, _command: CommandWithoutId) => request.promise);
    const sendMessageToConversation = vi.fn(async () => null);
    const hook = renderHook((current: AppSnapshot) => {
      const authority = useWorkspaceAuthority({ run, sendMessageToConversation }, current);
      const draft = useDraftConversation({ snapshot: current, settings: defaultSettings, run, sendMessage: authority.sendMessage,
        persistedConversationId: current.activeConversationId, updatePersistedConversation: vi.fn() });
      return { authority, draft };
    }, { initialProps: snapshot });
    let opening!: Promise<void>;
    await act(async () => {
      opening = hook.result.current.authority.conversationCreateQueue("conversation.create", {
        type: "conversation.create", payload: { projectId: project.id, title: "New chat", useWorktree: true },
      });
    });
    const create = run.mock.calls[0]![1];
    if (create.type !== "conversation.create" || !create.payload.draftConversationId) throw new Error("Missing checkout identity");
    const id = create.payload.draftConversationId;
    const chat = { ...conversation(id), projectId: project.id, latestTurn: null, pendingApproval: false, pendingInput: false };
    hook.rerender({ ...snapshot, conversations: [chat], activeConversationId: id });
    await opening;
    const editor = () => screen.getByRole("textbox", { name: "Message" });
    const send = () => fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const composer = (disabled: boolean) => <Composer {...composerProps(chat, {
      disabled, onSend: hook.result.current.draft.sendFromComposer,
    })} />;
    const view = render(composer(false));
    const prompt = "Check that the workspace is ready.";
    fireEvent.change(editor(), { target: { value: prompt } });
    await act(async () => { send(); });
    expect(sendMessageToConversation).not.toHaveBeenCalled();
    expect(readComposerDraft(id)).toBe(prompt);
    view.rerender(composer(true));
    if (outcome === "navigated") {
      hook.result.current.authority.selectionGenerationRef.current += 1;
      view.unmount();
    }
    await act(async () => {
      request.resolve(outcome === "failed" ? { type: "request.result", requestId: "create", result: {
        kind: "conversation.created", conversationId: id, worktreeSetupFailed: true,
      } } : { type: "request.ok", requestId: "create" });
    });
    if (outcome === "failed") {
      expect(editor()).toBeDisabled();
      expect(editor()).toHaveValue(prompt);
      view.unmount();
      const restored = render(composer(true));
      expect(editor()).toHaveValue(prompt);
      restored.rerender(composer(false));
      expect(sendMessageToConversation).not.toHaveBeenCalled();
      await act(async () => { send(); });
    }
    expect(sendMessageToConversation).toHaveBeenCalledExactlyOnceWith(id, prompt, [], undefined,
      ...(outcome === "navigated" ? [false] : []));
    expect(readComposerDraft(id)).toBe("");
    expect(run).toHaveBeenCalledOnce();
  });

  it("holds the first prompt and retries on the same materialized chat without another checkout", async () => {
    const snapshot: AppSnapshot = {
      projects: [{ ...project, worktreeSetup: approval }], conversations: [], providers: [], backendProfiles: [],
      backendDefaults: [], runs: [], activeProjectId: project.id, activeConversationId: null, settings: defaultSettings,
    };
    const run = vi.fn(async (_key: string, command: CommandWithoutId): Promise<ServerEvent> => {
      if (command.type !== "conversation.create") throw new Error("Unexpected command");
      return { type: "request.result", requestId: "create", result: { kind: "conversation.created",
        conversationId: command.payload.draftConversationId!, worktreeSetupFailed: true } };
    });
    const sendMessage = vi.fn();
    const hook = renderHook((current: AppSnapshot) => useDraftConversation({
      snapshot: current, settings: defaultSettings, run, sendMessage, persistedConversationId: null, updatePersistedConversation: vi.fn(),
    }), { initialProps: snapshot });
    act(() => hook.result.current.start(project.id));
    const id = hook.result.current.conversation!.id;
    await act(async () => {
      await expect(hook.result.current.sendFromComposer("Inspect", [])).rejects.toThrow(/setup/);
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(hook.result.current.workspaceConversation?.id).toBe(id);
    const addReference = () => hook.result.current.runConversationContextCommand("conversation.context.create", {
      type: "conversation.context.create", payload: {
        sourceConversationId: crypto.randomUUID(), targetConversationId: id, acknowledgedWorkspaceDifference: false,
      },
    });
    await expect(addReference()).rejects.toThrow(/setup/);
    const saved = { ...conversation(id), projectId: project.id, worktreePath: "/checkout", latestTurn: null,
      pendingApproval: false, pendingInput: false };
    hook.rerender({ ...snapshot, conversations: [{ ...saved, worktreeSetup: {
      digest: approval.digest, attempt: 1, state: "failed", failure: "failed",
    } }] });
    await expect(addReference()).rejects.toThrow(/setup/);
    expect(hook.result.current.conversation?.id).toBe(id);
    expect(run).toHaveBeenCalledOnce();
    hook.rerender({ ...snapshot, conversations: [saved] });
    sendMessage.mockResolvedValue({ conversationId: id, turnId: crypto.randomUUID(), userMessageId: crypto.randomUUID() });
    await act(async () => { await hook.result.current.sendFromComposer("Inspect", []); });
    expect(sendMessage).toHaveBeenCalledWith(id, "Inspect", [], undefined, true);
    expect(run).toHaveBeenCalledOnce();
  });
});
