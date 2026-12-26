import { describe, expect, it, vi } from "vitest";

import { formatAppShortcutLabel } from "../../src/renderer/src/utils/appShortcutLabel";
import { activeConversationIsVisible } from "../../src/renderer/src/utils/activeConversationVisibility";
import { activateNotificationConversation } from "../../src/renderer/src/utils/notificationActivation";
import {
  checkingWatcherIds,
  threadNotificationKind,
  threadNotificationKindFor,
} from "../../src/renderer/src/hooks/useThreadNotifications";
import { link } from "./watcher-fixtures";
import type { Conversation } from "../../src/shared/contracts";
import { DESKTOP_NOTIFICATION_COPY, parseDesktopNotificationRequest } from "../../src/shared/desktop";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

function conversation(
  status: Conversation["status"],
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "22222222-2222-4222-8222-222222222222",
    title: "Thread",
    providerId: "codex",
    modelSelection: providerNativeModelSelection({ providerId: "codex" }),
    continuationIdentity: null,
    model: "",
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    status,
    attentionKind: null,
    branch: null,
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    createdAt: "2026-08-09T09:00:00.000Z",
    updatedAt: "2026-08-09T09:00:00.000Z",
    ...overrides,
  };
}

describe("thread notifications", () => {
  it("treats settings and modal overlays as obscuring the active chat", () => {
    const visible = {
      view: "workspace" as const,
      commitDialogOpen: false,
      pullRequestDialogOpen: false,
      multiSpawnOpen: false,
      paletteOpen: false,
      providerAuthOpen: false,
      mobileSidebarOpen: false,
    };
    expect(activeConversationIsVisible(visible)).toBe(true);
    expect(activeConversationIsVisible({ ...visible, view: "settings" }))
      .toBe(false);
    expect(activeConversationIsVisible({ ...visible, usageOpen: true }))
      .toBe(false);
    expect(activeConversationIsVisible({ ...visible, commitDialogOpen: true }))
      .toBe(false);
    expect(activeConversationIsVisible({ ...visible, dailyWorkOpen: true }))
      .toBe(false);
    expect(activeConversationIsVisible({ ...visible, paletteOpen: true }))
      .toBe(false);
  });

  it("formats remapped shortcut labels for the active platform", () => {
    expect(formatAppShortcutLabel("darwin", "y")).toBe("⌘Y");
    expect(formatAppShortcutLabel("win32", "y")).toBe("Ctrl+Y");
    expect(formatAppShortcutLabel("linux", "y")).toBe("Ctrl+Y");
  });

  it("closes navigation and repository dialogs before activating a workspace thread", () => {
    const thread = conversation("completed");
    const calls: string[] = [];
    const selectConversation = vi.fn();
    const showWorkspace = vi.fn();
    const closeSidebar = vi.fn();
    const closePalette = vi.fn();
    const closeCommitDialog = vi.fn(() => calls.push("commit"));
    const closePullRequestDialog = vi.fn(() => calls.push("pull-request"));
    const closeProviderAuth = vi.fn(() => calls.push("provider-auth"));
    selectConversation.mockImplementation(() => calls.push("conversation"));

    activateNotificationConversation(thread, {
      selectConversation,
      showWorkspace,
      closeSidebar,
      closePalette,
      closeCommitDialog,
      closePullRequestDialog,
      closeProviderAuth,
    });

    expect(calls).toEqual([
      "commit",
      "pull-request",
      "provider-auth",
      "conversation",
    ]);
    expect(selectConversation).toHaveBeenCalledWith(thread);
    expect(showWorkspace).toHaveBeenCalledOnce();
    expect(closeSidebar).toHaveBeenCalledOnce();
    expect(closePalette).toHaveBeenCalledOnce();
    expect(closeCommitDialog).toHaveBeenCalledOnce();
    expect(closePullRequestDialog).toHaveBeenCalledOnce();
    expect(closeProviderAuth).toHaveBeenCalledOnce();
  });

  it("maps only meaningful status transitions to native notification kinds", () => {
    const idle = conversation("idle");
    expect(threadNotificationKind(idle, conversation("needs-input", {
      attentionKind: "approval",
    }))).toBe("approval");
    expect(threadNotificationKind(idle, conversation("needs-input", {
      attentionKind: "input",
    }))).toBe("input");
    expect(threadNotificationKind(idle, conversation("failed"))).toBe("failed");
    expect(threadNotificationKind(idle, conversation("completed", {
      completedAt: "2026-08-09T09:01:00.000Z",
    }))).toBe("completed");
    expect(threadNotificationKind(idle, conversation("running"))).toBeNull();
  });

  it("names a stop at a usage limit instead of calling it a failure", () => {
    const limitedTurn = { usageLimited: true };
    expect(threadNotificationKind(conversation("running"), { ...conversation("failed"), latestTurn: limitedTurn })).toBe("usage-limited");
    expect(threadNotificationKind(conversation("failed"), { ...conversation("failed"), latestTurn: limitedTurn })).toBeNull();
    expect(threadNotificationKind(conversation("running"), { ...conversation("failed"), latestTurn: { usageLimited: false } })).toBe("failed");
    expect(DESKTOP_NOTIFICATION_COPY["usage-limited"]).toEqual(["Usage limit reached", "A coding task stopped at its usage limit."]);
    expect(parseDesktopNotificationRequest({ conversationId: "11111111-1111-4111-8111-111111111111", kind: "usage-limited" }))
      .toEqual({ conversationId: "11111111-1111-4111-8111-111111111111", kind: "usage-limited" });
  });

  it("accepts only the privacy-safe, exact IPC request shape", () => {
    const valid = {
      conversationId: "11111111-1111-4111-8111-111111111111",
      kind: "completed",
    };
    expect(parseDesktopNotificationRequest(valid)).toEqual(valid);
    expect(parseDesktopNotificationRequest({ ...valid, title: "secret prompt" }))
      .toBeNull();
    expect(parseDesktopNotificationRequest({ ...valid, conversationId: "thread" }))
      .toBeNull();
    expect(parseDesktopNotificationRequest({ ...valid, kind: "arbitrary" }))
      .toBeNull();
  });

  it("accepts the background-only flag as the one optional boolean key", () => {
    const valid = {
      conversationId: "11111111-1111-4111-8111-111111111111",
      kind: "approval",
    };
    expect(parseDesktopNotificationRequest({ ...valid, onlyInBackground: true }))
      .toEqual({ ...valid, onlyInBackground: true });
    expect(parseDesktopNotificationRequest({ ...valid, onlyInBackground: false }))
      .toEqual({ ...valid, onlyInBackground: false });
    for (const invalid of [
      { ...valid, onlyInBackground: "true" },
      { ...valid, onlyInBackground: 1 },
      { ...valid, onlyInBackground: null },
      { ...valid, onlyInBackground: true, title: "secret prompt" },
      { conversationId: valid.conversationId, onlyInBackground: true },
    ]) expect(parseDesktopNotificationRequest(invalid)).toBeNull();
  });

  it("keeps a watcher's check turns quiet and lets its other turns notify", () => {
    const watcher = conversation("completed", { completedAt: "2026-08-09T09:05:00.000Z" });
    const prior = conversation("running");
    const watching = link({ watcherConversationId: watcher.id });
    const checking = link({ watcherConversationId: watcher.id, status: "waking" });
    expect(threadNotificationKind(prior, watcher)).toBe("completed");
    const quiet = checkingWatcherIds([checking], [watching]);
    expect(quiet.has(watcher.id)).toBe(true);
    expect(threadNotificationKindFor(prior, watcher, quiet)).toBeNull();
    expect(threadNotificationKindFor(prior, { ...watcher, status: "failed" }, quiet)).toBeNull();
    expect(threadNotificationKindFor(prior, watcher, checkingWatcherIds([watching], [watching]))).toBe("completed");
  });
});
