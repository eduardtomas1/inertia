import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useConversationNavigation } from "../../src/renderer/src/hooks/useConversationNavigation";
import {
  AssistantCitationAppNavigationContext,
  useAssistantCitationOpener,
} from "../../src/renderer/src/components/citations/AssistantCitationNavigation";
import { performMainWindowTarget, type MainWindowTargetActions } from "../../src/renderer/src/hooks/useMainWindowTargets";
import {
  dismissAssistantCitationNotice,
  pendingAssistantCitationFocus,
  readAssistantCitationNotices,
} from "../../src/renderer/src/utils/assistantCitationFocus";
import type { AssistantCitation } from "../../src/shared/assistant-citations";
import type { AppSnapshot, Conversation, ServerEvent } from "../../src/shared/contracts";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { conversation } from "./composer-fixtures";

const originalBridge = window.inertia;
const primary = conversation("primary");
const other = conversation("other");
const ok: ServerEvent = { type: "request.ok", requestId: "request" };

function quote(conversationId: string): AssistantCitation {
  return { version: 1, conversationId, messageId: "answer", text: "Quoted words", start: 0, end: 12, prefix: "", suffix: "" };
}

function navigation({ detached = false, cited = other }: { detached?: boolean; cited?: Conversation } = {}) {
  const generation = { current: 0 };
  const focus = vi.fn(async () => detached);
  window.inertia = { ...originalBridge, getDetachedChatWindows: vi.fn(async () => detached ? [{ conversationId: cited.id, alwaysOnTop: false }] : []) };
  const select = vi.fn(async () => ok);
  const request = vi.fn(async (_command: CommandWithoutId) => ok);
  const hook = renderHook(() => useConversationNavigation({
    snapshot: { conversations: [primary, cited] } as AppSnapshot,
    conversation: primary, splitConversation: null,
    detachedChats: { ready: true, windows: [], conversationIds: new Set(detached ? [cited.id] : []), atLimit: false, focus, open: vi.fn() },
    exitGlobalChat: vi.fn(),
    conversationSelectionGenerationRef: generation, splitSelectionTransitionsRef: { current: 0 },
    setSuppressedMainConversationIds: vi.fn(), setSecondaryPaneFirst: vi.fn(),
    selectConversationCommand: select, updateSplitConversationId: vi.fn(), request, setActionError: vi.fn(),
  }));
  return { hook, focus, select, request };
}

afterEach(() => {
  window.inertia = originalBridge;
  for (const notice of readAssistantCitationNotices()) dismissAssistantCitationNotice(notice.id);
  vi.restoreAllMocks();
});

describe("opening a cited response in another chat", () => {
  it("hands the validated quote to the detached window that owns the cited chat", async () => {
    const f = navigation({ detached: true });
    const cited = quote(other.id);
    await act(async () => { await f.hook.result.current.openAssistantCitation(cited, primary.id); await vi.dynamicImportSettled(); });
    const target = { projectId: other.projectId, conversationId: other.id, turnId: null, messageId: "answer" };
    expect(f.request).toHaveBeenNthCalledWith(1, { type: "conversation.message.reveal", payload: { ...target, citation: cited } });
    expect(f.focus).toHaveBeenCalledWith(other.id);
    expect(f.request).toHaveBeenLastCalledWith({ type: "conversation.message.reveal", payload: { ...target, citation: cited, focusDetached: true } });
    expect(f.select).not.toHaveBeenCalled();
    expect(pendingAssistantCitationFocus(other.id)).toBeNull();
  });

  it("selects a main-window chat and leaves the quote for its timeline", async () => {
    const f = navigation();
    const cited = quote(other.id);
    await act(async () => { await f.hook.result.current.openAssistantCitation(cited, primary.id); await vi.dynamicImportSettled(); });
    expect(f.select).toHaveBeenCalledWith("conversation.select", other.id, expect.any(Function));
    expect(pendingAssistantCitationFocus(other.id)).toBe(cited);
  });

  it("opens a delegated child in the citing pane without a window handoff", async () => {
    const child = { ...conversation("child"), delegatedFrom: { parentConversationId: primary.id } } as unknown as Conversation;
    const f = navigation({ cited: child });
    const cited = quote(child.id);
    const openInPane = vi.fn(() => true);
    await act(async () => { await f.hook.result.current.openAssistantCitation(cited, primary.id, openInPane); });
    expect(openInPane).toHaveBeenCalledWith(child.id);
    expect(f.request).not.toHaveBeenCalled();
    expect(pendingAssistantCitationFocus(child.id)).toBe(cited);
  });

  it("explains a cited chat that is gone", async () => {
    const f = navigation();
    await act(async () => { await f.hook.result.current.openAssistantCitation(quote("missing"), primary.id); });
    expect(f.request).not.toHaveBeenCalled();
    expect(readAssistantCitationNotices()).toEqual([expect.objectContaining({ conversationId: primary.id, kind: "unavailable" })]);
  });
});

describe("the citing pane's opener", () => {
  it("routes another chat's quote through the window's cross-chat opener and keeps its own quotes local", () => {
    const across = vi.fn();
    const openInPane = vi.fn(() => true);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AssistantCitationAppNavigationContext.Provider value={across}>{children}</AssistantCitationAppNavigationContext.Provider>
    );
    const { result } = renderHook(() => useAssistantCitationOpener(primary.id, openInPane), { wrapper });
    const elsewhere = quote(other.id);
    result.current(elsewhere);
    expect(across).toHaveBeenCalledWith(elsewhere, primary.id, openInPane);
    expect(openInPane).not.toHaveBeenCalled();
    const own = quote(primary.id);
    result.current(own);
    expect(across).toHaveBeenCalledTimes(1);
    expect(pendingAssistantCitationFocus(primary.id)).toBe(own);
  });

  it("lets the main window open a quote a detached window handed over", () => {
    const actions = { openAssistantCitation: vi.fn() } as unknown as MainWindowTargetActions;
    const cited = quote(other.id);
    performMainWindowTarget({ conversations: [primary, other] } as AppSnapshot, {
      sourceConversationId: primary.id,
      target: { kind: "assistant-citation", citation: cited },
    }, actions);
    expect(actions.openAssistantCitation).toHaveBeenCalledWith(cited, primary.id);
  });
});
