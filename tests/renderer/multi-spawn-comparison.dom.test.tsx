import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MultiSpawnDialog } from "../../src/renderer/src/components/MultiSpawnDialog";
import { useMultiSpawn } from "../../src/renderer/src/hooks/useMultiSpawn";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { RuntimeCommandError } from "../../src/renderer/src/utils/connectionMessages";
import { MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY } from "../../src/renderer/src/utils/duoPendingLaunch";
import {
  initialMultiSpawnDraft,
  MULTI_SPAWN_PRESET_STORAGE_KEY,
  type MultiSpawnDraft,
  writePendingMultiSpawnLaunchId,
} from "../../src/renderer/src/utils/multiSpawn";
import {
  type AppSnapshot,
  defaultSettings,
  type DuoStatusResult,
  type Project,
  type ProviderInfo,
  type ServerEvent,
} from "../../src/shared/contracts";

function pendingLaunchesEvent(launchIds: string[] = []): ServerEvent {
  return {
    type: "request.result",
    requestId: crypto.randomUUID(),
    result: { kind: "duo.pending", launchIds, hasMore: false },
  };
}

const firstProjectId = "11111111-1111-4111-8111-111111111111";
const secondProjectId = "22222222-2222-4222-8222-222222222222";
const firstConversationId = "33333333-3333-4333-8333-333333333333";
const secondConversationId = "44444444-4444-4444-8444-444444444444";
const comparisonConversationId = "77777777-7777-4777-8777-777777777777";
const firstTurnId = "55555555-5555-4555-8555-555555555555";
const secondTurnId = "66666666-6666-4666-8666-666666666666";
const now = "2026-08-08T10:00:00.000Z";

function project(id: string, name: string): Project {
  const path = `/workspace/${name.toLocaleLowerCase("en-US")}`;
  return {
    id,
    name,
    path,
    normalizedPath: path,
    repositoryIdentity: null,
    repositoryRoot: null,
    repositoryRelativePath: "",
    groupingMode: null,
    gitRepositoryLimit: 64,
    color: "#6366f1",
    status: "ready",
    createdAt: now,
    updatedAt: now,
  };
}

const provider: ProviderInfo = {
  id: "codex",
  label: "Codex",
  command: "codex",
  available: true,
  version: "1.0.0",
  executable: "/opt/bin/codex",
  installState: "installed",
  authState: "authenticated",
  canRun: true,
  statusMessage: null,
  models: [{
    id: "gpt-5.6-sol",
    label: "GPT-5.6-Sol",
    description: "Test model",
    isDefault: true,
    inputModalities: ["text"],
    reasoningOptions: [{
      value: "high",
      label: "High",
      description: "Deep reasoning",
    }],
    defaultReasoningEffort: "high",
  }],
  rateLimits: [],
  metadataState: {
    models: {
      freshness: "fresh",
      provenance: "provider",
      updatedAt: now,
      lastAttemptedAt: now,
      refreshing: false,
    },
    rateLimits: {
      freshness: "unavailable",
      provenance: null,
      updatedAt: null,
      lastAttemptedAt: null,
      refreshing: false,
    },
  },
};

const settings = {
  ...defaultSettings,
  defaultProvider: "codex" as const,
  defaultModel: "gpt-5.6-sol",
  defaultReasoningEffort: "high",
};
const snapshot: AppSnapshot = {
  projects: [
    project(firstProjectId, "Inertia"),
    project(secondProjectId, "Companion"),
  ],
  conversations: [],
  providers: [provider],
  backendProfiles: [],
  backendDefaults: [],
  runs: [],
  settings,
  activeProjectId: firstProjectId,
  activeConversationId: null,
};

describe("Duo third-model comparison dialog", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it("lays both routes out as plain columns with one title row and a switch for the judge", () => {
    render(
      <MultiSpawnDialog
        open
        snapshot={snapshot}
        settings={settings}
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "New duo" });
    expect(dialog.querySelector(".dialog-shell-header")?.querySelectorAll("svg")).toHaveLength(1);
    expect(dialog.querySelector(".dialog-shell-heading > p")).toBeNull();
    expect(screen.getByRole("button", { name: "Close new duo" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Keeps names, models, access and the judge. Not the brief or the projects.");
    expect(dialog.querySelectorAll(".multi-spawn-side-number, .multi-spawn-side > header svg, .multi-spawn-field svg")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 3, name: "Chat A" })).toBeInTheDocument();
    expect(screen.getAllByText("Ready", { exact: true })).toHaveLength(2);
    const judge = screen.getByRole("switch", { name: "Add an independent judge" });
    expect(judge).toHaveClass("switch-control");
    expect(judge).not.toHaveAttribute("aria-label");
    fireEvent.click(screen.getByText("Add an independent judge"));
    expect(judge).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Configure judge").querySelector("svg.lucide-chevron-down")).not.toBeNull();
  });

  it("makes the lock explicit and collects an independent judge route", async () => {
    const onSubmit = vi.fn(async (_draft: MultiSpawnDraft) => undefined);
    render(
      <MultiSpawnDialog
        open
        snapshot={snapshot}
        settings={settings}
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("switch", {
      name: "Add an independent judge",
    }));
    expect(screen.getAllByText("GPT-5.6-Sol")).toHaveLength(3);
    const judgeConfiguration = screen.getByText("Configure judge")
      .closest("details");
    expect(judgeConfiguration).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText("Configure judge"));
    expect(judgeConfiguration).toHaveAttribute("open");
    const sharingDetails = screen.getByText("What is shared with the judge?")
      .closest("details");
    expect(sharingDetails).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText("What is shared with the judge?"));
    const shared = sharingDetails!.textContent ?? "";
    expect(shared).toContain("up to 20,000 characters for both chats");
    expect(shared).toContain("up to 40 changed files from each");
    expect(shared).toContain("where each chat worked");
    expect(shared).toContain("may inspect the folders of A and B read-only");
    expect(shared).toContain("They can't be deleted while the judge runs");
    expect(shared).not.toContain("5,500");
    expect(screen.getByText(/no source session, reasoning, tool history/u))
      .toBeVisible();
    fireEvent.change(screen.getByLabelText("Judge project"), {
      target: { value: secondProjectId },
    });
    fireEvent.change(screen.getByLabelText("Chat B project"), {
      target: { value: secondProjectId },
    });
    fireEvent.change(screen.getByLabelText("Judge access"), {
      target: { value: "full" },
    });
    expect(screen.getByText("Judge can edit a source checkout")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Brief for both chats"), {
      target: { value: "Audit the lifecycle." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start duo" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      comparison: {
        enabled: true,
        side: {
          projectId: secondProjectId,
          title: "Duo verdict",
          accessMode: "full",
          interactionMode: "plan",
        },
      },
    });
  });

  it("shows explicit retry and lock-release actions for a failed judge", () => {
    const onRetryComparison = vi.fn(async () => undefined);
    const onCancelComparison = vi.fn(async () => undefined);
    render(
      <MultiSpawnDialog
        open
        snapshot={snapshot}
        settings={settings}
        submitting={false}
        error="The judge turn failed."
        recoveryStatus={{
          launchId: crypto.randomUUID(),
          state: "running",
          error: null,
          sides: [
            {
              ordinal: 0,
              conversationId: firstConversationId,
              turnId: firstTurnId,
              dispatchState: "started",
            },
            {
              ordinal: 1,
              conversationId: secondConversationId,
              turnId: secondTurnId,
              dispatchState: "started",
            },
          ],
          comparison: {
            state: "failed",
            conversationId: comparisonConversationId,
            turnId: crypto.randomUUID(),
            attempt: 1,
            error: "The judge turn failed.",
          },
        }}
        onClose={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onRetryComparison={onRetryComparison}
        onCancelComparison={onCancelComparison}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />,
    );

    const judge = screen.getByRole("region", { name: "Judge status" });
    expect(judge).toHaveTextContent("Didn't finish");
    expect(judge.querySelector(".multi-spawn-status-detail.is-danger"))
      .toHaveTextContent("The judge turn failed.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const failedDuo = screen.getByRole("region", { name: "Duo status" });
    expect(failedDuo).toHaveTextContent("AStarted");
    expect(failedDuo.querySelector("strong")).toHaveTextContent("The judge didn't finish");
    fireEvent.click(screen.getByRole("button", {
      name: "Retry judge",
    }));
    fireEvent.click(screen.getByRole("button", {
      name: "Cancel judge",
    }));
    expect(onRetryComparison).toHaveBeenCalledTimes(1);
    expect(onCancelComparison).toHaveBeenCalledTimes(1);
  });

  it("describes recovery in plain rows with the judge's folder wait and actions", () => {
    const onOpenJudge = vi.fn();
    const onClose = vi.fn();
    const folderNotice = "The judge is waiting for its folder.";
    const { rerender } = render(
      <MultiSpawnDialog
        open
        snapshot={snapshot}
        settings={settings}
        submitting={false}
        error={folderNotice}
        recoveryStatus={{
          launchId: crypto.randomUUID(),
          state: "running",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "uncertain" },
          ],
          comparison: {
            state: "waiting",
            conversationId: comparisonConversationId,
            turnId: null,
            attempt: 2,
            error: folderNotice,
          },
        }}
        onClose={onClose}
        onSubmit={vi.fn(async () => undefined)}
        onRecheckRecovery={vi.fn(async () => undefined)}
        onCancelComparison={vi.fn(async () => undefined)}
        onOpenJudge={onOpenJudge}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const duo = screen.getByRole("region", { name: "Duo status" });
    expect(duo.querySelector("strong")).toHaveTextContent("A duo is still running");
    expect(duo).not.toHaveTextContent(/atomic/u);
    expect(Array.from(duo.querySelectorAll(".multi-spawn-status-rows > .multi-spawn-status-row"))
      .map((row) => [row.textContent, row.getAttribute("data-tone")]))
      .toEqual([
        ["AStarted", "done"],
        ["BUnknown — check the chat", "warning"],
      ]);
    const judge = screen.getByRole("region", { name: "Judge status" });
    expect(judge.querySelector("h3")).toHaveTextContent("Judge");
    expect(judge).toHaveTextContent("Waiting for its folder · attempt 2");
    expect(judge.querySelector(".multi-spawn-status-detail")).toHaveTextContent(folderNotice);
    expect(judge.querySelector(".is-danger")).toBeNull();
    expect(Array.from(duo.querySelectorAll(".multi-spawn-recovery-actions button"))
      .map((button) => button.textContent))
      .toEqual(["Cancel judge", "Check again"]);
    fireEvent.click(screen.getByRole("button", { name: "Open judge" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenJudge).toHaveBeenCalledWith(comparisonConversationId);

    rerender(
      <MultiSpawnDialog
        open
        snapshot={snapshot}
        settings={settings}
        submitting={false}
        error={null}
        recoveryStatus={{
          launchId: crypto.randomUUID(),
          state: "interrupted",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "claimed" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "failed" },
          ],
          comparison: {
            state: "failed",
            conversationId: null,
            turnId: null,
            attempt: 1,
            error: "The judge could not start: no route.",
          },
        }}
        acknowledgingRecovery
        onClose={onClose}
        onSubmit={vi.fn(async () => undefined)}
        onRecheckRecovery={vi.fn(async () => undefined)}
        onAcknowledgeRecovery={vi.fn(async () => undefined)}
        onRetryComparison={vi.fn(async () => undefined)}
        onCancelComparison={vi.fn(async () => undefined)}
        onOpenJudge={onOpenJudge}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />,
    );
    const interrupted = screen.getByRole("region", { name: "Duo status" });
    expect(interrupted.querySelector("strong")).toHaveTextContent("Dispatch was interrupted");
    expect(interrupted).toHaveTextContent(
      "One provider may have started before the other failed. Check both chats before continuing.",
    );
    expect(interrupted).toHaveTextContent("AStarting…");
    expect(interrupted).toHaveTextContent("BDidn't start");
    const failedJudge = screen.getByRole("region", { name: "Judge status" });
    expect(failedJudge).toHaveTextContent("Didn't finish");
    expect(failedJudge).not.toHaveTextContent("attempt");
    expect(failedJudge.querySelector(".multi-spawn-status-detail.is-danger"))
      .toHaveTextContent("The judge could not start: no route.");
    expect(failedJudge).toHaveTextContent("The judge hasn't started yet");
    expect(screen.queryByRole("button", { name: "Open judge" })).toBeNull();
    expect(Array.from(interrupted.querySelectorAll(".multi-spawn-recovery-actions button"))
      .map((button) => button.textContent))
      .toEqual(["Retry judge", "Continuing…", "Cancel judge", "Check again"]);
  });

  it("disables only Launch while a waiting comparison holds the lock", async () => {
    render(
      <MultiSpawnDialog
        open
        snapshot={snapshot}
        settings={settings}
        submitting={false}
        launchBlocked
        error="The third-model comparison is still waiting."
        recoveryStatus={{
          launchId: crypto.randomUUID(),
          state: "running",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
          ],
          comparison: {
            state: "waiting",
            conversationId: comparisonConversationId,
            turnId: null,
            attempt: 0,
            error: null,
          },
        }}
        onClose={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onCancelComparison={vi.fn(async () => undefined)}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />,
    );

    expect(await screen.findByRole("button", { name: "Start duo" }))
      .toBeDisabled();
    expect(screen.getByRole("button", {
      name: "Cancel judge",
    })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Judge status" }))
      .toHaveTextContent("Waiting for both chats to finish");
  });

  it("blocks a new launch while a running cancellation finishes cleanup", async () => {
    vi.useFakeTimers();
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac";
    let statusReads = 0;
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      statusReads += 1;
      const cancellationFinished = statusReads > 2;
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "duo.status",
          launchId,
          state: cancellationFinished ? "cancelled" : "running",
          cancelRequested: !cancellationFinished,
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
          ],
        },
      };
    });
    const setActionError = vi.fn();
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request: (command) => run("multi-spawn:background", command),
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError,
    }));

    await act(async () => hook.result.current.openDialog());

    expect(hook.result.current.launchBlocked).toBe(true);
    expect(hook.result.current.recoveryStatus).toMatchObject({
      launchId,
      cancelRequested: true,
    });
    expect(hook.result.current.error).toContain("waiting for provider cleanup");

    setActionError.mockClear();
    await act(async () => vi.advanceTimersByTimeAsync(750));
    expect(setActionError).not.toHaveBeenCalled();
    expect(hook.result.current.launchBlocked).toBe(true);

    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(hook.result.current.launchBlocked).toBe(false);
    expect(hook.result.current.recoveryStatus?.state).toBe("cancelled");
    expect(hook.result.current.error).toContain("cancelled before both chats started");
  });

  it("re-enables the dialog when a judge retry is closed mid-flight", async () => {
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad";
    let releaseRetry: (() => void) | null = null;
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type === "duo.comparison.retry") {
        // Hold the retry in flight so the dialog can be closed underneath it.
        await new Promise<void>((resolve) => { releaseRetry = resolve; });
        throw new Error("The judge retry outcome never arrived.");
      }
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "duo.status",
          launchId,
          state: "running",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
          ],
          comparison: {
            state: "failed",
            conversationId: comparisonConversationId,
            turnId: crypto.randomUUID(),
            attempt: 1,
            error: "The judge failed and awaits an explicit retry.",
          },
        },
      };
    });
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request: (command) => run("multi-spawn:background", command),
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("failed");

    act(() => { void hook.result.current.retryComparison(); });
    expect(hook.result.current.retryingComparison).toBe(true);

    // Closing bumps the operation generation, which invalidates the guard the
    // retry's finally uses to clear this flag. The dialog itself folds the flag
    // into `busy`, so leaving it set disables every control permanently.
    await act(async () => { hook.result.current.closeDialog(); });
    expect(hook.result.current.retryingComparison).toBe(false);

    await act(async () => {
      releaseRetry?.();
      await Promise.resolve();
    });
    expect(hook.result.current.retryingComparison).toBe(false);

    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.retryingComparison).toBe(false);
    expect(hook.result.current.cancellingComparison).toBe(false);
  });

  it("keeps monitoring a live judge after the dialog closes", async () => {
    vi.useFakeTimers();
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae";
    const judgeError = "The judge failed after the dialog was closed.";
    const status = (comparisonState: "waiting" | "failed"): ServerEvent => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "duo.status",
        launchId,
        state: "running",
        error: null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
        ],
        comparison: {
          state: comparisonState,
          conversationId: comparisonConversationId,
          turnId: comparisonState === "failed" ? crypto.randomUUID() : null,
          attempt: comparisonState === "failed" ? 1 : 0,
          error: comparisonState === "failed" ? judgeError : null,
        },
      },
    });
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type === "duo.status") return status("waiting");
      throw new Error(`Unexpected command: ${command.type}`);
    });
    const request = vi.fn(async (): Promise<ServerEvent> => status("failed"));
    const setActionError = vi.fn();
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request,
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError,
    }));

    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("waiting");
    act(() => hook.result.current.closeDialog());
    expect(hook.result.current.recoveryStatus).toBeNull();

    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(request).toHaveBeenCalledWith({
      type: "duo.status",
      payload: { launchId },
    });
    expect(setActionError).not.toHaveBeenCalledWith(judgeError);
    expect(hook.result.current.judgeNotices.alerts).toEqual([{
      launchId,
      conversationId: comparisonConversationId,
      title: null,
      state: "failed",
    }]);
    expect(hook.result.current.recoveryStatus).toBeNull();
  });

  it("does not let an old comparison poll overwrite a newly reconciled launch", async () => {
    vi.useFakeTimers();
    const oldLaunchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaabc";
    let pendingReads = 0;
    let resolveOldPoll: ((event: ServerEvent) => void) | null = null;
    const status = (
      launchId: string,
      comparisonState: "waiting" | "failed",
      error: string | null,
    ): ServerEvent => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "duo.status",
        launchId,
        state: "running",
        error: null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
        ],
        comparison: {
          state: comparisonState,
          conversationId: comparisonConversationId,
          turnId: comparisonState === "failed" ? crypto.randomUUID() : null,
          attempt: comparisonState === "failed" ? 1 : 0,
          error,
        },
      },
    });
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") {
        pendingReads += 1;
        return pendingLaunchesEvent(pendingReads === 1 ? [oldLaunchId] : []);
      }
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      return status(oldLaunchId, "waiting", null);
    });
    const request = vi.fn(() => new Promise<ServerEvent>((resolve) => {
      resolveOldPoll = resolve;
    }));
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request,
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.recoveryStatus?.launchId).toBe(oldLaunchId);
    act(() => hook.result.current.closeDialog());
    await act(async () => {
      vi.advanceTimersByTime(750);
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.recoveryStatus).toBeNull();
    expect(hook.result.current.launchBlocked).toBe(false);

    await act(async () => {
      resolveOldPoll?.(status(
        oldLaunchId,
        "failed",
        "The older judge failed after the newer launch was shown.",
      ));
      await Promise.resolve();
    });

    expect(hook.result.current.recoveryStatus).toBeNull();
    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.launchBlocked).toBe(false);
  });

  it("does not let a late old poll steal a newer live comparison watch", async () => {
    vi.useFakeTimers();
    const oldLaunchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaabf";
    const newLaunchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac0";
    let pendingReads = 0;
    let resolveOldPoll: ((event: ServerEvent) => void) | null = null;
    const status = (
      launchId: string,
      state: "waiting" | "failed" | "completed",
    ): ServerEvent => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "duo.status",
        launchId,
        state: "running",
        error: null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
        ],
        comparison: {
          state,
          conversationId: comparisonConversationId,
          turnId: state === "waiting" ? null : crypto.randomUUID(),
          attempt: state === "waiting" ? 0 : 1,
          error: state === "failed" ? "The older judge failed." : null,
        },
      },
    });
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") {
        pendingReads += 1;
        return pendingLaunchesEvent([
          pendingReads === 1 ? oldLaunchId : newLaunchId,
        ]);
      }
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      return status(command.payload.launchId, "waiting");
    });
    const request = vi.fn((command: CommandWithoutId): Promise<ServerEvent> => {
      if (command.type !== "duo.status") {
        return Promise.reject(new Error(`Unexpected command: ${command.type}`));
      }
      if (command.payload.launchId === oldLaunchId) {
        return new Promise((resolve) => { resolveOldPoll = resolve; });
      }
      return Promise.resolve(status(newLaunchId, "completed"));
    });
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request,
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    act(() => hook.result.current.closeDialog());
    await act(async () => {
      vi.advanceTimersByTime(750);
      await Promise.resolve();
    });
    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.recoveryStatus?.launchId).toBe(newLaunchId);

    await act(async () => {
      resolveOldPoll?.(status(oldLaunchId, "failed"));
      await Promise.resolve();
    });
    expect(hook.result.current.recoveryStatus?.launchId).toBe(newLaunchId);

    await act(async () => vi.advanceTimersByTimeAsync(750));
    expect(request).toHaveBeenLastCalledWith({
      type: "duo.status",
      payload: { launchId: newLaunchId },
    });
    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("completed");
  });

  it("explains why a waiting comparison blocks a new launch", async () => {
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaf";
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "duo.status",
          launchId,
          state: "running",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
          ],
          comparison: {
            state: "waiting",
            conversationId: comparisonConversationId,
            turnId: null,
            attempt: 0,
            error: null,
          },
        },
      };
    });
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request: (command) => run("multi-spawn:background", command),
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());

    expect(hook.result.current.error).toMatch(/judge is still waiting/i);
    expect(hook.result.current.error).toMatch(/cancel.*release.*lock/i);
    expect(hook.result.current.launchBlocked).toBe(true);
  });

  it("reconciles an ambiguous judge retry before reporting its outcome", async () => {
    vi.useFakeTimers();
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaba";
    let statusReads = 0;
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type === "duo.comparison.retry") {
        throw new RuntimeCommandError("The retry response timed out.", "ambiguous");
      }
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      statusReads += 1;
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "duo.status",
          launchId,
          state: "running",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
          ],
          comparison: {
            state: "failed",
            conversationId: comparisonConversationId,
            turnId: crypto.randomUUID(),
            attempt: 1,
            error: "The first judge attempt failed.",
          },
        },
      };
    });
    const request = vi.fn(async (): Promise<ServerEvent> => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "duo.status",
        launchId,
        state: "running",
        error: null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
        ],
        comparison: {
          state: "running",
          conversationId: comparisonConversationId,
          turnId: crypto.randomUUID(),
          attempt: 2,
          error: null,
        },
      },
    }));
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request,
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    await act(async () => hook.result.current.retryComparison());

    expect(statusReads).toBe(2);
    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("failed");
    expect(hook.result.current.error).toMatch(/still pending/i);
    expect(hook.result.current.error).not.toContain("The first judge attempt failed.");

    await act(async () => hook.result.current.recheckRecovery());
    expect(statusReads).toBe(3);

    await act(async () => vi.advanceTimersByTimeAsync(750));

    expect(request).toHaveBeenCalledTimes(1);
    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("running");
    expect(hook.result.current.error).toBeNull();
  });

  it("reconciles an ambiguous judge cancellation before reporting its outcome", async () => {
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaabb";
    writePendingMultiSpawnLaunchId(window.localStorage, launchId);
    let statusReads = 0;
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type === "duo.comparison.cancel") {
        throw new RuntimeCommandError("The cancellation response timed out.", "ambiguous");
      }
      if (command.type !== "duo.status") {
        throw new Error(`Unexpected command: ${command.type}`);
      }
      statusReads += 1;
      return {
        type: "request.result",
        requestId: crypto.randomUUID(),
        result: {
          kind: "duo.status",
          launchId,
          state: "running",
          error: null,
          sides: [
            { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
            { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
          ],
          comparison: statusReads === 1
            ? {
                state: "failed",
                conversationId: comparisonConversationId,
                turnId: crypto.randomUUID(),
                attempt: 1,
                error: "The judge failed.",
              }
            : {
                state: "completed",
                conversationId: comparisonConversationId,
                turnId: crypto.randomUUID(),
                attempt: 1,
                error: null,
              },
        },
      };
    });
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request: (command) => run("multi-spawn:background", command),
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    await act(async () => hook.result.current.cancelComparison());

    expect(statusReads).toBe(2);
    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("completed");
    expect(hook.result.current.error).toBeNull();
    expect(window.localStorage.getItem(MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY)).toBeNull();
  });

  it("clears the pending identity after a synchronous judge cancellation", async () => {
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaabe";
    writePendingMultiSpawnLaunchId(window.localStorage, launchId);
    const status = (state: "failed" | "cancelled"): ServerEvent => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "duo.status",
        launchId,
        state: "running",
        error: null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
        ],
        comparison: {
          state,
          conversationId: comparisonConversationId,
          turnId: state === "failed" ? crypto.randomUUID() : null,
          attempt: 1,
          error: state === "failed" ? "The judge failed." : null,
        },
      },
    });
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type === "duo.status") return status("failed");
      if (command.type === "duo.comparison.cancel") return status("cancelled");
      throw new Error(`Unexpected command: ${command.type}`);
    });
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request: (command) => run("multi-spawn:background", command),
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    await act(async () => hook.result.current.cancelComparison());

    expect(hook.result.current.recoveryStatus?.comparison?.state).toBe("cancelled");
    expect(hook.result.current.launchBlocked).toBe(false);
    expect(window.localStorage.getItem(MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY)).toBeNull();
  });

  it("keeps an ambiguous Duo acknowledgement uncertain until status advances", async () => {
    vi.useFakeTimers();
    const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1";
    const status = (state: "interrupted" | "failed"): ServerEvent => ({
      type: "request.result",
      requestId: crypto.randomUUID(),
      result: {
        kind: "duo.status",
        launchId,
        state,
        error: state === "failed" ? "Acknowledgement completed." : null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: state === "failed" ? "failed" : "uncertain" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: state === "failed" ? "failed" : "uncertain" },
        ],
      },
    });
    const run = vi.fn(async (
      _key: string,
      command: CommandWithoutId,
    ): Promise<ServerEvent> => {
      if (command.type === "duo.pending") return pendingLaunchesEvent([launchId]);
      if (command.type === "duo.status") return status("interrupted");
      if (command.type === "duo.acknowledge") {
        throw new RuntimeCommandError("Acknowledgement timed out.", "ambiguous");
      }
      throw new Error(`Unexpected command: ${command.type}`);
    });
    const request = vi.fn(async (): Promise<ServerEvent> => status("failed"));
    const hook = renderHook(() => useMultiSpawn({
      snapshot,
      settings,
      run,
      request,
      splitSelectionTransitionsRef: { current: 0 },
      updateSplitConversationId: vi.fn(),
      showWorkspace: vi.fn(),
      closeSidebar: vi.fn(),
      focusWorkspace: vi.fn(),
      discardDraftConversation: vi.fn(),
      setActionError: vi.fn(),
    }));

    await act(async () => hook.result.current.openDialog());
    await act(async () => hook.result.current.acknowledgeRecovery());
    expect(hook.result.current.error).toMatch(/may still be finishing/i);

    await act(async () => vi.advanceTimersByTimeAsync(750));
    expect(request).toHaveBeenCalledTimes(1);
    expect(hook.result.current.recoveryStatus?.state).toBe("failed");
    expect(hook.result.current.error).toBe("Acknowledgement completed.");
  });
});

function multiSpawnDraft(): MultiSpawnDraft {
  const draft = initialMultiSpawnDraft({
    snapshot, settings, activeProjectId: firstProjectId, routesForSelection: () => [], preset: null,
  });
  draft.prompt = "Compare this change.";
  draft.sides[1].projectId = secondProjectId;
  return draft;
}

function pausedDuoRuntime() {
  const status: DuoStatusResult = {
    kind: "duo.status", launchId: "", state: "failed", setupRecovery: "waiting",
    error: "Resolve setup in the saved chats, then resume this Duo.",
    sides: [
      { ordinal: 0, conversationId: firstConversationId, turnId: null, dispatchState: "pending" },
      { ordinal: 1, conversationId: secondConversationId, turnId: null, dispatchState: "pending" },
    ],
  };
  const preparations: Extract<CommandWithoutId, { type: "duo.prepare" }>["payload"][] = [];
  const run = vi.fn(async (_key: string, command: CommandWithoutId): Promise<ServerEvent> => {
    const requestId = crypto.randomUUID();
    if (command.type === "duo.pending") return pendingLaunchesEvent();
    if (command.type === "conversation.select") return { type: "request.ok", requestId };
    if (command.type === "duo.prepare") {
      preparations.push(command.payload);
      if (preparations.length === 1) {
        status.launchId = command.payload.launchId;
        throw new RuntimeCommandError("Worktree setup failed.", "rejected");
      }
      return { type: "request.result", requestId, result: {
        kind: "duo.prepared", launchId: command.payload.launchId, state: "prepared",
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId },
        ],
        comparison: { conversationId: comparisonConversationId },
      } };
    }
    if (command.type === "duo.status") {
      return { type: "request.result", requestId, result: structuredClone(status) };
    }
    if (command.type === "duo.cancel") {
      return { type: "request.result", requestId, result: {
        kind: "duo.status", launchId: command.payload.launchId, state: "cancelled",
        sides: status.sides, error: null,
      } };
    }
    if (command.type === "duo.dispatch") {
      return { type: "request.result", requestId, result: {
        kind: "duo.status", launchId: command.payload.launchId, state: "running", error: null,
        sides: [
          { ordinal: 0, conversationId: firstConversationId, turnId: firstTurnId, dispatchState: "started" },
          { ordinal: 1, conversationId: secondConversationId, turnId: secondTurnId, dispatchState: "started" },
        ],
      } };
    }
    throw new Error(`Unexpected command: ${command.type}`);
  });
  const options = {
    snapshot, settings: { ...settings, newThreadMode: "worktree" as const }, run,
    request: (command: CommandWithoutId) => run("multi-spawn:background", command),
    splitSelectionTransitionsRef: { current: 0 },
    updateSplitConversationId: vi.fn(), showWorkspace: vi.fn(), closeSidebar: vi.fn(),
    focusWorkspace: vi.fn(), discardDraftConversation: vi.fn(), setActionError: vi.fn(),
  };
  return { status, preparations, run, options };
}

describe("Duo worktree setup recovery", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("opens the saved chats and resumes only the original Duo after an explicit status check", async () => {
    const { status, preparations, run, options } = pausedDuoRuntime();
    const writes = vi.spyOn(window.localStorage, "setItem");
    function Duo({ switched = false }: { switched?: boolean }) {
      const current = switched ? { ...snapshot, activeProjectId: secondProjectId } : snapshot;
      const defaults = switched ? { ...settings, newThreadMode: "local" as const } : options.settings;
      const duo = useMultiSpawn({ ...options, snapshot: current, settings: defaults });
      if (!duo.open) return <button type="button" onClick={duo.openDialog}>New duo</button>;
      return <MultiSpawnDialog
        {...duo}
        snapshot={current}
        settings={defaults}
        onClose={duo.closeDialog}
        onSubmit={duo.submit}
        onRecheckRecovery={duo.recheckRecovery}
        onOpenProviderSetup={vi.fn()}
        onOpenBackendSetup={vi.fn()}
      />;
    }
    const view = render(<Duo />);
    const button = (name: string) => screen.getByRole("button", { name });
    const brief = "Compare these worktrees privately.";
    fireEvent.click(button("New duo"));
    await waitFor(() => expect(button("Start duo")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Brief for both chats"), { target: { value: `  ${brief}  ` } });
    fireEvent.change(screen.getByLabelText("Chat B project"), { target: { value: secondProjectId } });
    fireEvent.click(screen.getByRole("switch", { name: "Add an independent judge" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Remember this setup/u }));
    fireEvent.click(button("Start duo"));

    const recovery = await screen.findByRole("dialog", { name: "Duo worktree setup" });
    await waitFor(() => expect(recovery).toHaveFocus());
    expect(recovery).toHaveTextContent(status.error!);
    expect(recovery).toHaveTextContent(/Reopen New duo/u);
    expect(recovery.querySelector("input, textarea, select")).toBeNull();
    expect(button("Resume duo")).toBeDisabled();
    expect(options.discardDraftConversation).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(MULTI_SPAWN_PRESET_STORAGE_KEY)).toBeNull();
    expect(preparations[0]).toMatchObject({
      prompt: brief, sides: [{ useWorktree: true }, { useWorktree: true, projectId: secondProjectId }],
      comparison: { projectId: firstProjectId },
    });

    for (const [letter, conversationId] of [["A", firstConversationId], ["B", secondConversationId]]) {
      fireEvent.click(button(`Open chat ${letter}`));
      await waitFor(() => expect(options.showWorkspace).toHaveBeenCalled());
      expect(run.mock.calls.at(-1)?.[1]).toEqual({ type: "conversation.select", payload: { conversationId } });
      options.showWorkspace.mockClear();
      view.rerender(<Duo switched />);
      fireEvent.click(button("New duo"));
      await waitFor(() => expect(button("Check again")).toBeEnabled());
      expect(button("Resume duo")).toBeDisabled();
    }
    status.setupRecovery = "ready";
    fireEvent.click(button("Check again"));
    await waitFor(() => expect(button("Resume duo")).toBeEnabled());
    expect(preparations).toHaveLength(1);
    expect(run.mock.calls.map(([, command]) => command.type)).toEqual([
      "duo.pending", "duo.pending", "duo.prepare", "duo.status",
      "conversation.select", "duo.status", "conversation.select", "duo.status", "duo.status",
    ]);
    fireEvent.click(button("Resume duo"));
    await waitFor(() => expect(button("New duo")).toBeEnabled());
    expect(preparations).toHaveLength(2);
    expect(preparations[1]).toEqual(preparations[0]);
    expect(run.mock.calls.slice(-3).map(([, command]) => command.type))
      .toEqual(["duo.prepare", "conversation.select", "duo.dispatch"]);
    for (const [, command] of run.mock.calls) {
      if (command.type === "duo.status" || command.type === "duo.dispatch") {
        expect(command.payload.launchId).toBe(preparations[0]!.launchId);
      }
    }
    expect(options.updateSplitConversationId).toHaveBeenCalledWith(secondConversationId);
    const saved = window.localStorage.getItem(MULTI_SPAWN_PRESET_STORAGE_KEY);
    expect(saved).toContain("Duo verdict");
    expect(writes).toHaveBeenCalled();
    for (const [, value] of writes.mock.calls) expect(value).not.toContain(brief);
    expect(window.localStorage.getItem(MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY)).toBeNull();
  });

  it("keeps dismissal reversible but forgets the setup on explicit cancellation", async () => {
    const { options, run, preparations, status } = pausedDuoRuntime();
    const hook = renderHook(() => useMultiSpawn(options));
    await act(async () => hook.result.current.submit(multiSpawnDraft()));
    expect(hook.result.current.launchBlocked).toBe(true);
    await act(async () => hook.result.current.submit({ ...multiSpawnDraft(), prompt: "Another brief" }));
    act(() => hook.result.current.closeDialog());
    expect(hook.result.current.open).toBe(false);
    status.setupRecovery = "ready";
    await act(async () => hook.result.current.openDialog());
    const resume = hook.result.current.setupRecovery!.resume!;
    expect(resume).toBeTypeOf("function");
    await act(async () => hook.result.current.setupRecovery!.cancel());
    expect(run.mock.calls.at(-1)?.[1]).toEqual({ type: "duo.cancel", payload: { launchId: status.launchId } });
    await act(async () => hook.result.current.openDialog());
    expect(hook.result.current.setupRecovery).toBeNull();
    expect(hook.result.current.launchBlocked).toBe(false);
    await act(async () => resume());
    expect(preparations).toHaveLength(1);
    expect(run.mock.calls.at(-1)?.[1].type).toBe("duo.pending");
  });

  it.each(["cancel", "wrong launch", "resume", "status"] as const)(
    "retains the original Duo until the server confirms the result of %s",
    async (operation) => {
      const { options, run, preparations, status } = pausedDuoRuntime();
      const hook = renderHook(() => useMultiSpawn(options));
      status.setupRecovery = "ready";
      await act(async () => hook.result.current.submit(multiSpawnDraft()));
      const resume = hook.result.current.setupRecovery!.resume!;
      if (operation === "status") run.mockRejectedValueOnce(new RuntimeCommandError("The model is busy.", "rejected"));
      if (operation === "wrong launch") {
        run.mockResolvedValueOnce({ type: "request.result", requestId: crypto.randomUUID(),
          result: { ...status, launchId: crypto.randomUUID(), state: "cancelled" } });
      } else {
        run.mockRejectedValueOnce(new RuntimeCommandError("Disconnected.", "ambiguous"));
      }
      await act(async () => operation === "cancel" || operation === "wrong launch"
        ? hook.result.current.setupRecovery!.cancel() : resume());
      expect(hook.result.current.setupRecovery?.resume).toBeNull();
      await act(async () => resume());
      expect(preparations).toHaveLength(1);
      await act(async () => hook.result.current.openDialog());
      expect(run.mock.calls.at(-1)?.[1]).toEqual({ type: "duo.status", payload: { launchId: status.launchId } });
      await act(async () => hook.result.current.setupRecovery!.resume!());
      expect(preparations).toEqual([preparations[0], preparations[0]]);
      expect(hook.result.current.setupRecovery).toBeNull();
    },
  );

  it.each(["prepared", "recovery-required", "wrong receipt"] as const)(
    "reconciles an accepted resume with a lost reply on reopen (%s)",
    async (outcome) => {
      const { options, run, preparations, status } = pausedDuoRuntime();
      const hook = renderHook(() => useMultiSpawn(options));
      status.setupRecovery = "ready";
      await act(async () => hook.result.current.submit(multiSpawnDraft()));
      run.mockRejectedValueOnce(new RuntimeCommandError("Disconnected.", "ambiguous"));
      await act(async () => hook.result.current.setupRecovery!.resume!());
      expect(hook.result.current.open).toBe(false);
      const { launchId } = status;
      delete status.setupRecovery;
      status.state = outcome === "wrong receipt" ? "prepared" : outcome;
      status.sides[0].turnId = firstTurnId;
      status.sides[1].turnId = secondTurnId;
      if (outcome === "wrong receipt") {
        run.mockResolvedValueOnce({ type: "request.result", requestId: crypto.randomUUID(), result: structuredClone(status) });
        run.mockResolvedValueOnce({ type: "request.result", requestId: crypto.randomUUID(),
          result: { ...status, launchId: crypto.randomUUID(), state: "cancelled" } });
      }
      await act(async () => hook.result.current.openDialog());
      if (outcome === "wrong receipt") {
        expect(hook.result.current.launchBlocked).toBe(true);
        expect(hook.result.current.setupRecovery?.resume).toBeNull();
        expect(window.localStorage.getItem(MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY)).toBe(launchId);
        await act(async () => hook.result.current.recheckRecovery());
      }
      expect(run.mock.calls.slice(-2).map(([, command]) => command)).toEqual([
        { type: "duo.status", payload: { launchId } },
        { type: "duo.cancel", payload: { launchId } },
      ]);
      expect(hook.result.current.recoveryStatus).toMatchObject({ launchId, state: "cancelled" });
      expect(hook.result.current.setupRecovery).toBeNull();
      expect(hook.result.current.launchBlocked).toBe(false);
      expect(window.localStorage.getItem(MULTI_SPAWN_PENDING_LAUNCH_STORAGE_KEY)).toBeNull();
      expect(preparations).toHaveLength(1);
      expect(run.mock.calls.some(([, command]) => command.type === "duo.dispatch")).toBe(false);
    },
  );

  it("requires a fresh ready status after an unavailable or superseded check", async () => {
    const { options, run, preparations, status } = pausedDuoRuntime();
    const hook = renderHook(() => useMultiSpawn(options));
    await act(async () => hook.result.current.submit(multiSpawnDraft()));
    status.setupRecovery = "ready";
    await act(async () => hook.result.current.recheckRecovery());
    const resume = hook.result.current.setupRecovery!.resume!;
    run.mockRejectedValueOnce(new RuntimeCommandError("Disconnected.", "ambiguous"));
    await act(async () => hook.result.current.recheckRecovery());
    expect(hook.result.current.error).toContain("Disconnected");
    expect(hook.result.current.setupRecovery?.resume).toBeNull();
    await act(async () => resume());

    let settle!: (event: ServerEvent) => void;
    run.mockImplementationOnce(() => new Promise<ServerEvent>((resolve) => { settle = resolve; }));
    let checking!: Promise<void>;
    act(() => { checking = hook.result.current.recheckRecovery(); });
    act(() => hook.result.current.closeDialog());
    status.setupRecovery = "waiting";
    await act(async () => hook.result.current.openDialog());
    await act(async () => {
      settle({ type: "request.result", requestId: crypto.randomUUID(), result: { ...status, setupRecovery: "ready" } });
      await checking;
    });
    expect(hook.result.current.setupRecovery?.resume).toBeNull();
    expect(hook.result.current.recoveryStatus?.setupRecovery).toBe("waiting");
    expect(preparations).toHaveLength(1);
  });

  it("shows a rejected resume without replacing it with the original setup instructions", async () => {
    const { options, run, status } = pausedDuoRuntime();
    const hook = renderHook(() => useMultiSpawn(options));
    status.setupRecovery = "ready";
    await act(async () => hook.result.current.submit(multiSpawnDraft()));
    run.mockRejectedValueOnce(new RuntimeCommandError("The model is unavailable.", "rejected"));
    await act(async () => hook.result.current.setupRecovery!.resume!());
    expect(hook.result.current.error).toBe("The model is unavailable.");
    expect(hook.result.current.setupRecovery?.resume).toBeTypeOf("function");
    expect(run.mock.calls.slice(-2).map(([, command]) => command.type)).toEqual(["duo.prepare", "duo.status"]);
    expect(options.updateSplitConversationId).not.toHaveBeenCalled();
  });

  it.each(["expired", "different chats", "started"] as const)(
    "drops the saved request when setup recovery is invalidated (%s)",
    async (reason) => {
      const { options, preparations, status } = pausedDuoRuntime();
      const hook = renderHook(() => useMultiSpawn(options));
      await act(async () => hook.result.current.submit(multiSpawnDraft()));
      status.setupRecovery = "ready";
      if (reason === "expired") delete status.setupRecovery;
      if (reason === "different chats") status.sides[1].conversationId = comparisonConversationId;
      if (reason === "started") status.sides[1].turnId = secondTurnId;
      await act(async () => hook.result.current.recheckRecovery());
      expect(hook.result.current.setupRecovery).toBeNull();
      expect(preparations).toHaveLength(1);
      expect(options.updateSplitConversationId).not.toHaveBeenCalled();
    },
  );
});
